"""Summary lifetimes, upgrades, and distinct raw-flow retention."""
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from collector import Collector
from storage import history_floor
from test_biflow import biflow
from test_collector import v5


PEER = ('127.0.0.1', 9999)


def utc(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp())


class HistoryRetentionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'test.sqlite3'
        clock = patch('collector.time.time', return_value=utc('2026-01-15T10:59'))
        self.clock = clock.start()
        self.addCleanup(clock.stop)
        self.open()

    def open(self):
        self.c = Collector(PEER[0], str(self.path), '10.0.0.0/8')
        self.addCleanup(self.c.db.close)

    def count(self, table):
        return self.c.db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]

    def test_seconds_to_months_and_year_boundary(self):
        self.c.ingest(biflow(), PEER)
        self.clock.return_value = utc('2026-01-15T11:01')
        self.c.ingest(v5(), PEER)
        self.assertEqual(self.count('rollups'), 3)
        self.assertEqual(self.count('hourly_rollups'), 3)
        self.clock.return_value = utc('2026-07-15T10:54')
        self.c.ingest_batch([])
        self.assertEqual(self.count('flows'), 0)
        self.assertEqual(self.count('rollups'), 3)
        self.clock.return_value = utc('2026-07-15T10:56')
        self.c.ingest_batch([])
        self.assertEqual(self.count('rollups'), 1)
        self.assertEqual(self.count('hourly_rollups'), 3)
        self.c.db.close()
        self.clock.return_value = utc('2026-12-01T10:00')
        self.open()
        self.assertEqual(self.count('rollups'), 0)
        hourly = self.c.store.history(365)['buckets']
        self.assertEqual([b['bytes'] for b in hourly if b['observed']], [11000, 20000])
        self.clock.return_value = utc('2027-01-15T10:01')
        self.c.ingest_batch([])
        self.assertEqual(self.count('hourly_rollups'), 1)
        self.clock.return_value = utc('2027-01-15T11:02')
        self.c.ingest_batch([])
        self.assertEqual(self.count('hourly_rollups'), 0)

    def test_legacy_summary_backfill_then_late_batch_and_restart(self):
        # An upgrade must work even if the raw record cap has pruned all sources.
        db = self.c.db
        hour = utc('2026-01-15T10:00')
        with db:
            db.execute('DROP TABLE hourly_rollups')
            db.executemany('INSERT INTO rollups VALUES (?,?,?,?,?,?)', [
                (hour, 'Ingress', 'TCP', 0, 0, 1),
                (hour+300, 'Ingress', 'TCP', 110, 12, 3),
                (hour+600, 'Egress', 'UDP', 220, 25, 2),
            ])
        db.close()
        self.open()
        self.c.ingest_batch([(v5(), PEER, hour+350), (v5(sequence=1), PEER, hour+375)])
        self.c.db.close()
        self.open()
        self.assertEqual(self.count('hourly_rollups'), 3)
        rows = self.c.store.history(1)['buckets']
        self.assertEqual(rows[-1], dict(time=hour, bytes=40330, packets=87, flows=8, observed=True))
        fine = self.c.store.history(1, '5m')['buckets']
        self.assertEqual(len(fine), 288)
        self.assertTrue(fine[-12]['observed'])
        self.assertEqual(fine[-12]['bytes'], 0)
        self.assertFalse(fine[-1]['observed'])
        self.assertEqual([sum(b[k] for b in fine) for k in ('bytes','packets','flows')], [40330,87,8])

    def test_summary_failure_rolls_back_every_tier(self):
        self.c.db.execute("""CREATE TRIGGER fail_hour BEFORE INSERT ON hourly_rollups
                             BEGIN SELECT RAISE(ABORT,'simulated failure'); END""")
        self.c.ingest(v5(), PEER)
        self.assertEqual(self.c.stats['storage_errors'], 1)
        for table in ('flows', 'rollups', 'hourly_rollups'):
            self.assertEqual(self.count(table), 0)
        self.c.db.execute('DROP TRIGGER fail_hour')
        self.c.ingest(v5(sequence=1), PEER)
        for table in ('flows', 'rollups', 'hourly_rollups'):
            self.assertEqual(self.count(table), 1)

    def test_calendar_month_end_leap_day_and_bounded_pages(self):
        # Additional days beyond the shorter month must never move expiry backwards.
        feb = utc('2024-02-29T23:55')
        self.assertEqual(history_floor(utc('2024-08-29T23:54'), 6, 300), feb)
        for stamp in ('2024-08-29T23:59','2024-08-30T00:00','2024-08-31T13:00'):
            self.assertEqual(history_floor(utc(stamp), 6, 300), feb+300)
        self.clock.return_value = utc('2024-12-01T10:03')
        self.assertEqual(len(self.c.store.history(366)['buckets']), 366*24)
        self.clock.return_value = utc('2025-12-01T10:03')
        self.assertEqual(len(self.c.store.history(366)['buckets']), 365*24)
        self.assertEqual(len(self.c.store.history(30, offset_days=360)['buckets']), 5*24)
        with self.assertRaises(ValueError):
            self.c.store.history(1, '5m', 190)

    def test_history_offsets_and_recorded_gaps(self):
        now = self.clock.return_value
        self.c.ingest_batch([(v5(sequence=i), PEER, now-age*86400) for i,age in enumerate((0,30,64,200))])
        for resolution in ('hour','5m'):
            current = self.c.store.history(30, resolution)
            prior = self.c.store.history(30, resolution, 30)
            self.assertEqual(prior['end'], current['start'])
            self.assertTrue(prior['hasEarlier'])
            self.assertEqual(sum(b['bytes'] for b in prior['buckets']), 20000)
            self.assertEqual(sum(b['bytes'] for b in current['buckets']), 20000)
        self.assertFalse(self.c.store.history(30, '5m', 60)['hasEarlier'])
        self.assertTrue(self.c.store.history(30, 'hour', 60)['hasEarlier'])
        self.assertEqual(sum(b['flows'] for b in self.c.store.history(365)['buckets']), 4)
