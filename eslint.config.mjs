import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    // The port keeps the Shopify theme's markup: plain <img> with its own srcset, plain <a> links
    // (full page loads, like the theme), and loosely typed theme settings. See PORTING.md.
    rules: {
      "@next/next/no-img-element": "off",
      "@next/next/no-html-link-for-pages": "off",
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      ".next-check/**",
      ".next-webpack/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Local copies of the Shopify theme (git-ignored), not part of this app (QA loop 2026-12-03, L1-lint)
      "mr-loriku-theme/**",
      "shopify-theme/**",
    ],
  },
];

export default eslintConfig;
