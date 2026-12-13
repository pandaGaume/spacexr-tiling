import { CELESTIAL_CUBE_SCHEME, CelestialTileSource, LEGACY_CELESTIAL_CUBE_SCHEME, parseCelestialDataset, type ICelestialDataset } from "../cube/celestial-dataset";
import {
    WEB_MERCATOR_SCHEME,
    LEGACY_WEB_MERCATOR_SCHEME,
    WebMercatorDatasetSource,
    parseWebMercatorDataset,
    type IWebMercatorDataset,
    type IWebMercatorDatasetSourceOptions,
} from "../mercator/web-mercator-dataset";
import type { FetchFunction } from "../sources/tile-http-client";

/** A dataset descriptor of a tile service, on any tiling scheme this package knows. */
export type TileDataset = ICelestialDataset | IWebMercatorDataset;

/** The tile source of a dataset, on its own scheme. */
export type TileDatasetSource = CelestialTileSource | WebMercatorDatasetSource;

/** Schemes {@link parseTileDataset} reads. */
export const TILE_DATASET_SCHEMES: readonly string[] = [CELESTIAL_CUBE_SCHEME, WEB_MERCATOR_SCHEME];

/**
 * Checks the JSON value of a dataset descriptor and reads it on its scheme.
 *
 * @throws RangeError When the scheme is unknown, or a member is missing or invalid.
 */
export function parseTileDataset(value: unknown): TileDataset {
    const scheme = typeof value === "object" && value !== null ? (value as Record<string, unknown>).scheme : undefined;
    if (scheme === CELESTIAL_CUBE_SCHEME || scheme === LEGACY_CELESTIAL_CUBE_SCHEME) return parseCelestialDataset(value);
    if (scheme === WEB_MERCATOR_SCHEME || scheme === LEGACY_WEB_MERCATOR_SCHEME) return parseWebMercatorDataset(value);
    throw new RangeError(`Unknown dataset scheme ${String(scheme)}: expected one of ${TILE_DATASET_SCHEMES.join(", ")}.`);
}

/** Whether a descriptor is on the Web Mercator scheme. */
export function isWebMercatorDataset(dataset: TileDataset): dataset is IWebMercatorDataset {
    return dataset.scheme === WEB_MERCATOR_SCHEME;
}

/** Options of {@link createTileDatasetSource}. */
export type ITileDatasetSourceOptions = IWebMercatorDatasetSourceOptions;

/** The tile source of a dataset: a cube source or a Web Mercator one, as its scheme says. */
export function createTileDatasetSource(dataset: TileDataset | unknown, options: ITileDatasetSourceOptions = {}): TileDatasetSource {
    const parsed = parseTileDataset(dataset);
    return isWebMercatorDataset(parsed) ? new WebMercatorDatasetSource(parsed, options) : new CelestialTileSource(parsed, options.client ? { client: options.client } : {});
}

/**
 * What a descriptor may be used for, as its optional `usage` member says. `"development"` marks a source whose terms
 * cover development only, such as tiles read straight from a commercial map service: an application must never ship it.
 * Without the member, the descriptor is `"public"`.
 */
export type TileDatasetUsage = "public" | "development";

/**
 * The usage a descriptor declares.
 *
 * @throws RangeError When `usage` is neither `"public"` nor `"development"`.
 */
export function tileDatasetUsage(value: unknown): TileDatasetUsage {
    const usage = typeof value === "object" && value !== null ? (value as Record<string, unknown>).usage : undefined;
    if (usage === undefined || usage === "public") return "public";
    if (usage === "development") return usage;
    throw new RangeError(`Unknown dataset usage ${String(usage)}: expected "public" or "development".`);
}

/** The error of a descriptor refused because it is for development only and the application runs in production. */
export class DevelopmentDatasetError extends Error {
    constructor(readonly url: string) {
        super(`${url} is for development only and is not used in production.`);
        this.name = "DevelopmentDatasetError";
    }
}

/** Options of {@link loadTileDataset}. */
export interface ILoadTileDatasetOptions {
    /** Whether the application runs in production: a descriptor for development only is then refused. */
    production?: boolean;
    /** The fetch of the host; the global one by default. */
    fetch?: FetchFunction;
    /** Whether a descriptor answered 404 reads as absent instead of failing. */
    optional?: boolean;
    signal?: AbortSignal;
}

/** Whether a template is already an absolute URL. */
const ABSOLUTE = /^[a-z][a-z\d+.-]*:/i;

/**
 * Resolves a relative template against the URL of its descriptor, as a relative URI of 3D Tiles resolves against its
 * tileset: a static bucket can serve `./{z}/{x}/{y}.png` next to its `imagery.json`. Braces stay unescaped.
 */
export function resolveTileTemplate(template: string, descriptorUrl: string): string {
    if (ABSOLUTE.test(template)) return template;
    return new URL(template, descriptorUrl).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
}

/**
 * Reads a dataset descriptor from a URL: either the descriptor itself (`.../imagery.json`), or a service and the name
 * of its descriptor through {@link tileDatasetUrl}. The tiles template is resolved against the descriptor URL, then
 * the descriptor is checked on its scheme. This is the one loader the applications of SpaceXR share.
 *
 * @returns The descriptor, or `undefined` for a missing optional one.
 * @throws Error When the request fails, RangeError when the descriptor is invalid, {@link DevelopmentDatasetError}
 *     when it is for development only and `production` is set.
 */
export async function loadTileDataset(url: string, options: ILoadTileDatasetOptions = {}): Promise<TileDataset | undefined> {
    const fetcher = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
    const href = new URL(url, typeof location === "undefined" ? undefined : location.href).href;
    if (/^[a-z][a-z\d+.-]*:\/\/[^/]*@/i.test(href)) throw new RangeError("A dataset URL must not carry credentials.");
    const response = await fetcher(href, options.signal ? { signal: options.signal } : undefined);
    if (options.optional && response.status === 404) return undefined;
    if (!response.ok) throw new Error(`${href} answered ${response.status}.`);
    const descriptor = (await response.json()) as Record<string, unknown>;
    if (tileDatasetUsage(descriptor) === "development" && options.production) throw new DevelopmentDatasetError(href);
    if (typeof descriptor?.tiles === "string") descriptor.tiles = resolveTileTemplate(descriptor.tiles, href);
    return parseTileDataset(descriptor);
}

/** The URL of the descriptor `name.json` of a tile service, such as `elevation` or `imagery`. */
export function tileDatasetUrl(service: string, name: string): string {
    return new URL(`${name}.json`, `${service.replace(/\/+$/, "")}/`).href;
}
