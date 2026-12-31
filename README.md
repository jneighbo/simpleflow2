# SimpleFlow

SimpleFlow turns NetFlow and IPFIX exports from one router into a local traffic dashboard. See which devices use the most bandwidth, follow traffic to internet networks, and inspect both directions of a conversation.

**SimpleFlow 2.1** introduces a Rust rewrite of the reporting code behind Overview, Sankey, and Map to speed up these views on ARM machines. The Python collector continues to save traffic in SQLite. Enable the [optional Rust service](reports/README.md) to run these reports against the same database in read-only mode. The dashboard falls back to Python if the service is unavailable.

Run it with Python 3.10+ and a browser. No pip or npm packages are required.

[Start collecting](#start-collecting) · [Try the demo](#explore-the-demo) · [See Overview](#screenshots) · [Architecture](#architecture) · [Operating guide](docs/operations.md)

## Screenshots

These screenshots use the built-in demo. Select an image to open it at full resolution.

### Overview in the Midnight theme

Compare upload and download volume by device alongside the bandwidth chart. Select a destination network to see the flows behind its ranking.

[![Midnight Overview showing bandwidth over time, device usage, top talkers, and destination networks](docs/screenshots/overview.png)](docs/screenshots/overview.png)

### Traffic Sankey in the Midnight theme

Follow a device through the services it uses to the networks it contacts. The color key identifies each service. Wider bands carry more bytes. Select a label to isolate its paths, or switch between downloads and uploads.

![Midnight Sankey linking local devices to services and internet networks by traffic volume](docs/screenshots/sankey.png)

### Conversation in the Ocean theme

Compare bytes, packets, and TCP flags in each direction of a single IPFIX export.

![Ocean conversation view showing forward and reverse traffic side by side](docs/screenshots/conversation.png)

### Map in the Midnight theme

Each star represents a remote endpoint. Dotted outlines group stars by network, and wider arcs show higher traffic rates. Select a network to compare downloads and uploads, then scrub the timeline to see when the traffic peaked.

[![SimpleFlow Map in Midnight with Amazon selected, turquoise downloads, amber uploads, and a 15-minute replay](docs/screenshots/map.png)](docs/screenshots/map.png)

The demo simulates round-trip times to show how distance works. Live exports lack latency measurements, so Map places live endpoints in the **Unknown Region** and shows their measured traffic.

### Diagnostics in the Dark theme

Check exporter activity, template status, sequence gaps, and storage errors.

![Dark green diagnostics dashboard with export counters, template cache, and collector health](docs/screenshots/diagnostics.png)

## What changed since 2.0

- Overview with a fixed chart readout, interval selection, previous-period comparisons, and destination network rankings.
- History with higher-contrast colors across all four themes and 30-day paging through a year of hourly totals.
- Independent History and Interfaces requests that skip the Overview query.

## More features

- Sankey diagram with a service color key, direction filters, and CSV export for selected paths.
- Ocean and Midnight themes, a collapsible sidebar, and locally bundled icons.
- Explicit softflowd IPFIX sequence compatibility and recent diagnostic counters.
- Server-side flow search, pagination, saved views, and complete filtered CSV exports.
- Endpoint profiles and paired bidirectional conversation pages.
- Consistent Overview snapshots during ingestion, queued batch writes, and a year of hourly history.
- Interactive Map with network groups, endpoint details, and traffic replay.
- JSON configuration, macOS/Linux user service setup, health checks, and local alert events.

See [the operating guide](docs/operations.md) for pfSense setup, configuration, upgrades, services, and API details.

## Architecture

[![SimpleFlow 2.1 data flow from router and operator inputs through the Python collector, SQLite storage and report services to dashboard users and monitoring tools](docs/architecture.svg)](docs/architecture.svg)

The collector checks the exporter address before queuing datagrams. It decodes a batch and writes directional records and both summary resolutions in one transaction. Each summary groups bytes, packets, and flow counts by receipt time, direction, and protocol.

The browser can request Overview, Sankey, and Map directly from Rust. Rust reads the traffic and name databases and requests collector status from Python. Python serves the other pages and handles fallback requests. The optional name lookups use the system DNS resolver and send public endpoint addresses to RIPEstat for network identification. See the [operating guide](docs/operations.md) for privacy settings and API details.

## Start collecting

```sh
git clone https://github.com/jneighbo/simpleflow2.git
cd simpleflow2
python3 collector.py --exporter 10.10.0.1 --name edge-router-01 --networks 10.10.0.0/16
```

Replace `10.10.0.1` with the exporter's **source IPv4 address**. Configure the router to export to the collector host's LAN IP at **UDP 2055**. Open **http://127.0.0.1:8080** on the collector host. The listener accepts exactly one exporter IP and rejects all others; the transport source port and observation domain further scope templates.

If the default ports are occupied, choose alternatives:

```sh
python3 collector.py --exporter 10.10.0.1 --udp-port 22055 --http-port 8765 --sequence-mode softflowd
```

Use comma-separated internal CIDRs for direction classification. Defaults are RFC 1918 ranges. IPv6 flow endpoints are supported in templates; UDP exporter transport currently uses IPv4.

The HTTP server binds to loopback by default. For direct access on a trusted LAN, set `--http-host` to the collector's LAN IPv4 address and `--http-allow` (`http_allow` in JSON) to the allowed IPv4 subnet, such as `192.168.1.0/24`. Leaving the subnet empty allows all clients that can reach the listener. Anyone with access can view and export traffic over unencrypted HTTP without a login. For authenticated access, use a TLS reverse proxy with authentication and keep the listener on loopback. Restrict UDP access to the exporter using a firewall.

## Explore the demo

```sh
python3 collector.py --demo
```

Open [Map in the demo](http://127.0.0.1:8080/?demo=1#map) and select Google. Move the replay from 08:00 to 09:25 and watch its stars move outward as simulated latency rises.

The `--demo` command serves only the web interface. It leaves the database, alert log, lookup workers, and UDP listener alone. To run it alongside a collector, choose a different HTTP port with `--http-port`.

Adding `?demo=1` to a dashboard URL shows sample traffic in that tab while the collector continues running. You can also serve `dist/` with a static HTTP server and add `?demo=1`. The hosted version can recognize a missing API on first load. Network failures and server errors display a disconnected state.

## Views

Use **Text size** in the top bar to choose 100%, 115%, 125%, 150%, 175%, or 200%. It enlarges text throughout the dashboard, including tables, charts, filters, and details. The setting is saved per browser and site, survives reloads, and is independent of the color theme. Choose 100% to restore the original size.

Use **Theme** in the top bar to choose a color scheme. **Ocean** pairs a light slate background with blue accents. **Midnight** uses dark indigo panels with lavender and cyan charts. **Light** and **Dark** keep the original green palette, and **System** switches between them based on your operating system’s appearance. The browser remembers your choice across views and reloads.

On desktop, use the button beside **SimpleFlow** to collapse the sidebar to icons. Hover over an icon for its label. The button below the logo expands the sidebar again. Your browser remembers this setting. On narrow screens, the menu opens with full labels.

The [sidebar SVG](dist/sidebar-icons.svg) bundles navigation icons from Iconoir, Tabler, Phosphor, Material Design Icons, and Heroicons. The [icon credits](dist/sidebar-LICENSE.txt) list each source and license. The menu, workspace, expand, and collapse icons come from [IBM Carbon](https://github.com/carbon-design-system/carbon/tree/main/packages/icons) (`@carbon/icons` 11.91.0), copyright 2015 IBM Corp., under the [Apache License 2.0](dist/carbon-LICENSE.txt).

- **Overview** shows throughput, flow counts, traffic trends, top talkers, destination networks, and inferred services. The bandwidth chart uses Mbps. Hover over an interval to see the decimal MB transferred.
- **Who’s using the internet?** ranks up to five local IP addresses by total data transferred in the selected time range. Each bar shows that device’s download and upload shares. Transfers within the local network and transit traffic are excluded. Select a device to see its traffic history, peers, and services.
- **Sankey** connects local devices, inferred services, and internet networks. Wider bands represent more bytes. Choose **Downloads** or **Uploads** to follow traffic from left to right, or **Both directions** to see total usage by device. Select a label to isolate its paths. **Show paths** lists them and **Export paths** saves the current selection as CSV. Each column keeps its five busiest groups and combines the rest. Networks use cached BGP origins when available and otherwise show the remote IP.
- **Map** groups remote endpoints by cached origin ASN. The six busiest network groups each show up to six endpoint stars. Network totals include all their endpoints. Hover over a star or select it to see its remote IP address and any available reverse DNS name. Isolate a group or replay 60 equal intervals by receipt time. Rates are averages over the selected range or interval. With no round-trip measurements in these exports, the entire live map is the Unknown Region. Positions are schematic and SimpleFlow sends no probes. The [standalone simulation](dist/constellation/index.html) uses illustrative latency readings and traffic.
- **Flow explorer** searches retained flows and exports all matching pages. Select a destination AS group on Overview to filter by that exact destination group. Use **Clear selection** to remove this restriction while keeping the other filters.
- **Endpoints and conversations** show traffic history, peers, services, and individual export records. **View all endpoint flows** matches the exact IP in either direction. **Export conversation** saves only the retained directions of that export.
- **History** shows hourly traffic in local time, 30 days at a time. When older observations exist, use **Older**, **Newer**, or **Latest** to browse up to one year. Select a cell or use the arrow keys to inspect the byte count. Striped cells have no recorded summary. The CSV covers the displayed interval and includes an `observed` flag to distinguish missing summaries from recorded zeros.
- **Interfaces** shows average ingress and egress rates by exported ifIndex. When softflowd reports the same input and output interface, both rates include that observation. The interface total and record count include it once. Demo interface names are illustrative.
- **Exporter:** single-source identity, accepted formats, freshness, internal networks, retention, and startup guidance.
- **Diagnostics:** valid-source datagram count, decoded records, malformed datagrams, estimated sequence gaps, rejected sources, options record count, cache contents, and restart/reordering counters. Counters reset on service restart; stored flows persist.

The record drawer exposes IPv4/IPv6 endpoints, source/destination ports, protocol, byte/packet counters, duration when exported, TCP flags, DSCP/ToS, source/destination AS, next hop, prefix lengths, input/output ifIndex, observation domain or engine ID, sampling interval when available, and export/receipt timestamps.

## Supported export data

- NetFlow v5 fixed records, with header sampling interval and engine identity.
- NetFlow v9 template records, options-template parsing, observation domains, and template caching.
- UDP IPFIX version 10, IPv4/IPv6 fields, reduced-size integer counters, RFC 5103 bidirectional fields, variable-length fields, and options records.
- Common standard information elements: 1, 2, 4–17, 21, 22, 27–30, 62, 85, 86, 150–157, 195.
- IPFIX reverse information elements (enterprise number 29305) are decoded into paired forward/reverse directions, including separate bytes, packets, TCP flags, and ToS. Unknown enterprise fields are consumed but not interpreted. Options data is counted but not applied to sampling or interface metadata. UDP template withdrawals are rejected. Templates expire after 30 minutes; configure periodic refresh on the exporter.
- V5/v9 exporter uptime rollback invalidates session templates and sequence expectations. Out-of-order packets can also trigger this conservative reset.

Format references: [Cisco NetFlow datagram formats](https://www.cisco.com/c/en/us/td/docs/net_mgmt/netflow_collection_engine/5-0-3/user/guide/format.html), [NetFlow v9 / RFC 3954](https://www.rfc-editor.org/rfc/rfc3954.html), and [IPFIX / RFC 7011](https://www.rfc-editor.org/rfc/rfc7011.html).

## Measurement semantics and limits

- Counters are **raw and not sampling-adjusted**. V5 sampling intervals are displayed; v9/IPFIX sampling options are not decoded. Do not interpret the charts as full wire volume when using sampled exports.
- Time windows and charts use **collector receipt time**, with 48 equal-width buckets. A router that batches exports can create apparent spikes. The average is total bytes × 8 / selected window duration, including quiet periods.
- Direction is derived from configured internal networks: outside→inside is ingress, inside→outside is egress, inside→inside is internal, and outside→outside is transit. The chart groups internal and transit together.
- Application labels use known ports, not DPI or hostname enrichment. A port does not prove an application.
- Flow counts represent normalized **directions**, not unique concurrent sessions. An RFC 5103 bidirectional record produces two rows linked by a conversation ID; both directions contribute their own counters to totals. The overview also shows the original exported-record count. Sequence tracking counts original wire records. Zero-counter reverse directions remain visible. A long flow may be exported multiple times; there is no deduplication. Data collected before reverse-field support cannot recover its missing reverse counters.
- Missing scalar fields currently display as zero; missing flow duration, sampling, or prefixes display as unavailable. Next hop displays unavailable when absent.
- Sequence gaps estimate missing **packets for v9** and missing **records for v5/IPFIX**. UDP reordering/restarts can affect the estimate. An IPFIX unknown-template set clears the expected sequence count until a decodable message arrives.
- SQLite retains the most recent **250,000 raw records or 24 hours**, whichever is reached first. Raw cleanup runs on ingestion, at most once a minute. The row cap can be exceeded between cleanups. Use `--retention-hours` for 1–720 hours and `--max-records` to change the cap.
- SimpleFlow keeps **five-minute summaries for six months** and **hourly totals for one year**. Both windows start at receipt. Only hourly totals remain for months seven through twelve. Upgrades build hourly history from available summaries. Expired data cannot be reconstructed. See [History API](docs/operations.md#investigation-api) for full-resolution access. Data lives in `.data/flows.sqlite3` and is excluded from source publication.
- Dashboard aggregation covers retained records within the chosen window. The explorer queries all matching retained records with server-side pagination. CSV streams all matching records. The overview previews the newest 50 records. The demo contains 2,400 synthetic records.
- This is a lightweight collector, not a distributed/high-throughput flow warehouse. A bounded queue separates UDP receipt from batched decode/storage; API readers use independent WAL connections. Synthetic timings are documented in the operating guide; sustained UDP throughput is not guaranteed. Queue drops are counted, while kernel UDP drops are not measured. Local health alerts are supported. GeoIP, SNMP polling, and packet capture are not collected.

## Endpoint intelligence

Reverse DNS and BGP origin lookups run in bounded background workers. Flow ingestion never waits for a lookup. Hostnames and origin AS names appear beneath endpoints in the flow table and top talkers. Search by hostname, ASN (for example `AS15169`), organization, or routed prefix. Open a flow for both endpoint details, provider and lookup time; CSV exports include the enrichment fields and lookup status. Exporter-supplied AS fields remain separate and unchanged.

- **PTR names:** use the collector machine's OS resolver, including private/internal DNS. Point that machine at a resolver able to resolve your pfSense DHCP hostnames if desired. No PTR record is a normal result; an IP may also map to an infrastructure name rather than the service you visited.
- **BGP origins:** public unicast IPs are sent to [RIPEstat network-info](https://stat.ripe.net/docs/data-api/api-endpoints/network-info.html) for origin ASNs and routed prefix; [AS overview](https://stat.ripe.net/docs/data-api/api-endpoints/as-overview) supplies organization labels. Multiple origins are preserved. Private, shared, documentation, multicast, and other special addresses are never sent to that provider.
- This identifies the **current BGP origin network**, not a transit AS path, geographic location, or historical ownership at the time of a flow. Results reflect RIPE RIS observations and may lag routing changes. NAT and the observation interface determine which endpoint addresses are visible in exports.
- Lookups are enabled by default. Use `--no-rdns` and/or `--no-asn` to disable them. ASN lookup sends the public endpoint IP only, without ports, counters, or private addresses. DNS follows your system resolver configuration.
- Cache: `.data/enrichment.sqlite3`, excluded from source publication. PTR entries cache for 15 minutes, missing PTR results for 5 minutes, origin data for 8 hours, and AS names for 24 hours. Lookup errors retry after 2 minutes and retain earlier values. Each queue holds at most 256 waiting addresses; repeated requests are coalesced, and provider requests are spaced at one per second. New entries appear on dashboard refresh. Large endpoint sets fill in gradually.

## pfSense / softflowd IPFIX

Set the export destination to the collector machine's LAN IP, select UDP port `22055` when using the alternate startup command above, and choose IPFIX. Bidirectional exports (`softflowd -b`) are supported for IPv4 and IPv6. Templates must refresh periodically; after restarting the collector, data received before its template is skipped and counted under unknown-template sets.

The conversation page retrieves both retained directions even when they are on different explorer pages. softflowd can export a shared conversation lifetime; it is labeled explicitly. Reverse TCP flags and counters are kept separate. softflowd can also populate input and output with the same observation ifIndex, so adding those two interface rates counts the same observation twice; overall traffic totals do not use that sum.

## Verify locally

With Python and Node.js installed, run the collector, dashboard, Map, and History checks from the repository root. No dependency installation is needed for these tests.

```sh
npm run check
```

For the collector tests alone, use `python3 -m unittest discover -s tests -v`. The [Map source and build instructions](experiments/constellation/README.md) cover rebuilding the bundled renderer and standalone simulation. Map includes [Three.js under the MIT license](dist/three-LICENSE.txt).

To exercise the actual UDP listener, start a collector with the default allowlisted source `127.0.0.1`, then send synthetic test exports:

```sh
python3 collector.py --http-port 8765 --udp-port 22055
# In another terminal:
python3 send_sample.py --port 22055 --packets 20
```

Open **http://127.0.0.1:8765** without `?demo=1` to inspect the received synthetic packets through the live pipeline. Use a separate `--db` path for testing when preserving production data matters.

The web frontend is buildless (`dist/index.html`, `dist/styles.css`, `dist/app.js`). The API is `GET /api/snapshot?minutes=60`; ranges span 1 minute to 30 days, with explicit start/end intervals supported. Additional investigation APIs are documented in the operating guide. Fonts load from Google Fonts with local system fallbacks.
