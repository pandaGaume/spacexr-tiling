import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        // The Protocol Buffers reader of the MVT decoder, read from the sibling repository until it is published on npm.
        alias: [{ find: /^@cyanmycelium\/protobuf$/, replacement: fileURLToPath(new URL("../../../cyan-protobuf/packages/protobuf/src/index.ts", import.meta.url)) }],
    },
    test: {
        include: ["tests/**/*.test.ts"],
        environment: "node",
    },
});
