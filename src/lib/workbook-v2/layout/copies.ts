// Template data is read by the builder and, later, by the checks that judge each page against it. So no page may hold an
// object of a template (a change to the page would change the template, and the check would compare the page with
// itself), and nothing may change a template once it is made.

/** A copy that shares no object with the value, nor between its own parts: each list and object is new. */
export function ownCopy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(ownCopy) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, ownCopy(part)])) as T;
}

/** The value with each of its lists and objects frozen, so that a change to any part throws (in strict mode). */
export function deepFrozen<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  for (const part of Object.values(value)) deepFrozen(part);
  return Object.freeze(value);
}
