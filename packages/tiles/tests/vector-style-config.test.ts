import { describe, expect, it } from "vitest";
import { parseVectorStyleConfig, vectorStyleFromConfig } from "../src/vector/index";

const example = () => ({
    scheme: "spacexr-vector-style/v1",
    name: "Bolivia, dark map",
    source: { type: "pmtiles", url: "https://host/vectors/natural-earth.pmtiles", descriptor: "https://host/vectors/vectors.json", revision: "abc" },
    baseColor: "#0c1c2e",
    styleLOD: 6,
    countries: {
        layer: "countries",
        key: "ISO_A3",
        default: { fill: "#24384a", outline: "#9fb2c2", width: 1.5, opacity: 1 },
        groups: [
            { name: "Project", values: ["BOL"], fill: "#e8b923", outline: "#fff3c4", width: 2 },
            { name: "Neighbours", values: ["PER", "CHL", "ARG", "PRY", "BRA"], fill: "#2f4a63" },
            { name: "Kosovo", key: "ADMIN", values: ["Kosovo"], fill: "#2f4a63" },
        ],
    },
    lines: [
        { layer: "roads", color: "#9aa7b1", width: 2 },
        { layer: "rails", color: "#1b1b1b", width: 3, dash: [8, 6] },
    ],
});

describe("vector style configuration", () => {
    it("turns a configuration into paint rules in drawing order, groups inheriting the default", () => {
        expect(vectorStyleFromConfig(parseVectorStyleConfig(example())).layers).toEqual([
            { sourceLayer: "countries", type: "fill", color: "#24384a", outlineColor: "#9fb2c2", width: 1.5, opacity: 1 },
            { sourceLayer: "countries", type: "fill", color: "#e8b923", outlineColor: "#fff3c4", width: 2, opacity: 1, filter: { property: "ISO_A3", values: ["BOL"] } },
            {
                sourceLayer: "countries",
                type: "fill",
                color: "#2f4a63",
                outlineColor: "#9fb2c2",
                width: 1.5,
                opacity: 1,
                filter: { property: "ISO_A3", values: ["PER", "CHL", "ARG", "PRY", "BRA"] },
            },
            { sourceLayer: "countries", type: "fill", color: "#2f4a63", outlineColor: "#9fb2c2", width: 1.5, opacity: 1, filter: { property: "ADMIN", values: ["Kosovo"] } },
            { sourceLayer: "roads", type: "line", color: "#9aa7b1", width: 2 },
            { sourceLayer: "rails", type: "line", color: "#1b1b1b", width: 3, dashArray: [8, 6] },
        ]);
    });

    it("reads a configuration of lines alone, and one without groups", () => {
        const lines = parseVectorStyleConfig({
            scheme: "spacexr-vector-style/v1",
            source: { type: "pmtiles", url: "a" },
            lines: [{ layer: "roads", color: "#ffffff", opacity: 0.5 }],
        });
        expect(vectorStyleFromConfig(lines).layers).toEqual([{ sourceLayer: "roads", type: "line", color: "#ffffff", opacity: 0.5 }]);
        const plain = parseVectorStyleConfig({
            scheme: "spacexr-vector-style/v1",
            source: { type: "pmtiles", url: "a" },
            countries: { layer: "c", key: "ADMIN", default: { fill: "#000000" } },
        });
        expect(vectorStyleFromConfig(plain).layers).toEqual([{ sourceLayer: "c", type: "fill", color: "#000000" }]);
    });

    it("names the field at fault", () => {
        const broken = (change: (config: ReturnType<typeof example>) => void): (() => unknown) => {
            const config = example();
            change(config);
            return () => parseVectorStyleConfig(config);
        };
        expect(() => parseVectorStyleConfig(null)).toThrow("the configuration must be an object");
        expect(broken((config) => void (config.scheme = "spacexr-vector-style/v2"))).toThrow("scheme must be");
        expect(broken((config) => void (config.source.url = ""))).toThrow("source.url must be");
        expect(broken((config) => void (config.baseColor = "red"))).toThrow("baseColor must be a colour");
        expect(broken((config) => void (config.styleLOD = 1.5))).toThrow("styleLOD must be");
        expect(broken((config) => void (config.countries.default.fill = "#24384"))).toThrow("countries.default.fill must be");
        expect(broken((config) => void (config.countries.groups[1]!.values = []))).toThrow("countries.groups[1].values must be");
        expect(broken((config) => void (config.countries.groups[0]!.width = 0))).toThrow("countries.groups[0].width must be");
        expect(broken((config) => void (config.countries.default.opacity = 2))).toThrow("countries.default.opacity must be");
        expect(broken((config) => void ((config.lines[0] as { color?: string }).color = undefined))).toThrow("lines[0].color must be");
        expect(broken((config) => void (config.lines[1]!.dash = [8, -1]))).toThrow("lines[1].dash[1] must be");
    });
});
