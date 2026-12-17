import { defineConfig } from "tsup";

export default defineConfig({
    entry: {
        index: "src/index.ts",
        "addressing/index": "src/addressing/index.ts",
        "bake/index": "src/bake/index.ts",
        "cube/index": "src/cube/index.ts",
        "datasets/index": "src/datasets/index.ts",
        "mercator/index": "src/mercator/index.ts",
        "surface/index": "src/surface/index.ts",
        "pyramid/index": "src/pyramid/index.ts",
        "reprojection/index": "src/reprojection/index.ts",
        "sources/index": "src/sources/index.ts",
        "vector/index": "src/vector/index.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
    target: "es2022",
    platform: "neutral",
    outDir: "dist",
    splitting: true,
    treeshake: true,
    external: ["@cyanmycelium/protobuf", "@spacexr/geodesy"],
});
