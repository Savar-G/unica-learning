import type { TestError } from "@/lib/test-api";

export type ContextResult = { ok: true } | { ok: false; error: TestError };

export interface BreakResume {
  startedAt: number;
  ended: boolean;
}

export const BREAK_EVENTS = ["shown", "rested", "skipped"] as const;
export type BreakEvent = (typeof BREAK_EVENTS)[number];
export const isBreakEvent = (v: unknown): v is BreakEvent => typeof v === "string" && (BREAK_EVENTS as readonly string[]).includes(v);

export type BreakRecord = { event: "shown" } | { event: Exclude<BreakEvent, "shown">; lengthMs: number };

export const isBreakLength = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export const DEVICE_CLASSES = ["phone", "tablet", "desktop"] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

export const INPUT_TYPES = ["touch", "pen", "mouse"] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export const BROWSER_FAMILIES = ["safari", "chrome", "firefox", "edge", "samsung", "other"] as const;
export type BrowserFamily = (typeof BROWSER_FAMILIES)[number];

export interface TestDevice {
  deviceClass: DeviceClass;
  input: InputType | null;
  screenWidth: number;
  screenHeight: number;
  browser: BrowserFamily;
}

const SCREEN_MAX = 20_000;

export interface DeviceSignals {
  userAgent: string;
  // External (iPadOS Safari): spoofs MacIntel in User-Agent, so distinguish iPads from Macs via navigator.maxTouchPoints > 1.
  maxTouchPoints: number;
  screenWidth: number;
  screenHeight: number;
  pointers: readonly string[];
  mainPointer: "coarse" | "fine" | null;
}

function classOf({ userAgent: ua, maxTouchPoints, mainPointer, screenWidth, screenHeight }: DeviceSignals): DeviceClass {
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "tablet";
  if (/iPhone|iPod/.test(ua)) return "phone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "phone" : "tablet";
  if (/Mobi/.test(ua)) return "phone";
  if (/Tablet|Silk|Kindle|PlayBook/.test(ua)) return "tablet";
  if (maxTouchPoints > 0 && mainPointer === "coarse") return Math.min(screenWidth, screenHeight) < 600 ? "phone" : "tablet";
  return "desktop";
}

// External (Browser User-Agent): Samsung Internet, Edge, and Opera include 'Chrome' and Chrome includes 'Safari', so test in reverse specificity order.
function browserOf(ua: string): BrowserFamily {
  if (/SamsungBrowser\//.test(ua)) return "samsung";
  if (/Edg(A|iOS)?\//.test(ua)) return "edge";
  if (/OPR\/|Opera/.test(ua)) return "other";
  if (/Firefox\/|FxiOS\//.test(ua)) return "firefox";
  if (/CriOS\/|Chrome\/|Chromium\//.test(ua)) return "chrome";
  if (/AppleWebKit/.test(ua) && /Safari\//.test(ua)) return "safari";
  return "other";
}

function inputOf({ pointers, mainPointer }: DeviceSignals): InputType | null {
  if (pointers.includes("pen")) return "pen";
  const last = [...pointers].reverse().find((p): p is InputType => p === "touch" || p === "mouse");
  if (last) return last;
  return mainPointer === "coarse" ? "touch" : mainPointer === "fine" ? "mouse" : null;
}

const screenSide = (n: number) => Math.min(SCREEN_MAX, Math.max(1, Number.isFinite(n) ? Math.round(n) : 1));

export function deviceOf(signals: DeviceSignals): TestDevice {
  return {
    deviceClass: classOf(signals),
    input: inputOf(signals),
    screenWidth: screenSide(signals.screenWidth),
    screenHeight: screenSide(signals.screenHeight),
    browser: browserOf(signals.userAgent),
  };
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const isScreenSide = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= SCREEN_MAX;

export function readDevice(raw: unknown): TestDevice | null {
  if (!raw || typeof raw !== "object") return null;
  const { deviceClass, input, screenWidth, screenHeight, browser } = raw as Record<string, unknown>;
  if (!oneOf(DEVICE_CLASSES, deviceClass) || !(input === null || oneOf(INPUT_TYPES, input))) return null;
  if (!isScreenSide(screenWidth) || !isScreenSide(screenHeight) || !oneOf(BROWSER_FAMILIES, browser)) return null;
  return { deviceClass, input, screenWidth, screenHeight, browser };
}
