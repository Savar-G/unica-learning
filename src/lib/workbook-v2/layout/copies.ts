export function ownCopy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(ownCopy) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, ownCopy(part)])) as T;
}

export function deepFrozen<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  for (const part of Object.values(value)) deepFrozen(part);
  return Object.freeze(value);
}
