"""SQLite storage and bounded, parameterized investigation queries."""
from __future__ import annotations
from calendar import monthrange
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import csv
import io
import ipaddress
import hashlib
import secrets
import json
import sqlite3
import time
from pathlib import Path

UNKNOWN_ORIGIN = 'Unknown / local'
DETAIL_MONTHS = 6
HISTORY_MONTHS = 12


def history_floor(now, months, step):
    """Oldest retained bucket start, using UTC calendar months and whole buckets."""
    current = datetime.fromtimestamp(now, timezone.utc)
    year, month = divmod(current.year * 12 + current.month - 1 - months, 12)
    month += 1
    last_day = monthrange(year, month)[1]
    if current.day > last_day:
        # Hold the cutoff at the month boundary through any surplus days.
        last = datetime(year, month, last_day, tzinfo=timezone.utc)
        return int(last.timestamp()) + 86400
    cutoff = current.replace(year=year, month=month).timestamp()
    return int(cutoff // step + 1) * step


def write_summaries(db, buckets):
    """Materialize both resolutions in the raw batch's transaction, including late receipts."""
    # SQLite promotes an overflowing addition to REAL. Convert an already
    # oversized input before binding it through the Python SQLite driver.
    def counter(n):
        return n if n < 1 << 63 else float(n)

    rows = [(*key, counter(volume), counter(packets), flows)
            for key, (volume, packets, flows) in buckets.items()]
    for table, step in (('rollups', 300), ('hourly_rollups', 3600)):
        db.executemany(f"""
            INSERT INTO {table} VALUES ((? / {step}) * {step},?,?,?,?,?)
            ON CONFLICT(bucket,direction,protocol) DO UPDATE SET
                bytes=bytes+excluded.bytes, packets=packets+excluded.packets,
                flows=flows+excluded.flows
        """, rows)


def prune_summaries(db, now):
    db.execute('DELETE FROM rollups WHERE bucket < ?', (history_floor(now, DETAIL_MONTHS, 300),))
    db.execute('DELETE FROM hourly_rollups WHERE bucket < ?', (history_floor(now, HISTORY_MONTHS, 3600),))


COLUMNS = {'src_port':'INTEGER', 'dst_port':'INTEGER', 'flags':'INTEGER', 'direction':'TEXT',
           'application':'TEXT', 'flow_key':'TEXT', 'src_as':'INTEGER', 'dst_as':'INTEGER'}
FIELDS = ['id','src','srcPort','dst','dstPort','protocol','application','bytes','packets','duration',
          'flags','dscp','input','output','srcAs','dstAs','direction','version','domain','received',
          'sampling','flowRecordId','biflowLeg','durationScope','srcHostname','dstHostname',
          'srcOriginAsns','dstOriginAsns','srcOriginNames','dstOriginNames','srcBgpPrefix','dstBgpPrefix',
          'srcDnsStatus','dstDnsStatus','srcBgpStatus','dstBgpStatus']

def sql_integer(value):
    """Reject out-of-range client parameters before binding them to SQLite."""
    n=int(value)
    if not -(1<<63) <= n < (1<<63):
        raise ValueError('Integer outside the supported range')
    return n

def origin_group(entry):
    """One canonical label per origin set, regardless of provider order."""
    origins=sorted(entry.get('asns',[]),key=lambda a:a['asn'])
    name=' / '.join(f"AS{a['asn']}" for a in origins)
    holder=' / '.join(dict.fromkeys(a['holder'] for a in origins if a.get('holder')))
    return name,holder

def metadata(r):
    return (r.get('srcPort',0),r.get('dstPort',0),r.get('flags',0),r.get('direction','Unclassified'),
            r.get('application','Other'),r.get('flowRecordId'),r.get('srcAs',0),r.get('dstAs',0))

def reserve_flow_ids(db, count):
    """Reserve IDs in the same write transaction as the records and retention cleanup."""
    # UPDATE takes the writer lock before we read the counter. Include any rows
    # added by an older writer, even on an empty batch that can expire all rows.
    updated=db.execute("""
        UPDATE storage_meta
        SET value=MAX(CAST(value AS INTEGER),COALESCE((SELECT MAX(id) FROM flows),0))+?
        WHERE key='last_flow_id' AND value=CAST(CAST(value AS INTEGER) AS TEXT)
    """,(count,))
    if updated.rowcount!=1:
        raise sqlite3.IntegrityError('Missing or invalid flow ID counter')
    last=db.execute("SELECT CAST(value AS INTEGER) FROM storage_meta WHERE key='last_flow_id'").fetchone()[0]
    if last >= 1 << 53:
        raise sqlite3.DataError('Flow ID exceeds the browser safe integer range')
    return range(last-count+1,last+1)

# TOTAL keeps aggregate bytes and packets available when a sum exceeds
# SQLite's signed integer range. Raw flows and their CSV keep exact counters.
def initialize(db):
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA busy_timeout=5000')
    existing={r[1] for r in db.execute('PRAGMA table_info(flows)')}
    db.execute('CREATE TABLE IF NOT EXISTS flows (id INTEGER PRIMARY KEY, received REAL, bytes INTEGER, packets INTEGER, protocol TEXT, src TEXT, dst TEXT, data TEXT)')
    for name,kind in COLUMNS.items():
        if name not in existing:
            db.execute(f'ALTER TABLE flows ADD COLUMN {name} {kind}')
    # Bounded migration preserves original records and IDs. Old collectors must be stopped first.
    while True:
        rows=db.execute('SELECT id,data FROM flows WHERE direction IS NULL LIMIT 2000').fetchall()
        if not rows: break
        db.executemany('UPDATE flows SET src_port=?,dst_port=?,flags=?,direction=?,application=?,flow_key=?,src_as=?,dst_as=? WHERE id=?',
                       [(*metadata(json.loads(raw)),ident) for ident,raw in rows])
        db.commit()
    for name,columns in [('received','received,id'),('src','src,received'),('dst','dst,received'),
                         ('flow_key','flow_key'),('protocol','protocol,received'),('ports','dst_port,received')]:
        db.execute(f'CREATE INDEX IF NOT EXISTS flows_{name} ON flows({columns})')
    db.execute('CREATE TABLE IF NOT EXISTS rollups (bucket INTEGER, direction TEXT, protocol TEXT, bytes INTEGER, packets INTEGER, flows INTEGER, PRIMARY KEY(bucket,direction,protocol))')
    db.execute('CREATE TABLE IF NOT EXISTS storage_meta (key TEXT PRIMARY KEY, value TEXT)')
    # Legacy databases have no record of already expired IDs. Start new IDs
    # above the practical legacy range without renumbering rows or rebuilding
    # the table. Fresh databases still start at 1. Restarts keep the counter.
    db.execute("INSERT OR IGNORE INTO storage_meta VALUES ('last_flow_id',?)",(1 << 48 if existing else 0,))
    reserve_flow_ids(db,0)
    if not db.execute("SELECT 1 FROM storage_meta WHERE key='rollups_initialized'").fetchone():
        db.execute("INSERT OR REPLACE INTO rollups SELECT CAST(received/300 AS INTEGER)*300,direction,protocol,TOTAL(bytes),TOTAL(packets),COUNT(*) FROM flows GROUP BY 1,2,3")
        db.execute("INSERT INTO storage_meta VALUES ('rollups_initialized','1')")
    # Upgrade using the retained summaries, which can outlive all source flows.
    # The new table and its backfill commit together. Never replay it on restart.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hourly_rollups'").fetchone():
        db.execute("""CREATE TABLE hourly_rollups (
            bucket INTEGER, direction TEXT, protocol TEXT, bytes INTEGER, packets INTEGER, flows INTEGER,
            PRIMARY KEY(bucket,direction,protocol)) WITHOUT ROWID""")
        db.execute("""INSERT INTO hourly_rollups
            SELECT (bucket/3600)*3600,direction,protocol,TOTAL(bytes),TOTAL(packets),SUM(flows)
            FROM rollups GROUP BY 1,2,3""")
    prune_summaries(db, time.time())
    db.commit()

class FlowStore:
    def __init__(self,path):
        self.path=str(path)
        self._star_key=secrets.token_bytes(16)

    @contextmanager
    def connect(self):
        db=sqlite3.connect(f'{Path(self.path).resolve().as_uri()}?mode=ro',uri=True,timeout=5)
        db.row_factory=sqlite3.Row
        db.execute('PRAGMA query_only=ON')
        try:
            yield db
        finally:
            db.close()

    @staticmethod
    def window(params):
        now=time.time()
        minutes=float(params.get('minutes',60))
        if not 1 <= minutes <= 43200: raise ValueError('Time range must be 1 minute to 30 days')
        end=float(params['end']) if params.get('end') not in (None,'') else now
        start=float(params['start']) if params.get('start') not in (None,'') else end-minutes*60
        if not (0 <= start < end <= now+60) or end-start > 31*86400:
            raise ValueError('Invalid time window (maximum 31 days)')
        return start,end

    def selection(self,db,params,intel=None):
        start,end=self.window(params)
        clauses=['received>=?','received<?']; values=[start,end]
        for field in ('protocol','direction','application'):
            value=params.get(field)
            if value and value!='all': clauses.append(f'{field}=?'); values.append(value)
        if params.get('maxId') not in (None,''):
            clauses.append('id<=?'); values.append(sql_integer(params['maxId']))
        if params.get('endpoint'):
            ip=str(ipaddress.ip_address(params['endpoint']))
            clauses.append('(src=? OR dst=?)'); values.extend([ip,ip])
        if params.get('port') not in (None,''):
            port=int(params['port'])
            if not 0 <= port <= 65535: raise ValueError('Port must be 0–65535')
            clauses.append('(src_port=? OR dst_port=?)'); values.extend([port,port])
        if params.get('flags'):
            masks={'FIN':1,'SYN':2,'RST':4,'PSH':8,'ACK':16,'URG':32,'ECE':64,'CWR':128}
            try: mask=sum(set(masks[x.strip().upper()] for x in params['flags'].split(',')))
            except KeyError: raise ValueError('Unknown TCP flag')
            clauses.append("(protocol='TCP' AND (flags & ?)=?)"); values.extend([mask,mask])
        cidr=params.get('cidr')
        q=str(params.get('q','')).strip().lower()[:300]
        if not cidr and '/' in q:
            try: ipaddress.ip_network(q,strict=False); cidr,q=q,''
            except ValueError: pass
        if cidr:
            net=ipaddress.ip_network(cidr,strict=False)
            def inside(ip):
                try: return ipaddress.ip_address(ip) in net
                except ValueError: return False
            db.create_function('in_network',1,inside,deterministic=True)
            clauses.append('(in_network(src) OR in_network(dst))')
        intel=intel or {}
        if params.get('asn'):
            asn=int(str(params['asn']).upper().removeprefix('AS'))
            if not 1<=asn<=0xffffffff: raise ValueError('Invalid origin ASN')
            origin_ips={ip for ip,e in intel.items() if any(a['asn']==asn for a in e.get('asns',[]))}
            db.create_function('origin_matches',1,origin_ips.__contains__,deterministic=True)
            clauses.append('(origin_matches(src) OR origin_matches(dst))')
        destination=params.get('destinationOrigin')
        if destination==UNKNOWN_ORIGIN:
            # The ranking includes destinations absent from the cache as well
            # as cached addresses with no origin. Exclude only known origins.
            known_ips={ip for ip,e in intel.items() if e.get('asns')}
            db.create_function('destination_known',1,known_ips.__contains__,deterministic=True)
            clauses.append('NOT destination_known(dst)')
        elif destination:
            # The destination chart groups multi-origin prefixes as a single row.
            destination_ips={ip for ip,e in intel.items() if origin_group(e)[0]==destination}
            db.create_function('destination_matches',1,destination_ips.__contains__,deterministic=True)
            clauses.append('destination_matches(dst)')
        if q:
            matched={ip for ip,e in intel.items() if q in ' '.join([e.get('hostname') or '',e.get('prefix') or '',
                    *[f"AS{a['asn']} {a.get('holder') or ''}" for a in e.get('asns',[])]]).lower()}
            db.create_function('name_matches',1,matched.__contains__,deterministic=True)
            clauses.append("(instr(lower(src||' '||dst||' '||src_port||' '||dst_port||' '||protocol||' '||application||' AS'||src_as||' AS'||dst_as),?)>0 OR name_matches(src) OR name_matches(dst))")
            values.append(q)
        return ' AND '.join(clauses),values,start,end

    def query(self,params,intel=None):
        limit=min(200,max(1,int(params.get('limit',50))))
        offset=max(0,sql_integer(params.get('offset',0)))
        sort={'bytes':'bytes','packets':'packets','received':'received'}.get(params.get('sort','received'),'received')
        order='ASC' if params.get('order')=='asc' else 'DESC'
        with self.connect() as db:
            db.execute('BEGIN')
            where,values,start,end=self.selection(db,params,intel)
            totals=db.execute(f'SELECT COUNT(*) count,TOTAL(bytes) bytes,TOTAL(packets) packets,MAX(id) maxid FROM flows WHERE {where}',values).fetchone()
            rows=db.execute(f'SELECT id,data,received FROM flows WHERE {where} ORDER BY {sort} {order},id {order} LIMIT ? OFFSET ?',[*values,limit,offset]).fetchall()
            return dict(flows=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in rows],total=totals['count'],
                        bytes=totals['bytes'],packets=totals['packets'],maxId=totals['maxid'],offset=offset,limit=limit,start=start,end=end,
                        destinationOrigin=params.get('destinationOrigin'))

    def csv(self,params,intel=None):
        intel=intel or {}
        with self.connect() as db:
            db.execute('BEGIN')
            where,values,_,_=self.selection(db,params,intel)
            cursor=db.execute(f'SELECT id,data,received FROM flows WHERE {where} ORDER BY received DESC,id DESC',values)
            buffer=io.StringIO(); writer=csv.writer(buffer)
            writer.writerow(FIELDS); yield buffer.getvalue().encode(); buffer.seek(0);buffer.truncate(0)
            while rows:=cursor.fetchmany(500):
                for row in rows:
                    r=dict(json.loads(row['data']),id=row['id'],received=row['received'])
                    for side in ('src','dst'):
                        e=intel.get(r[side],{})
                        r.update({side+'Hostname':e.get('hostname'),side+'OriginAsns':';'.join('AS'+str(a['asn']) for a in e.get('asns',[])),
                            side+'OriginNames':';'.join(a.get('holder') or '' for a in e.get('asns',[])),side+'BgpPrefix':e.get('prefix'),
                            side+'DnsStatus':e.get('dnsStatus'),side+'BgpStatus':e.get('bgpStatus')})
                    def cell(v):
                        s=str(v) if v is not None else ''
                        return "'"+s if s.lstrip().startswith(('=','+','-','@')) else s
                    writer.writerow([cell(r.get(f)) for f in FIELDS])
                yield buffer.getvalue().encode();buffer.seek(0);buffer.truncate(0)

    @contextmanager
    def read_snapshot(self,reader=None):
        """Allow related reports to share the same SQLite snapshot during ingestion."""
        if reader is not None:
            yield reader
            return
        with self.connect() as db:
            db.execute('BEGIN')
            yield db

    def overview(self,params,intel):
        # A queued record can commit after the first SELECT with a receipt time
        # earlier than end. All panels must see the same set of committed rows.
        with self.read_snapshot() as db:
            result=self.summary(params,reader=db,intel=intel)
            start,end=result['start'],result['end']
            window={**params,'start':start,'end':end}
            result['destinationAsns']=self.asn_ranking(window,intel,reader=db)
            if str(params.get('compare','0'))=='1':
                previous=self.summary({**params,'start':start-(end-start),'end':start,'includeInterfaces':0},
                                      reader=db,intel=intel)
                result['previous']=dict(totals=previous['totals'],series=previous['series'],
                                        start=previous['start'],end=previous['end'])
            return result

    @staticmethod
    def _interface_totals(db,where,values,seconds):
        """Read the interface fields from flow JSON only when the caller needs them."""
        interfaces={}
        for r in db.execute(f"""SELECT json_extract(data,'$.input') input,
                json_extract(data,'$.output') output,TOTAL(bytes) bytes,COUNT(*) flows
                FROM flows WHERE {where} GROUP BY 1,2""",values):
            rate=r['bytes']*8/seconds
            for ident,direction in ((r['input'],'ingress'),(r['output'],'egress')):
                entry=interfaces.setdefault(ident,dict(id=ident,name=f'ifIndex {ident}',
                    ingress=0,egress=0,observedBps=0,flows=0))
                entry[direction]+=rate
                # A shared index contributes to both rates but only once to the total.
                if direction=='ingress' or r['input']!=r['output']:
                    entry['observedBps']+=rate
                    entry['flows']+=r['flows']
        return list(interfaces.values())

    def interfaces(self,params):
        start,end=self.window(params)
        with self.connect() as db:
            rows=self._interface_totals(db,'received>=? AND received<?',(start,end),end-start)
        return dict(start=start,end=end,interfaces=rows)

    def summary(self,params,*,reader=None,intel=None):
        with self.read_snapshot(reader) as db:
            where,values,start,end=self.selection(db,params,intel)
            width=(end-start)/48
            t=db.execute(f'SELECT COUNT(*) flows,TOTAL(bytes) bytes,TOTAL(packets) packets,COUNT(DISTINCT src) sources,COUNT(DISTINCT COALESCE(flow_key,CAST(id AS TEXT))) exports,MIN(received) oldest FROM flows WHERE {where}',values).fetchone()
            series=[dict(time=(start+i*width)*1000,ingress=0,egress=0,internal=0,flows=0) for i in range(48)]
            for row in db.execute(f'SELECT MIN(47,CAST((received-?)/? AS INTEGER)) bucket,direction,TOTAL(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY 1,2',[start,width,*values]):
                b=series[row['bucket']];direction=row['direction'].lower()
                b[direction if direction in ('ingress','egress') else 'internal']+=row['bytes']*8/width;b['flows']+=row['flows']
            def groups(field,limit=25):
                return [dict(r) for r in db.execute(f'SELECT {field} name,TOTAL(bytes) bytes,TOTAL(packets) packets,COUNT(*) flows FROM flows WHERE {where} GROUP BY {field} ORDER BY bytes DESC LIMIT ?',[*values,limit])]
            flows=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in db.execute(f'SELECT id,data,received FROM flows WHERE {where} ORDER BY received DESC,id DESC LIMIT 50',values)]
            dest=groups('dst',100)
            # Use the local side of each internet flow, including both legs of a biflow.
            devices=[dict(r) for r in db.execute(f"""
                SELECT CASE WHEN direction='Ingress' THEN dst ELSE src END AS ip,
                       TOTAL(CASE WHEN direction='Ingress' THEN bytes ELSE 0 END) AS downloadBytes,
                       TOTAL(CASE WHEN direction='Egress' THEN bytes ELSE 0 END) AS uploadBytes,
                       TOTAL(bytes) AS bytes
                FROM flows WHERE {where} AND direction IN ('Ingress','Egress')
                GROUP BY ip HAVING TOTAL(bytes)>0 ORDER BY bytes DESC, ip LIMIT 5
            """,values)]
            result=dict(mode='live',now=end*1000,minutes=(end-start)/60,start=start,end=end,series=series,
                totals=dict(bytes=t['bytes'],packets=t['packets'],flows=t['flows'],exportRecords=t['exports'],sources=t['sources'],bps=t['bytes']*8/(end-start),pps=t['packets']/(end-start)),
                protocols=groups('protocol'),applications=groups('application'),talkers=groups('src'),destinations=dest,topDevices=devices,
                flows=flows,flowLimit=50,flowTruncated=t['flows']>50,oldest=t['oldest'])
            # Older dashboards and API clients expect a complete snapshot by default.
            if str(params.get('includeInterfaces','1'))!='0':
                result['interfaces']=self._interface_totals(db,where,values,end-start)
            if params.get('endpoint'):
                # Read totals, peers and the chart from the same WAL snapshot.
                ip=str(ipaddress.ip_address(params['endpoint']))
                totals=db.execute(f"""SELECT MIN(received) firstSeen,MAX(received) lastSeen,
                    TOTAL(CASE WHEN src=? THEN bytes ELSE 0 END) sent,
                    TOTAL(CASE WHEN dst=? THEN bytes ELSE 0 END) receivedBytes
                    FROM flows WHERE {where}""",[ip,ip,*values]).fetchone()
                peers=db.execute(f"""SELECT CASE WHEN src=? THEN dst ELSE src END name,
                    TOTAL(bytes) bytes,COUNT(*) flows FROM flows WHERE {where}
                    GROUP BY 1 ORDER BY bytes DESC,name LIMIT 25""",[ip,*values])
                result.update(ip=ip,endpoint=dict(totals),peers=[dict(r) for r in peers])
            return result

    def recent_endpoints(self,start,end):
        """Same recent sample as summary(), without parsing records or ranking traffic."""
        with self.connect() as db:
            return db.execute("""
                SELECT src,dst,direction FROM flows WHERE received>=? AND received<?
                ORDER BY received DESC,id DESC LIMIT 50
            """,(start,end)).fetchall()

    def constellations(self,params,intel):
        """Rank origins and their external endpoints before building bounded time series."""
        start,end=self.window(params)
        width=(end-start)/60
        peer="CASE WHEN direction='Ingress' THEN src ELSE dst END"
        where="received>=? AND received<? AND bytes>0 AND direction IN ('Ingress','Egress')"
        groups={}
        by_peer={}
        used=volume=0
        with self.connect() as db:
            db.execute('BEGIN')
            for address,size,count in db.execute(f"""
                    SELECT {peer},TOTAL(bytes),COUNT(*) FROM flows WHERE {where} GROUP BY 1
                    """,(start,end)):
                origins={a['asn']:a.get('holder') or '' for a in intel.get(address,{}).get('asns',[])}
                ids=tuple(sorted(origins))
                if ids not in groups:
                    groups[ids]=dict(key=' / '.join(f'AS{n}' for n in ids) or 'Unresolved',
                                     bytes=0,holders={},peers={})
                group=by_peer[address]=groups[ids]
                for n in ids:
                    if not group['holders'].get(n):
                        group['holders'][n]=origins[n]
                group['peers'][address]=size
                group['bytes']+=size
                used+=count
                volume+=size
            top=sorted(groups.values(),key=lambda g:(-g['bytes'],g['key']))[:6]
            stars={}
            for group in top:
                peers=group.pop('peers')
                group.update(holders=list(group['holders'].items()),peerCount=len(peers),stars=[],
                             bins=[dict(up=0,down=0) for _ in range(60)])
                for address in sorted(peers,key=lambda ip:(-peers[ip],ip))[:6]:
                    # Keep stable selection even when a PTR record appears later.
                    token=hashlib.blake2s(address.encode(),key=self._star_key,digest_size=12).hexdigest()
                    star=stars[address]=dict(id=token,bytes=peers[address],bins=[dict(up=0,down=0) for _ in range(60)])
                    if params.get('includePeers')=='1':
                        star['ip']=address
                        info=intel.get(address,{})
                        if info.get('dnsStatus')=='resolved' and not info.get('dnsStale') and info.get('hostname'):
                            star['hostname']=info['hostname']
                    group['stars'].append(star)
            if top:
                for address,index,direction,size in db.execute(f"""
                        SELECT {peer},MIN(59,CAST((received-?)/? AS INTEGER)),direction,TOTAL(bytes)
                        FROM flows WHERE {where} GROUP BY 1,2,3
                        """,(start,width,start,end)):
                    group=by_peer[address]
                    if 'bins' not in group:
                        continue
                    side='down' if direction=='Ingress' else 'up'
                    group['bins'][index][side]+=size
                    if address in stars:
                        stars[address]['bins'][index][side]+=size
        return dict(start=start,end=end,count=len(groups),used=used,volume=volume,rows=top)

    def landscape(self,params,intel):
        """Rank Internet origins by bytes across 15 equal receipt-time slices."""
        start,end=self.window(params)
        width=(end-start)/15
        networks={}
        used=volume=0
        with self.connect() as db:
            rows=db.execute("""
                SELECT MIN(14,CAST((received-?)/? AS INTEGER)), direction,
                       CASE WHEN direction='Ingress' THEN src ELSE dst END,
                       TOTAL(bytes), COUNT(*)
                FROM flows WHERE received>=? AND received<? AND bytes>0
                       AND direction IN ('Ingress','Egress')
                GROUP BY 1,2,3
            """,(start,width,start,end))
            for index,direction,peer,size,count in rows:
                origins={a['asn']:a.get('holder') or '' for a in intel.get(peer,{}).get('asns',[])}
                ids=tuple(sorted(origins))
                if ids not in networks:
                    networks[ids]=dict(key=' / '.join(f'AS{n}' for n in ids) or 'Unresolved',
                                       holders={},bytes=0,bins=[dict(up=0,down=0) for _ in range(15)])
                group=networks[ids]
                for n in ids:
                    if not group['holders'].get(n):
                        group['holders'][n]=origins[n]
                group['bins'][index]['down' if direction=='Ingress' else 'up']+=size
                group['bytes']+=size
                used+=count
                volume+=size
        top=sorted(networks.values(),key=lambda g:(-g['bytes'],g['key']))[:6]
        for group in top:
            group['holders']=list(group['holders'].items())
        return dict(start=start,end=end,rows=top,count=len(networks),used=used,volume=volume)

    def sankey(self,params,intel):
        """Keep complete device/service/network paths within a six-node budget per column."""
        if params.get('direction','all') not in ('all','Ingress','Egress'):
            raise ValueError('Choose all, Ingress, or Egress')
        with self.connect() as db:
            where,values,start,end=self.selection(db,params,intel)
            rows=db.execute(f"""
                SELECT CASE WHEN direction='Ingress' THEN dst ELSE src END AS device,
                       application AS service,
                       CASE WHEN direction='Ingress' THEN src ELSE dst END AS peer,
                       TOTAL(bytes) AS volume
                FROM flows WHERE {where} AND direction IN ('Ingress','Egress') AND bytes>0
                GROUP BY device,service,peer
            """,values)
            paths=Counter()
            names={}
            for device,service,peer,volume in rows:
                origin,holder=origin_group(intel.get(peer,{}))
                network=origin or peer
                if holder:
                    names[network]=holder
                paths[device,service,network]+=volume

        totals=[Counter() for _ in range(3)]
        for path,volume in paths.items():
            for column,key in zip(totals,path):
                column[key]+=volume
        top=[set(sorted(column,key=lambda k:(-column[k],k))[:5]) for column in totals]
        # Null means the remaining groups, distinct from a real service called "Other".
        grouped=Counter()
        for path,volume in paths.items():
            grouped[tuple(k if k in keep else None for k,keep in zip(path,top))]+=volume
        return dict(start=start,end=end,
            paths=[dict(device=d,service=s,network=n,bytes=v) for (d,s,n),v in grouped.most_common()],
            deviceNames={ip:intel[ip]['hostname'] for ip in top[0] if intel.get(ip,{}).get('hostname')},
            networkNames={n:names[n] for n in top[2] if n in names})

    def endpoints(self,params):
        start,end=self.window(params);limit=min(200,max(1,int(params.get('limit',50))));offset=max(0,sql_integer(params.get('offset',0)))
        with self.connect() as db:
            db.execute('BEGIN')
            sql='''WITH legs AS (SELECT src ip,bytes sent,CASE WHEN src=dst THEN bytes ELSE 0 END received_bytes,packets,received FROM flows WHERE received>=? AND received<?
                   UNION ALL SELECT dst,0,bytes,packets,received FROM flows WHERE received>=? AND received<? AND src<>dst)
                   SELECT ip,TOTAL(sent) sent,TOTAL(received_bytes) receivedBytes,TOTAL(packets) packets,COUNT(*) directions,MIN(received) firstSeen,MAX(received) lastSeen FROM legs GROUP BY ip'''
            values=[start,end,start,end]
            total=db.execute(f'SELECT COUNT(*) FROM ({sql})',values).fetchone()[0]
            rows=[dict(r) for r in db.execute(sql+' ORDER BY sent+receivedBytes DESC,ip LIMIT ? OFFSET ?',[*values,limit,offset])]
            return dict(endpoints=rows,total=total,start=start,end=end,offset=offset,limit=limit)

    def endpoint(self,ip,params):
        return self.summary({**params,'endpoint':str(ipaddress.ip_address(ip))})

    def conversation(self,ident):
        with self.connect() as db:
            db.execute('BEGIN')
            row=db.execute('SELECT id,data,flow_key,received FROM flows WHERE id=?',(sql_integer(ident),)).fetchone()
            if not row: return None
            rows=db.execute('SELECT id,data,received FROM flows WHERE flow_key=? ORDER BY id',(row['flow_key'],)).fetchall() if row['flow_key'] else [row]
            return dict(records=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in rows],paired=bool(row['flow_key']),
                        scope='One exported record; periodic exports are separate observations.')

    def history(self, days=30, resolution='hour', offset_days=0):
        if resolution == 'hour':
            table, step, months, limit = 'hourly_rollups', 3600, HISTORY_MONTHS, 366
        elif resolution == '5m':
            table, step, months, limit = 'rollups', 300, DETAIL_MONTHS, 30
        else:
            raise ValueError('History resolution must be hour or 5m')
        days, offset_days = int(days), int(offset_days)
        if not 1 <= days <= limit or not 0 <= offset_days < 366:
            raise ValueError('Invalid history duration or offset')
        now = time.time()
        floor = history_floor(now, months, step)
        end = (int(now) // step + 1) * step - offset_days * 86400
        start = max(floor, end - days * 86400)
        if start >= end:
            raise ValueError('History offset exceeds retained interval')
        # The tables overlap by design. Read only one, in one WAL snapshot.
        with self.read_snapshot() as db:
            earlier = db.execute(f'SELECT 1 FROM {table} WHERE bucket >= ? AND bucket < ? LIMIT 1',
                                 (floor, start)).fetchone() is not None
            rows = db.execute(f"""SELECT bucket AS time, TOTAL(bytes) AS bytes,
                TOTAL(packets) AS packets, SUM(flows) AS flows FROM {table}
                WHERE bucket >= ? AND bucket < ? GROUP BY bucket ORDER BY bucket""", (start, end))
            by_time = {r['time']: dict(r, observed=True) for r in rows}
        buckets = [by_time.get(t) or dict(time=t, bytes=0, packets=0, flows=0, observed=False)
                   for t in range(start, end, step)]
        return dict(buckets=buckets, days=days, resolution=resolution, offsetDays=offset_days,
                    start=start, end=end, hasEarlier=earlier,
                    scope='Summary counters only. Raw flow retention is configured separately.')

    def asn_ranking(self,params,intel,*,reader=None):
        with self.read_snapshot(reader) as db:
            where,values,_,_=self.selection(db,params,intel)
            groups={}
            for row in db.execute(f'SELECT dst,TOTAL(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY dst',values):
                origin,holder=origin_group(intel.get(row['dst'],{}))
                label=origin or UNKNOWN_ORIGIN
                entry=groups.setdefault(label,dict(name=label,holder=holder,bytes=0,flows=0))
                if holder and not entry['holder']:entry['holder']=holder
                entry['bytes']+=row['bytes'];entry['flows']+=row['flows']
            return sorted(groups.values(),key=lambda r:r['bytes'],reverse=True)[:25]
