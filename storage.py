"""SQLite storage and bounded, parameterized investigation queries."""
from __future__ import annotations
from contextlib import contextmanager
import csv
import io
import ipaddress
import json
import sqlite3
import time
from pathlib import Path

COLUMNS = {'src_port':'INTEGER', 'dst_port':'INTEGER', 'flags':'INTEGER', 'direction':'TEXT',
           'application':'TEXT', 'flow_key':'TEXT', 'src_as':'INTEGER', 'dst_as':'INTEGER'}
FIELDS = ['id','src','srcPort','dst','dstPort','protocol','application','bytes','packets','duration',
          'flags','dscp','input','output','srcAs','dstAs','direction','version','domain','received',
          'sampling','flowRecordId','biflowLeg','durationScope','srcHostname','dstHostname',
          'srcOriginAsns','dstOriginAsns','srcOriginNames','dstOriginNames','srcBgpPrefix','dstBgpPrefix']

def metadata(r):
    return (r.get('srcPort',0),r.get('dstPort',0),r.get('flags',0),r.get('direction','Unclassified'),
            r.get('application','Other'),r.get('flowRecordId'),r.get('srcAs',0),r.get('dstAs',0))

def initialize(db):
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA busy_timeout=5000')
    db.execute('CREATE TABLE IF NOT EXISTS flows (id INTEGER PRIMARY KEY, received REAL, bytes INTEGER, packets INTEGER, protocol TEXT, src TEXT, dst TEXT, data TEXT)')
    existing={r[1] for r in db.execute('PRAGMA table_info(flows)')}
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
    if not db.execute("SELECT 1 FROM storage_meta WHERE key='rollups_initialized'").fetchone():
        db.execute("INSERT OR REPLACE INTO rollups SELECT CAST(received/300 AS INTEGER)*300,direction,protocol,SUM(bytes),SUM(packets),COUNT(*) FROM flows GROUP BY 1,2,3")
        db.execute("INSERT INTO storage_meta VALUES ('rollups_initialized','1')")
    db.commit()

class FlowStore:
    def __init__(self,path):
        self.path=str(path)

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
        end=float(params.get('end') or now)
        start=float(params.get('start') or end-minutes*60)
        if not (0 <= start < end <= now+60) or end-start > 31*86400:
            raise ValueError('Invalid time window (maximum 31 days)')
        return start,end

    def selection(self,db,params,intel=None):
        start,end=self.window(params)
        clauses=['received>=?','received<?']; values=[start,end]
        for field in ('protocol','direction','application'):
            value=params.get(field)
            if value and value!='all': clauses.append(f'{field}=?'); values.append(value)
        if params.get('maxId'):
            clauses.append('id<=?'); values.append(int(params['maxId']))
        if params.get('endpoint'):
            ip=str(ipaddress.ip_address(params['endpoint']))
            clauses.append('(src=? OR dst=?)'); values.extend([ip,ip])
        if params.get('port'):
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
            matched={ip for ip,e in intel.items() if any(a['asn']==asn for a in e.get('asns',[]))}
            db.create_function('origin_matches',1,lambda ip: ip in matched,deterministic=True)
            clauses.append('(origin_matches(src) OR origin_matches(dst))')
        if q:
            matched={ip for ip,e in intel.items() if q in ' '.join([e.get('hostname') or '',e.get('prefix') or '',
                    *[f"AS{a['asn']} {a.get('holder') or ''}" for a in e.get('asns',[])]]).lower()}
            db.create_function('name_matches',1,lambda ip: ip in matched,deterministic=True)
            clauses.append("(instr(lower(src||' '||dst||' '||src_port||' '||dst_port||' '||protocol||' '||application||' AS'||src_as||' AS'||dst_as),?)>0 OR name_matches(src) OR name_matches(dst))")
            values.append(q)
        return ' AND '.join(clauses),values,start,end

    def query(self,params,intel=None):
        limit=min(200,max(1,int(params.get('limit',50))))
        offset=max(0,int(params.get('offset',0)))
        sort={'bytes':'bytes','packets':'packets','received':'received'}.get(params.get('sort','received'),'received')
        order='ASC' if params.get('order')=='asc' else 'DESC'
        with self.connect() as db:
            db.execute('BEGIN')
            where,values,start,end=self.selection(db,params,intel)
            totals=db.execute(f'SELECT COUNT(*) count,COALESCE(SUM(bytes),0) bytes,COALESCE(SUM(packets),0) packets,MAX(id) maxid FROM flows WHERE {where}',values).fetchone()
            rows=db.execute(f'SELECT id,data,received FROM flows WHERE {where} ORDER BY {sort} {order},id {order} LIMIT ? OFFSET ?',[*values,limit,offset]).fetchall()
            return dict(flows=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in rows],total=totals['count'],
                        bytes=totals['bytes'],packets=totals['packets'],maxId=totals['maxid'],offset=offset,limit=limit,start=start,end=end)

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
                            side+'OriginNames':';'.join(a.get('holder') or '' for a in e.get('asns',[])),side+'BgpPrefix':e.get('prefix')})
                    def cell(v):
                        s=str(v) if v is not None else ''
                        return "'"+s if s.lstrip().startswith(('=','+','-','@')) else s
                    writer.writerow([cell(r.get(f)) for f in FIELDS])
                yield buffer.getvalue().encode();buffer.seek(0);buffer.truncate(0)

    def summary(self,params):
        with self.connect() as db:
            db.execute('BEGIN')
            where,values,start,end=self.selection(db,params)
            width=(end-start)/48
            t=db.execute(f'SELECT COUNT(*) flows,COALESCE(SUM(bytes),0) bytes,COALESCE(SUM(packets),0) packets,COUNT(DISTINCT src) sources,COUNT(DISTINCT COALESCE(flow_key,CAST(id AS TEXT))) exports,MIN(received) oldest FROM flows WHERE {where}',values).fetchone()
            series=[dict(time=(start+i*width)*1000,ingress=0,egress=0,internal=0,flows=0) for i in range(48)]
            for row in db.execute(f'SELECT MIN(47,CAST((received-?)/? AS INTEGER)) bucket,direction,SUM(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY 1,2',[start,width,*values]):
                b=series[row['bucket']];direction=row['direction'].lower()
                b[direction if direction in ('ingress','egress') else 'internal']+=row['bytes']*8/width;b['flows']+=row['flows']
            def groups(field,limit=25):
                return [dict(r) for r in db.execute(f'SELECT {field} name,SUM(bytes) bytes,SUM(packets) packets,COUNT(*) flows FROM flows WHERE {where} GROUP BY {field} ORDER BY bytes DESC LIMIT ?',[*values,limit])]
            interfaces={}
            for r in db.execute(f"SELECT json_extract(data,'$.input') input,json_extract(data,'$.output') output,SUM(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY 1,2",values):
                for ident,direction in ((r['input'],'ingress'),(r['output'],'egress')):
                    entry=interfaces.setdefault(ident,dict(id=ident,name=f'ifIndex {ident}',ingress=0,egress=0,flows=0))
                    entry[direction]+=r['bytes']*8/(end-start);entry['flows']+=r['flows']
            flows=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in db.execute(f'SELECT id,data,received FROM flows WHERE {where} ORDER BY received DESC,id DESC LIMIT 50',values)]
            dest=groups('dst',100)
            # Use the local side of each internet flow, including both legs of a biflow.
            devices=[dict(r) for r in db.execute(f"""
                SELECT CASE WHEN direction='Ingress' THEN dst ELSE src END AS ip,
                       SUM(CASE WHEN direction='Ingress' THEN bytes ELSE 0 END) AS downloadBytes,
                       SUM(CASE WHEN direction='Egress' THEN bytes ELSE 0 END) AS uploadBytes,
                       SUM(bytes) AS bytes
                FROM flows WHERE {where} AND direction IN ('Ingress','Egress')
                GROUP BY ip HAVING SUM(bytes)>0 ORDER BY bytes DESC, ip LIMIT 5
            """,values)]
            return dict(mode='live',now=end*1000,minutes=(end-start)/60,start=start,end=end,series=series,
                totals=dict(bytes=t['bytes'],packets=t['packets'],flows=t['flows'],exportRecords=t['exports'],sources=t['sources'],bps=t['bytes']*8/(end-start),pps=t['packets']/(end-start)),
                protocols=groups('protocol'),applications=groups('application'),talkers=groups('src'),destinations=dest,topDevices=devices,
                interfaces=list(interfaces.values()),flows=flows,flowLimit=50,flowTruncated=t['flows']>50,oldest=t['oldest'])

    def endpoints(self,params):
        start,end=self.window(params);limit=min(200,max(1,int(params.get('limit',50))));offset=max(0,int(params.get('offset',0)))
        with self.connect() as db:
            sql='''WITH legs AS (SELECT src ip,bytes sent,0 received_bytes,packets,received FROM flows WHERE received>=? AND received<?
                   UNION ALL SELECT dst,0,bytes,packets,received FROM flows WHERE received>=? AND received<?)
                   SELECT ip,SUM(sent) sent,SUM(received_bytes) receivedBytes,SUM(packets) packets,COUNT(*) directions,MIN(received) firstSeen,MAX(received) lastSeen FROM legs GROUP BY ip'''
            values=[start,end,start,end]
            total=db.execute(f'SELECT COUNT(*) FROM ({sql})',values).fetchone()[0]
            rows=[dict(r) for r in db.execute(sql+' ORDER BY sent+receivedBytes DESC LIMIT ? OFFSET ?',[*values,limit,offset])]
            return dict(endpoints=rows,total=total,start=start,end=end,offset=offset,limit=limit)

    def endpoint(self,ip,params):
        ip=str(ipaddress.ip_address(ip));params={**params,'endpoint':ip}
        result=self.summary(params)
        with self.connect() as db:
            where,values,_,_=self.selection(db,params)
            totals=db.execute(f'SELECT MIN(received) firstSeen,MAX(received) lastSeen,SUM(CASE WHEN src=? THEN bytes ELSE 0 END) sent,SUM(CASE WHEN dst=? THEN bytes ELSE 0 END) receivedBytes FROM flows WHERE {where}',[ip,ip,*values]).fetchone()
            peers=[dict(r) for r in db.execute(f'SELECT CASE WHEN src=? THEN dst ELSE src END name,SUM(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY 1 ORDER BY bytes DESC LIMIT 25',[ip,*values])]
        result.update(ip=ip,endpoint=dict(totals),peers=peers)
        return result

    def conversation(self,ident):
        with self.connect() as db:
            row=db.execute('SELECT id,data,flow_key,received FROM flows WHERE id=?',(int(ident),)).fetchone()
            if not row: return None
            rows=db.execute('SELECT id,data,received FROM flows WHERE flow_key=? ORDER BY id',(row['flow_key'],)).fetchall() if row['flow_key'] else [row]
            return dict(records=[dict(json.loads(r['data']),id=r['id'],received=r['received']) for r in rows],paired=bool(row['flow_key']),
                        scope='One exported record; periodic exports are separate observations.')

    def history(self,days=30):
        days=int(days)
        if not 1<=days<=30:raise ValueError('History must be 1–30 days')
        with self.connect() as db:
            rows=[dict(r) for r in db.execute('SELECT CAST(bucket/3600 AS INTEGER)*3600 time,SUM(bytes) bytes,SUM(packets) packets,SUM(flows) flows FROM rollups WHERE bucket>=? GROUP BY 1 ORDER BY 1',(time.time()-days*86400,))]
        last=int(time.time()//3600)*3600;by_time={r['time']:r for r in rows}
        buckets=[dict(by_time.get(t,dict(time=t,bytes=0,packets=0,flows=0)),observed=t in by_time) for t in range(last-(days*24-1)*3600,last+1,3600)]
        return dict(buckets=buckets,days=days,resolution='hour',scope='Summary counters only; raw-flow retention is configured separately.')

    def asn_ranking(self,params,intel):
        with self.connect() as db:
            where,values,_,_=self.selection(db,params)
            groups={}
            for row in db.execute(f'SELECT dst,SUM(bytes) bytes,COUNT(*) flows FROM flows WHERE {where} GROUP BY dst',values):
                asns=intel.get(row['dst'],{}).get('asns',[])
                label=' / '.join('AS'+str(a['asn']) for a in asns) or 'Unknown / local'
                entry=groups.setdefault(label,dict(name=label,holder=' / '.join(a.get('holder') or '' for a in asns),bytes=0,flows=0))
                entry['bytes']+=row['bytes'];entry['flows']+=row['flows']
            return sorted(groups.values(),key=lambda r:r['bytes'],reverse=True)[:25]
