import { defineConfig, configDefaults } from "vitest/config";
// tests/ui.spec.ts is Playwright (npm run test:ui), not Vitest.
export default defineConfig({ test: { testTimeout: 30000, hookTimeout: 30000, exclude: [...configDefaults.exclude, "tests/ui.spec.ts"] } });
