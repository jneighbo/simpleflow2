"""Bounded, cached endpoint enrichment outside the UDP ingestion path.

PTR queries use the machine's system resolver, including internal DNS. Only
globally routable unicast addresses are sent to RIPEstat for BGP origin data.
This is current routing metadata, not the route at the time of an old flow.
"""
from __future__ import annotations

import ipaddress
import json
import queue
import socket
import sqlite3
import threading
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def public_unicast(value):
    address = ipaddress.ip_address(value)
    return address.is_global and not (address.is_multicast or address.is_reserved)


class Enricher:
    def __init__(self, db_path, rdns=True, asn=True, ptr_lookup=None, api_lookup=None, start_workers=True):
        self.rdns, self.asn = rdns, asn
        self.ptr_lookup = ptr_lookup or socket.gethostbyaddr
        self.api_lookup = api_lookup or self._request
        self.lock = threading.RLock()
        self.rate_lock = threading.Lock()
        self.asn_lock = threading.Lock()
        self.stop = threading.Event()
        self.next_request = 0
        self.pending = set()
        self.jobs = {kind: queue.Queue(maxsize=256) for kind in ("dns", "bgp", "holder")}
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE IF NOT EXISTS cache (kind TEXT, key TEXT, value TEXT, expires REAL, updated REAL, PRIMARY KEY(kind,key))")
        self.db.commit()
        self.workers = []
        self.last_error = None
        self.completed = 0
        self.errors = 0
        self.closed = False
        if start_workers:
            # A slow OS resolver cannot occupy the independent HTTP workers.
            for kind, enabled in (("dns", rdns), ("bgp", asn), ("holder", asn)):
                if enabled:
                    for index in range(1 if kind == "holder" else 2):
                        thread = threading.Thread(target=self._worker, args=(kind,), name=f"enrichment-{kind}-{index}", daemon=True)
                        thread.start()
                        self.workers.append(thread)

    @staticmethod
    def _cache_value(kind, raw):
        try:
            value = json.loads(raw)
        except (TypeError, ValueError):
            return None
        if not isinstance(value,dict) or (kind != 'holder' and not isinstance(value.get('status'),str)):
            return None
        # Ignore broken entries here so one bad cached result cannot break
        # every search, chart, and CSV that reads the cache.
        if any(value.get(k) is not None and not isinstance(value[k],str)
               for k in ('hostname','prefix','holder','source','error')):
            return None
        if kind == 'bgp':
            origins=value.get('asns',[])
            if not isinstance(origins,list):
                return None
            for origin in origins:
                if not isinstance(origin,dict) or type(origin.get('asn')) is not int:
                    return None
                if not 1 <= origin['asn'] <= 0xFFFFFFFF:
                    return None
                if origin.get('holder') is not None and not isinstance(origin['holder'],str):
                    return None
        elif 'asns' in value:
            return None
        return value

    def _cached(self, kind, key):
        with self.lock:
            row = self.db.execute("SELECT value,expires,updated FROM cache WHERE kind=? AND key=?", (kind, key)).fetchone()
        if row:
            value = self._cache_value(kind,row[0])
            if value is not None:
                return value, row[1], row[2]
        return None

    def _save(self, kind, key, value, ttl):
        now = time.time()
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO cache VALUES (?,?,?,?,?)", (kind, key, json.dumps(value), now+ttl, now))
            if self.completed % 100 == 0:
                self.db.execute("DELETE FROM cache WHERE expires < ?", (now - 86400,))
                self.db.execute("DELETE FROM cache WHERE rowid IN (SELECT rowid FROM cache ORDER BY updated DESC LIMIT -1 OFFSET 20000)")

    def _schedule(self, kind, address):
        with self.lock:
            key = (kind, address)
            if key in self.pending or self.stop.is_set():
                return
            try:
                self.jobs[kind].put_nowait(address)
                self.pending.add(key)
            except queue.Full:
                pass  # Try again on the next dashboard refresh.

    def _fill_holders(self, value, *, refresh=False):
        """A failed name lookup expires earlier than its cached routing result."""
        for origin in value.get("asns", []):
            if origin.get("holder"):
                continue
            key = str(origin["asn"])
            cached = self._cached("holder", key)
            if cached and cached[1] > time.time():
                origin["holder"] = cached[0].get("holder")
            elif refresh:
                # Coalesce across peers, using only the ASN for the retry.
                self._schedule("holder", key)

    def snapshot(self, addresses):
        result = {}
        for address in dict.fromkeys(addresses):
            try:
                ip = ipaddress.ip_address(address)
            except ValueError:
                continue
            entry = {"hostname": None, "asns": [], "prefix": None}
            for kind, enabled in (("dns", self.rdns), ("bgp", self.asn)):
                status_key = "dnsStatus" if kind == "dns" else "bgpStatus"
                if not enabled:
                    entry[status_key] = "disabled"
                    continue
                if (kind == "bgp" and not public_unicast(address)) or ip.is_multicast or ip.is_unspecified:
                    entry[status_key] = "not_applicable"
                    continue
                cached = self._cached(kind, address)
                if cached:
                    value, expires, updated = cached
                    if kind == "bgp":
                        self._fill_holders(value, refresh=expires > time.time())
                    entry.update({k: v for k, v in value.items() if k not in ("status", "error")})
                    entry[status_key] = value["status"]
                    entry[kind+"Updated"] = updated
                    entry[kind+"Stale"] = expires <= time.time()
                    if value.get("error"):
                        entry[kind+"Error"] = value["error"]
                else:
                    entry[status_key] = "pending"
                if not cached or cached[1] <= time.time():
                    self._schedule(kind, address)
            result[address] = entry
        return result

    def _worker(self, kind):
        while not self.stop.is_set():
            try:
                address = self.jobs[kind].get(timeout=.5)
            except queue.Empty:
                continue
            try:
                self._lookup(kind, address)
            finally:
                with self.lock:
                    self.pending.discard((kind, address))
                self.jobs[kind].task_done()

    def _lookup(self, kind, address):
        try:
            if kind == "holder":
                self._holder(int(address))
                return
            if kind == "dns":
                try:
                    hostname = self.ptr_lookup(address)[0].rstrip(".")[:253]
                    value, ttl = {"status": "resolved", "hostname": hostname}, 900
                except socket.herror:
                    value, ttl = {"status": "not_found", "hostname": None}, 300
            else:
                if not public_unicast(address):
                    return  # Defense in depth: never send private/special IPs.
                data = self.api_lookup("network-info", address)
                prefix = data.get("prefix")
                if prefix:
                    network = ipaddress.ip_network(prefix, strict=False)
                    if ipaddress.ip_address(address) not in network:
                        raise ValueError("Routing response does not contain the queried address")
                    prefix = str(network)
                asns = []
                for raw in list(dict.fromkeys(data.get("asns") or []))[:16]:
                    asn = int(str(raw).removeprefix("AS"))
                    if not 1 <= asn <= 0xFFFFFFFF:
                        raise ValueError("Invalid origin ASN")
                    asns.append({"asn": asn, "holder": self._holder(asn)})
                value = {"status": "resolved" if asns else "not_routed", "prefix": prefix, "asns": asns,
                         "source": "RIPE RIS / RIPEstat"}
                ttl = 8*3600 if asns else 3600
            self._save(kind, address, value, ttl)
            with self.lock:
                self.completed += 1
        except Exception as exc:
            # Enrichment failures must not terminate a worker or affect receipt.
            error = f"{type(exc).__name__}: {str(exc)[:180]}"
            # The failure itself may have come from the cache. A second write
            # to a full or locked database must not take down this worker.
            if not isinstance(exc, sqlite3.Error):
                try:
                    previous = self._cached(kind, address)
                    value = dict(previous[0]) if previous else {}
                    value.update(status="error", error=error)
                    self._save(kind, address, value, 120)
                except sqlite3.Error as cache_error:
                    error = f"{error} (cache error: {str(cache_error)[:100]})"
            with self.lock:
                self.errors += 1
                self.last_error = error

    def _holder(self, asn):
        # Coalesce AS holder requests when several IPs belong to the same AS.
        with self.asn_lock:
            cached = self._cached("holder", str(asn))
            if cached and cached[1] > time.time():
                return cached[0].get("holder")
            try:
                holder = self.api_lookup("as-overview", f"AS{asn}").get("holder")
                holder = (str(holder).strip()[:300] or None) if holder else None
                self._save("holder", str(asn), {"holder": holder}, 86400 if holder else 120)
                return holder
            except Exception:
                # A holder-label failure does not discard a valid routing ASN.
                self._save("holder", str(asn), {"holder": None}, 120)
                return None

    def _request(self, endpoint, resource):
        if endpoint not in ("network-info", "as-overview"):
            raise ValueError("Unsupported lookup endpoint")
        with self.rate_lock:
            delay = max(0, self.next_request-time.monotonic())
            self.next_request = max(time.monotonic(), self.next_request)+1
        if self.stop.wait(delay):
            raise RuntimeError("Enrichment stopped")
        url = f"https://stat.ripe.net/data/{endpoint}/data.json?" + urlencode({"resource": resource})
        request = Request(url, headers={"User-Agent": "SimpleFlow/1.1 (network observability)", "Accept": "application/json"})
        with urlopen(request, timeout=5) as response:
            payload = json.loads(response.read(1_000_000))
        if payload.get("status") != "ok" or not isinstance(payload.get("data"), dict):
            raise ValueError("Lookup service returned an unsuccessful response")
        return payload["data"]

    def cached_entries(self):
        """Read existing names/origins without triggering network requests."""
        if not self.rdns and not self.asn:
            return {}
        with self.lock:
            rows=self.db.execute("SELECT kind,key,value,updated,expires FROM cache WHERE kind IN ('dns','bgp')").fetchall()
        result={}
        for kind,address,raw,updated,expires in rows:
            if (kind=='dns' and not self.rdns) or (kind=='bgp' and not self.asn):
                continue
            value=self._cache_value(kind,raw)
            if value is None:
                continue
            if kind == 'bgp':
                self._fill_holders(value)
            entry=result.setdefault(address,{})
            entry.update({k:v for k,v in value.items() if k not in ('status','error')})
            entry['dnsStatus' if kind=='dns' else 'bgpStatus']=value.get('status')
            entry[kind+'Updated']=updated
            entry[kind+'Stale']=expires<=time.time()
        return result

    def status(self):
        with self.lock:
            return {"rdns": self.rdns, "asn": self.asn, "pending": len(self.pending), "completed": self.completed,
                    "errors": self.errors, "lastError": self.last_error, "provider": "RIPE RIS / RIPEstat",
                    "dnsCacheSeconds": 900, "bgpCacheSeconds": 28800}

    def close(self):
        self.stop.set()
        # Native DNS follows OS resolver timeouts. Do not block shutdown on it.
        # Keep the connection alive if a worker is still returning from I/O.
        deadline = time.monotonic() + .6
        for worker in self.workers:
            worker.join(timeout=max(0,deadline-time.monotonic()))
        if not any(worker.is_alive() for worker in self.workers):
            self.db.close()
            self.closed = True
