import csv
import io
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen
from urllib.error import HTTPError
from collector import Collector
from operations import make_handler, parse_args, SimpleFlowHTTPServer
from test_collector import v5

class AccessTests(unittest.TestCase):
    def test_http_allow(self):
        args=parse_args(Path('.'),['--http-allow','192.0.2.0/24'])
        args.http_port=0
        with SimpleFlowHTTPServer(args,make_handler(None,Path('.'),True)) as server:
            self.assertTrue(server.verify_request(None,('192.0.2.5',4567)))
            self.assertFalse(server.verify_request(None,('192.0.3.5',4567)))
        with self.assertRaises(ValueError):
            parse_args(Path('.'),['--http-allow','192.0.2.1/24'])

class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder=tempfile.TemporaryDirectory()
        cls.collector=Collector('127.0.0.1',str(Path(cls.folder.name)/'flows.db'),'10.0.0.0/8')
        cls.collector.ingest_batch([(v5(sequence=i),('127.0.0.1',9000)) for i in range(2201)])
        cls.server=ThreadingHTTPServer(('127.0.0.1',0),make_handler(cls.collector,Path(__file__).resolve().parents[1]))
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
        cls.base=f'http://127.0.0.1:{cls.server.server_port}'
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.server.server_close();cls.thread.join();cls.collector.db.close();cls.folder.cleanup()
    def get(self,path):
        with urlopen(self.base+path,timeout=10) as response:return response.read()
    def test_constellations_use_all_retained_flows(self):
        data=json.loads(self.get('/api/constellations?minutes=15'))
        self.assertEqual(data['used'],2201)
        self.assertEqual(data['volume'],2201*20000)
        self.assertEqual(sum(b['up'] for b in data['rows'][0]['stars'][0]['bins']),data['volume'])
        self.assertNotIn('10.0.0.7',json.dumps(data))

        self.assertNotIn('203.0.113.42',json.dumps(data))
        details=json.loads(self.get('/api/constellations?minutes=15&includePeers=1'))
        self.assertEqual(details['rows'][0]['stars'][0]['ip'],'203.0.113.42')
        self.assertNotIn('10.0.0.7',json.dumps(details))

    def test_view_context_skips_overview_and_preserves_results(self):
        snapshot=json.loads(self.get('/api/snapshot?minutes=15'))
        window=f"start={snapshot['start']}&end={snapshot['end']}"
        exporter={k:snapshot['exporter'][k] for k in ('status','port')}
        with patch.object(self.collector,'snapshot',wraps=self.collector.snapshot) as full, \
             patch.object(self.collector.store,'summary',wraps=self.collector.store.summary) as summary:
            for view,options in (('sankey','&direction=Ingress'),('sankey','&direction=Egress'),
                                 ('constellations','&includePeers=1'),('constellations','')):
                with self.subTest(view=view,options=options):
                    url=f'/api/{view}?{window}{options}'
                    original=json.loads(self.get(url))
                    self.assertNotIn('context',original)
                    data=json.loads(self.get(url+'&includeContext=1'))
                    self.assertEqual(data.pop('context'),dict(exporter=exporter,hasTransit=False))
                    self.assertEqual(data,original)
            full.assert_not_called()
            summary.assert_not_called()

    def test_view_transit_warning_uses_only_latest_50_in_window(self):
        db=self.collector.db
        with db:
            db.executemany('INSERT INTO flows(received,direction,src,dst,bytes) VALUES (?,?,?,?,?)',
                           [(100+i,'Transit' if i==0 else 'Internal','a','b',1) for i in range(51)])
        try:
            for end,expected in ((100,False),(150,True),(151,False)):
                data=json.loads(self.get(f'/api/constellations?start=90&end={end}&includeContext=1'))
                self.assertEqual(data['rows'],[])
                self.assertIs(data['context']['hasTransit'],expected)
        finally:
            with db:
                db.execute('DELETE FROM flows WHERE received BETWEEN 100 AND 150')

    def test_landscape_uses_entire_window_without_peer_addresses(self):
        data=json.loads(self.get('/api/landscape?minutes=15'))
        self.assertEqual(data['used'],2201)
        self.assertEqual(data['volume'],2201*20000)
        self.assertEqual(data['rows'][0]['key'],'Unresolved')
        self.assertEqual(sum(b['up'] for b in data['rows'][0]['bins']),data['volume'])
        self.assertNotIn('10.0.0.7',json.dumps(data))

    def test_queries_export_and_health(self):
        result=json.loads(self.get('/api/flows?port=443&limit=50&offset=2150'))
        self.assertEqual((result['total'],len(result['flows'])),(2201,50))
        rows=list(csv.DictReader(io.StringIO(self.get('/api/flows.csv?port=443').decode())))
        self.assertEqual(len(rows),2201)
        self.assertEqual(json.loads(self.get('/api/health'))['status'],'healthy')
        endpoint=json.loads(self.get('/api/endpoint?ip=10.0.0.7'))
        self.assertEqual(endpoint['totals']['flows'],2201)
    def test_bad_queries_fail_before_csv_headers(self):
        for path in ('/api/flows?cidr=bad','/api/flows.csv?port=99999','/api/snapshot?minutes=nan','/api/sankey?direction=invalid',
                     '/api/flows?offset=99999999999999999999','/api/flows.csv?maxId=99999999999999999999',
                     '/api/conversation?id=99999999999999999999','/api/endpoints?offset=99999999999999999999'):
            with self.assertRaises(HTTPError) as error:self.get(path)
            self.assertEqual(error.exception.code,400)
            error.exception.close()
    def test_comparison_and_summary(self):
        data=json.loads(self.get('/api/snapshot?compare=1'))
        self.assertEqual(data['totals']['flows'],2201)
        self.assertEqual(data['previous']['totals']['flows'],0)
        self.assertEqual(len(data['series']),48)
    def test_sankey_uses_all_records_in_snapshot_window(self):
        snapshot=json.loads(self.get('/api/snapshot'))
        paths=json.loads(self.get(f"/api/sankey?start={snapshot['start']}&end={snapshot['end']}&direction=Egress"))['paths']
        self.assertEqual(sum(p['bytes'] for p in paths),2201*20000)
        self.assertEqual(json.loads(self.get('/api/sankey?direction=Ingress'))['paths'],[])
