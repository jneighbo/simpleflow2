import csv
import io
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError
from collector import Collector
from operations import make_handler
from test_collector import v5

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
