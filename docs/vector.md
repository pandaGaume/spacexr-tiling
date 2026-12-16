# Vector tiles

Entry point `@spacexr/tiles/vector`: the model of a vector tile, its decoding, the archive holding the tiles, the style painting them and the configuration file of that style. It draws nothing: turning a tile into an image belongs to `@spacexr/terrain-core/vector`. Moved here from `terrain-core` on 16 December 2026: these are tiles of a tiling scheme, not terrain.

```text
spacexr-tile-service, once                   here, a tile at a time                      terrain-core
GeoJSON -> cut, generalize per LOD -> MVT    range request -> gunzip -> decodeVectorTile -> Canvas -> RGBA
           packed in one .pmtiles file       (PmTilesArchive)            IVectorTileContent + IVectorStyle
```

| Export                                             | Role                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `IVectorTileContent`, `IVectorTileLayer`, `IVectorTileFeature`, `VectorTileGeomType` | A decoded tile: layers, features, properties, paths in units of the `extent`. |
| `IVectorGeoLayer`, `IVectorGeoFeature`             | Geographic features in degrees, the input of a consumer cutting its own tiles.        |
| `IVectorStyle`, `IVectorLayerStyle`                | Paint rules in drawing order, with an optional `filter: { property, values }`.        |
| `decodeVectorTile`                                 | Mapbox Vector Tile 2.1 to `IVectorTileContent`.                                       |
| `PmTilesArchive`, `httpRangeReader`, `pmTilesId`   | PMTiles version 3 read by byte ranges.                                                |
| `parseVectorStyleConfig`, `vectorStyleFromConfig`  | The `spacexr-vector-style/v1` configuration file.                                     |

## Archive and decoding

```ts
import { PmTilesArchive, decodeVectorTile } from "@spacexr/tiles/vector";

const archive = PmTilesArchive.fromUrl("https://host/vectors/earth/natural-earth.pmtiles");
const bytes = await archive.tile({ lod: 6, x: 20, y: 35 });
const content = bytes && decodeVectorTile(bytes);
```

- `PmTilesArchive` reads the header and the root directory in one first request of 16 384 bytes, a leaf directory the first time one of its tiles is asked for (64 are kept, the least recently read goes), then the bytes of each tile alone. Tiles and directories are gzip or uncompressed; the other compressions of the format are refused. A tile the archive does not hold is `undefined`. `header()` gives the LOD range, the tile type and the bounds. The HTTP reader asks with `cache: "no-store"`: a browser otherwise locks its HTTP cache on the address of the archive and serves its ranges one after the other (measured on 16 December 2026 against R2: 24 ranges asked together in 5.7 s, 1.0 s with `no-store`). Any reader of byte ranges may replace HTTP: `new PmTilesArchive((offset, length, signal) => bytes)`.
- `decodeVectorTile(bytes)` decodes one uncompressed tile into `IVectorTileContent`, the structure the renderer already draws. Coordinates stay in units of the `extent` of each layer; the renderer scales them to the image. Polygon rings are kept as paths, exterior and interior alike, for the even-odd fill of the renderer. Bytes that are not a tile, such as a tile still compressed, throw a `RangeError`.
- The address of a tile is its XYZ address in the single-root Web Mercator scheme the tiles were cut for.

## Style from a configuration file

A tool may write the dressing of a source of vector tiles as one JSON file, of scheme `spacexr-vector-style/v1`, and an application read it without code of its own:

```json
{
    "scheme": "spacexr-vector-style/v1",
    "source": { "type": "pmtiles", "url": "https://host/vectors/earth/datasets/earth/vectors-72ec4b655923/natural-earth.pmtiles" },
    "baseColor": "#0c1c2e",
    "styleLOD": 6,
    "countries": {
        "layer": "countries",
        "key": "ADMIN",
        "default": { "fill": "#16304d", "outline": "#3d5a7a", "width": 1.5 },
        "groups": [
            { "name": "South America", "key": "CONTINENT", "values": ["South America"], "fill": "#1d4368" },
            { "name": "Project", "values": ["Bolivia"], "fill": "#2f7fd1", "outline": "#cfe6ff", "width": 2.5 }
        ]
    },
    "lines": [{ "layer": "rails", "color": "#9aa7b1", "width": 2, "opacity": 0.9, "dash": [8, 6] }]
}
```

```ts
import { parseVectorStyleConfig, vectorStyleFromConfig } from "@spacexr/tiles/vector";

const config = parseVectorStyleConfig(await (await fetch(url)).json());
const style = vectorStyleFromConfig(config);
```

- `parseVectorStyleConfig(value)` checks a value read from JSON and gives it back typed (`IVectorStyleConfig`). A field at fault throws a `TypeError` naming it, such as `countries.groups[1].fill must be a colour written #rrggbb`. Colours are `#rrggbb`, opacities from 0 to 1, widths and dashes above 0, in map pixels at `styleLOD`. `source.descriptor` and `source.revision` are optional and document the archive; nothing fetches them here.
- `vectorStyleFromConfig(config)` gives the paint rules in drawing order: the default of the polygons, one filtered rule a group, then the lines. A group selects the polygons whose `key` property (that of `countries` unless the group gives its own) is one of `values`, and gives the fields it changes alone: the others are those of the default. The last group naming a polygon paints it.
- `baseColor` is not a paint rule: it is the colour of the terrain where no layer paints, such as the sea, and the application gives it to its terrain (`terrain.baseColor` in spacexr-rendering). `source.url` is given to `PmTilesArchive.fromUrl` by the application as well.
- The file holds no shape and no property. The tiles hold no colour: a new file reads the same tiles.

## Protocol Buffers

MVT is a Protocol Buffers encoding. The decoder reads it with `@cyanmycelium/protobuf` (`PBReader`), the wire reader of the sibling repository `cyan-protobuf`, requested for this work on 16 December 2026. It is the one dependency of this package beyond `@spacexr/geodesy`, used by this entry point alone. Until the package is published on npm it is not declared in `package.json`: `tsconfig.json` and `vitest.config.ts` read its source in the sibling repository and the build bundles it (`noExternal`). The root entry point does not export `vector`, so that a consumer reading the sources of the other entry points needs nothing of it. The limits of the reader on packed fields are raised to 16 000 000 elements, since one feature may hold more geometry commands than its default allows.

## Checks

`tests/vector-tiles.test.ts` (decoding of every property type and geometry, archive with and without leaf directories, HTTP ranges) and `tests/vector-style-config.test.ts`, on synthetic fixtures written with `PBWriter`.
