const VALID_EMAIL_RE = /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/i;

export function isValidEmail(raw: string): boolean {
  const email = raw.trim();
  return email.length > 0 && email.length <= 254 && VALID_EMAIL_RE.test(email);
}

export type AllowedKeyShape = { readonly [key: string]: true | "primitive" | AllowedKeyShape };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collectDisallowedObjects(value: unknown, path: string, out: string[]): void {
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      out.push(path);
      return;
    }
    for (const k of keys) {
      out.push(`${path}.${k}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectDisallowedObjects(value[i], `${path}[${i}]`, out);
    }
  }
}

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
    if (rule === "primitive") {
      collectDisallowedObjects(value[key], path, unknown);
    } else if (rule !== true && isPlainObject(value[key])) {
      for (const item of findUnknownKeysDeep(value[key], rule, path)) {
        unknown.push(item);
      }
    }
  }
  return unknown.sort();
}
