[![npm](https://img.shields.io/npm/v/@spacexr/tiles)](https://www.npmjs.com/package/@spacexr/tiles)
[![CI](https://github.com/pandaGaume/spacexr-tiling/actions/workflows/ci.yml/badge.svg)](https://github.com/pandaGaume/spacexr-tiling/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

# SpaceXR Tiling

Tiling schemes of a body for the SpaceXR framework, in the package [`@spacexr/tiles`](packages/tiles/README.md): tile addressing and topology, the Web Mercator and equi-angular cube schemes, reference surfaces, pyramids, HTTP sources and source reprojection.

The 3D Tiles runtime (`3d-tiles-core`), terrain (`terrain-core`), the tile service and the applications read the same schemes from here. This repository depends on `@spacexr/geodesy` only, and on `@cyanmycelium/protobuf` in the `vector` entry point. See [the architecture decision](docs/architecture.md).

```bash
npm ci
npm run check
```
