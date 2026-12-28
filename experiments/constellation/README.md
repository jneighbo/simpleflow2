# SimpleFlow Map

[Open Map in SimpleFlow](http://127.0.0.1:8080/#map?minutes=60)
to inspect the six busiest network groups in the current window. The live map
uses totals from retained positive-byte ingress and egress counters
as received, with up to six stars per group. Only the external endpoint is
grouped by cached origin ASN. Unresolved origins share a group. Transit and
internal flows are excluded. Each star has an opaque identity scoped to the
collector process. Hover over a star or select it to see the remote IP and
any current cached reverse DNS name. The dashboard requests these details
only for the displayed stars. Network totals include smaller endpoints outside
the map.

The live view has no measured round-trip times. All stars appear in the Unknown
Region with stable schematic positions. Arc widths use a compressed logarithmic
rate scale. Readouts show the average rate across the entire selected window
or one of 60 equal intervals based on receipt time.

## Simulation

[Open the local simulation](http://127.0.0.1:8080/constellation/) or open
[the standalone HTML](../../dist/constellation/index.html) without a server.
The [Map screenshot](../../docs/screenshots/map.png) shows this simulation inside the dashboard.

This opt-in trial contains 41 fictional endpoints grouped into eight example
autonomous systems. Network names are illustrative. All traffic rates, paths
and latency samples are synthetic. There are no API calls or probes.
No live collector data enters the simulation.

- Select a star, network label or list row. Numbers in the inspector pick
  individual stars. All returns to the network. Isolate dims the other groups.
- Drag to orbit. Use the wheel or camera controls to zoom. Reset restores the view.
- Scrub the 15-minute replay to pause. Playback starts at 10× unless the
  system requests reduced motion. Try Google at 08:00, 09:25 and 11:30.
- Dotted boundaries trace each group of projected stars, even while rotating. The selected constellation has a brighter turquoise boundary.
- The world-space radius is the rolling median round-trip time over up to
  five successive five-second readings. Heights and angles separate stars.
  The camera foreshortens distance. Use the inspector for numeric values.
  Network latency summarizes the group's smoothed endpoint latencies.
- The Unknown Region keeps stars without samples off the latency grid.
  These stars still contribute to traffic totals.
- Width varies with the square root of throughput. Pulses indicate direction.
  Only the two busiest stars' dominant directions are drawn per background group.
  The selected group shows both directions above the visual cutoff of 0.12 Mbps.
  All stars are included in the counters and replay charts regardless of visibility.
- Three.js computes 3D geometry and projection. A canvas renders the starfield,
  paths, and highlights. No GPU-specific extensions are needed.

Run `npm install`, `npm test`, and `npm run build` in this directory to rebuild.
The output includes Three.js and its MIT license. The build also generates the dashboard module in `dist/constellations.js`.
The simulation and live map share rendering code but have separate data sources.
