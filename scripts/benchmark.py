#!/usr/bin/env python3
"""Synthetic local benchmark; does not contact an exporter or use real telemetry."""
import argparse
import json
from pathlib import Path
import sys
import tempfile
import time
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tests'))
from collector import Collector, Decoder
from storage import metadata
from test_collector import v5
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--records',type=int,default=250000);a=p.parse_args()
with tempfile.TemporaryDirectory() as folder:
    c=Collector('127.0.0.1',str(Path(folder)/'benchmark.db'),'10.0.0.0/8',max_records=max(250000,a.records))
    r=Decoder().decode(v5(),('127.0.0.1',9999))[0];r['direction']='Egress'
    row=(r['received'],r['bytes'],r['packets'],r['protocol'],r['src'],r['dst'],json.dumps(r),*metadata(r))
    c.db.executemany('INSERT INTO flows (received,bytes,packets,protocol,src,dst,data,src_port,dst_port,flags,direction,application,flow_key,src_as,dst_as) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(row for _ in range(a.records)));c.db.commit()
    results={'records':a.records,'synthetic':True}
    for name,fn in [('snapshot_seconds',lambda:c.snapshot()),('page_seconds',lambda:c.store.query({'port':443,'limit':50})),('csv_seconds',lambda:sum(len(b) for b in c.store.csv({})))]:
        start=time.perf_counter();fn();results[name]=round(time.perf_counter()-start,4)
    batch=[(v5(sequence=i),('127.0.0.1',9999)) for i in range(128)]
    start=time.perf_counter();c.ingest_batch(batch);results['batch_128_seconds']=round(time.perf_counter()-start,4)
    print(json.dumps(results,indent=2));c.db.close()
