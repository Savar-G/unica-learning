import type { Plugin } from "vitest/config";

export function diskCache(options?: { repo?: string; onCi?: boolean }): {
  plugins: Plugin[];
  experimental: { fsModuleCache?: boolean; fsModuleCachePath?: string };
};
