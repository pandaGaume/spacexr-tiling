import type { IVectorLayerStyle, IVectorStyle } from "./types";

/** Scheme of a vector style configuration. */
export const VECTOR_STYLE_SCHEME = "spacexr-vector-style/v1";

/** Paint of polygons: colours are `#rrggbb`, widths map pixels at `styleLOD`, the opacity from 0 to 1. */
export interface IVectorFillConfig {
    fill?: string;
    outline?: string;
    width?: number;
    opacity?: number;
}

/** Polygons painted apart: those whose `key` property is one of `values`. What it leaves out is that of the default. */
export interface IVectorGroupConfig extends IVectorFillConfig {
    name?: string;
    /** Property read on the features, that of the countries by default. */
    key?: string;
    values: readonly (string | number | boolean)[];
}

/** A layer of lines. */
export interface IVectorLineConfig {
    layer: string;
    color: string;
    width?: number;
    opacity?: number;
    dash?: readonly number[];
}

/**
 * The dressing of a source of vector tiles, as a tool writes it and an application reads it: where the tiles are, the
 * colour of the terrain under them, the paint of the polygons, of groups of them and of the lines. The tiles hold
 * shapes and properties and no colour: a new dressing reads the same tiles.
 */
export interface IVectorStyleConfig {
    scheme: typeof VECTOR_STYLE_SCHEME;
    name?: string;
    source: {
        type: "pmtiles";
        /** Address of the archive, a revision pinned. */
        url: string;
        /** Address of its descriptor (`vectors.json`), and its revision, to check the configuration against it. */
        descriptor?: string;
        revision?: string;
    };
    /** Colour of the terrain where no layer paints, such as the sea. It is not part of the style: see `terrain.baseColor`. */
    baseColor?: string;
    /** LOD whose map pixels the widths and dashes are in. */
    styleLOD?: number;
    countries?: {
        /** Layer of the polygons in the tiles. */
        layer: string;
        /** Property naming a polygon in the groups, such as `ADMIN`. */
        key: string;
        /** Paint of every polygon. */
        default: IVectorFillConfig;
        /** Painted over the default, in this order: the last group naming a polygon paints it. */
        groups?: readonly IVectorGroupConfig[];
    };
    /** Layers of lines, in drawing order, over the polygons. */
    lines?: readonly IVectorLineConfig[];
}

const COLOR = /^#[0-9a-fA-F]{6}$/;

/** Checks that a value read from JSON is a vector style configuration; the error names the field at fault. */
export function parseVectorStyleConfig(value: unknown): IVectorStyleConfig {
    const fail = (path: string, expected: string): never => {
        throw new TypeError(`Vector style configuration: ${path} must be ${expected}.`);
    };
    const object = (candidate: unknown, path: string): Record<string, unknown> =>
        typeof candidate === "object" && candidate !== null && !Array.isArray(candidate) ? (candidate as Record<string, unknown>) : fail(path, "an object");
    const text = (candidate: unknown, path: string): string => (typeof candidate === "string" && candidate.length > 0 ? candidate : fail(path, "a non-empty string"));
    const optionalText = (candidate: unknown, path: string): void => void (candidate === undefined || text(candidate, path));
    const color = (candidate: unknown, path: string): void =>
        void (candidate === undefined || (typeof candidate === "string" && COLOR.test(candidate)) || fail(path, "a colour written #rrggbb"));
    const positive = (candidate: unknown, path: string): void =>
        void (candidate === undefined || (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) || fail(path, "a number above 0"));
    const opacity = (candidate: unknown, path: string): void =>
        void (candidate === undefined || (typeof candidate === "number" && candidate >= 0 && candidate <= 1) || fail(path, "a number from 0 to 1"));
    const list = (candidate: unknown, path: string): unknown[] => (Array.isArray(candidate) ? (candidate as unknown[]) : fail(path, "an array"));
    const fill = (candidate: Record<string, unknown>, path: string): void => {
        color(candidate.fill, `${path}.fill`);
        color(candidate.outline, `${path}.outline`);
        positive(candidate.width, `${path}.width`);
        opacity(candidate.opacity, `${path}.opacity`);
    };

    const root = object(value, "the configuration");
    if (root.scheme !== VECTOR_STYLE_SCHEME) fail("scheme", `"${VECTOR_STYLE_SCHEME}"`);
    optionalText(root.name, "name");
    const source = object(root.source, "source");
    if (source.type !== "pmtiles") fail("source.type", '"pmtiles"');
    text(source.url, "source.url");
    optionalText(source.descriptor, "source.descriptor");
    optionalText(source.revision, "source.revision");
    color(root.baseColor, "baseColor");
    if (root.styleLOD !== undefined && !(typeof root.styleLOD === "number" && Number.isInteger(root.styleLOD) && root.styleLOD >= 0)) fail("styleLOD", "a LOD");
    if (root.countries !== undefined) {
        const countries = object(root.countries, "countries");
        text(countries.layer, "countries.layer");
        text(countries.key, "countries.key");
        fill(object(countries.default, "countries.default"), "countries.default");
        if (countries.groups !== undefined)
            list(countries.groups, "countries.groups").forEach((entry, index) => {
                const path = `countries.groups[${index}]`;
                const group = object(entry, path);
                optionalText(group.name, `${path}.name`);
                optionalText(group.key, `${path}.key`);
                const values = list(group.values, `${path}.values`);
                if (values.length === 0 || values.some((item) => !["string", "number", "boolean"].includes(typeof item)))
                    fail(`${path}.values`, "a non-empty array of strings, numbers or booleans");
                fill(group, path);
            });
    }
    if (root.lines !== undefined)
        list(root.lines, "lines").forEach((entry, index) => {
            const path = `lines[${index}]`;
            const line = object(entry, path);
            text(line.layer, `${path}.layer`);
            if (line.color === undefined) fail(`${path}.color`, "a colour written #rrggbb");
            color(line.color, `${path}.color`);
            positive(line.width, `${path}.width`);
            opacity(line.opacity, `${path}.opacity`);
            if (line.dash !== undefined) list(line.dash, `${path}.dash`).forEach((item, at) => positive(item ?? null, `${path}.dash[${at}]`));
        });
    return value as IVectorStyleConfig;
}

/**
 * The paint rules of a configuration, in drawing order: the default of the polygons, a filtered rule for each group, then
 * the lines. `baseColor` is not among them: the terrain takes it.
 */
export function vectorStyleFromConfig(config: IVectorStyleConfig): IVectorStyle {
    const layers: IVectorLayerStyle[] = [];
    const countries = config.countries;
    if (countries) {
        const rule = (paint: IVectorFillConfig): IVectorLayerStyle => ({
            sourceLayer: countries.layer,
            type: "fill",
            ...(paint.fill === undefined ? {} : { color: paint.fill }),
            ...(paint.outline === undefined ? {} : { outlineColor: paint.outline }),
            ...(paint.width === undefined ? {} : { width: paint.width }),
            ...(paint.opacity === undefined ? {} : { opacity: paint.opacity }),
        });
        layers.push(rule(countries.default));
        for (const group of countries.groups ?? []) {
            const { fill, outline, width, opacity } = { ...countries.default, ...group };
            layers.push({ ...rule({ fill, outline, width, opacity } as IVectorFillConfig), filter: { property: group.key ?? countries.key, values: [...group.values] } });
        }
    }
    for (const line of config.lines ?? [])
        layers.push({
            sourceLayer: line.layer,
            type: "line",
            color: line.color,
            ...(line.width === undefined ? {} : { width: line.width }),
            ...(line.opacity === undefined ? {} : { opacity: line.opacity }),
            ...(line.dash === undefined ? {} : { dashArray: [...line.dash] }),
        });
    return { layers };
}
