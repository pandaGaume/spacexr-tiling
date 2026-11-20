import { describe, expect, it } from "vitest";
import { applyTileLayers, planTileLayerUpdate, tileLayerChange, touchedTileLayers, unionGeoBounds, type IGeoBounds, type ITileLayer } from "../src";

const layer = (id: string, bounds?: IGeoBounds): ITileLayer => ({ id, ...(bounds ? { bounds } : {}) });
const box = (west: number, south: number, east: number, north: number): IGeoBounds => ({ west, south, east, north });

describe("tile layer changes", () => {
    it("finds nothing changed in the same set", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            b = layer("b", box(2, 2, 3, 3));
        expect(tileLayerChange([a, b], [a, b])).toEqual({ kind: "none" });
        expect(tileLayerChange([], [])).toEqual({ kind: "none" });
        expect(touchedTileLayers([a, b], [a, b])).toEqual([]);
    });

    it("changes the extent of a layer added or taken away only", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            b = layer("b", box(2, 2, 3, 3));
        expect(tileLayerChange([a], [a, b])).toEqual({ kind: "area", bounds: box(2, 2, 3, 3) });
        expect(tileLayerChange([a, b], [b])).toEqual({ kind: "area", bounds: box(0, 0, 1, 1) });
    });

    it("changes the union of the old and new extents of a layer replaced", () => {
        const before = layer("a", box(0, 0, 1, 1)),
            after = layer("a", box(0.5, -1, 2, 0.5)),
            other = layer("b", box(10, 10, 11, 11));
        expect(tileLayerChange([before, other], [after, other])).toEqual({ kind: "area", bounds: box(0, -1, 2, 1) });
    });

    it("changes the union of several layers touched", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            b = layer("b", box(5, 5, 6, 6)),
            c = layer("c", box(-3, 2, -2, 4));
        expect(tileLayerChange([a, b], [c, a])).toEqual({ kind: "area", bounds: box(-3, 2, 6, 6) });
    });

    it("changes every layer kept when their order changes, and none when one is only taken away", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            b = layer("b", box(5, 5, 6, 6)),
            c = layer("c", box(20, 20, 21, 21));
        expect(tileLayerChange([a, b, c], [b, a, c])).toEqual({ kind: "area", bounds: box(0, 0, 21, 21) });
        expect(tileLayerChange([a, b, c], [a, c])).toEqual({ kind: "area", bounds: box(5, 5, 6, 6) });
    });

    it("changes every tile for a layer touched without bounds, and nothing for one kept", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            everywhere = layer("w");
        expect(tileLayerChange([a], [a, everywhere])).toEqual({ kind: "all" });
        expect(tileLayerChange([everywhere], [everywhere, a])).toEqual({ kind: "area", bounds: box(0, 0, 1, 1) });
    });

    it("widens a union holding an extent across the antimeridian to every longitude", () => {
        expect(unionGeoBounds(box(170, 0, -170, 10), box(0, -5, 1, 1))).toEqual(box(-180, -5, 180, 10));
        expect(unionGeoBounds(box(0, 0, 1, 1), box(2, -1, 3, 0.5))).toEqual(box(0, -1, 3, 1));
    });

    it("plans to throw the tiles away when it can, and to build again otherwise", () => {
        expect(planTileLayerUpdate({ kind: "none" }, false)).toBe("none");
        expect(planTileLayerUpdate({ kind: "none" }, true)).toBe("none");
        expect(planTileLayerUpdate({ kind: "area", bounds: box(0, 0, 1, 1) }, true)).toBe("invalidate");
        expect(planTileLayerUpdate({ kind: "all" }, true)).toBe("invalidate");
        expect(planTileLayerUpdate({ kind: "area", bounds: box(0, 0, 1, 1) }, false)).toBe("rebuild");
        expect(planTileLayerUpdate({ kind: "all" }, false)).toBe("rebuild");
    });

    it("lays a new set in place and throws its tiles away, or refuses without invalidation", () => {
        const a = layer("a", box(0, 0, 1, 1)),
            b = layer("b", box(2, 2, 3, 3)),
            everywhere = layer("w");
        let shown: readonly ITileLayer[] = [a];
        const invalidated: (IGeoBounds | undefined)[] = [];
        const invalidate = (bounds?: IGeoBounds) => void invalidated.push(bounds);
        const replace = (next: readonly ITileLayer[]) => void (shown = next);

        expect(applyTileLayers(shown, [a, b], invalidate, replace)).toBe(true);
        expect(shown).toEqual([a, b]);
        expect(invalidated).toEqual([box(2, 2, 3, 3)]);

        expect(applyTileLayers(shown, [a, b, everywhere], invalidate, replace)).toBe(true);
        expect(invalidated).toEqual([box(2, 2, 3, 3), undefined]);

        expect(applyTileLayers(shown, [...shown], invalidate, replace)).toBe(true);
        expect(invalidated).toHaveLength(2);

        const kept = shown;
        expect(applyTileLayers(shown, [a], undefined, replace)).toBe(false);
        expect(shown).toBe(kept);
        expect(applyTileLayers(shown, [...shown], undefined, replace)).toBe(true);
    });
});
