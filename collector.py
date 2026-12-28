"""SimpleFlow: single-exporter UDP NetFlow v5/v9 and IPFIX collector.

Standard library only. Counters are raw (not sampling-adjusted). The HTTP UI
binds to loopback by default; put an authenticated reverse proxy in front of it
before exposing it to a network. See README.md for supported information elements.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import socket
import sqlite3
import struct
import threading
import time
import uuid
from collections import Counter, OrderedDict, deque
from storage import FlowStore, initialize, metadata, reserve_flow_ids
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from enrichment import Enricher

ROOT = Path(__file__).resolve().parent
PROTOCOLS = {1: "ICMP", 6: "TCP", 17: "UDP", 47: "GRE", 50: "ESP", 58: "ICMPv6", 89: "OSPF"}
SERVICES = {22: "SSH", 53: "DNS", 80: "HTTP", 123: "NTP", 161: "SNMP", 443: "HTTPS", 445: "SMB", 500: "IPsec", 993: "IMAPS", 1433: "MSSQL", 3306: "MySQL", 3389: "RDP", 5432: "PostgreSQL", 8080: "HTTP-alt", 8443: "HTTPS-alt"}
REVERSE_PEN = 29305  # RFC 5103: reverse-direction standard information elements.
ADDRESS_FIELDS = {8:4,12:4,15:4,27:16,28:16,62:16}
SCALAR_FIELDS = {1,2,4,5,6,7,9,10,11,13,14,16,17,21,22,29,30,85,86,150,151,152,153,154,155,156,157,195}


class DecodeError(ValueError):
    pass


def number(raw: bytes) -> int:
    return int.from_bytes(raw, "big")


class Decoder:
    """Template/session state is scoped by exporter transport port and domain."""
    def __init__(self, sequence_mode="standard"):
        if sequence_mode not in ("standard", "softflowd"):
            raise ValueError("Unknown sequence mode")
        self.sequence_mode = sequence_mode
        self.sequence_backtracks = Counter()
        self.templates = {}
        self._template_misses = OrderedDict()
        self.sequences = {}
        self.uptimes = {}
        self.stats = Counter()

    def decode(self, data: bytes, peer: tuple, now: float | None = None) -> list[dict]:
        now = time.time() if now is None else now
        if len(data) < 2:
            raise DecodeError("Truncated datagram")
        version = number(data[:2])
        if version == 5:
            if len(data) < 24:
                raise DecodeError("Truncated v5 header")
            _, count, uptime, seconds, nanos, seq, engine_type, engine_id, sampling = struct.unpack("!HHIIIIBBH", data[:24])
            if count > 30 or len(data) != 24 + count * 48:
                raise DecodeError("Invalid v5 record count/length")
            domain = engine_type * 256 + engine_id
            key = (peer, version, domain)
            self._reboot(key, uptime)
            records = []
            for offset in range(24, len(data), 48):
                r = struct.unpack("!IIIHHIIIIHHBBBBHHBBH", data[offset:offset + 48])
                records.append(self._record({8: r[0].to_bytes(4, "big"), 12: r[1].to_bytes(4, "big"), 15: r[2].to_bytes(4, "big"),
                    10: r[3], 14: r[4], 2: r[5], 1: r[6], 22: r[7], 21: r[8], 7: r[9], 11: r[10], 6: r[12],
                    4: r[13], 5: r[14], 16: r[15], 17: r[16], 9: r[17], 13: r[18]}, version, domain, now,
                    sampling=(sampling & 0x3FFF) or 1, export_time=seconds + nanos / 1e9))
            self._sequence(key, seq, count)
            return records
        if version not in (9, 10):
            raise DecodeError(f"Unsupported export version {version}")
        header = 20 if version == 9 else 16
        if len(data) < header:
            raise DecodeError("Truncated export header")
        if version == 9:
            _, _, uptime, seconds, seq, domain = struct.unpack("!HHIIII", data[:20])
        else:
            _, length, seconds, seq, domain = struct.unpack("!HHIII", data[:16])
            if length != len(data):
                raise DecodeError("IPFIX message length mismatch")
        key = (peer, version, domain)
        # Stage updates so a bad set later in this datagram cannot replace a
        # working template, or invalidate a session by changing its uptime.
        restart = version == 9 and self._restarted(key, uptime)
        templates = {k: v for k, v in self.templates.items()
                     if now - v[2] < 1800 and not (restart and k[0] == key)}
        template_set = 0 if version == 9 else 2
        options_set = 1 if version == 9 else 3
        records, total_records, flow_records, misses = [], 0, 0, []
        offset = header
        while offset < len(data):
            if len(data) - offset < 4:
                raise DecodeError("Truncated set header")
            set_id, length = struct.unpack_from("!HH", data, offset)
            if length < 4 or offset + length > len(data):
                raise DecodeError("Invalid set length")
            payload = data[offset + 4:offset + length]
            offset += length
            if set_id in (template_set, options_set):
                self._templates(payload, key, version, set_id == options_set, now, templates)
            elif set_id >= 256:
                template = templates.get((key, set_id))
                if not template:
                    startup = not any(k[0] == key for k in templates)
                    misses.append((set_id, startup))
                    continue
                fields, options, _ = template
                cursor = 0
                minimum = sum(1 if length == 65535 else length for _, length, _ in fields)
                while len(payload) - cursor >= minimum:
                    values, reverse = {}, {}
                    for field, size, enterprise in fields:
                        if size == 65535:
                            if cursor >= len(payload):
                                raise DecodeError("Truncated variable-length field")
                            size = payload[cursor]
                            cursor += 1
                            if size == 255:
                                if cursor + 2 > len(payload):
                                    raise DecodeError("Truncated variable-length prefix")
                                size = number(payload[cursor:cursor + 2])
                                cursor += 2
                        if cursor + size > len(payload):
                            raise DecodeError("Truncated data record")
                        value = payload[cursor:cursor + size]
                        cursor += size
                        if options or enterprise not in (0,REVERSE_PEN):
                            continue
                        target = reverse if enterprise else values
                        if field in ADDRESS_FIELDS:
                            if size != ADDRESS_FIELDS[field]:
                                raise DecodeError("Invalid address length")
                            target[field] = value
                        elif field in SCALAR_FIELDS:
                            if not 1 <= size <= 8:
                                raise DecodeError("Invalid numeric field length")
                            decoded = number(value)
                            if decoded > 0x7FFFFFFFFFFFFFFF and field not in (154,155,156,157):
                                raise DecodeError("Numeric field exceeds storage range")
                            target[field] = decoded
                    total_records += 1
                    if not options:
                        flow_records += 1
                        record = self._record(values, version, domain, now, export_time=seconds)
                        if record["src"] != "—" and record["dst"] != "—":
                            record["templateId"] = set_id
                            if reverse:
                                records.extend(self._biflow(values, reverse, record, version, domain, now, seconds))
                            else:
                                records.append(record)
                        else:
                            self.stats["non_flow_records"] += 1
                    else:
                        self.stats["options_records"] += 1
                if len(payload) - cursor > 3 or any(payload[cursor:]):
                    raise DecodeError("Invalid data set padding")
        if version == 9:
            self._reboot(key, uptime)
        self.templates = templates
        self._track_template_misses(key, misses, now)
        increment = 1 if version == 9 else flow_records if self.sequence_mode == "softflowd" else total_records
        self._sequence(key, seq, increment, bool(misses) and version == 10)
        return records

    def _track_template_misses(self, key, misses, now):
        # Commit only after validation. Recover only the exact session/template
        # that arrived, without erasing the historical counts in Diagnostics.
        pending = self._template_misses
        for scope in pending.keys() & self.templates.keys():
            del pending[scope]
        for template_id, startup in misses:
            self.stats["unknown_template_sets"] += 1
            self.stats["unknown_template_startup" if startup else "unknown_template_active"] += 1
            scope = (key, template_id)
            if scope in self.templates:
                continue  # The template arrived later in this same message.
            # Three is the alert threshold. Bound both history and scope count.
            events = pending.pop(scope, None)
            if events is None:
                events = deque(maxlen=3)
            events.append((now, startup))
            pending[scope] = events
            if len(pending) > 2048:
                pending.popitem(last=False)

    def missing_template_alert(self, now, started):
        counts = Counter()
        for scope, events in list(self._template_misses.items()):
            if events[-1][0] < now - 300:
                del self._template_misses[scope]
                continue
            session, _ = scope
            for when, startup in events:
                if when >= now - 300 and (not startup or now - started > 60):
                    counts[session] += 1
        return any(count >= 3 for count in counts.values())

    def _biflow(self, values, reverse, forward, version, domain, now, export_time):
        """Normalize a wire Biflow into paired directions without duplicating counters.

        Only endpoint keys and the protocol are shared. Routing metadata and
        TCP/ToS counters are direction-specific and must not be copied from
        forward to reverse. A shared observation interface is retained when
        ingress and egress are identical, as in softflowd.
        """
        pair = uuid.uuid4().hex
        forward.update(biflowLeg="forward", flowRecordId=pair)
        reversed_values = {4: values.get(4, 0)}
        for source, destination in ((8, 12), (27, 28), (7, 11)):
            if source in values:
                reversed_values[destination] = values[source]
            if destination in values:
                reversed_values[source] = values[destination]
        if values.get(10) == values.get(14) and 10 in values:
            reversed_values[10] = reversed_values[14] = values[10]
        reversed_values.update(reverse)
        backward = self._record(reversed_values, version, domain, now, export_time=export_time)
        backward.update(biflowLeg="reverse", flowRecordId=pair, templateId=forward["templateId"])
        # softflowd supplies one conversation lifetime unless reverse timestamps
        # are explicitly present. Preserve it without presenting it as leg timing.
        if backward["duration"] is None and forward["duration"] is not None:
            backward["duration"] = forward["duration"]
            forward["durationScope"] = backward["durationScope"] = "shared conversation"
        return [forward, backward]

    def _templates(self, payload, key, version, options, now, templates):
        cursor = 0
        while cursor + 4 <= len(payload):
            template_id, count = struct.unpack_from("!HH", payload, cursor)
            cursor += 4
            if count == 0:
                # Template withdrawal is not permitted over UDP (RFC 7011 §8.4).
                raise DecodeError("Zero-field UDP template")
            if template_id < 256:
                raise DecodeError("Invalid template ID")
            if options:
                if cursor + 2 > len(payload):
                    raise DecodeError("Truncated options template")
                extra = number(payload[cursor:cursor + 2])
                cursor += 2
                if version == 9:
                    if count % 4 or extra % 4:
                        raise DecodeError("Invalid v9 options field lengths")
                    count = (count + extra) // 4
                elif extra > count:
                    raise DecodeError("Invalid scope count")
            if not 0 < count <= 256:
                raise DecodeError("Template has too many fields")
            fields = []
            for _ in range(count):
                if cursor + 4 > len(payload):
                    raise DecodeError("Truncated template field")
                field, size = struct.unpack_from("!HH", payload, cursor)
                cursor += 4
                enterprise = 0
                if version == 10 and field & 0x8000:
                    field &= 0x7FFF
                    if cursor + 4 > len(payload):
                        raise DecodeError("Truncated enterprise number")
                    enterprise = number(payload[cursor:cursor + 4]) or -1
                    cursor += 4
                if size == 0 or (version == 9 and size == 65535):
                    raise DecodeError("Invalid field length")
                # A template may arrive by itself. Reject impossible fixed
                # widths before they can displace a usable cached template.
                if not options and enterprise in (0, REVERSE_PEN) and size != 65535:
                    if field in ADDRESS_FIELDS and size != ADDRESS_FIELDS[field]:
                        raise DecodeError("Invalid address length")
                    if field in SCALAR_FIELDS and size > 8:
                        raise DecodeError("Invalid numeric field length")
                fields.append((field, size, enterprise))
            if len(templates) >= 2048 and (key, template_id) not in templates:
                raise DecodeError("Template cache capacity exceeded")
            templates[(key, template_id)] = (fields, options, now)
        if len(payload) - cursor > 3 or any(payload[cursor:]):
            raise DecodeError("Invalid template padding")

    def _restarted(self, key, uptime):
        previous = self.uptimes.get(key)
        return previous is not None and 0 < previous - uptime < 0x80000000

    def _reboot(self, key, uptime):
        if self._restarted(key, uptime):
            self.sequences.pop(key, None)
            self.sequence_backtracks.pop(key, None)
            self.stats["exporter_restarts_or_reordering"] += 1
        self.uptimes[key] = uptime

    def _sequence(self, key, seq, increment, uncertain=False):
        previous = self.sequences.get(key)
        label = "sequence_missing_packets" if key[1] == 9 else "sequence_missing_records"
        # Legacy softflowd IPFIX reports the counter AFTER the current data
        # records and excludes options data. Standards mode counts prior records.
        end_counter = key[1] == 10 and self.sequence_mode == "softflowd"
        observed = (seq - increment) & 0xFFFFFFFF if end_counter else seq
        if uncertain:
            self.sequences.pop(key, None)
            self.sequence_backtracks.pop(key, None)
            self.stats["sequence_uncertain_messages"] += 1
            return
        if previous is not None:
            delta = (observed - previous) & 0xFFFFFFFF
            if delta >= 0x80000000:
                self.stats["sequence_resets_or_reordering"] += 1
                self.sequence_backtracks[key] += 1
                # Rebase after three backwards messages; never turn a restart
                # into billions of lost records. One reordered packet is ignored.
                if self.sequence_backtracks[key] < 3:
                    return
                self.stats["sequence_resynchronizations"] += 1
            elif delta:
                self.stats[label] += delta
        self.sequence_backtracks[key] = 0
        self.sequences[key] = seq if end_counter else (seq + increment) & 0xFFFFFFFF
        if len(self.sequences) > 2048:
            self.sequences = {key: self.sequences[key]}
            self.sequence_backtracks.clear()
            self.uptimes = {key: self.uptimes[key]} if key in self.uptimes else {}

    @staticmethod
    def _record(v, version, domain, now, sampling=None, export_time=None):
        def address(*fields):
            for field in fields:
                if field in v:
                    try:
                        return str(ipaddress.ip_address(v[field]))
                    except ValueError:
                        raise DecodeError("Invalid address length")
            return "—"
        src, dst = address(8, 27), address(12, 28)
        duration = None
        if 152 in v and 153 in v:
            duration = max(0, v[153] - v[152]) / 1000
        elif 150 in v and 151 in v:
            duration = max(0, v[151] - v[150])
        elif 154 in v and 155 in v:
            duration = max(0, v[155] - v[154]) / (1 << 32)
        elif 156 in v and 157 in v:
            duration = max(0, v[157] - v[156]) / (1 << 32)
        elif 21 in v and 22 in v:
            duration = ((v[21] - v[22]) & 0xFFFFFFFF) / 1000
        proto, sport, dport = v.get(4, 0), v.get(7, 0), v.get(11, 0)
        service = SERVICES.get(dport) or SERVICES.get(sport) or PROTOCOLS.get(proto, f"IP {proto}")
        return dict(src=src, dst=dst, srcPort=sport, dstPort=dport, protocol=PROTOCOLS.get(proto, f"IP {proto}"), protocolNumber=proto,
            bytes=v.get(1, v.get(85, 0)), packets=v.get(2, v.get(86, 0)), flags=v.get(6, 0), tos=v.get(5, 0), dscp=v.get(195, v.get(5, 0) >> 2),
            input=v.get(10, 0), output=v.get(14, 0), srcAs=v.get(16, 0), dstAs=v.get(17, 0), srcMask=v.get(9, v.get(29)), dstMask=v.get(13, v.get(30)),
            nextHop=address(15, 62), duration=duration, version=version, domain=domain, received=now, exportTime=export_time,
            sampling=sampling, application=service, direction="Unclassified")


class Collector:
    def __init__(self, exporter, db_path, internal_networks, name="edge-router-01", port=2055,
                 retention=24, enricher=None, sequence_mode="standard", max_records=250000, silence_seconds=120,
                 udp_host="0.0.0.0"):
        self.exporter, self.name, self.port = exporter, name, port
        self.udp_host = udp_host
        self.retention, self.max_records, self.silence_seconds = retention, max_records, silence_seconds
        self.networks = [ipaddress.ip_network(n.strip()) for n in internal_networks.split(",")]
        self.enricher = enricher
        self.decoder, self.lock = Decoder(sequence_mode), threading.RLock()
        self.write_lock = threading.Lock()
        self.stats, self.events = Counter(), deque(maxlen=400)
        self.last_seen = self.last_error = self.storage_error = None
        self.started, self.last_cleanup = time.time(), 0
        self.versions = set()
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        initialize(self.db)
        self.store = FlowStore(db_path)
        self.snapshot_cache = {}
        self.cache_lock = threading.Lock()

    def ingest(self, data, peer):
        self.ingest_batch([(data, peer)])

    def ingest_batch(self, datagrams):
        records, now = [], time.time()
        with self.lock:
            before = self.stats + self.decoder.stats
            for datagram in datagrams:
                data,peer=datagram[:2]
                received=datagram[2] if len(datagram)>2 else now
                if peer[0] != self.exporter:
                    self.stats["rejected_exporter_datagrams"] += 1
                    continue
                self.stats["datagrams"] += 1
                self.stats["datagram_bytes"] += len(data)
                try:
                    decoded = self.decoder.decode(data, peer, now=received)
                    for r in decoded:
                        src = any(ipaddress.ip_address(r["src"]) in n for n in self.networks)
                        dst = any(ipaddress.ip_address(r["dst"]) in n for n in self.networks)
                        r["direction"] = "Internal" if src and dst else "Egress" if src else "Ingress" if dst else "Transit"
                        if r["bytes"] > 0x7FFFFFFFFFFFFFFF or r["packets"] > 0x7FFFFFFFFFFFFFFF:
                            raise DecodeError("Counter exceeds storage range")
                    records.extend(decoded)
                    self.versions.add(number(data[:2]))
                    self.last_seen = received
                    self.stats["queue_latency_ms"]=max(0,round((now-received)*1000))
                except (ValueError, OverflowError, struct.error) as exc:
                    self.stats["malformed_datagrams"] += 1
                    self.last_error = str(exc)
            self.record_event(now, (self.stats + self.decoder.stats) - before)
        try:
            with self.write_lock:
                ids=reserve_flow_ids(self.db,len(records))
                self.db.executemany("INSERT INTO flows (id,received,bytes,packets,protocol,src,dst,data,src_port,dst_port,flags,direction,application,flow_key,src_as,dst_as) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    [(ident,r["received"],r["bytes"],r["packets"],r["protocol"],r["src"],r["dst"],json.dumps(r),*metadata(r)) for ident,r in zip(ids,records)])
                buckets = {}
                for r in records:
                    key=(int(r['received']//300)*300,r['direction'],r['protocol'])
                    b=buckets.setdefault(key,[0,0,0]);b[0]+=r['bytes'];b[1]+=r['packets'];b[2]+=1
                # SQLite promotes a large running total to REAL automatically,
                # but the Python driver cannot bind an already-overflowed int.
                def rollup_counter(n):
                    return n if n < (1 << 63) else float(n)
                self.db.executemany("INSERT INTO rollups VALUES (?,?,?,?,?,?) ON CONFLICT(bucket,direction,protocol) DO UPDATE SET bytes=bytes+excluded.bytes,packets=packets+excluded.packets,flows=flows+excluded.flows",
                    [(*key,rollup_counter(volume),rollup_counter(packets),flows)
                     for key,(volume,packets,flows) in buckets.items()])
                if now-self.last_cleanup>60:
                    self.db.execute("DELETE FROM flows WHERE received < ?",(now-self.retention*3600,))
                    self.db.execute("DELETE FROM flows WHERE id < (SELECT id FROM flows ORDER BY id DESC LIMIT 1 OFFSET ?)",(self.max_records-1,))
                    self.db.execute("DELETE FROM rollups WHERE bucket < ?",(now-30*86400,))
                    self.last_cleanup=now
                self.db.commit()
            with self.lock:
                self.stats['records']+=len(records)
                biflows={r['flowRecordId'] for r in records if r.get('biflowLeg')}
                self.stats['biflow_records']+=len(biflows)
                self.stats['wire_flow_records']+=len(records)-len(biflows)
                self.stats['reverse_directions']+=sum(r.get('biflowLeg')=='reverse' for r in records)
                self.storage_error=None
        except (sqlite3.Error,OverflowError) as exc:
            with self.write_lock: self.db.rollback()
            with self.lock:
                self.stats['storage_errors']+=1
                self.stats['storage_dropped_records']+=len(records)
                self.storage_error=str(exc)
                self.record_event(now,Counter(storage_errors=1,storage_dropped_records=len(records)))
        with self.cache_lock: self.snapshot_cache.clear()

    def record_event(self, now, counts):
        second=int(now)
        if self.events and self.events[-1][0]==second:
            self.events[-1][1].update(counts)
        else:
            self.events.append((second,Counter(counts)))

    def intelligence(self):
        return self.enricher.cached_entries() if self.enricher else {}

    def health(self):
        now=time.time()
        with self.lock:
            stats=dict(self.stats+self.decoder.stats)
            recent=Counter()
            for when,counts in self.events:
                if when>=now-300: recent.update(counts)
            templates=[dict(id=k[1],version=k[0][1],domain=k[0][2],fields=len(v[0]),reverseFields=sum(f[2]==REVERSE_PEN for f in v[0]),options=v[1],age=round(now-v[2])) for k,v in self.decoder.templates.items() if now-v[2]<1800]
            alerts=[]
            if now-(self.last_seen or self.started)>self.silence_seconds:
                alerts.append(dict(id='exporter-silent',severity='warning',message=f'No valid exporter packets for {int(now-(self.last_seen or self.started))} seconds.'))
            if self.decoder.missing_template_alert(now, self.started):
                alerts.append(dict(id='missing-templates',severity='warning',message='Repeated data sets without templates in the last five minutes. Check periodic template refresh.'))
            if self.storage_error or recent['storage_errors']:
                alerts.append(dict(id='storage',severity='error',message='Storage writes have failed. Check disk space and collector logs.'))
            if recent['queue_dropped_datagrams']:
                alerts.append(dict(id='queue-overflow',severity='error',message='The ingestion queue overflowed; exports were dropped.'))
            if recent['malformed_datagrams']:
                alerts.append(dict(id='decode',severity='warning',message='Malformed exporter datagrams received in the last five minutes.'))
            return dict(name=self.name,ip=self.exporter,udpHost=self.udp_host,port=self.port,lastSeen=self.last_seen,versions=sorted(self.versions),
                status='degraded' if alerts else 'healthy' if self.last_seen else 'idle',uptime=now-self.started,stats=stats,recent=dict(recent),recentSeconds=300,
                templates=templates,lastError=self.last_error,storageError=self.storage_error,retentionHours=self.retention,maxRecords=self.max_records,
                networks=[str(n) for n in self.networks],sequenceMode=self.decoder.sequence_mode,alerts=alerts,summaryRetentionDays=30)

    def diagram_context(self, result):
        """Supply the sidebar and Transit hint for the diagram's exact receipt window."""
        recent=self.store.recent_endpoints(result['start'],result['end'])
        if self.enricher:
            # Keep asynchronous lookups active even if Overview is never opened.
            addresses=[ip for row in recent for ip in (row['src'],row['dst'])]
            for group in result.get('rows',[]):
                addresses.extend(star['ip'] for star in group['stars'] if 'ip' in star)
            for path in result.get('paths',[]):
                if path['device']:
                    addresses.append(path['device'])
                if path['network'] and not path['network'].startswith('AS'):
                    addresses.append(path['network'])
            self.enricher.snapshot(addresses)
        health=self.health()
        return dict(exporter=dict(status=health['status'],port=health['port']),
                    hasTransit=any(row['direction']=='Transit' for row in recent))

    def snapshot(self, minutes=60, params=None):
        params=dict(params or {})
        params.setdefault('minutes',minutes)
        result=self.store.overview(params,self.intelligence())
        result['exporter']=self.health()
        if self.enricher:
            addresses=[ip for r in result['flows'] for ip in (r['src'],r['dst'])]
            addresses.extend(device['ip'] for device in result['topDevices'])
            addresses.extend(t['name'] for t in result['talkers']+result['destinations'])
            result['enrichment']=self.enricher.snapshot(addresses)
            result['enrichmentStatus']=self.enricher.status()
        else: result['enrichment']={}
        return result


def summarize(records, minutes, now, exporter):
    bins = 48
    width = minutes * 60 / bins
    series = [dict(time=(now-minutes*60+i*width)*1000, ingress=0, egress=0, internal=0, flows=0) for i in range(bins)]
    protocols, apps, sources, interfaces = {}, {}, {}, {}
    total_bytes = total_packets = 0
    wire_records = set()
    for r in records:
        wire_records.add(r.get("flowRecordId") or ("legacy", r["id"]))
        total_bytes += r["bytes"]
        total_packets += r["packets"]
        bucket = min(bins-1, max(0, int((r["received"]-(now-minutes*60))/width)))
        direction = r["direction"].lower()
        series[bucket][direction if direction in ("ingress", "egress") else "internal"] += r["bytes"]*8/width
        series[bucket]["flows"] += 1
        for mapping, key in ((protocols, r["protocol"]), (apps, r["application"]), (sources, r["src"])):
            item = mapping.setdefault(key, dict(name=key, bytes=0, packets=0, flows=0))
            item["bytes"] += r["bytes"]
            item["packets"] += r["packets"]
            item["flows"] += 1
        for key, direction in ((r["input"], "ingress"), (r["output"], "egress")):
            item = interfaces.setdefault(key, dict(id=key, name=f"ifIndex {key}", ingress=0, egress=0, observedBps=0, flows=0))
            item[direction] += r["bytes"]*8/(minutes*60)
            if direction == "ingress" or r["input"] != r["output"]:
                item["observedBps"] += r["bytes"]*8/(minutes*60)
                item["flows"] += 1
    sort = lambda mapping: sorted(mapping.values(), key=lambda r:r["bytes"], reverse=True)
    return dict(mode="live", now=now*1000, minutes=minutes, exporter=exporter, series=series,
        totals=dict(bytes=total_bytes, packets=total_packets, flows=len(records), exportRecords=len(wire_records), sources=len(sources), bps=total_bytes*8/(minutes*60), pps=total_packets/(minutes*60)),
        protocols=sort(protocols), applications=sort(apps), talkers=sort(sources)[:25], interfaces=list(interfaces.values()),
        flows=records[:2000], flowLimit=2000, flowTruncated=len(records)>2000,
        measurement="Raw counters, grouped by collector receipt time. Application labels are inferred from ports.")


def run():
    from operations import run_collector
    run_collector(Collector, ROOT)


if __name__ == "__main__":
    run()
