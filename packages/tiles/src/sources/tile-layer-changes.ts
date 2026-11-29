import type { IGeoBounds } from "../addressing/tile";

/**
 * A layer laid over the tiles of a source, such as a vector or a raster draped on imagery: identified by `id`, and
 * covering `bounds`, the whole body without them. A layer whose look changes is a new object with the same `id`.
 */
export interface ITileLayer {
    readonly id: string;
    readonly bounds?: IGeoBounds;
}

/**
 * What a new set of layers changes in the tiles: nothing, the tiles of an extent, or all of them (a layer touched
 * without bounds covers the whole body).
 */
export type TileLayerChange = { kind: "none" } | { kind: "area"; bounds: IGeoBounds } | { kind: "all" };

/** Throws away the tiles of an extent, all of them without one, so that they load again. */
export type TileInvalidator = (bounds?: IGeoBounds) => void;

/**
 * Smallest extent holding both. An extent crossing the antimeridian (`west > east`) widens the union to every
 * longitude, which holds it whatever the other.
 */
export function unionGeoBounds(a: IGeoBounds, b: IGeoBounds): IGeoBounds {
    const crosses = a.west > a.east || b.west > b.east;
    return {
        west: crosses ? -180 : Math.min(a.west, b.west),
        south: Math.min(a.south, b.south),
        east: crosses ? 180 : Math.max(a.east, b.east),
        north: Math.max(a.north, b.north),
    };
}

/**
 * The layers a new set touches, compared with the set drawn: a layer added or taken away, a layer replaced by another
 * object of the same `id`, and, when the order of the layers kept changes, all of them, since the order is how they
 * lay over each other. A replaced layer counts with its old and its new extent.
 */
export function touchedTileLayers<T extends ITileLayer>(before: readonly T[], after: readonly T[]): T[] {
    const previous = new Map(before.map((layer) => [layer.id, layer]));
    const next = new Map(after.map((layer) => [layer.id, layer]));
    const touched: T[] = [];
    for (const layer of before) if (next.get(layer.id) !== layer) touched.push(layer);
    for (const layer of after) if (previous.get(layer.id) !== layer) touched.push(layer);
    const keptBefore = before.filter((layer) => next.has(layer.id)).map((layer) => layer.id);
    const keptAfter = after.filter((layer) => previous.has(layer.id)).map((layer) => layer.id);
    if (keptBefore.some((id, index) => keptAfter[index] !== id)) for (const id of keptAfter) touched.push(previous.get(id)!, next.get(id)!);
    return touched;
}

/** The part of the tiles a new set of layers changes: the union of the extents of the layers it touches. */
export function tileLayerChange(before: readonly ITileLayer[], after: readonly ITileLayer[]): TileLayerChange {
    let bounds: IGeoBounds | undefined;
    for (const layer of touchedTileLayers(before, after)) {
        if (!layer.bounds) return { kind: "all" };
        bounds = bounds ? unionGeoBounds(bounds, layer.bounds) : { ...layer.bounds };
    }
    return bounds ? { kind: "area", bounds } : { kind: "none" };
}

/**
 * What to do for a change of the layers: nothing, throw away the tiles it touches, or build the source again when its
 * tiles cannot be thrown away.
 */
export function planTileLayerUpdate(change: TileLayerChange, canInvalidate: boolean): "none" | "invalidate" | "rebuild" {
    if (change.kind === "none") return "none";
    return canInvalidate ? "invalidate" : "rebuild";
}

/**
 * Applies a new set of layers to a running source: `replace` swaps the layers its tiles read, then the tiles they
 * change are thrown away. False when it cannot be done in place (no `invalidate`): the source keeps its layers, and is
 * to be built again by the caller.
 */
export function applyTileLayers<T extends ITileLayer>(
    current: readonly T[],
    next: readonly T[],
    invalidate: TileInvalidator | undefined,
    replace: (layers: readonly T[]) => void
): boolean {
    const change = tileLayerChange(current, next);
    const plan = planTileLayerUpdate(change, !!invalidate);
    if (plan === "rebuild") return false;
    replace(next);
    if (plan === "invalidate") invalidate!(change.kind === "area" ? change.bounds : undefined);
    return true;
}
