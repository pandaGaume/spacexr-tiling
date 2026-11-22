import type { ITileAddress } from "../addressing";
import type { IDatasetBounds } from "../mercator/web-mercator-dataset";
import type { WebMercatorTileMetrics } from "../mercator/web-mercator-tile-metrics";

/** Options of {@link pyramidLevels}. */
export interface IPyramidLevelsOptions {
    /** The deepest level wanted, such as the deepest level of the imagery the pyramid lies on. */
    finest: number;
    /**
     * How many times wider than the bounds a tile may be and still hold the pyramid: from higher up, its content would
     * be a patch of a few pixels. The coarsest level is the first whose tiles are no wider than that.
     */
    coarsestTileRatio: number;
    /**
     * Ground size of a sample of the source, in metres, for a raster: the pyramid stops at the first level whose pixels
     * are as fine as the source when that level is above `finest`. Absent for a source without a resolution of its own,
     * such as vectors.
     */
    pixelSize?: number;
}

/** The levels of a pyramid, from `minLOD` to `maxLOD`. */
export interface IPyramidLevels {
    readonly minLOD: number;
    readonly maxLOD: number;
}

/** Width in degrees of longitude of a tile of a level. */
function tileWidth(lod: number): number {
    return 360 / 2 ** lod;
}

/**
 * The levels a pyramid over `bounds` is built for: from the first level whose tiles are at most `coarsestTileRatio`
 * times as wide as the bounds, down to `finest`, or to the level of the pixel size of a raster source when it is less
 * deep. The level range of `metrics` bounds both.
 */
export function pyramidLevels(metrics: WebMercatorTileMetrics, bounds: IDatasetBounds, options: IPyramidLevelsOptions): IPyramidLevels {
    const { finest, coarsestTileRatio, pixelSize } = options;
    if (!Number.isInteger(finest)) throw new RangeError("finest must be an integer level.");
    if (!(coarsestTileRatio > 0)) throw new RangeError("coarsestTileRatio must be positive.");
    const extent = Math.max(bounds.east - bounds.west, bounds.north - bounds.south);
    if (!(extent > 0)) throw new RangeError("bounds must have an extent.");
    let deepest = Math.min(finest, metrics.maxLOD);
    if (pixelSize !== undefined) {
        if (!(pixelSize > 0)) throw new RangeError("pixelSize must be a positive number of metres.");
        // The pixels of the source are finest where the bounds are nearest the equator, the case that sets the level.
        const latitude = bounds.south > 0 ? bounds.south : bounds.north < 0 ? bounds.north : 0;
        let lod = metrics.minLOD;
        while (lod < deepest && metrics.groundResolution(latitude, lod) > pixelSize) lod++;
        deepest = lod;
    }
    let coarsest = metrics.minLOD;
    while (coarsest < deepest && tileWidth(coarsest) > coarsestTileRatio * extent) coarsest++;
    return { minLOD: coarsest, maxLOD: deepest };
}

/** The tiles of a level that meet `bounds`, row by row from the north-west. */
export function* tilesInBounds(metrics: WebMercatorTileMetrics, bounds: IDatasetBounds, lod: number): Generator<ITileAddress> {
    const northWest = metrics.getLatLonToTileXY(bounds.north, bounds.west, lod);
    const southEast = metrics.getLatLonToTileXY(bounds.south, bounds.east, lod);
    for (let y = northWest.y; y <= southEast.y; y++) for (let x = northWest.x; x <= southEast.x; x++) yield { lod, x, y };
}
