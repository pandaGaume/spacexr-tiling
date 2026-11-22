import type { ITileAddress } from "../addressing";
import type { IDatasetBounds } from "../mercator/web-mercator-dataset";
import type { WebMercatorTileMetrics } from "../mercator/web-mercator-tile-metrics";
import { tilesInBounds, type IPyramidLevels } from "./pyramid-levels";

/** An image of a tile: rows from the north, columns from the west, 8 bits per channel. */
export interface IBakedRaster {
    readonly width: number;
    readonly height: number;
    /** 3 for RGB, 4 for RGBA. */
    readonly channels: number;
    readonly data: Uint8Array | Uint8ClampedArray;
}

/** Options of {@link bakePyramid}. */
export interface IBakePyramidOptions {
    metrics: WebMercatorTileMetrics;
    bounds: IDatasetBounds;
    levels: IPyramidLevels;
    /** The image of a tile, or nothing where the source has none. */
    source(address: ITileAddress, signal?: AbortSignal): Promise<IBakedRaster | undefined>;
    /** The bytes of an image in the format of the pyramid, such as PNG. */
    encode(raster: IBakedRaster): Promise<Uint8Array>;
    /** Writes the file of a tile, at a path relative to the folder of the pyramid ({@link bakedTilePath}). */
    write(path: string, bytes: Uint8Array): Promise<void>;
    /** Extension of the files of the tiles, such as `png`. */
    extension: string;
    /** Tiles baked at once; one at a time by default. */
    concurrency?: number;
    signal?: AbortSignal;
    /** Called after each tile, baked or skipped. */
    onProgress?(done: number, total: number): void;
}

/** What a bake did. */
export interface IBakePyramidResult {
    /** Tiles written. */
    written: number;
    /** Tiles the source had nothing for, or only transparent texels: no file is written for them. */
    empty: number;
    total: number;
}

/** The URL template of the tiles of a baked pyramid, relative to its descriptor: `./{z}/{x}/{y}.<extension>`. */
export function bakedTileTemplate(extension: string): string {
    return `./{z}/{x}/{y}.${extension}`;
}

/** The path of the file of a tile of a baked pyramid, relative to its folder: `<lod>/<x>/<y>.<extension>`. */
export function bakedTilePath(address: ITileAddress, extension: string): string {
    return `${address.lod}/${address.x}/${address.y}.${extension}`;
}

/** Whether every texel of an image is transparent: an image without alpha never is. */
export function isTransparent(raster: IBakedRaster): boolean {
    if (raster.channels !== 4) return false;
    const { data } = raster;
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return false;
    return true;
}

/** The number of tiles of a pyramid over `bounds`, all its levels. */
export function pyramidTileCount(metrics: WebMercatorTileMetrics, bounds: IDatasetBounds, levels: IPyramidLevels): number {
    let count = 0;
    for (let lod = levels.minLOD; lod <= levels.maxLOD; lod++) {
        const northWest = metrics.getLatLonToTileXY(bounds.north, bounds.west, lod);
        const southEast = metrics.getLatLonToTileXY(bounds.south, bounds.east, lod);
        count += (southEast.x - northWest.x + 1) * (southEast.y - northWest.y + 1);
    }
    return count;
}

/**
 * Bakes a tile pyramid: asks the source for each tile of `bounds` at each level, encodes it and writes it. A tile the
 * source has nothing for, or only transparent texels, is not written: a reader takes an absent tile as empty. The bake
 * knows no canvas and no file system: the source, the encoder and the writer are given, so it runs in a browser as
 * under Node. Writing the descriptor of the pyramid is left to the caller, after the tiles, so that a pyramid without
 * its descriptor reads as unfinished.
 */
export async function bakePyramid(options: IBakePyramidOptions): Promise<IBakePyramidResult> {
    const { metrics, bounds, levels, source, encode, write, extension, signal, onProgress } = options;
    const concurrency = options.concurrency ?? 1;
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError("concurrency must be a positive integer.");
    const total = pyramidTileCount(metrics, bounds, levels);
    const result: IBakePyramidResult = { written: 0, empty: 0, total };
    let done = 0;
    function* addresses(): Generator<ITileAddress> {
        for (let lod = levels.minLOD; lod <= levels.maxLOD; lod++) yield* tilesInBounds(metrics, bounds, lod);
    }
    const queue = addresses();
    const bakeNext = async (): Promise<void> => {
        for (let next = queue.next(); !next.done; next = queue.next()) {
            signal?.throwIfAborted();
            const address = next.value;
            const raster = await source(address, signal);
            if (!raster || isTransparent(raster)) result.empty++;
            else {
                await write(bakedTilePath(address, extension), await encode(raster));
                result.written++;
            }
            onProgress?.(++done, total);
        }
    };
    await Promise.all(Array.from({ length: concurrency }, () => bakeNext()));
    return result;
}
