# Operating SimpleFlow

## pfSense / softflowd

1. Copy `config/pfsense.example.json` to `.data/config.json` and edit `exporter` to the **source address pfSense uses for export**, not the collector destination. Set `networks` to the internal IPv4/IPv6 CIDRs you want classified as internal.
2. Configure pfSense softflowd to export IPFIX (version 10), with bidirectional flows enabled, to the collector machine's LAN address on UDP 22055. Keep periodic template refresh enabled. Choose capture interfaces deliberately: observing the same traffic on both sides of the firewall can double count it, and NAT changes which addresses are visible.
3. Start `python3 collector.py --config .data/config.json`, then open `http://127.0.0.1:8765`.
4. Diagnostics should show IPFIX templates and increasing accepted datagrams and decoded directions. Immediately after a restart, data without its template may be skipped until templates refresh.

The example uses `sequence_mode: "softflowd"` for the legacy softflowd behavior observed with pfSense: IPFIX headers count through the current packet and exclude options records. The default `standard` mode follows RFC 7011 and counts prior data records, including options. This is explicit configuration, not a guess from one packet. Use standard mode for a standards-compliant exporter. Both modes handle counter wrap and tolerate isolated reordering; three backwards observations rebase the sequence tracker without inventing a large loss. Gaps remain estimates. Unknown-template messages invalidate the sequence expectation until decoding resumes.

## Configuration

JSON keys use underscores. CLI flags use hyphens and override the file. Unknown keys and incorrect types fail at startup.

| Key | Default | Meaning |
| --- | --- | --- |
| `exporter` | `127.0.0.1` | Single allowed exporter source IPv4 |
| `udp_host`, `udp_port` | `0.0.0.0`, `2055` | UDP listener |
| `http_host`, `http_port` | `127.0.0.1`, `8080` | Dashboard listener |
| `http_allow` | Empty | Optional IPv4 address or CIDR allowed to access the dashboard and API. An empty value permits any client that can reach the listener. |
| `name` | `edge-router-01` | Display label |
| `networks` | RFC 1918 networks | Comma-separated internal CIDRs |
| `sequence_mode` | `standard` | `standard` or `softflowd` |
| `retention_hours` | `24` | Raw retention, 1–720 hours |
| `max_records` | `250000` | Raw record cap, 1,000–10,000,000 |
| `silence_seconds` | `120` | Valid-export inactivity alert threshold |
| `queue_size` | `4096` | Bounded UDP datagram queue, 64–65,536 |
| `db` | `.data/flows.sqlite3` in the checkout | Raw records and summary counters |
| `alert_log` | `.data/alerts.jsonl` in the checkout | Rotating local alert event log |
| `no_rdns`, `no_asn` | `false` | Disable DNS or RIPEstat enrichment |
| `demo` | `false` | Serve simulated dashboard data over HTTP only. No UDP collection, database access, or lookups. |

The pfSense example uses seven days and one million raw records. The row cap can shorten that window at high flow rates.

### Summary retention

SimpleFlow keeps five-minute summaries for six calendar months and hourly summaries for twelve calendar months. Both windows use UTC receipt buckets. The collector writes both resolutions together, grouped by direction and protocol, so the raw record cap and the expiry of five-minute counters leave hourly totals intact. These summaries contain byte, packet and flow counts without individual endpoint addresses.

The collector expires old summary buckets at startup and during ingestion cleanup. Each bucket expires when its start reaches the age limit. If the earlier month is shorter, the cutoff stops at the end of that month until the next month begins. Upgrades seed the hourly table once from retained five-minute counters before pruning. Gaps remain where no observations survived.

Reverse DNS uses your OS resolver. ASN lookup sends public endpoint IPs to RIPEstat; private and special IPs stay local. Use `no_asn: true` to disable it. Name/ASN searches use current cached enrichment, not historical ownership. Endpoints without a cached lookup do not match an origin-AS filter yet.

## Automatic startup

Stop a foreground collector before installing a service that uses the same ports/database. The generator validates the configuration and uses absolute paths. No root is needed.

```sh
# Preview the service file under .data/ without installing it:
python3 scripts/service.py --config .data/config.json

# Install and start a macOS launch agent or Linux systemd user service:
python3 scripts/service.py --config .data/config.json --install
```

macOS: starts at login and restarts after exit. Logs are `.data/service.stdout.log` and `.data/service.stderr.log`. Stop it with `launchctl bootout gui/$(id -u)/com.simpleflow.collector`. Remove the generated plist from `~/Library/LaunchAgents` to uninstall. Python must be allowed to read the checkout and write its data directory.

Linux: inspect with `systemctl --user status simpleflow`; logs with `journalctl --user -u simpleflow`. Stop and disable with `systemctl --user disable --now simpleflow`. A systemd user service normally requires a user session. An administrator may enable lingering for startup before login.

## Health and alerts

```sh
python3 scripts/healthcheck.py --url http://127.0.0.1:8765/api/health
```

The command exits 0 when no alerts are active, and 1 on alerts or connectivity failures. `/api/health` returns HTTP 503 when alerts are active. It reports exporter silence, repeated template failures, malformed exports, queue overflow, and storage write errors. Startup has a silence-threshold grace period.

Three unresolved data sets in the same export session within five minutes trigger a missing-template alert. The collector allows a minute at startup for the first templates to arrive. A template from another source port or observation domain cannot clear that session's alert.

Alerts appear in the dashboard and are logged on **open and resolution transitions** to `alert_log`; repeated unchanged states do not generate a line every five seconds. The log rotates at 1 MB with three backups. No email/webhook destination is configured. An external monitor can poll the health endpoint or consume the local JSON log.

Diagnostics separates lifetime counters from five-minute increases, storage failures from decoder errors, and bounded-queue drops from sequence estimates. OS/kernel UDP drops are not measured. A lack of queue drops does not prove lossless collection.

## Investigation API

- `/api/constellations?minutes=60` powers Map. It ranks the six busiest origin groups and lists up to six remote endpoints per group, with 60 equal time intervals. Group totals include the remaining endpoints. Add `includePeers=1` to request the displayed IPs and available cached reverse DNS names. Map and Sankey accept `includeContext=1` to include collector status in the same response.

- `/api/snapshot?minutes=60&compare=1` returns SQL aggregates, the latest 50 preview records, current health, and an optional previous-period comparison. The `topDevices` list ranks up to five local IPs by combined `bytes` across the selected retained window. Each entry includes `ip`, `downloadBytes` (ingress to the device), and `uploadBytes` (egress from the device).
- `/api/interfaces?minutes=60` returns the window and per-interface rates. An observation with the same input and output index counts toward both direction rates and only once toward `observedBps` and `flows`. The dashboard requests these totals only on Interfaces. Existing snapshot and endpoint clients still receive them by default and can pass `includeInterfaces=0` to skip this calculation.
- `/api/sankey?minutes=60&direction=all` returns `paths` with a local `device`, inferred `service`, remote `network`, and `bytes`, plus `deviceNames` and `networkNames`. Use `start` and `end` for a specific time window. Direction accepts `Ingress` (download), `Egress` (upload), or `all` (both). Only internet traffic counts. Each origin set forms one network even when it contains multiple AS numbers. Without cached origins, the remote IP identifies the network. Each column keeps the five largest groups by bytes and uses `null` for the remainder, giving at most 216 paths.
- `/api/flows?minutes=60&limit=50&offset=0` pages through matching retained records. Combine `q`, `cidr`, `asn`, `port`, `flags` (comma-separated bits, all required), `protocol`, `direction`, `application`, `endpoint`, and `destinationOrigin`. Set `sort=received|bytes|packets` and `order=asc|desc`.
- `endpoint` matches an exact IP on either side. `asn` matches either endpoint's cached origins. `destinationOrigin` takes the exact destination group from `destinationAsns[].name`, such as `AS64500 / AS64501` or `Unknown / local`. The latter includes destinations with no cached origin. To inspect this group on Overview, clear **Ignore unknown/local** and select its row. The response echoes the selected group. Restart the collector after upgrading so the new filter is available to the dashboard.
- `/api/flows.csv` streams all matching retained records with the same filters. It includes cached DNS and BGP lookup statuses and escapes spreadsheet formula prefixes. This endpoint preserves raw integer counters. Aggregate byte and packet totals use floating-point sums and can round above 2⁵³.
- `/api/endpoints`, `/api/endpoint?ip=10.0.0.7`: sent/received totals, peers, services, and observed times within the selected raw window.
- `/api/conversation?id=42`: both stored directions of one exported bidirectional record, independent of the current explorer page. Periodic exports are not stitched into a session.
- `/api/history?days=30` returns hourly counters by default. Request up to 366 days to cover a leap year. The server clips the result at the one-year boundary. The History page displays up to 30 days per request and exports the displayed range.
- History and Interfaces accept `includeContext=1` to return the current collector status and server time with the page data. Each page loads independently of Overview. Paging through history preserves the raw-flow time range for other views.
- `/api/history?resolution=5m&days=30&offsetDays=30` returns the preceding 30 days of five-minute summaries. Request up to 30 days per call at this resolution, going back six months. Both resolutions accept `offsetDays` in whole 24-hour steps. The response gives inclusive `start`, exclusive `end`, and `hasEarlier` for paging. An offset outside retention is invalid. The newest interval can be incomplete. A bucket with `observed=false` has no recorded summary, so its placeholder zeros are not measured traffic.

Time windows accept `minutes` (1–43,200), or Unix-second `start` and `end`. Each window includes its start and excludes its end. The preceding comparison ends exactly at the current start. Reuse the `start`, `end`, and `maxId` from a flow response to keep pages and exports stable as new traffic arrives. Retention and changes in cached origin data can still affect results.

Saved views live only in the current browser. “Copy view link” includes filters and selected time intervals in the URL fragment; the recipient needs access to the same collector and retained data. Chart dragging selects an interval; “Choose interval” provides a keyboard-accessible alternative. Solid lines represent the selected period, dashed lines the preceding equal-length period.

## Upgrade, backup, and performance

Stop the old process, make a consistent SQLite backup, then start the new version. The startup migration adds indexed query columns in batches and seeds summaries from existing raw records. It preserves existing IDs and original JSON. Keep `.data/` private and out of Git.

```sh
python3 -c "import sqlite3; s=sqlite3.connect('.data/flows.sqlite3'); d=sqlite3.connect('.data/flows.backup.sqlite3'); s.backup(d); d.close(); s.close()"
python3 collector.py --config .data/config.json
```

A bounded receiver queue feeds a writer that batches up to 128 datagrams, with a maximum 50 ms batching delay. Dashboard/API readers use separate read-only WAL connections, so a read transaction does not hold the ingestion lock. Dashboard aggregates are cached for five seconds. Long CSV reads may delay WAL checkpoints until the reader finishes.

Run `python3 scripts/benchmark.py --records 250000` for a synthetic local benchmark. One development Mac measured 1.07 seconds for an uncached dashboard query, 0.05 seconds for a filtered page, 2.86 seconds for a full CSV, and 0.034 seconds for a 128-datagram ingest batch. These are local timings, not a sustained UDP throughput guarantee.
