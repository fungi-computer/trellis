import { hangLimits } from "../../tooling/repository/scripts/test-limits.mjs";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...hangLimits,
    exclude: [
      ...configDefaults.exclude,
      "**/.botanical/**",
      "**/.pnpm-store/**",
    ],
  },
});
