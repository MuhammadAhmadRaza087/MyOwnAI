/** Next bundles routes separately, so shared in-memory state has to live on globalThis. */
export function singleton<T>(name: string, create: () => T): T {
  const store = globalThis as unknown as Record<string, T | undefined>;
  const key = `__mol_${name}`;
  return (store[key] ??= create());
}
