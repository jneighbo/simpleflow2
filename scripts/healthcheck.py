#!/usr/bin/env python3
"""Exit 0 for a healthy collector; 1 for an alert or unreachable collector."""
import argparse
import json
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--url',default='http://127.0.0.1:8765/api/health')
a=p.parse_args()
try:
    with urlopen(a.url,timeout=5) as response: data=json.load(response)
    print(json.dumps(data));raise SystemExit(0 if not data.get('alerts') else 1)
except HTTPError as exc:
    print(exc.read().decode());raise SystemExit(1)
except (URLError,TimeoutError,OSError) as exc:
    print(json.dumps({'status':'unreachable','error':str(exc)}));raise SystemExit(1)
