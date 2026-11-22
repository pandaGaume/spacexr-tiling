import { Ellipsoid, GeodeticSystem } from "@spacexr/geodesy";
import { describe, expect, it } from "vitest";

import {
    TileHttpClient,
    WebMercatorDatasetSource,
    WebMercatorTileMetrics,
    bakePyramid,
    bakedTilePath,
    bakedTileTemplate,
    isTransparent,
    loadTileDataset,
    pyramidLevels,
    pyramidTileCount,
    tilesInBounds,
    webMercatorDatasetDescriptor,
    type IBakedRaster,
    type IWebMercatorDataset,
} from "../src";

const RADIUS = 6371000;
const system = new GeodeticSystem(Ellipsoid.fromAxes("Sphere", RADIUS, RADIUS));
const metrics = new WebMercatorTileMetrics({ minLOD: 0, maxLOD: 20, tileSize: 4 }, system);
/** About 10 km by 10 km at 61 degrees north. */
const BOUNDS = { west: 17.0, south: 60.95, east: 17.18, north: 61.04 };

/** A raster of a tile, RGBA, every texel of the given alpha. */
function raster(alpha: number): IBakedRaster {
    const data = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 100, 50, alpha], i);
    return { width: 4, height: 4, channels: 4, data };
}

describe("pyramid levels", () => {
    it("start at the first level whose tiles are at most the given ratio as wide as the bounds, and stop at the finest", () => {
        const levels = pyramidLevels(metrics, BOUNDS, { finest: 12, coarsestTileRatio: 16 });
        // The extent is 0.18 degrees: tiles of 360 / 2^lod degrees no wider than 2.88 degrees start at level 7.
        expect(levels).toEqual({ minLOD: 7, maxLOD: 12 });
    });

    it("stop for a raster at the first level as fine as its pixels", () => {
        const fine = pyramidLevels(metrics, BOUNDS, { finest: 20, coarsestTileRatio: 16, pixelSize: 1000 });
        expect(metrics.groundResolution(BOUNDS.south, fine.maxLOD)).toBeLessThanOrEqual(1000);
        expect(metrics.groundResolution(BOUNDS.south, fine.maxLOD - 1)).toBeGreaterThan(1000);
        expect(pyramidLevels(metrics, BOUNDS, { finest: 9, coarsestTileRatio: 16, pixelSize: 1 }).maxLOD).toBe(9);
    });

    it("list the tiles of a level that meet the bounds", () => {
        const tiles = [...tilesInBounds(metrics, BOUNDS, 10)];
        expect(tiles.length).toBeGreaterThan(0);
        for (const { x, y } of tiles) {
            const northWest = metrics.getTileXYToLatLon(x, y, 10),
                southEast = metrics.getTileXYToLatLon(x + 1, y + 1, 10);
            expect(northWest.longitude < BOUNDS.east && southEast.longitude > BOUNDS.west).toBe(true);
            expect(southEast.latitude < BOUNDS.north && northWest.latitude > BOUNDS.south).toBe(true);
        }
    });
});

describe("bakePyramid", () => {
    const levels = { minLOD: 8, maxLOD: 12 };

    it("writes the tiles the source has, not the empty or transparent ones, and reports its progress", async () => {
        const files = new Map<string, Uint8Array>();
        const progress: number[] = [];
        // The tiles of the east half are transparent, those of level 9 at the west have no image at all.
        const result = await bakePyramid({
            metrics,
            bounds: BOUNDS,
            levels,
            extension: "png",
            source: async ({ lod, x }) => (lod === 9 && x % 2 === 0 ? undefined : raster(x % 2 === 0 ? 255 : 0)),
            encode: async (image) => new Uint8Array(image.data.slice(0, 4)),
            write: async (path, bytes) => void files.set(path, bytes),
            concurrency: 2,
            onProgress: (done) => progress.push(done),
        });
        expect(result.total).toBe(pyramidTileCount(metrics, BOUNDS, levels));
        expect(result.written + result.empty).toBe(result.total);
        expect(files.size).toBe(result.written);
        for (const path of files.keys()) {
            const [lod, x] = path.split("/").map(Number);
            expect(x! % 2).toBe(0);
            expect(lod).not.toBe(9);
        }
        expect(progress.length).toBe(result.total);
        expect(Math.max(...progress)).toBe(result.total);
    });

    it("stops when aborted", async () => {
        const controller = new AbortController();
        const bake = bakePyramid({
            metrics,
            bounds: BOUNDS,
            levels,
            extension: "png",
            source: async () => {
                controller.abort();
                return raster(255);
            },
            encode: async () => new Uint8Array(1),
            write: async () => undefined,
            signal: controller.signal,
        });
        await expect(bake).rejects.toThrow();
    });

    it("takes an image without alpha as never transparent", () => {
        expect(isTransparent(raster(0))).toBe(true);
        expect(isTransparent({ width: 1, height: 1, channels: 3, data: new Uint8Array(3) })).toBe(false);
    });

    it("bakes a pyramid a Web Mercator source reads back, an absent tile as absent", async () => {
        const files = new Map<string, Uint8Array>();
        const baked = await bakePyramid({
            metrics,
            bounds: BOUNDS,
            levels,
            extension: "png",
            source: async ({ x }) => raster(x % 2 === 0 ? 255 : 0),
            encode: async () => new Uint8Array([1, 2, 3]),
            write: async (path, bytes) => void files.set(path, bytes),
        });
        const dataset: Omit<IWebMercatorDataset, "scheme"> = {
            body: "Sphere",
            referenceRadii: [RADIUS, RADIUS, RADIUS],
            content: "imagery",
            encoding: "png",
            tileSize: 4,
            ...levels,
            bounds: BOUNDS,
            registration: "area",
            tiles: bakedTileTemplate("png"),
            attribution: "Synthetic",
        };
        const descriptor = webMercatorDatasetDescriptor(dataset, { layer: { name: "test" } });
        expect(descriptor.extras).toEqual({ layer: { name: "test" } });
        files.set("imagery.json", new TextEncoder().encode(JSON.stringify(descriptor)));
        const base = "https://service.example.com/layer/";
        const serve = async (url: string) => {
            const file = files.get(url.slice(base.length));
            return file ? new Response(file as Uint8Array<ArrayBuffer>, { status: 200 }) : new Response("", { status: 404 });
        };
        const loaded = (await loadTileDataset(`${base}imagery.json`, { fetch: serve })) as IWebMercatorDataset;
        const source = new WebMercatorDatasetSource(loaded, { client: new TileHttpClient({ fetch: serve }) });
        const tiles = [...tilesInBounds(metrics, BOUNDS, levels.maxLOD)];
        const written = tiles.find((tile) => tile.x % 2 === 0)!,
            empty = tiles.find((tile) => tile.x % 2 === 1)!;
        expect(baked.written).toBeGreaterThan(0);
        expect(files.has(bakedTilePath(written, "png"))).toBe(true);
        expect((await source.fetchTile(written)).status).toBe("ok");
        expect((await source.fetchTile(empty)).status).toBe("absent");
    });

    it("refuses a descriptor that the parser would refuse", () => {
        expect(() => webMercatorDatasetDescriptor({ body: "Sphere", referenceRadii: [1, 2, 1] } as never)).toThrow(RangeError);
    });
});
