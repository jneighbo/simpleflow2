# Optional Rust reports

The main HTTP dashboard can delegate Overview, Map and Sankey to a companion
on the same LAN host. The Python collector owns all writes and other APIs.
The companion opens the two SQLite files under .data read-only, serves one
report at a time and requests a one-minute collector snapshot on demand
for status and enrichment (cached for five seconds). Older uncached names
may remain unresolved. The browser retries via Python on errors or after
five seconds and skips the companion for 30 seconds after a failure.

Build with `cargo build --locked --release` in this directory. Install
target/release/simpleflow-reports under ~/.local/share/simpleflow/reports/
and the supplied unit under ~/.config/systemd/user/. Create
~/.config/simpleflow-reports.env with values like these for your LAN.

```
REPORT_BIND=192.168.1.2:8767
REPORT_LAN=192.168.1.0
DASHBOARD_ORIGINS=http://dashboard.example:8765,http://192.168.1.2:8765
COLLECTOR_URL=http://192.168.1.2:8765
```

Use a trusted IPv4 /24 LAN only. The reports contain private traffic.
Origin and host checks provide no user authentication. Allow the companion
port only from dashboard clients. Run `systemctl --user daemon-reload`
then `systemctl --user enable --now simpleflow-reports`. In the deployed
dist/index.html set the simpleflow-reports meta content to the report port
after each frontend deployment. Match data-dashboard-port to the main HTTP port. Keep this empty on demo or Python-only
installations. To roll back, clear the content, reload the dashboard and
run `systemctl --user disable --now simpleflow-reports`.
