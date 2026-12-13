import { GeodeticSystem } from "@spacexr/geodesy";
import { describe, expect, it, vi } from "vitest";

import {
    CELESTIAL_CUBE_SCHEME,
    CelestialTileSource,
    DevelopmentDatasetError,
    TileHttpClient,
    WEB_MERCATOR_SCHEME,
    WebMercatorDatasetSource,
    createTileDatasetSource,
    loadTileDataset,
    parseTileDataset,
    parseWebMercatorDataset,
    resolveTileTemplate,
    tileDatasetUrl,
    tileDatasetUsage,
} from "../src";

/** A synthetic imagery pyramid on a sphere, over a rectangle. */
const IMAGERY = {
    scheme: "spacexr-web-mercator/v1",
    body: "Sphere",
    referenceRadii: [6371000, 6371000, 6371000],
    content: "imagery",
    encoding: "png",
    tileSize: 256,
    minLOD: 0,
    maxLOD: 7,
    bounds: { west: 10, south: 50, east: 30, north: 70 },
    registration: "area",
    tiles: "https://{s}.tiles.example.com/dark/{z}/{x}/{y}.png",
    subdomains: ["a", "b"],
    attribution: "Synthetic",
};

const CUBE = {
    scheme: "spacexr-cube-equiangular/v1",
    body: "Sphere",
    frame: "FIXED",
    referenceRadii: [1000, 1000, 1000],
    content: "elevation",
    encoding: "terrarium",
    tileSize: 256,
    minLOD: 0,
    maxLOD: 3,
    subtrees: [],
    tiles: "https://tiles.example.com/sphere/{face}/{z}/{x}/{y}.png",
};

describe("parseWebMercatorDataset", () => {
    it("accepts the descriptor of the specification", () => {
        expect(parseWebMercatorDataset(IMAGERY)).toEqual(IMAGERY);
        expect(IMAGERY.scheme).toBe(WEB_MERCATOR_SCHEME);
        const minimal: Record<string, unknown> = { ...IMAGERY, tiles: "https://tiles.example.com/{z}/{x}/{y}.png" };
        for (const name of ["bounds", "subdomains", "registration"]) delete minimal[name];
        const parsed = parseWebMercatorDataset(minimal);
        expect(parsed.registration).toBe("area");
        expect(parsed.bounds).toBeUndefined();
    });

    it.each([
        ["scheme", { scheme: "spacexr-web-mercator/2" }, "not supported"],
        ["triaxial", { referenceRadii: [1, 2, 3] }, "revolution"],
        ["content", { content: "vector" }, "content"],
        ["levels", { minLOD: 9 }, "must not exceed"],
        ["bounds", { bounds: { west: 30, south: 50, east: 10, north: 70 } }, "bounds"],
        ["subdomains", { subdomains: [""] }, "subdomains"],
        ["registration", { registration: "corner" }, "registration"],
        ["attribution", { attribution: "" }, "attribution"],
    ])("rejects an invalid %s", (_name, change, message) => {
        expect(() => parseWebMercatorDataset({ ...IMAGERY, ...change })).toThrow(message);
    });
});

describe("parseTileDataset", () => {
    it("reads each scheme and refuses an unknown one", () => {
        expect(parseTileDataset(IMAGERY).scheme).toBe(WEB_MERCATOR_SCHEME);
        expect(parseTileDataset(CUBE).scheme).toBe(CUBE.scheme);
        expect(() => parseTileDataset({ ...CUBE, scheme: "other/1" })).toThrow("Unknown dataset scheme");
    });

    it("reads the schemes written before their version was explicit as the current ones", () => {
        expect(parseTileDataset({ ...IMAGERY, scheme: "spacexr-web-mercator/1" }).scheme).toBe(WEB_MERCATOR_SCHEME);
        expect(parseTileDataset({ ...CUBE, scheme: "spacexr-cube-equiangular/1" }).scheme).toBe(CELESTIAL_CUBE_SCHEME);
    });

    it("creates the source of the scheme", () => {
        expect(createTileDatasetSource(IMAGERY)).toBeInstanceOf(WebMercatorDatasetSource);
        expect(createTileDatasetSource(CUBE)).toBeInstanceOf(CelestialTileSource);
    });
});

describe("WebMercatorDatasetSource", () => {
    it("declares only the tiles of its levels that meet its bounds", () => {
        const source = new WebMercatorDatasetSource(IMAGERY);
        expect(source.isAvailable({ lod: 0, x: 0, y: 0 })).toBe(true);
        // Level 3: 45 degree columns. Column 4 spans 0 to 45 E and meets the bounds; column 0 spans 180 to 135 W.
        expect(source.isAvailable({ lod: 3, x: 4, y: 2 })).toBe(true);
        expect(source.isAvailable({ lod: 3, x: 0, y: 2 })).toBe(false);
        expect(source.isAvailable({ lod: 8, x: 136, y: 70 })).toBe(false);
        expect(source.isAvailable({ lod: 2, x: 4, y: 0 })).toBe(false);
    });

    it("keeps the geodetic system it is given", () => {
        const system = new GeodeticSystem();
        expect(new WebMercatorDatasetSource(IMAGERY, { geodeticSystem: system }).metrics.geodeticSystem).toBe(system);
    });

    it("never requests an undeclared tile and expands subdomains", async () => {
        const fetcher = vi.fn(async (_url: string) => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } }));
        const source = new WebMercatorDatasetSource(IMAGERY, { client: new TileHttpClient({ fetch: fetcher }) });
        expect((await source.fetchTile({ lod: 3, x: 0, y: 2 })).status).toBe("absent");
        expect(fetcher).not.toHaveBeenCalled();
        const result = await source.fetchTile({ lod: 3, x: 4, y: 2 });
        expect(result.status).toBe("ok");
        expect(fetcher.mock.calls[0][0]).toMatch(/^https:\/\/[ab]\.tiles\.example\.com\/dark\/3\/4\/2\.png$/);
    });
});

describe("loadTileDataset", () => {
    it("resolves a relative template against its descriptor", async () => {
        const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...IMAGERY, subdomains: undefined, tiles: "./{z}/{x}/{y}.png" }), { status: 200 }));
        const dataset = await loadTileDataset("https://service.example.com/datasets/dark/imagery.json", { fetch: fetcher });
        expect(dataset?.tiles).toBe("https://service.example.com/datasets/dark/{z}/{x}/{y}.png");
    });

    it("reads a missing optional descriptor as absent, and fails otherwise", async () => {
        const fetcher = vi.fn(async () => new Response("", { status: 404 }));
        await expect(loadTileDataset("https://service.example.com/imagery.json", { fetch: fetcher, optional: true })).resolves.toBeUndefined();
        await expect(loadTileDataset("https://service.example.com/imagery.json", { fetch: fetcher })).rejects.toThrow("404");
    });

    it("refuses a descriptor for development only in production, and reads it otherwise", async () => {
        const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...IMAGERY, usage: "development" }), { status: 200 }));
        await expect(loadTileDataset("https://service.example.com/imagery.json", { fetch: fetcher })).resolves.toBeDefined();
        await expect(loadTileDataset("https://service.example.com/imagery.json", { fetch: fetcher, production: true })).rejects.toBeInstanceOf(DevelopmentDatasetError);
        // A shipped copy may lose its tiles: it is refused for its usage before it is checked.
        const stripped = vi.fn(async () => new Response(JSON.stringify({ scheme: WEB_MERCATOR_SCHEME, usage: "development" }), { status: 200 }));
        await expect(loadTileDataset("https://service.example.com/imagery.json", { fetch: stripped, production: true })).rejects.toBeInstanceOf(DevelopmentDatasetError);
        expect(tileDatasetUsage(IMAGERY)).toBe("public");
        expect(() => tileDatasetUsage({ usage: "test" })).toThrow(RangeError);
    });

    it("refuses credentials in a URL", async () => {
        await expect(loadTileDataset("https://user:secret@service.example.com/imagery.json", { fetch: vi.fn() })).rejects.toThrow("credentials");
    });

    it("names the descriptor of a service", () => {
        expect(tileDatasetUrl("https://service.example.com/moon/", "elevation")).toBe("https://service.example.com/moon/elevation.json");
        expect(resolveTileTemplate("https://other.example.com/{z}.png", "https://service.example.com/a.json")).toBe("https://other.example.com/{z}.png");
    });
});
