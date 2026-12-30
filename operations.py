"""Configuration, HTTP API, queued UDP ingestion, and health transitions."""
from __future__ import annotations
import argparse
import ipaddress
import json
import logging
from logging.handlers import RotatingFileHandler
import queue
import signal
import socket
import sqlite3
import threading
import time
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from enrichment import Enricher


def parse_args(root,argv=None):
    pre=argparse.ArgumentParser(add_help=False);pre.add_argument('--config')
    initial,_=pre.parse_known_args(argv)
    defaults=dict(exporter='127.0.0.1',name='edge-router-01',networks='10.0.0.0/8,172.16.0.0/12,192.168.0.0/16',
        udp_host='0.0.0.0',udp_port=2055,http_host='127.0.0.1',http_port=8080,http_allow='',db=str(root/'.data/flows.sqlite3'),
        retention_hours=24,max_records=250000,sequence_mode='standard',silence_seconds=120,queue_size=4096,
        demo=False,no_rdns=False,no_asn=False,alert_log=str(root/'.data/alerts.jsonl'))
    if initial.config:
        with open(initial.config) as f: config=json.load(f)
        if not isinstance(config,dict) or set(config)-set(defaults):
            raise ValueError('Configuration must be an object with documented keys')
        for key,value in config.items():
            expected=type(defaults[key])
            if type(value) is not expected: raise ValueError(f'Invalid type for {key}: expected {expected.__name__}')
        defaults.update(config)
    p=argparse.ArgumentParser(description=__doc__,parents=[pre])
    for key in ('exporter','name','networks','udp_host','http_host','http_allow','db','alert_log'):
        p.add_argument('--'+key.replace('_','-'),default=defaults[key])
    for key in ('udp_port','http_port','retention_hours','max_records','silence_seconds','queue_size'):
        p.add_argument('--'+key.replace('_','-'),type=int,default=defaults[key])
    p.add_argument('--sequence-mode',choices=['standard','softflowd'],default=defaults['sequence_mode'])
    for key in ('demo','no_rdns','no_asn'):
        p.add_argument('--'+key.replace('_','-'),action='store_true',default=defaults[key])
    p.add_argument('--rdns',dest='no_rdns',action='store_false')
    p.add_argument('--asn',dest='no_asn',action='store_false')
    args=p.parse_args(argv)
    ipaddress.IPv4Address(args.exporter)
    if args.http_allow:ipaddress.IPv4Network(args.http_allow)
    for n in args.networks.split(','): ipaddress.ip_network(n.strip())
    if not 1<=args.retention_hours<=720:p.error('retention-hours must be 1–720')
    if not 1000<=args.max_records<=10000000:p.error('max-records must be 1,000–10,000,000')
    if not 10<=args.silence_seconds<=86400:p.error('silence-seconds must be 10–86400')
    if not 64<=args.queue_size<=65536:p.error('queue-size must be 64–65536')
    if args.sequence_mode not in ('standard','softflowd'):p.error('invalid sequence mode')
    for port in (args.udp_port,args.http_port):
        if not 1<=port<=65535:p.error('ports must be 1–65535')
    return args


class SimpleFlowHTTPServer(ThreadingHTTPServer):
    """Check the TCP peer before starting a handler for either the UI or API."""
    def __init__(self,args,handler):
        self.allowed=ipaddress.IPv4Network(args.http_allow) if args.http_allow else None
        super().__init__((args.http_host,args.http_port),handler)

    def verify_request(self,request,client_address):
        return self.allowed is None or ipaddress.IPv4Address(client_address[0]) in self.allowed


def make_handler(collector,root,demo=False):
    cache={};cache_lock=threading.Lock()
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self,*args,**kw):super().__init__(*args,directory=str(root/'dist'),**kw)
        def log_message(self,format,*args):
            if args and str(args[1] if len(args)>1 else '') not in ('200','304'):
                super().log_message(format,*args)
        def json(self,data,status=200):
            body=json.dumps(data,allow_nan=False).encode()
            self.send_response(status);self.send_header('Content-Type','application/json')
            self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        def do_GET(self):
            parsed=urlparse(self.path)
            if not parsed.path.startswith('/api/'):
                if parsed.path in ('/','/index.html'):self.path='/index.html'
                return super().do_GET()
            try:
                params={k:v[-1] for k,v in parse_qs(parsed.query).items()}
                if demo:
                    return self.json({'mode':'demo','status':'demo','alerts':[]})
                if parsed.path=='/api/health':
                    e=collector.health()
                    return self.json(dict(status=e['status'],alerts=e['alerts'],uptime=e['uptime'],lastSeen=e['lastSeen']),503 if e['alerts'] else 200)
                if parsed.path=='/api/snapshot':
                    key=json.dumps(params,sort_keys=True)
                    with cache_lock:
                        cached=cache.get(key)
                    if cached and time.monotonic()-cached[0]<5:
                        result=dict(cached[1],exporter=collector.health())
                    else:
                        result=collector.snapshot(params.get('minutes',60),params)
                        with cache_lock:
                            if len(cache)>32:cache.clear()
                            cache[key]=(time.monotonic(),result)
                    return self.json(result)
                if parsed.path in ('/api/constellations','/api/sankey'):
                    query=collector.store.sankey if parsed.path=='/api/sankey' else collector.store.constellations
                    result=query(params,collector.intelligence())
                    if params.get('includeContext')=='1':
                        result['context']=collector.diagram_context(result)
                    return self.json(result)
                if parsed.path=='/api/landscape':
                    return self.json(collector.store.landscape(params,collector.intelligence()))
                if parsed.path=='/api/flows':
                    filters=('q','asn','destinationOrigin')
                    intel=collector.intelligence() if any(params.get(k) for k in filters) else {}
                    result=collector.store.query(params,intel)
                    ips=[ip for r in result['flows'] for ip in (r['src'],r['dst'])]
                    result['enrichment']=collector.enricher.snapshot(ips) if collector.enricher else {}
                    return self.json(result)
                if parsed.path=='/api/flows.csv':
                    stream=collector.store.csv(params,collector.intelligence());first=next(stream)
                    self.send_response(200);self.send_header('Content-Type','text/csv; charset=utf-8')
                    self.send_header('Content-Disposition','attachment; filename="simpleflow-flows.csv"')
                    self.send_header('Cache-Control','no-store');self.end_headers()
                    try:
                        self.wfile.write(first)
                        for chunk in stream:self.wfile.write(chunk)
                    finally:stream.close()
                    return
                if parsed.path=='/api/endpoints':
                    result=collector.store.endpoints(params)
                    result['enrichment']=collector.enricher.snapshot([r['ip'] for r in result['endpoints']]) if collector.enricher else {}
                    return self.json(result)
                if parsed.path=='/api/endpoint':
                    result=collector.store.endpoint(params.get('ip',''),params)
                    ips=[result['ip'],*[r['name'] for r in result['peers']]] if result['totals']['flows'] else []
                    result['enrichment']=collector.enricher.snapshot(ips) if collector.enricher else {}
                    return self.json(result)
                if parsed.path=='/api/conversation':
                    result=collector.store.conversation(params.get('id',0))
                    if result is None:return self.json({'error':'Flow record is no longer retained'},404)
                    result['enrichment']=collector.enricher.snapshot([ip for r in result['records'] for ip in (r['src'],r['dst'])]) if collector.enricher else {}
                    return self.json(result)
                if parsed.path in ('/api/history','/api/interfaces'):
                    if parsed.path=='/api/history':
                        result=collector.store.history(params.get('days',30),
                            params.get('resolution','hour'),params.get('offsetDays',0))
                        fields=('status','port')
                    else:
                        result=collector.store.interfaces(params)
                        fields=('status','port','name','ip','versions')
                    if params.get('includeContext')=='1':
                        health=collector.health()
                        # History's end is a bucket boundary, possibly months ago.
                        result['context']=dict(now=time.time()*1000,exporter={k:health[k] for k in fields})
                    return self.json(result)
                return self.json({'error':'Unknown API endpoint'},404)
            except (ValueError,KeyError) as exc:self.json({'error':str(exc)},400)
            except (BrokenPipeError,ConnectionResetError):pass
            except sqlite3.Error:
                logging.exception('Database query failed')
                self.json({'error':'Database query failed; check collector logs'},503)
        def list_directory(self,path):self.send_error(404)
    return Handler


def run_collector(Collector,root):
    args=parse_args(root)
    if args.demo:
        # The browser generates sample flows. Never open the live database,
        # start enrichment, or compete with the real collector for its UDP port.
        with SimpleFlowHTTPServer(args,make_handler(None,root,True)) as server:
            def stop_demo(*_):
                threading.Thread(target=server.shutdown,daemon=True).start()
            signal.signal(signal.SIGINT,stop_demo)
            signal.signal(signal.SIGTERM,stop_demo)
            print(f'SimpleFlow demo → http://{args.http_host}:{args.http_port}',flush=True)
            server.serve_forever()
        return
    Path(args.db).parent.mkdir(parents=True,exist_ok=True)
    Path(args.alert_log).parent.mkdir(parents=True,exist_ok=True)
    alerts_logger=logging.getLogger('simpleflow.alerts');alerts_logger.setLevel(logging.INFO);alerts_logger.propagate=False
    handler=RotatingFileHandler(args.alert_log,maxBytes=1000000,backupCount=3)
    handler.setFormatter(logging.Formatter('%(message)s'));alerts_logger.addHandler(handler)
    enrichment=Enricher(str(Path(args.db).with_name('enrichment.sqlite3')),rdns=not args.no_rdns,asn=not args.no_asn)
    collector=Collector(args.exporter,args.db,args.networks,args.name,args.udp_port,args.retention_hours,enrichment,
        args.sequence_mode,args.max_records,args.silence_seconds,udp_host=args.udp_host)
    pending=queue.Queue(maxsize=args.queue_size);stop=threading.Event();receiver_done=threading.Event();writer_done=threading.Event()
    udp=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);udp.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,4*1024*1024)
    udp.settimeout(.5);udp.bind((args.udp_host,args.udp_port))
    def receive():
        while not stop.is_set():
            try:data,peer=udp.recvfrom(65535)
            except socket.timeout:continue
            except OSError:break
            if peer[0]!=args.exporter:
                with collector.lock:collector.stats['rejected_exporter_datagrams']+=1
                continue
            try:pending.put_nowait((data,peer,time.time()))
            except queue.Full:
                with collector.lock:
                    collector.stats['queue_dropped_datagrams']+=1
                    collector.record_event(time.time(),Counter(queue_dropped_datagrams=1))
        receiver_done.set()
    def write():
        try:
            while not receiver_done.is_set() or not pending.empty():
                try:first=pending.get(timeout=.2)
                except queue.Empty:continue
                batch=[first];deadline=time.monotonic()+.05
                while len(batch)<128 and time.monotonic()<deadline:
                    try:batch.append(pending.get(timeout=max(.001,deadline-time.monotonic())))
                    except queue.Empty:break
                collector.ingest_batch(batch)
                for _ in batch:pending.task_done()
                with collector.lock:collector.stats['queue_depth']=pending.qsize()
        finally:writer_done.set()
    def monitor():
        active=set()
        while not stop.wait(5):
            current={a['id']:a for a in collector.health()['alerts']}
            for ident in current.keys()-active:
                alerts_logger.info(json.dumps(dict(time=time.time(),event='opened',**current[ident])))
            for ident in active-current.keys():
                alerts_logger.info(json.dumps(dict(time=time.time(),event='resolved',id=ident)))
            active=set(current)
    server=SimpleFlowHTTPServer(args,make_handler(collector,root))
    threads=[threading.Thread(target=fn,name=name,daemon=True) for fn,name in ((receive,'udp-receiver'),(write,'flow-writer'),(monitor,'health-monitor'))]
    for thread in threads:thread.start()
    def shutdown(*_):
        stop.set();threading.Thread(target=server.shutdown,daemon=True).start()
    signal.signal(signal.SIGINT,shutdown);signal.signal(signal.SIGTERM,shutdown)
    print(f'SimpleFlow → http://{args.http_host}:{args.http_port}',flush=True)
    print(f'UDP {args.udp_host}:{args.udp_port} · exporter {args.exporter} · sequence {args.sequence_mode} · queue {args.queue_size}',flush=True)
    try:server.serve_forever()
    finally:
        stop.set();udp.close();threads[0].join(timeout=2);threads[1].join();server.server_close()
        collector.db.close();enrichment.close();alerts_logger.removeHandler(handler);handler.close()
