import { gzipSync } from "node:zlib";
import { PBWriter, WireType } from "@cyanmycelium/protobuf";
import { describe, expect, it, vi } from "vitest";
import { decodeVectorTile, PmTilesArchive, pmTilesId, VectorTileGeomType } from "../src/vector/index";

const zigzag = (value: number): number => ((value << 1) ^ (value >> 31)) >>> 0;

/** A vector tile of one layer, written field by field: a country polygon with a hole, a road, and two places. */
function tileBytes(): Uint8Array {
    const feature = (type: number, tags: number[], commands: number[], id?: number) => (writer: PBWriter) => {
        if (id !== undefined) {
            writer.writeTag(1, WireType.VARINT);
            writer.writeUint64(id);
        }
        writer.writeTag(2, WireType.LEN);
        writer.writePacked(tags, (packed, value) => packed.writeUint32(value));
        writer.writeTag(3, WireType.VARINT);
        writer.writeEnum(type);
        writer.writeTag(4, WireType.LEN);
        writer.writePacked(commands, (packed, value) => packed.writeUint32(value));
    };
    const move = (...deltas: number[]) => deltas.map(zigzag);
    const tile = new PBWriter();
    tile.writeTag(3, WireType.LEN);
    tile.writeSubMessage((layer) => {
        layer.writeTag(15, WireType.VARINT);
        layer.writeUint32(2);
        layer.writeTag(1, WireType.LEN);
        layer.writeString("map");
        // A square of 100, clockwise, then a hole of 20 inside it, both closed by ClosePath.
        layer.writeTag(2, WireType.LEN);
        layer.writeSubMessage(
            feature(3, [0, 0, 1, 1], [9, ...move(10, 10), 26, ...move(100, 0, 0, 100, -100, 0), 15, 9, ...move(40, -60), 26, ...move(0, 20, 20, 0, 0, -20), 15], 7)
        );
        layer.writeTag(2, WireType.LEN);
        layer.writeSubMessage(feature(2, [0, 2], [9, ...move(-8, 50), 18, ...move(60, 5, 80, -5)]));
        layer.writeTag(2, WireType.LEN);
        layer.writeSubMessage(feature(1, [2, 3, 3, 4, 4, 5], [17, ...move(5, 6, 20, 30)]));
        for (const key of ["name", "rank", "wet", "depth", "ratio"]) {
            layer.writeTag(3, WireType.LEN);
            layer.writeString(key);
        }
        const value = (write: (writer: PBWriter) => void) => {
            layer.writeTag(4, WireType.LEN);
            layer.writeSubMessage(write);
        };
        value((writer) => (writer.writeTag(1, WireType.LEN), writer.writeString("Bolivia")));
        value((writer) => (writer.writeTag(5, WireType.VARINT), writer.writeUint64(3)));
        value((writer) => (writer.writeTag(1, WireType.LEN), writer.writeString("Route 1")));
        value((writer) => (writer.writeTag(7, WireType.VARINT), writer.writeBool(true)));
        value((writer) => (writer.writeTag(6, WireType.VARINT), writer.writeSInt64(-12)));
        value((writer) => (writer.writeTag(3, WireType.FIXED64), writer.writeDouble(0.5)));
        layer.writeTag(5, WireType.VARINT);
        layer.writeUint32(512);
    });
    return tile.finishCopy();
}

/** A small archive in the layout of the format: header, root directory, optional leaf, tiles, all gzip. */
function archiveBytes(tiles: { lod: number; x: number; y: number; bytes: Uint8Array }[], leaf: boolean): Uint8Array {
    const varints = (values: number[]): number[] => {
        const out: number[] = [];
        for (let value of values) {
            for (; value >= 128; value = Math.floor(value / 128)) out.push((value % 128) | 128);
            out.push(value);
        }
        return out;
    };
    const sorted = tiles.map((tile) => ({ id: pmTilesId(tile), data: gzipSync(tile.bytes) })).sort((a, b) => a.id - b.id);
    let offset = 0;
    const entries = sorted.map(({ id, data }) => ({ id, offset: (offset += data.length) - data.length, length: data.length }));
    const directory = (list: { id: number; run: number; offset: number; length: number }[]) =>
        gzipSync(
            Uint8Array.from(
                varints([
                    list.length,
                    ...list.map((entry, index) => entry.id - (index ? list[index - 1]!.id : 0)),
                    ...list.map((entry) => entry.run),
                    ...list.map((entry) => entry.length),
                    // The second tile entry follows the first: written as zero.
                    ...list.map((entry, index) => (index > 0 && entry.run > 0 && entry.offset === list[index - 1]!.offset + list[index - 1]!.length ? 0 : entry.offset + 1)),
                ])
            )
        );
    const all = directory(entries.map((entry) => ({ ...entry, run: 1 })));
    const root = leaf ? directory([{ id: entries[0]!.id, run: 0, offset: 0, length: all.length }]) : all;
    const leaves = leaf ? all : new Uint8Array();
    const header = new Uint8Array(127);
    const view = new DataView(header.buffer);
    header.set(new TextEncoder().encode("PMTiles"));
    header[7] = 3;
    const tileOffset = 127 + root.length + leaves.length;
    [127, root.length, 0, 0, 127 + root.length, leaves.length, tileOffset, offset].forEach((value, index) => view.setBigUint64(8 + 8 * index, BigInt(value), true));
    header.set([1, 2, 2, 1, Math.min(...tiles.map(({ lod }) => lod)), Math.max(...tiles.map(({ lod }) => lod))], 96);
    [-180, -85, 180, 85].forEach((degrees, index) => view.setInt32(102 + 4 * index, degrees * 1e7, true));
    return Uint8Array.from([...header, ...root, ...leaves, ...sorted.flatMap(({ data }) => [...data])]);
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

describe("Mapbox Vector Tile decoding", () => {
    it("reads layers, properties of every type and the paths of each geometry", () => {
        const { map, ...others } = decodeVectorTile(tileBytes()).layers;
        expect(others).toEqual({});
        expect(map!.extent).toBe(512);
        const [country, road, places] = map!.features;
        expect(country).toMatchObject({ id: 7, type: VectorTileGeomType.POLYGON, properties: { name: "Bolivia", rank: 3 } });
        // Rings are left open, as the renderer closes them.
        expect(country!.geometry).toEqual([
            [
                { x: 10, y: 10 },
                { x: 110, y: 10 },
                { x: 110, y: 110 },
                { x: 10, y: 110 },
            ],
            [
                { x: 50, y: 50 },
                { x: 50, y: 70 },
                { x: 70, y: 70 },
                { x: 70, y: 50 },
            ],
        ]);
        expect(road).toMatchObject({ type: VectorTileGeomType.LINESTRING, properties: { name: "Route 1" } });
        expect(road!.geometry).toEqual([
            [
                { x: -8, y: 50 },
                { x: 52, y: 55 },
                { x: 132, y: 50 },
            ],
        ]);
        expect(places!.properties).toEqual({ wet: true, depth: -12, ratio: 0.5 });
        expect(places!.geometry).toEqual([[{ x: 5, y: 6 }], [{ x: 25, y: 36 }]]);
        expect(decodeVectorTile(new Uint8Array()).layers).toEqual({});
        // A tile still compressed is refused, not drawn empty.
        expect(() => decodeVectorTile(gzipSync(tileBytes()))).toThrow(RangeError);
    });
});

describe("PMTiles archive read by ranges", () => {
    const tiles = [
        { lod: 0, x: 0, y: 0, bytes: text("world") },
        { lod: 1, x: 0, y: 0, bytes: text("north-west") },
        { lod: 1, x: 1, y: 1, bytes: text("south-east") },
        { lod: 2, x: 3, y: 0, bytes: text("corner") },
    ];
    it("numbers the tiles along the Hilbert curve of each LOD", () => {
        expect(pmTilesId({ lod: 0, x: 0, y: 0 })).toBe(0);
        expect([pmTilesId({ lod: 1, x: 0, y: 0 }), pmTilesId({ lod: 1, x: 0, y: 1 }), pmTilesId({ lod: 1, x: 1, y: 1 }), pmTilesId({ lod: 1, x: 1, y: 0 })]).toEqual([1, 2, 3, 4]);
        expect(pmTilesId({ lod: 12, x: 3423, y: 1763 })).toBe(19078479);
    });
    it.each([
        ["a root directory", false],
        ["a leaf directory", true],
    ])("reads the header once, then each tile alone: %s", async (_, leaf) => {
        const bytes = archiveBytes(tiles, leaf);
        const reads: [number, number][] = [];
        const archive = new PmTilesArchive(async (offset, length) => {
            reads.push([offset, length]);
            return bytes.subarray(offset, offset + length);
        });
        expect(await archive.header()).toMatchObject({ minLOD: 0, maxLOD: 2, tileType: "mvt", west: -180, north: 85 });
        expect(reads).toEqual([[0, 16384]]);
        for (const tile of tiles) expect(new TextDecoder().decode(await archive.tile(tile))).toBe(new TextDecoder().decode(tile.bytes));
        // The first tile read the leaf, when there is one; every tile then costs one read of its own bytes.
        expect(reads).toHaveLength(1 + (leaf ? 1 : 0) + tiles.length);
        expect(await archive.tile({ lod: 1, x: 1, y: 0 })).toBeUndefined();
        expect(await archive.tile({ lod: 3, x: 0, y: 0 })).toBeUndefined();
        expect(reads).toHaveLength(1 + (leaf ? 1 : 0) + tiles.length);
    });
    it("refuses what is not an archive, and opens again after a failed read", async () => {
        await expect(new PmTilesArchive(async () => text("<html>not found</html>".padEnd(200))).tile(tiles[0]!)).rejects.toThrow(/Not a PMTiles/);
        const bytes = archiveBytes(tiles, false);
        let down = true;
        const archive = new PmTilesArchive(async (offset, length) => {
            if (down) throw new Error("offline");
            return bytes.subarray(offset, offset + length);
        });
        await expect(archive.tile(tiles[0]!)).rejects.toThrow("offline");
        down = false;
        expect(new TextDecoder().decode(await archive.tile(tiles[0]!))).toBe("world");
    });
    it("asks an HTTP server for ranges", async () => {
        const bytes = archiveBytes(tiles, false);
        const asked: string[] = [];
        const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
            const range = (init!.headers as Record<string, string>).Range!;
            asked.push(range);
            const [first, last] = range.slice(6).split("-").map(Number) as [number, number];
            return new Response(bytes.slice(first, last + 1), { status: 206 });
        });
        const archive = PmTilesArchive.fromUrl("https://example.test/earth.pmtiles", fetcher as typeof fetch);
        expect(new TextDecoder().decode(await archive.tile(tiles[2]!))).toBe("south-east");
        expect(asked[0]).toBe("bytes=0-16383");
        expect(asked).toHaveLength(2);
    });
});
