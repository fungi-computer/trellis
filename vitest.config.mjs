import { configDefaults, defineConfig } from "vitest/config";
import { scaledBudgetMs } from "../../tooling/repository/scripts/proof-budget.mjs";

export default defineConfig({
  test: {
    // The editor tests render the whole canvas in jsdom; the default 5 s is fine
    // on an idle host and misses on a loaded one. The base stretches with load.
    testTimeout: scaledBudgetMs(15_000),
    exclude: [
      ...configDefaults.exclude,
      "**/.botanical/**",
      "**/.pnpm-store/**",
    ],
  },
});
