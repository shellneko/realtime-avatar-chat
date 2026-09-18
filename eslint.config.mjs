import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored Live2D Cubism Web Framework (third-party SDK code)
    "src/live2d/framework/**",
    // Vendored Live2D Cubism Core binary served statically
    "public/live2d/**",
    // Agent skill assets, not application code
    ".agents/**",
  ]),
]);

export default eslintConfig;
