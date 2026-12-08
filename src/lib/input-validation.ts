// Canonical input-validation helpers shared across browser forms and API routes.
// Keep one strict email check and one recursive unknown-key validator so forms and routes never drift.

/** HTML5-aligned email rule with a dotted domain and no empty labels (rejects `..`, edge dots/hyphens). */
const VALID_EMAIL_RE = /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/i;

/** Returns true when `raw` (after trimming) is a valid, sendable email address (<= 254 chars). */
export function isValidEmail(raw: string): boolean {
  const email = raw.trim();
  return email.length > 0 && email.length <= 254 && VALID_EMAIL_RE.test(email);
}

/**
 * Recursive schema of allowed object keys: `true` marks a leaf value (primitive/array/opaque);
 * a nested record marks an object whose own keys are also checked recursively.
 */
export type AllowedKeyShape = { readonly [key: string]: true | AllowedKeyShape };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Returns sorted dotted paths (e.g. `["goals.note", "region.firstName"]`) for every key in `value`
 * that is not permitted by `shape`, checking nested objects recursively.
 */
export function findUnknownKeysDeep(value: unknown, shape: AllowedKeyShape, prefix = ""): string[] {
  if (!isPlainObject(value)) return [];
  const unknown: string[] = [];
  for (const key of Object.keys(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!Object.prototype.hasOwnProperty.call(shape, key)) {
      unknown.push(path);
      continue;
    }
    const rule = shape[key];
    if (rule !== true && isPlainObject(value[key])) {
      unknown.push(...findUnknownKeysDeep(value[key], rule, path));
    }
  }
  return unknown.sort();
}
