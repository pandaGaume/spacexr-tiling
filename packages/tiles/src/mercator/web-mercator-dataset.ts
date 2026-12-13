import { Ellipsoid, GeodeticSystem } from "@spacexr/geodesy";

import { assertRasterRegistration, type ITileAddress, type RasterRegistration } from "../addressing";
import { TileHttpClient, type ITileHttpClientOptions, type TileFetchResult } from "../sources/tile-http-client";
import { validateTileUrlTemplate } from "../sources/url-template";
import { WebTileSource } from "../sources/web-tile-source";
import { WebMercatorTileMetrics } from "./web-mercator-tile-metrics";

/** Scheme of the Web Mercator datasets of this version of the specification. */
export const WEB_MERCATOR_SCHEME = "spacexr-web-mercator/v1";

/** The same scheme as written before its version was explicit, still read as {@link WEB_MERCATOR_SCHEME}. */
export const LEGACY_WEB_MERCATOR_SCHEME = "spacexr-web-mercator/1";

/** What the tiles of a dataset hold. */
export type TileDatasetContent = "elevation" | "imagery" | "normals";

/** A rectangle in degrees of longitude and latitude on the reference surface of a dataset. */
export interface IDatasetBounds {
    readonly west: number;
    readonly south: number;
    readonly east: number;
    readonly north: number;
}

/**
 * Descriptor of a Web Mercator (EPSG:3857 tiling, XYZ addressing, `y` from the north) dataset of a tile service: a
 * provider such as an elevation or imagery pyramid is described by this data, never by code.
 */
export interface IWebMercatorDataset {
    /** This specification and its version: {@link WEB_MERCATOR_SCHEME}. */
    readonly scheme: string;
    /** Catalogue name of the body, such as `Earth`. */
    readonly body: string;
    /** Radii `a`, `b`, `c` of the ellipsoid of revolution the tiles are computed on, in metres: `a` equals `b`. */
    readonly referenceRadii: readonly [number, number, number];
    readonly content: TileDatasetContent;
    /** Tile format: `terrarium` heights, `mapzen-normal` normals, or an image format such as `png`, `jpeg`, `webp`. */
    readonly encoding: string;
    /** Pixels per tile side. */
    readonly tileSize: number;
    /** Levels available inside {@link bounds}, from `minLOD` to `maxLOD`. */
    readonly minLOD: number;
    readonly maxLOD: number;
    /** Where the dataset has tiles; the whole Web Mercator square when absent. A tile outside is never requested. */
    readonly bounds?: IDatasetBounds;
    /** Where the samples of the tiles lie: `area` for images, the usual case. */
    readonly registration: RasterRegistration;
    /** URL template; a relative one is resolved against the URL of its descriptor by {@link loadTileDataset}. */
    readonly tiles: string;
    /** Values of `{s}` in the template, rotated between requests. */
    readonly subdomains?: readonly string[];
    /** Text applications must display with the tiles. */
    readonly attribution: string;
}

function fail(message: string): never {
    throw new RangeError(`Invalid Web Mercator dataset: ${message}`);
}

function text(value: Record<string, unknown>, name: string): string {
    const member = value[name];
    if (typeof member !== "string" || member.length === 0) fail(`${name} must be a non-empty string.`);
    return member;
}

function level(value: Record<string, unknown>, name: string): number {
    const member = value[name];
    if (!Number.isInteger(member) || (member as number) < 0 || (member as number) > 30) fail(`${name} must be a level from 0 to 30.`);
    return member as number;
}

function bounds(value: unknown): IDatasetBounds | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "object" || value === null) fail("bounds must be an object.");
    const box = value as Record<string, unknown>;
    const [west, south, east, north] = ["west", "south", "east", "north"].map((name) => box[name]);
    if (![west, south, east, north].every((v) => typeof v === "number" && Number.isFinite(v))) fail("bounds needs four finite numbers of degrees.");
    const w = west as number,
        s = south as number,
        e = east as number,
        n = north as number;
    if (w < -180 || e > 180 || w >= e || s < -90 || n > 90 || s >= n) fail("bounds must satisfy -180 <= west < east <= 180 and -90 <= south < north <= 90.");
    return { west: w, south: s, east: e, north: n };
}

/**
 * Checks the JSON value of a Web Mercator dataset descriptor.
 *
 * @throws RangeError When a member is missing or invalid, naming it. A scheme of another version is rejected.
 * @throws TileUrlTemplateError When the URL template uses an unknown variable.
 */
export function parseWebMercatorDataset(value: unknown): IWebMercatorDataset {
    if (typeof value !== "object" || value === null || Array.isArray(value)) fail("the descriptor must be an object.");
    const source = value as Record<string, unknown>;
    const written = text(source, "scheme");
    const scheme = written === LEGACY_WEB_MERCATOR_SCHEME ? WEB_MERCATOR_SCHEME : written;
    if (scheme !== WEB_MERCATOR_SCHEME) fail(`scheme ${scheme} is not supported, expected ${WEB_MERCATOR_SCHEME}.`);
    const radii = source.referenceRadii;
    if (!Array.isArray(radii) || radii.length !== 3 || radii.some((radius) => typeof radius !== "number" || !Number.isFinite(radius) || radius <= 0)) {
        fail("referenceRadii must be three positive numbers of metres.");
    }
    if (radii[0] !== radii[1]) fail("referenceRadii must describe an ellipsoid of revolution: a equals b.");
    const content = source.content;
    if (content !== "elevation" && content !== "imagery" && content !== "normals") fail("content must be elevation, imagery or normals.");
    const tileSize = source.tileSize;
    if (!Number.isInteger(tileSize) || (tileSize as number) < 1) fail("tileSize must be a positive integer.");
    const minLOD = level(source, "minLOD");
    const maxLOD = level(source, "maxLOD");
    if (minLOD > maxLOD) fail("minLOD must not exceed maxLOD.");
    const registration = (source.registration ?? "area") as RasterRegistration;
    try {
        assertRasterRegistration(registration);
    } catch {
        fail("registration must be area or point.");
    }
    const rawSubdomains = source.subdomains;
    if (rawSubdomains !== undefined && (!Array.isArray(rawSubdomains) || rawSubdomains.some((s) => typeof s !== "string" || s.length === 0))) {
        fail("subdomains must be an array of non-empty strings.");
    }
    const subdomains = rawSubdomains as string[] | undefined;
    const tiles = text(source, "tiles");
    validateTileUrlTemplate(tiles, subdomains ? { subdomains } : {});
    const box = bounds(source.bounds);
    return {
        scheme,
        body: text(source, "body"),
        referenceRadii: [radii[0] as number, radii[1] as number, radii[2] as number],
        content,
        encoding: text(source, "encoding"),
        tileSize: tileSize as number,
        minLOD,
        maxLOD,
        ...(box ? { bounds: box } : {}),
        registration,
        tiles,
        ...(subdomains ? { subdomains: [...subdomains] } : {}),
        attribution: text(source, "attribution"),
    };
}

/**
 * The JSON value of a Web Mercator dataset descriptor, as {@link parseWebMercatorDataset} reads it back: the members of
 * the dataset, checked, with `extras` written as given (the parser keeps no member it does not know).
 *
 * @throws RangeError When a member is invalid, as {@link parseWebMercatorDataset} would report it.
 */
export function webMercatorDatasetDescriptor(dataset: Omit<IWebMercatorDataset, "scheme">, extras?: Record<string, unknown>): Record<string, unknown> {
    const checked = parseWebMercatorDataset({ ...dataset, scheme: WEB_MERCATOR_SCHEME });
    return { ...checked, ...(extras ? { extras } : {}) };
}

/** Options of {@link WebMercatorDatasetSource}. */
export interface IWebMercatorDatasetSourceOptions {
    /** Shared client, or options used to create a dedicated one. */
    client?: TileHttpClient | ITileHttpClientOptions;
    /**
     * Geodetic system of the tiles; by default one built from the radii of the descriptor. Give the system of the
     * application when it is the same ellipsoid, so that its metrics compare equal.
     */
    geodeticSystem?: GeodeticSystem;
}

/** Longitude and latitude in degrees of the north-west corner of a Web Mercator tile. */
function corner(lod: number, x: number, y: number): { longitude: number; latitude: number } {
    const n = 2 ** lod;
    return { longitude: (x / n) * 360 - 180, latitude: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI };
}

/**
 * Tiles of a Web Mercator dataset over HTTP. Like the cube source of a tile service, it never requests a tile the
 * descriptor does not declare: a level out of range, or a tile outside the bounds, resolves as absent.
 */
export class WebMercatorDatasetSource {
    public readonly dataset: IWebMercatorDataset;
    public readonly metrics: WebMercatorTileMetrics;
    /** The HTTP source of the tiles, for consumers that take a {@link WebTileSource}. */
    public readonly source: WebTileSource;

    /** @param dataset - The descriptor, or its JSON value, checked by {@link parseWebMercatorDataset}. */
    public constructor(dataset: IWebMercatorDataset | unknown, options: IWebMercatorDatasetSourceOptions = {}) {
        this.dataset = parseWebMercatorDataset(dataset);
        const [a, , c] = this.dataset.referenceRadii;
        const system = options.geodeticSystem ?? new GeodeticSystem(Ellipsoid.fromAxes(this.dataset.body, a, c));
        this.metrics = new WebMercatorTileMetrics({ minLOD: 0, maxLOD: this.dataset.maxLOD, tileSize: this.dataset.tileSize }, system);
        this.source = new WebTileSource({
            id: `${this.dataset.body}-${this.dataset.content}`,
            urlTemplate: this.dataset.tiles,
            metrics: this.metrics,
            registration: this.dataset.registration,
            attribution: this.dataset.attribution,
            ...(this.dataset.subdomains ? { subdomains: [...this.dataset.subdomains] } : {}),
            ...(options.client ? { client: options.client } : {}),
        });
    }

    public get attribution(): string {
        return this.dataset.attribution;
    }

    /** Whether the dataset declares a tile: its level is in range and it meets the bounds. */
    public isAvailable(address: ITileAddress): boolean {
        const { lod, x, y } = address;
        if (!Number.isInteger(lod) || lod < this.dataset.minLOD || lod > this.dataset.maxLOD) return false;
        const n = 2 ** lod;
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n) return false;
        const box = this.dataset.bounds;
        if (!box) return true;
        const northWest = corner(lod, x, y),
            southEast = corner(lod, x + 1, y + 1);
        return northWest.longitude < box.east && southEast.longitude > box.west && southEast.latitude < box.north && northWest.latitude > box.south;
    }

    /** Fetches a tile; a tile the dataset does not declare resolves as absent, like a 404, without any request. */
    public async fetchTile(address: ITileAddress, signal?: AbortSignal): Promise<TileFetchResult> {
        if (!this.isAvailable(address)) return { status: "absent", url: "", httpStatus: 404 };
        return this.source.fetchTile(address, signal);
    }
}
