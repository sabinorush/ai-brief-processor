import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Prevents picking up stale compiled test files from a previous
    // `npm run build` (dist/**/*.test.js) alongside the TS sources — those
    // are CommonJS output and vitest can't require() them anyway.
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
