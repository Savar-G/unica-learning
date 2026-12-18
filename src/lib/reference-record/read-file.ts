import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";

const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export function decodeStrictUtf8(bytes: Uint8Array): string {
  return STRICT_UTF8_DECODER.decode(bytes);
}

export function parseStrictUtf8Json(bytes: Uint8Array): unknown {
  return JSON.parse(decodeStrictUtf8(bytes)) as unknown;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function readRegularFileNoFollow(filePath: string): Buffer {
  const noFollow = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0;
  const nonBlock = typeof constants.O_NONBLOCK === "number" ? constants.O_NONBLOCK : 0;
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | noFollow | nonBlock);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new Error(`Refusing to read symlink: ${filePath}`);
    }
    throw err;
  }

  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Refusing to read non-regular file: ${filePath}`);
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function readRegularFileIfExists(filePath: string): Buffer | null {
  try {
    return readRegularFileNoFollow(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export function parseJsonFileBytes(filePath: string, bytes: Uint8Array): unknown {
  try {
    return parseStrictUtf8Json(bytes);
  } catch (err) {
    const kind = err instanceof SyntaxError ? "Invalid JSON" : "Invalid UTF-8";
    throw new Error(
      `Damaged file (${kind} in ${filePath}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function readJsonNote<T>(filePath: string, parse: (raw: unknown) => T): T | null {
  const bytes = readRegularFileIfExists(filePath);
  if (bytes === null) return null;
  const raw = parseJsonFileBytes(filePath, bytes);
  try {
    return parse(raw);
  } catch (err) {
    throw new Error(`Damaged file ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
