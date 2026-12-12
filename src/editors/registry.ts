import { jetbrainsAdapter } from "./jetbrains/adapter.ts";
import type { EditorAdapter, EditorFamily } from "./types.ts";
import { vscodeAdapter } from "./vscode/adapter.ts";

export type AdapterRegistry = {
  get(family: EditorFamily): EditorAdapter | undefined;
  all(): EditorAdapter[];
};

export function createAdapterRegistry(adapters: EditorAdapter[]): AdapterRegistry {
  const adaptersByFamily = new Map<EditorFamily, EditorAdapter>();
  for (const adapter of adapters) {
    if (adaptersByFamily.has(adapter.family)) {
      throw new Error(`duplicate editor adapter for family '${adapter.family}'`);
    }
    adaptersByFamily.set(adapter.family, adapter);
  }
  return {
    get: (family) => adaptersByFamily.get(family),
    all: () => [...adaptersByFamily.values()],
  };
}

export const defaultRegistry: AdapterRegistry = createAdapterRegistry([
  vscodeAdapter,
  jetbrainsAdapter,
]);
