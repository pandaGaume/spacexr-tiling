import type { ITileAddress } from "../addressing";

/** Reads a range of the bytes of an archive, such as an HTTP range request. */
export type PmTilesRangeReader = (offset: number, length: number, signal?: AbortSignal) => Promise<Uint8Array>;

/** What the header of an archive says of its tiles. */
export interface IPmTilesHeader {
    readonly minLOD: number;
    readonly maxLOD: number;
    /** `mvt` for vector tiles; a raster archive names its image format. */
    readonly tileType: "unknown" | "mvt" | "png" | "jpeg" | "webp" | "avif";
    /** Bounds of the tiles, in degrees. */
    readonly west: number;
    readonly south: number;
    readonly east: number;
    readonly north: number;
}

interface IHeader extends IPmTilesHeader {
    rootOffset: number;
    rootLength: number;
    leafOffset: number;
    tileOffset: number;
    internalCompression: number;
    tileCompression: number;
}

/** A directory: its entries sorted by tile id, four numbers each: id, run length, offset and length. */
type Directory = Float64Array;

const HEADER_BYTES = 127;
/** First read of an archive: its header and, as its writers lay them out, its root directory. */
const FIRST_READ_BYTES = 16384;
const TILE_TYPES = ["unknown", "mvt", "png", "jpeg", "webp", "avif"] as const;

/** Reads an archive over HTTP, by range requests. */
export function httpRangeReader(url: string, fetcher: typeof fetch = fetch): PmTilesRangeReader {
    return async (offset, length, signal) => {
        // Without `no-store` a browser locks its HTTP cache on the address and serves the ranges of one archive one after the
        // other: 24 tiles asked together then take 24 round trips instead of 4. The caches of the reader and of its
        // consumer keep what was read.
        const response = await fetcher(url, { cache: "no-store", headers: { Range: `bytes=${offset}-${offset + length - 1}` }, ...(signal ? { signal } : {}) });
        if (response.status !== 206 && response.status !== 200) throw new Error(`PMTiles ${url}: HTTP ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        // A server that ignores ranges answers the whole file.
        return response.status === 200 ? bytes.subarray(offset, offset + length) : bytes;
    };
}

/** The position of a tile on the Hilbert curve of its LOD, after the tiles of every coarser LOD: its id in an archive. */
export function pmTilesId({ lod, x, y }: ITileAddress): number {
    if (lod > 26) throw new RangeError("PMTiles ids are read down to LOD 26.");
    let id = (4 ** lod - 1) / 3;
    let tx = x,
        ty = y;
    for (let side = 2 ** (lod - 1); side >= 1; side /= 2) {
        const rx = tx >= side ? 1 : 0,
            ry = ty >= side ? 1 : 0;
        id += side * side * ((3 * rx) ^ ry);
        // The quadrant read, turned as the curve turns in it.
        tx -= rx * side;
        ty -= ry * side;
        if (ry === 0) {
            if (rx === 1) {
                tx = side - 1 - tx;
                ty = side - 1 - ty;
            }
            [tx, ty] = [ty, tx];
        }
    }
    return id;
}

async function inflate(bytes: Uint8Array, compression: number): Promise<Uint8Array> {
    // 1 is none and 2 gzip; an archive of unknown compression (0) is told by the signature of gzip.
    if (compression === 1 || (compression === 0 && !(bytes[0] === 0x1f && bytes[1] === 0x8b))) return bytes;
    if (compression !== 2 && compression !== 0) throw new Error("PMTiles: only gzip compression is read.");
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readDirectory(bytes: Uint8Array): Directory {
    let position = 0;
    const varint = (): number => {
        let value = 0,
            scale = 1;
        for (;;) {
            if (position >= bytes.length) throw new RangeError("A PMTiles directory ends inside a value.");
            const byte = bytes[position++]!;
            value += (byte & 0x7f) * scale;
            if (byte < 0x80) return value;
            scale *= 128;
        }
    };
    const count = varint(),
        entries = new Float64Array(4 * count);
    let id = 0;
    for (let i = 0; i < count; i++) entries[4 * i] = id += varint();
    for (let i = 0; i < count; i++) entries[4 * i + 1] = varint();
    for (let i = 0; i < count; i++) entries[4 * i + 3] = varint();
    for (let i = 0; i < count; i++) {
        const offset = varint();
        // Zero follows the entry before; any other value is the offset plus one.
        entries[4 * i + 2] = offset === 0 && i > 0 ? entries[4 * i - 2]! + entries[4 * i - 1]! : offset - 1;
    }
    return entries;
}

/** The entry holding a tile id: the last whose id is not after it, or -1. */
function find(directory: Directory, id: number): number {
    let low = 0,
        high = directory.length / 4 - 1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (directory[4 * middle]! <= id) low = middle + 1;
        else high = middle - 1;
    }
    return high;
}

/**
 * A PMTiles archive (version 3) read by ranges: the header and the root directory at the first tile, a leaf directory
 * the first time one of its tiles is asked for, then the bytes of each tile alone. Nothing else of the file is read.
 * Tiles are returned decompressed. Runs in a page, a worker or Node.
 */
export class PmTilesArchive {
    private opening: Promise<{ header: IHeader; root: Directory }> | undefined;
    private readonly leaves = new Map<number, Promise<Directory>>();
    /** Leaf directories kept: the least recently read goes beyond. */
    private readonly leafEntries: number;
    public constructor(
        private readonly read: PmTilesRangeReader,
        options: { leafEntries?: number } = {}
    ) {
        this.leafEntries = options.leafEntries ?? 64;
    }
    /** Over HTTP, by range requests. */
    public static fromUrl(url: string, fetcher?: typeof fetch): PmTilesArchive {
        return new PmTilesArchive(httpRangeReader(url, fetcher));
    }
    public async header(): Promise<IPmTilesHeader> {
        return (await this.open()).header;
    }
    /** The bytes of a tile, decompressed, or `undefined` where the archive has none. */
    public async tile(address: ITileAddress, signal?: AbortSignal): Promise<Uint8Array | undefined> {
        const { header, root } = await this.open();
        if (address.lod < header.minLOD || address.lod > header.maxLOD) return undefined;
        const id = pmTilesId(address);
        let directory = root;
        // The root, then leaves: three levels are the most the format lays out.
        for (let depth = 0; depth < 4; depth++) {
            const entry = find(directory, id);
            if (entry < 0) return undefined;
            const first = directory[4 * entry]!,
                run = directory[4 * entry + 1]!,
                offset = directory[4 * entry + 2]!,
                length = directory[4 * entry + 3]!;
            if (run > 0) {
                if (id >= first + run) return undefined;
                return inflate(await this.read(header.tileOffset + offset, length, signal), header.tileCompression);
            }
            directory = await this.leaf(header, offset, length);
        }
        throw new Error("PMTiles: directories nested too deep.");
    }
    private open(): Promise<{ header: IHeader; root: Directory }> {
        this.opening ??= this.readHeader().catch((error: unknown) => {
            // A failed opening is tried again at the next tile.
            this.opening = undefined;
            throw error;
        });
        return this.opening;
    }
    private async readHeader(): Promise<{ header: IHeader; root: Directory }> {
        const bytes = await this.read(0, FIRST_READ_BYTES);
        if (bytes.length < HEADER_BYTES || new TextDecoder().decode(bytes.subarray(0, 7)) !== "PMTiles") throw new Error("Not a PMTiles archive.");
        if (bytes[7] !== 3) throw new Error(`PMTiles version ${bytes[7]} is not read: version 3 is.`);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const long = (at: number): number => Number(view.getBigUint64(at, true));
        const degrees = (at: number): number => view.getInt32(at, true) / 1e7;
        const header: IHeader = {
            rootOffset: long(8),
            rootLength: long(16),
            leafOffset: long(40),
            tileOffset: long(56),
            internalCompression: bytes[97]!,
            tileCompression: bytes[98]!,
            tileType: TILE_TYPES[bytes[99]!] ?? "unknown",
            minLOD: bytes[100]!,
            maxLOD: bytes[101]!,
            west: degrees(102),
            south: degrees(106),
            east: degrees(110),
            north: degrees(114),
        };
        const end = header.rootOffset + header.rootLength;
        const root = end <= bytes.length ? bytes.subarray(header.rootOffset, end) : await this.read(header.rootOffset, header.rootLength);
        return { header, root: readDirectory(await inflate(root, header.internalCompression)) };
    }
    private leaf(header: IHeader, offset: number, length: number): Promise<Directory> {
        let leaf = this.leaves.get(offset);
        if (leaf) this.leaves.delete(offset);
        else {
            leaf = this.read(header.leafOffset + offset, length)
                .then((bytes) => inflate(bytes, header.internalCompression))
                .then(readDirectory);
            leaf.catch(() => this.leaves.delete(offset));
        }
        // Read last, kept longest.
        this.leaves.set(offset, leaf);
        if (this.leaves.size > this.leafEntries) this.leaves.delete(this.leaves.keys().next().value!);
        return leaf;
    }
}
