# Landscape

[Map](../experiments/constellation/README.md) replaced Landscape in the sidebar.
The Map renderer still uses the network naming helpers in `networks.js`.
The earlier renderer sources and height tests remain here for reference.
Running `npm install` and `npm run build` in this directory produces
`dist/landscape.js` in the project root. The current dashboard does not load it.

The collector groups all retained internet directions in the snapshot window
by origin set before ranking. Time runs across 15 equal bins. The gold plane
uses the same time coordinate as each ridge. At each bin, Log maps the byte
total to `log1p(total / 100000) / log1p(peak / 100000)` and Linear uses
`total / peak`. The download share splits that height. The interpolated
surface between bins is illustrative. Rank bars always use linear totals.
