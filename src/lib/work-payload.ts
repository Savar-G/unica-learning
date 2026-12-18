import { parseStrokes } from "@/lib/strokes";
import { WORK_IMAGE_MAX_BYTES, WORK_TEXT_MAX, type WorkPayload } from "@/lib/test-api";

export type ParsedWork =
  | { ok: true; png: Buffer | null; text: string; strokes: string | null; strokesDropped?: "invalid" | "too_big" }
  | { ok: false; error: "invalid" | "work_too_big"; message: string };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_MAX = Math.ceil(WORK_IMAGE_MAX_BYTES / 3) * 4;

const invalid = (message: string): ParsedWork => ({ ok: false, error: "invalid", message });

export function parseWork(raw: unknown): ParsedWork {
  if (raw === undefined || raw === null) return { ok: true, png: null, text: "", strokes: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return invalid("The work must be an object.");
  const { image, text, strokes } = raw as { [K in keyof WorkPayload]?: unknown };

  let png: Buffer | null = null;
  if (image !== undefined && image !== null) {
    if (typeof image !== "string" || image.length === 0) return invalid("The drawing must be a PNG image in base64.");
    if (image.length > BASE64_MAX) return tooBig("drawing");
    if (!BASE64.test(image)) return invalid("The drawing must be a PNG image in base64.");
    png = Buffer.from(image, "base64");
    if (png.length > WORK_IMAGE_MAX_BYTES) return tooBig("drawing");
    if (png.length < PNG_SIGNATURE.length || !png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      return invalid("The drawing must be a PNG image.");
    }
  }

  let typed = "";
  if (text !== undefined && text !== null) {
    if (typeof text !== "string") return invalid("The typed working must be text.");
    typed = text.trim();
    // External (PostgreSQL / JS Strings): PostgreSQL char_length() counts Unicode code points whereas JS string.length counts UTF-16 code units.
    if ([...typed].length > WORK_TEXT_MAX) return tooBig("text");
  }
  const checked = parseStrokes(strokes);
  return { ok: true, png, text: typed, strokes: checked.strokes, ...(checked.dropped ? { strokesDropped: checked.dropped } : {}) };
}

function tooBig(what: "drawing" | "text"): ParsedWork {
  const message = what === "drawing"
    ? `The drawing is too big to save. The limit is ${WORK_IMAGE_MAX_BYTES / 1_000_000} MB.`
    : `The typed working is too long to save. The limit is ${WORK_TEXT_MAX} characters.`;
  return { ok: false, error: "work_too_big", message };
}

export const workPath = (parentId: string, assessmentId: string, questionId: string, suffix: string) =>
  `${parentId}/${assessmentId}/${questionId}-${suffix}.png`;

export const strokesPath = (parentId: string, assessmentId: string, questionId: string, suffix: string) =>
  `${parentId}/${assessmentId}/${questionId}-${suffix}.strokes.json`;
