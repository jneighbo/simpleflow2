import csv
import io
import json
import sqlite3
import struct
import tempfile
import threading
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from collector import Collector, Decoder
from operations import parse_args, make_handler
from test_collector import v5, message, flow_set, template, PAYLOAD
from test_biflow import biflow

PEER=('127.0.0.1',9000)

class SequenceCompatibilityTests(unittest.TestCase):
    def test_softflowd_end_counter_variable_sizes_and_options(self):
        d=Decoder('softflowd')
        for index,(seq,count) in enumerate([(8,7),(17,9),(29,12),(57,28),(85,28),(112,27),(121,9)]):
            sets=([flow_set(2,template())] if index==0 else [])+[flow_set(256,PAYLOAD*count)]
            d.decode(message(10,sets,seq=seq),PEER)
        options=struct.pack('!HHH',257,2,1)+struct.pack('!HHHH',149,4,34,4)
        d.decode(message(10,[flow_set(3,options),flow_set(257,struct.pack('!II',1,100))],seq=121),PEER)
        d.decode(message(10,[flow_set(256,PAYLOAD*3)],seq=124),PEER)
        self.assertEqual(d.stats['sequence_missing_records'],0)
        self.assertEqual(d.stats['sequence_resets_or_reordering'],0)

    def test_softflowd_loss_wrap_and_one_reordered_packet(self):
        d=Decoder('softflowd');key=(PEER,10,1)
        for seq,count in [(0xffffffff,2),(2,3),(1,1),(6,2)]:d._sequence(key,seq,count)
        self.assertEqual(d.stats['sequence_missing_records'],2)
        self.assertEqual(d.stats['sequence_resets_or_reordering'],1)

    def test_restart_resynchronizes_after_three_backtracks(self):
        d=Decoder();key=(PEER,10,1)
        for seq in [1000,0,1,2,3]:d._sequence(key,seq,1)
        self.assertEqual(d.stats['sequence_resynchronizations'],1)
        self.assertEqual(d.stats['sequence_missing_records'],0)
        self.assertEqual(d.sequences[key],4)

    def test_unknown_template_clears_expectation(self):
        d=Decoder('softflowd')
        d.decode(message(10,seq=1),PEER)
        d.decode(message(10,[flow_set(999,PAYLOAD)],seq=50),PEER)
        d.decode(message(10,[flow_set(256,PAYLOAD)],seq=51),PEER)
        self.assertEqual(d.stats['sequence_missing_records'],0)
        self.assertEqual(d.stats['unknown_template_active'],1)

    def test_standard_options_increment(self):
        d=Decoder();options=struct.pack('!HHH',257,2,1)+struct.pack('!HHHH',149,4,34,4)
        d.decode(message(10,[flow_set(3,options),flow_set(257,struct.pack('!II',1,100))],seq=0),PEER)
        d.decode(message(10,seq=1),PEER)
        self.assertEqual(d.stats['sequence_missing_records'],0)

class InvestigationTests(unittest.TestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory()
        self.path=Path(self.folder.name)/'flows.db'
        self.c=Collector('127.0.0.1',str(self.path),'10.0.0.0/8')
    def tearDown(self):
        self.c.db.close();self.folder.cleanup()
    def seed(self,count=2103):
        self.c.ingest_batch([(v5(sequence=i),PEER) for i in range(count)])

    def test_constellations_rank_before_capping_and_hide_peers(self):
        intel={f'peer{i}':{'asns':[{'asn':8},{'asn':2}]} for i in range(8)}
        intel['peer0']['asns'].reverse()
        intel.update({f'other{i}':{'asns':[{'asn':i+50}]} for i in range(8)})
        with self.c.db as db:
            db.executemany('INSERT INTO flows(received,direction,src,dst,bytes) VALUES (?,?,?,?,?)',
                [(100,'Ingress',f'peer{i}','home',100+i) for i in range(8)]+
                [(120,'Ingress',f'other{i}','home',i+1) for i in range(8)]+
                [(699,'Egress','home','peer0',50),(700,'Ingress','peer0','home',150),
                 (101,'Transit','peer1','peer0',900),(120,'Internal','home','home',30),
                 (110,'Egress','home','no-origin',90)])
        def read():return self.c.store.constellations(dict(start=100,end=700),intel)
        data=read()
        self.assertEqual((data['count'],data['used'],data['volume']),(10,18,1004))
        self.assertEqual(len(data['rows']),6)
        head,unknown=data['rows'][:2]
        self.assertEqual((head['key'],head['peerCount'],len(head['stars'])),('AS2 / AS8',8,6))
        self.assertEqual(head['bins'][0]['down'],828)
        self.assertEqual(head['bins'][59]['up'],50)
        self.assertEqual(unknown['key'],'Unresolved')
        self.assertEqual(unknown['bins'][1]['up'],90)
        self.assertEqual(head['stars'][0]['bytes'],150)
        self.assertEqual(head['stars'][0]['bins'][59]['up'],50)
        self.assertEqual(head['stars'][0]['id'],read()['rows'][0]['stars'][0]['id'])
        intel['peer0'].update(hostname='example.test',dnsStatus='resolved',dnsStale=False)
        intel['peer7'].update(hostname='stale.test',dnsStatus='resolved',dnsStale=True)
        details=self.c.store.constellations(dict(start=100,end=700,includePeers='1'),intel)
        stars=details['rows'][0]['stars']
        self.assertEqual((stars[0]['ip'],stars[0]['hostname']),('peer0','example.test'))
        self.assertEqual(stars[0]['id'],head['stars'][0]['id'])
        self.assertEqual(stars[1]['ip'],'peer7')
        self.assertNotIn('hostname',stars[1])
        self.assertNotIn('home',json.dumps(details))
        self.assertNotIn('example.test',json.dumps(read()))
        self.assertNotIn('peer0',json.dumps(data))
        self.assertNotIn('home',json.dumps(data))
        self.assertEqual(self.c.store.constellations(dict(start=1,end=10),{})['rows'],[])

    def test_landscape_groups_external_origins_across_directions(self):
        intel={'a':{'asns':[{'asn':3},{'asn':1}]},'b':{'asns':[{'asn':1},{'asn':3}]}}
        with self.c.db as db:
            db.executemany('INSERT INTO flows(received,direction,src,dst,bytes) VALUES (?,?,?,?,?)',[
                (100,'Ingress','a','home',90),(159,'Egress','home','b',10),
                (160,'Egress','home','unknown',20),(999,'Ingress','b','home',30),
                (1000,'Ingress','a','home',10),(300,'Internal','a','b',200)])
        data=self.c.store.landscape(dict(start=100,end=1000),intel)
        self.assertEqual((data['count'],data['used'],data['volume']),(2,4,150))
        first,second=data['rows']
        self.assertEqual(first['key'],'AS1 / AS3')
        self.assertEqual(first['bins'][0],dict(down=90,up=10))
        self.assertEqual(first['bins'][14]['down'],30)
        self.assertEqual(second['bins'][1]['up'],20)
        self.assertEqual(self.c.store.landscape(dict(start=1,end=10),{})['rows'],[])

    def test_full_history_paging_csv_and_exact_totals(self):
        self.seed();store=self.c.store
        page=store.query({'limit':50,'offset':2050,'sort':'received'})
        self.assertEqual(page['total'],2103);self.assertEqual(len(page['flows']),50)
        csv_rows=list(csv.DictReader(io.StringIO(b''.join(store.csv({})).decode())))
        self.assertEqual(len(csv_rows),2103)
        self.assertEqual(len({r['id'] for r in csv_rows}),2103)
        self.assertEqual(sum(int(r['bytes']) for r in csv_rows),2103*20000)
        summary=self.c.snapshot();self.assertEqual(len(summary['flows']),50)
        self.assertEqual(summary['totals']['flows'],2103)
        self.assertEqual(summary['topDevices'],[dict(ip='10.0.0.7',downloadBytes=0,uploadBytes=2103*20000,bytes=2103*20000)])
        self.assertAlmostEqual(sum(b['egress'] for b in summary['series'])*75/8,2103*20000)

    def test_top_devices_rank_internet_traffic_for_the_selected_window(self):
        now=time.time()
        base=Decoder().decode(v5(),PEER)[0]
        remote='203.0.113.42'
        def flow(src,dst,size,when=now):
            return dict(base,src=src,dst=dst,bytes=size,received=when)
        records=[flow(remote,f'10.0.0.{i}',i*100) for i in range(1,7)]
        records.extend([
            flow('10.0.0.1',remote,550),     # First by combined usage.
            flow('10.0.0.2','10.0.0.3',9000),
            flow(remote,'198.51.100.1',9000),
            flow('10.0.0.2',remote,9000,now-3600),
        ])
        with patch.object(self.c.decoder,'decode',return_value=records):
            self.c.ingest(v5(),PEER)
        devices=self.c.snapshot(minutes=15)['topDevices']
        self.assertEqual([r['ip'] for r in devices],[f'10.0.0.{i}' for i in (1,6,5,4,3)])
        self.assertEqual(devices[0],dict(ip='10.0.0.1',downloadBytes=100,uploadBytes=550,bytes=650))
        self.assertEqual(devices[-1],dict(ip='10.0.0.3',downloadBytes=300,uploadBytes=0,bytes=300))
        self.assertEqual(self.c.snapshot(params={'start':now-1800,'end':now})['topDevices'],[])

    def test_sankey_normalizes_biflow_and_counts_multi_origin_once(self):
        self.c.ingest(biflow(),PEER)
        device,peer='10.0.0.7','203.0.113.42'
        intel={device:dict(hostname='kitchen.local'),peer:dict(asns=[
            dict(asn=64501,holder='Example'),dict(asn=64500,holder='Example')])}
        for direction,size in [('all',11000),('Ingress',9000),('Egress',2000)]:
            data=self.c.store.sankey({'direction':direction},intel)
            self.assertEqual(data['paths'],[dict(device=device,service='HTTPS',network='AS64500 / AS64501',bytes=size)])
            self.assertEqual(data['deviceNames'],{device:'kitchen.local'})
            self.assertEqual(data['networkNames'],{'AS64500 / AS64501':'Example'})
        self.assertEqual(self.c.store.sankey({}, {})['paths'][0]['network'],peer)

    def test_sankey_bounds_all_columns_without_losing_traffic(self):
        now=time.time()
        rows=[(now,f'10.0.0.{i}',f'203.0.113.{i}','Egress',f'Service {i}',i) for i in range(1,8)]
        rows.extend([
            (now,'10.0.0.1','10.0.0.2','Internal','Local',1000),
            (now,'203.0.113.1','203.0.113.2','Transit','Transit',1000),
            (now-3600,'10.0.0.8','203.0.113.8','Egress','Old',1000),
            (now,'10.0.0.8','203.0.113.8','Egress','Unused',0),
        ])
        with self.c.db as db:
            db.executemany('INSERT INTO flows(received,src,dst,direction,application,bytes) VALUES(?,?,?,?,?,?)',rows)
        paths=self.c.store.sankey({'minutes':15},{})['paths']
        self.assertEqual(len(paths),6)
        self.assertEqual(sum(p['bytes'] for p in paths),28)
        self.assertIn(dict(device=None,service=None,network=None,bytes=3),paths)
        self.assertEqual(self.c.store.sankey({'start':now-120,'end':now},{})['paths'],[])

    def test_filter_combinations_and_cached_intelligence(self):
        self.seed(3)
        intel={'203.0.113.42':dict(hostname='=danger.example',asns=[dict(asn=64500,holder='Example Network')],prefix='203.0.113.0/24')}
        for filters in [{'q':'danger'},{'q':'AS64500'},{'cidr':'10.0.0.0/8','port':443,'flags':'SYN,ACK','protocol':'TCP'},{'asn':'AS64500'},{'q':'203.0.113.0/24'}]:
            self.assertEqual(self.c.store.query(filters,intel)['total'],3)
        for filters in [{'port':53},{'flags':'RST'},{'cidr':'192.168.0.0/16'},{'q':"' OR 1=1 --"},{'asn':64501}]:
            self.assertEqual(self.c.store.query(filters,intel)['total'],0)
        data=b''.join(self.c.store.csv({},intel)).decode()
        self.assertIn("'=danger.example",data)
        for filters in [{'port':99999},{'flags':'INVALID'},{'cidr':'garbage'},{'start':100,'end':50},{'minutes':'nan'}]:
            with self.assertRaises(ValueError):self.c.store.query(filters)

    def test_combined_filters_have_independent_matches_in_query_and_csv(self):
        self.seed(2)
        intel={'203.0.113.42':dict(hostname='edge.example',dnsStatus='resolved',bgpStatus='resolved',
                                  asns=[dict(asn=64500,holder='Example')])}
        for asn,query,expected in [('64501','edge.example',0),('64500','TCP',2),('64500','absent',0)]:
            params=dict(asn=asn,q=query)
            self.assertEqual(self.c.store.query(params,intel)['total'],expected)
            rows=list(csv.DictReader(io.StringIO(b''.join(self.c.store.csv(params,intel)).decode())))
            self.assertEqual(len(rows),expected)
            if rows:
                self.assertEqual(rows[0]['dstDnsStatus'],'resolved')
                self.assertEqual(rows[0]['dstBgpStatus'],'resolved')

    def test_destination_origin_matches_the_chart_not_reverse_traffic(self):
        self.c.ingest(biflow(),PEER)
        intel={'203.0.113.42':dict(asns=[dict(asn=64501),dict(asn=64500)])}
        row=self.c.store.asn_ranking({},intel)[1]
        self.assertEqual(row['name'],'AS64500 / AS64501')
        result=self.c.store.query(dict(destinationOrigin=row['name']),intel)
        self.assertEqual((result['total'],result['bytes']),(1,row['bytes']))
        self.assertEqual(result['destinationOrigin'],row['name'])
        self.assertEqual(self.c.store.query(dict(asn=64500),intel)['total'],2)

    def test_every_destination_group_round_trips_through_query_and_csv(self):
        self.c.ingest(biflow(),PEER)
        local,known,empty,uncached,single='10.0.0.7','203.0.113.42','203.0.113.43','203.0.113.44','203.0.113.45'
        base=Decoder().decode(v5(),PEER)[0]
        with patch.object(self.c.decoder,'decode',return_value=[dict(base,dst=ip) for ip in (empty,uncached,single)]):
            self.c.ingest(v5(),PEER)
        intel={local:dict(hostname='device.example'),empty:dict(asns=[]),
               known:dict(asns=[dict(asn=64501),dict(asn=64500)]),single:dict(asns=[dict(asn=64500)])}
        expected={'Unknown / local':{local,empty,uncached},'AS64500 / AS64501':{known},'AS64500':{single}}
        store=self.c.store
        rows=store.asn_ranking({},intel)
        self.assertEqual({r['name'] for r in rows},set(expected))
        for row in rows:
            with self.subTest(label=row['name']):
                params={'destinationOrigin':row['name']}
                result=store.query(params,intel)
                self.assertEqual((result['total'],result['bytes']),(row['flows'],row['bytes']))
                self.assertEqual({r['dst'] for r in result['flows']},expected[row['name']])
                exported=list(csv.DictReader(io.StringIO(b''.join(store.csv(params,intel)).decode())))
                self.assertEqual([int(r['id']) for r in exported],[r['id'] for r in result['flows']])
        # With enrichment disabled there are no cached addresses to match against.
        self.assertEqual(store.query({'destinationOrigin':'Unknown / local'}, {})['total'],5)

    def test_counter_sums_cannot_discard_a_batch_or_break_reports(self):
        large=(1<<63)-1
        self.c.ingest_batch([(biflow(sequence=i,reverse_bytes=large,reverse_packets=large),PEER)
                             for i in range(2)]+[(v5(),PEER)])
        self.assertEqual(self.c.stats['storage_errors'],0)
        self.assertEqual(self.c.snapshot()['totals']['flows'],5)
        self.assertEqual(self.c.store.query({})['total'],5)
        self.assertEqual(self.c.store.endpoints({})['total'],2)
        self.assertGreater(self.c.store.endpoint('10.0.0.7',{})['endpoint']['receivedBytes'],large)
        self.assertGreater(self.c.store.sankey({}, {})['paths'][0]['bytes'],large)
        self.assertEqual(sum(b['flows'] for b in self.c.store.history()['buckets']),5)
        rows=list(csv.DictReader(io.StringIO(b''.join(self.c.store.csv({})).decode())))
        self.assertEqual(sorted(int(r['bytes']) for r in rows),[2000,2000,20000,large,large])

    def test_snapshot_windows_are_adjacent_and_rankings_are_aligned(self):
        self.seed(1)
        with patch.object(self.c.store,'asn_ranking',wraps=self.c.store.asn_ranking) as ranking:
            result=self.c.snapshot(params={'minutes':15,'compare':1})
        self.assertEqual(result['end']-result['start'],900)
        self.assertEqual(result['previous']['end'],result['start'])
        self.assertEqual(ranking.call_args.args[0]['end'],result['end'])

    def test_overview_totals_and_rankings_share_one_read_transaction(self):
        end=time.time()
        params={'start':end-900,'end':end,'compare':1}
        self.c.ingest_batch([(v5(),PEER,end-30),(v5(sequence=1),PEER,end-930)])
        rank=self.c.store.asn_ranking

        def rank_after_commit(*args,**kwargs):
            # The writer commits two queued records after the totals have been read.
            # Their timestamps put them inside the frozen current and previous windows.
            self.c.ingest_batch([(v5(sequence=2),PEER,end-10),(v5(sequence=3),PEER,end-910)])
            return rank(*args,**kwargs)

        with patch.object(self.c.store,'asn_ranking',side_effect=rank_after_commit):
            first=self.c.snapshot(params=params)
        second=self.c.snapshot(params=params)
        for result,count in [(first,1),(second,2)]:
            self.assertEqual(result['totals']['flows'],count)
            self.assertEqual(result['previous']['totals']['flows'],count)
            self.assertEqual(sum(row['flows'] for row in result['destinationAsns']),count)
            self.assertEqual(sum(row['bytes'] for row in result['destinationAsns']),count*20000)
            self.assertEqual(result['totals']['bytes'],count*20000)

    def test_overview_uses_the_same_filters_and_cached_origins_across_panels(self):
        end=time.time()
        self.c.ingest_batch([(biflow(),PEER,end-30),(biflow(sequence=1),PEER,end-930)])
        intel={'203.0.113.42':{'asns':[{'asn':64500}]}}
        params={'start':end-900,'end':end,'compare':1,'direction':'Egress','asn':'64500'}
        with patch.object(self.c,'intelligence',return_value=intel) as cache:
            result=self.c.snapshot(params=params)
        cache.assert_called_once()
        self.assertEqual(result['totals']['bytes'],2000)
        self.assertEqual(result['previous']['totals']['bytes'],2000)
        self.assertEqual([(r['name'],r['bytes']) for r in result['destinationAsns']],[('AS64500',2000)])

    def test_self_traffic_counts_one_direction_and_empty_counters_are_zero(self):
        self.seed(1)
        with self.c.db as db:db.execute('UPDATE flows SET dst=src')
        endpoint=self.c.store.endpoints({})['endpoints'][0]
        self.assertEqual((endpoint['directions'],endpoint['packets']),(1,25))
        self.assertEqual((endpoint['sent'],endpoint['receivedBytes']),(20000,20000))
        empty=self.c.store.endpoint('10.0.0.8',{})['endpoint']
        self.assertEqual((empty['sent'],empty['receivedBytes']),(0,0))

    def test_stable_page_anchor_ignores_new_ingestion(self):
        self.seed(120)
        first=self.c.store.query({'limit':50})
        self.c.ingest(v5(sequence=120),PEER)
        second=self.c.store.query({k:first[k] for k in ('start','end','maxId')}|{'offset':50,'limit':50})
        self.assertEqual(second['total'],120)
        self.assertFalse({r['id'] for r in first['flows']} & {r['id'] for r in second['flows']})

    def test_endpoint_and_conversation_retrieve_both_directions(self):
        self.c.ingest(biflow(),PEER)
        self.assertEqual(self.c.snapshot()['topDevices'],[dict(ip='10.0.0.7',downloadBytes=9000,uploadBytes=2000,bytes=11000)])
        e=self.c.store.endpoint('10.0.0.7',{})
        self.assertEqual((e['endpoint']['sent'],e['endpoint']['receivedBytes']),(2000,9000))
        self.assertEqual(e['peers'][0]['name'],'203.0.113.42')
        pair=self.c.store.conversation(e['flows'][0]['id'])
        self.assertTrue(pair['paired']);self.assertEqual(len(pair['records']),2)
        self.assertIsNone(self.c.store.conversation(99999))

    def test_endpoint_totals_chart_and_peers_share_one_read_transaction(self):
        end=time.time()
        params={'start':end-900,'end':end}
        self.c.ingest_batch([(v5(),PEER,end-30)])
        store=self.c.store
        connect=store.connect
        reads=0

        def commit_during_read(sql):
            nonlocal reads
            if sql.lstrip().upper().startswith('SELECT'):
                reads+=1
                if reads==2:
                    # Commit through the collector's separate WAL writer after the first read.
                    self.c.ingest_batch([(v5(sequence=1),PEER,end-10)])

        @contextmanager
        def interleaved_reader():
            with connect() as db:
                db.set_trace_callback(commit_during_read)
                yield db

        with patch.object(store,'connect',interleaved_reader):
            first=store.endpoint('10.0.0.7',params)
        second=store.endpoint('10.0.0.7',params)
        for result,count in ((first,1),(second,2)):
            self.assertEqual(result['totals']['flows'],count)
            self.assertEqual(result['totals']['bytes'],count*20000)
            self.assertEqual(result['endpoint']['sent'],count*20000)
            self.assertEqual(sum(b['flows'] for b in result['series']),count)
            self.assertEqual(result['peers'],[dict(name='203.0.113.42',flows=count,bytes=count*20000)])

    def test_rollups_survive_raw_expiration_and_restart(self):
        self.seed(3)
        self.c.db.execute('DELETE FROM flows');self.c.db.commit()
        self.assertEqual(self.c.snapshot()['totals']['flows'],0)
        self.assertEqual(sum(r['flows'] for r in self.c.store.history()['buckets']),3)
        self.c.db.close();self.c=Collector('127.0.0.1',str(self.path),'10.0.0.0/8')
        self.assertEqual(sum(r['flows'] for r in self.c.store.history()['buckets']),3)

    def test_reader_transaction_does_not_block_writer(self):
        self.seed(2)
        with self.c.store.connect() as reader:
            reader.execute('BEGIN');reader.execute('SELECT COUNT(*) FROM flows').fetchone()
            completed=threading.Event()
            thread=threading.Thread(target=lambda:(self.c.ingest(v5(sequence=2),PEER),completed.set()))
            thread.start();self.assertTrue(completed.wait(2));thread.join()
            self.assertEqual(reader.execute('SELECT COUNT(*) FROM flows').fetchone()[0],2)
        self.assertEqual(self.c.store.query({})['total'],3)

    def test_health_recent_errors_and_recovery(self):
        self.c.ingest(b'bad',PEER)
        self.assertIn('decode',[a['id'] for a in self.c.health()['alerts']])
        self.c.events.clear();self.c.started=time.time()-500
        self.assertIn('exporter-silent',[a['id'] for a in self.c.health()['alerts']])
        self.c.ingest(v5(),PEER)
        self.assertEqual(self.c.health()['alerts'],[])

    def test_storage_errors_are_not_decoder_errors(self):
        real=self.c.db
        class FailingDB:
            execute=real.execute
            def executemany(self,*args):raise sqlite3.OperationalError('disk full')
            def rollback(self):real.rollback()
        self.c.db=FailingDB()
        try:self.c.ingest(v5(),PEER)
        finally:self.c.db=real
        self.assertEqual(self.c.stats['storage_errors'],1)
        self.assertEqual(self.c.stats['malformed_datagrams'],0)
        self.assertEqual(self.c.stats['storage_dropped_records'],1)

class MigrationAndConfigTests(unittest.TestCase):
    def test_legacy_schema_migrates_without_losing_records(self):
        with tempfile.TemporaryDirectory() as folder:
            path=str(Path(folder)/'old.db');db=sqlite3.connect(path)
            db.execute('CREATE TABLE flows (id INTEGER PRIMARY KEY,received REAL,bytes INTEGER,packets INTEGER,protocol TEXT,src TEXT,dst TEXT,data TEXT)')
            r=Decoder().decode(v5(),PEER)[0];r['direction']='Egress'
            db.execute('INSERT INTO flows VALUES (?,?,?,?,?,?,?,?)',(42,r['received'],r['bytes'],r['packets'],r['protocol'],r['src'],r['dst'],json.dumps(r)));db.commit();db.close()
            c=Collector('127.0.0.1',path,'10.0.0.0/8')
            self.assertEqual(c.store.query({'port':443})['flows'][0]['id'],42)
            self.assertEqual(sum(r['flows'] for r in c.store.history()['buckets']),1);c.db.close()

    def test_config_and_cli_override(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/'config.json';p.write_text(json.dumps(dict(udp_port=22055,sequence_mode='softflowd',no_asn=True)))
            args=parse_args(Path(folder),['--config',str(p),'--udp-port','22056'])
            self.assertEqual((args.udp_port,args.sequence_mode,args.no_asn),(22056,'softflowd',True))
            p.write_text('{"no_asn":"false"}')
            with self.assertRaises(ValueError):parse_args(Path(folder),['--config',str(p)])
