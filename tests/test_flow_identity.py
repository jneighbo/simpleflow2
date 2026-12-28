"""A conversation link must never start identifying a later export."""
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from collector import Collector, Decoder
from test_biflow import biflow
from test_collector import flow_set, message, template, v5

PEER = ('127.0.0.1', 9000)


class FlowIdentityTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'flows.db'

    def open_collector(self):
        collector = Collector(PEER[0], str(self.path), '10.0.0.0/8')
        self.addCleanup(collector.db.close)
        return collector

    def test_template_only_cleanup_then_new_traffic_and_restart(self):
        with patch('collector.time.time', return_value=1_700_000_000) as clock:
            c = self.open_collector()
            c.ingest(v5(), PEER)
            self.assertEqual(c.store.conversation(1)['records'][0]['bytes'], 20_000)
            clock.return_value += 25 * 3600
            c.ingest(message(10, [flow_set(2, template())]), PEER)
            self.assertIsNone(c.store.conversation(1))

            c.ingest(biflow(), PEER)
            self.assertIsNone(c.store.conversation(1))
            records = c.store.conversation(2)['records']
            self.assertEqual([(r['id'], r['bytes']) for r in records], [(2, 2000), (3, 9000)])
            clock.return_value += 25 * 3600
            c.ingest(message(10, [flow_set(2, template())]), PEER)
            c.db.close()
            c = self.open_collector()
            c.ingest(v5(), PEER)
            for old in (1, 2, 3):
                self.assertIsNone(c.store.conversation(old))
            self.assertEqual(c.store.conversation(4)['records'][0]['bytes'], 20_000)

    def test_legacy_upgrade_preserves_existing_ids_and_avoids_expired_links(self):
        db = sqlite3.connect(self.path)
        db.execute('CREATE TABLE flows (id INTEGER PRIMARY KEY, received REAL, bytes INTEGER, '
                   'packets INTEGER, protocol TEXT, src TEXT, dst TEXT, data TEXT)')
        row = Decoder().decode(v5(), PEER)[0]
        row['direction'] = 'Egress'
        db.execute('INSERT INTO flows VALUES (?,?,?,?,?,?,?,?)',
                   (42, row['received'], row['bytes'], row['packets'], row['protocol'],
                    row['src'], row['dst'], json.dumps(row)))
        db.commit()
        db.close()

        c = self.open_collector()
        self.assertEqual(c.store.conversation(42)['records'][0]['bytes'], 20_000)
        c.ingest(biflow(), PEER)
        self.assertIsNone(c.store.conversation(43))
        newest = c.db.execute('SELECT MAX(id) FROM flows').fetchone()[0]
        self.assertGreater(newest, 43)
        self.assertLess(newest, 1 << 53)
        self.assertEqual(len(c.store.conversation(newest)['records']), 2)
        # Simulate an older writer allocating a row above the saved counter.
        c.db.execute('UPDATE flows SET id=? WHERE id=?', (newest+1, newest))
        c.db.commit()
        c.ingest(v5(), PEER)
        self.assertEqual(c.store.conversation(newest+2)['records'][0]['bytes'], 20_000)

    def test_upgrade_when_legacy_table_already_expired_every_row(self):
        c = self.open_collector()
        c.ingest(v5(), PEER)
        self.assertIsNotNone(c.store.conversation(1))
        with c.db:
            c.db.execute('DELETE FROM flows')
            # Reproduce the old schema, which tracked rollups but no IDs.
            c.db.execute("DELETE FROM storage_meta WHERE key='last_flow_id'")
        c.db.close()
        c = self.open_collector()
        c.ingest(biflow(), PEER)
        self.assertIsNone(c.store.conversation(1))
        self.assertEqual(c.store.query({})['total'], 2)

    def test_failed_insert_rolls_back_reservation(self):
        c = self.open_collector()
        c.db.execute("""CREATE TRIGGER fail_second BEFORE INSERT ON flows WHEN NEW.id=2
                        BEGIN SELECT RAISE(ABORT, 'simulated failure'); END""")
        c.ingest(biflow(), PEER)
        self.assertEqual(c.stats['storage_errors'], 1)
        self.assertIsNone(c.store.conversation(1))
        c.db.execute('DROP TRIGGER fail_second')
        c.ingest(v5(), PEER)
        self.assertEqual(c.store.conversation(1)['records'][0]['bytes'], 20_000)
