import { EPBError, MemoryStream, PBReader, WireType } from "@cyanmycelium/protobuf";
import type { ICartesian2 } from "../addressing";
import { VectorTileGeomType, type IVectorTileContent, type IVectorTileFeature, type IVectorTileLayer } from "./types";

type Value = string | number | boolean | null;

/** A tile holds far more geometry commands than the default of the reader allows a packed field. */
const READER_OPTIONS = { maxPackedElements: 16_000_000, maxFields: 16_000_000 } as const;

/** The unsigned integers of a packed field: the tags of a feature, or the commands of its geometry. */
function readPackedUint32(reader: PBReader): Uint32Array {
    // Each value takes a byte at least: the length of the field bounds their number.
    const values = new Uint32Array(reader.readLength() ?? 0);
    const count = reader.readPacked(WireType.VARINT, (packed) => packed.readUint32(), values) ?? 0;
    return values.subarray(0, count);
}

function readValue(reader: PBReader): Value {
    let value: Value = null;
    while (reader.readTag()) {
        switch (reader.fieldNumber) {
            case 1:
                value = reader.readString();
                break;
            case 2:
                value = reader.readFloat();
                break;
            case 3:
                value = reader.readDouble();
                break;
            case 4:
                value = reader.readInt64();
                break;
            case 5:
                value = reader.readUint64();
                break;
            case 6:
                value = reader.readSInt64();
                break;
            case 7:
                value = reader.readBool();
                break;
            default:
                reader.skip();
        }
    }
    return value;
}

/** The paths of a feature, from its commands: MoveTo opens a path, LineTo continues it, ClosePath ends a ring, which is left open. */
function readGeometry(commands: Uint32Array): ICartesian2[][] {
    const paths: ICartesian2[][] = [];
    let path: ICartesian2[] | undefined;
    let x = 0,
        y = 0;
    for (let at = 0; at < commands.length;) {
        const command = commands[at++]!,
            id = command & 7;
        if (id === 7) continue;
        if (id !== 1 && id !== 2) throw new RangeError(`Unknown geometry command ${id} in a vector tile.`);
        for (let count = command >>> 3; count > 0; count--) {
            if (at + 2 > commands.length) throw new RangeError("The geometry of a vector tile ends inside a command.");
            const dx = commands[at++]!,
                dy = commands[at++]!;
            // ZigZag: the sign is the low bit.
            x += (dx >>> 1) ^ -(dx & 1);
            y += (dy >>> 1) ^ -(dy & 1);
            if (id === 1 || !path) paths.push((path = []));
            path.push({ x, y });
        }
    }
    return paths;
}

function readFeature(reader: PBReader, keys: readonly string[], values: readonly Value[]): IVectorTileFeature {
    let id: number | undefined,
        type = VectorTileGeomType.UNKNOWN,
        geometry: ICartesian2[][] = [];
    const properties: Record<string, Value> = {};
    while (reader.readTag()) {
        switch (reader.fieldNumber) {
            case 1:
                id = reader.readUint64() ?? undefined;
                break;
            case 2: {
                const tags = readPackedUint32(reader);
                for (let at = 0; at + 1 < tags.length; at += 2) {
                    const key = keys[tags[at]!],
                        value = values[tags[at + 1]!];
                    if (key !== undefined && value !== undefined) properties[key] = value;
                }
                break;
            }
            case 3:
                type = (reader.readEnum() ?? VectorTileGeomType.UNKNOWN) as VectorTileGeomType;
                break;
            case 4:
                geometry = readGeometry(readPackedUint32(reader));
                break;
            default:
                reader.skip();
        }
    }
    return { ...(id === undefined ? {} : { id }), type, properties, geometry };
}

function readLayer(reader: PBReader): IVectorTileLayer {
    let name = "",
        extent = 4096;
    const keys: string[] = [],
        values: Value[] = [],
        features: Uint8Array[] = [];
    while (reader.readTag()) {
        switch (reader.fieldNumber) {
            case 1:
                name = reader.readString() ?? "";
                break;
            // The keys and values of a layer may follow its features: these wait for them.
            case 2:
                features.push(reader.readBytes() ?? new Uint8Array());
                break;
            case 3:
                keys.push(reader.readString() ?? "");
                break;
            case 4: {
                const value = reader.getSubMessageReader();
                values.push(value ? readValue(value) : null);
                break;
            }
            case 5:
                extent = reader.readUint32() ?? extent;
                break;
            default:
                reader.skip();
        }
    }
    return {
        name,
        extent,
        features: features.map((bytes) => {
            const feature = new PBReader(new MemoryStream(bytes), READER_OPTIONS);
            const read = readFeature(feature, keys, values);
            if (feature.error !== EPBError.None) throw new RangeError(`Invalid feature in a vector tile: ${EPBError[feature.error]}.`);
            return read;
        }),
    };
}

/**
 * Decodes a Mapbox Vector Tile (MVT 2.1), uncompressed, into the layers the rasterizer draws, with `@cyanmycelium/protobuf`.
 * Coordinates are those of the tile, in units of the `extent` of each layer, the origin at its north-west corner; buffered
 * content lies outside. A polygon feature keeps all its rings as paths, exterior and interior alike, for an even-odd fill.
 *
 * @throws RangeError When the bytes are not a vector tile, such as a tile still compressed.
 */
export function decodeVectorTile(bytes: Uint8Array): IVectorTileContent {
    const reader = new PBReader(new MemoryStream(bytes), READER_OPTIONS);
    const layers: Record<string, IVectorTileLayer> = Object.create(null) as Record<string, IVectorTileLayer>;
    while (reader.readTag()) {
        if (reader.fieldNumber === 3 && reader.wireType === WireType.LEN) {
            const sub = reader.getSubMessageReader();
            if (!sub) break;
            const layer = readLayer(sub);
            layers[layer.name] = layer;
        } else reader.skip();
    }
    if (reader.error !== EPBError.None) throw new RangeError(`Not a vector tile: ${EPBError[reader.error]}.`);
    return { layers };
}
