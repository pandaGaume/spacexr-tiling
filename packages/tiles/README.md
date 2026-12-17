# @spacexr/tiles

Renderer-neutral tiling schemes of a body: tile addressing and topology, the Web Mercator and equi-angular cube schemes, reference surfaces, on-demand pyramids, URL templates, HTTP sources and the reprojection of sources toward a scheme. The package has no renderer, no body catalogue and no provider preset.

## Configure a source

The application supplies its `GeodeticSystem`, normally constructed from the ellipsoid selected in `spacexr-celestial`. No reference body is selected implicitly.

```ts
import type { GeodeticSystem } from "@spacexr/geodesy";
import { WebMercatorTileMetrics, WebTileSource } from "@spacexr/tiles";

export function createSource(system: GeodeticSystem, urlTemplate: string) {
    return new WebTileSource({
        id: "application-source",
        urlTemplate,
        metrics: new WebMercatorTileMetrics({ minLOD: 0, maxLOD: 18 }, system),
        registration: "area",
    });
}
```

## Describe a dataset

A provider is data, never code. A tile service publishes one descriptor per dataset, `elevation.json`, `imagery.json` or `normals.json`, on its tiling scheme: `spacexr-cube-equiangular/v1` or `spacexr-web-mercator/v1`. `loadTileDataset` reads any of them, resolves a relative `tiles` template against the descriptor URL, and checks it on its scheme; `createTileDatasetSource` gives its tile source. A source never requests a tile its descriptor does not declare.

```json
{
    "scheme": "spacexr-web-mercator/v1",
    "body": "Earth",
    "referenceRadii": [6378137, 6378137, 6356752.314245],
    "content": "imagery",
    "encoding": "png",
    "tileSize": 256,
    "minLOD": 0,
    "maxLOD": 7,
    "bounds": { "west": -180, "south": -85.0511, "east": 180, "north": 85.0511 },
    "tiles": "./{z}/{x}/{y}.png",
    "attribution": "Natural Earth"
}
```

## Entry points

| Entry point    | Contents                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `addressing`   | Addresses with an optional root `face`, neighbours, edge rotations, `ITileTopology`, `ITileSurface`, `ITileMetrics`, `Tile`. |
| `surface`      | `ReferenceSurface` with triaxial radii and radial heights, planetocentric directions.                                        |
| `mercator`     | `WebMercatorTileMetrics` and `WebMercatorTileSurface`: one root, geodetic heights; the Web Mercator dataset descriptor.      |
| `cube`         | The equi-angular cube: faces, mapping, neighbours across faces, `CUBE_TILE_TOPOLOGY`, `CubeTileSurface`, dataset descriptor. |
| `datasets`     | `parseTileDataset`, `loadTileDataset` and `createTileDatasetSource`: the one loader of dataset descriptors, any scheme.      |
| `pyramid`      | `TilePyramid`, `ResidentTiles` and ancestor areas.                                                                           |
| `sources`      | URL templates, `TileHttpClient`, `WebTileSource`.                                                                            |
| `reprojection` | Source projections, source tile matrices, WMTS capabilities and the resampling of sources toward the cube.                   |
| `vector`       | Vector tiles: MVT decoding, PMTiles archives, style and its configuration file. Not exported by the root entry point.        |

The root entry point exports all of them but `vector` ([document](../../docs/vector.md)), the one entry point that imports the dependency `@cyanmycelium/protobuf`. Physical radii and geodetic systems are explicit inputs. Raster registration is always declared: `area` describes pixel areas, `point` describes shared-edge samples. The 3D Tiles runtime composes these primitives with its own wire model; this package never imports it.

See [the architecture decision](../../docs/architecture.md).
