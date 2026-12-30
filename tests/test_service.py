"""Exercise startup, UDP delivery, and graceful shutdown with isolated local files."""
from contextlib import contextmanager
import csv
import io
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import URLError
from urllib.request import urlopen

from test_biflow import biflow


class ServiceTests(unittest.TestCase):
    @contextmanager
    def service(self, udp_port, *args):
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / 'data'
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                port = sock.getsockname()[1]
            self.base = f'http://127.0.0.1:{port}/api/'
            command = [
                sys.executable, '-B', str(root / 'collector.py'),
                '--db', str(data / 'flows.db'), '--alert-log', str(data / 'alerts.jsonl'),
                '--no-rdns', '--no-asn', '--udp-host', '127.0.0.1', '--udp-port', str(udp_port),
                '--http-host', '127.0.0.1', '--http-port', str(port), *args,
            ]
            with subprocess.Popen(command, cwd=folder, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True) as process:
                try:
                    deadline = time.monotonic() + 5
                    while process.poll() is None and time.monotonic() < deadline:
                        try:
                            self.get('health')
                            break
                        except URLError:
                            time.sleep(.03)
                    else:
                        self.fail('Local test collector did not become ready')
                    yield data
                finally:
                    if process.poll() is None:
                        process.terminate()
                    try:
                        log, _ = process.communicate(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.communicate()
                        self.fail('Collector did not shut down')
                    self.assertEqual(process.returncode, 0, log)

    def get(self, path):
        with urlopen(self.base + path, timeout=2) as response:
            return response.read()

    def test_demo_does_not_bind_udp_or_create_collector_files(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as occupied:
            occupied.bind(('127.0.0.1', 0))
            with self.service(occupied.getsockname()[1], '--demo') as data:
                self.assertEqual(json.loads(self.get('health'))['status'], 'demo')
                self.assertEqual(json.loads(self.get('snapshot'))['mode'], 'demo')
                self.assertFalse(data.exists())

    def test_udp_writer_recovers_and_serves_both_directions(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.bind(('127.0.0.1', 0))
            address = sock.getsockname()
        with self.service(address[1]), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
            sender.sendto(b'invalid', address)
            sender.sendto(biflow(), address)
            deadline = time.monotonic() + 5
            while not json.loads(self.get('flows'))['total'] and time.monotonic() < deadline:
                time.sleep(.03)
            snapshot = json.loads(self.get('snapshot'))
            self.assertEqual(snapshot['exporter']['stats']['malformed_datagrams'], 1)
            self.assertEqual(snapshot['exporter']['udpHost'], '127.0.0.1')
            self.assertEqual(snapshot['totals']['flows'], 2)
            self.assertEqual(snapshot['totals']['bytes'], 11000)
            self.assertEqual(snapshot['interfaces'][0]['flows'], 2)
            for counter in ('ingress', 'egress', 'observedBps'):
                self.assertAlmostEqual(snapshot['interfaces'][0][counter], snapshot['totals']['bps'])
            window=f"start={snapshot['start']}&end={snapshot['end']}"
            interfaces=json.loads(self.get('interfaces?'+window))
            self.assertEqual(interfaces['interfaces'],snapshot['interfaces'])
            paths = json.loads(self.get('sankey?direction=Ingress'))['paths']
            self.assertEqual(sum(p['bytes'] for p in paths), 9000)
            rows = list(csv.DictReader(io.StringIO(self.get('flows.csv?direction=Egress').decode())))
            self.assertEqual([r['bytes'] for r in rows], ['2000'])
