// @vitest-environment happy-dom
import { act, createElement, Profiler, StrictMode, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoicePanel } from "./admin-maya-voice";
import { useDeskVoice, VoiceControls } from "./desk-voice";

vi.mock("livekit-client", () => ({}));

function DeskCheck() {
  const usage = { usedSeconds: 0, leftSeconds: 1800, limitSeconds: 1800, resetsAt: "2030-11-17T03:00:00Z", zone: "America/Vancouver" };
  const state = useDeskVoice({ usage }, { book: "wb", page: 3, question: 2 });
  return createElement(VoiceControls, { state });
}

let root: Root;
let host: HTMLDivElement;
let sample: number;
const stop = vi.fn();
const close = vi.fn();
const commits = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
const read = vi.fn((data: Uint8Array) => {
  data.fill(128);
  data[511] = sample;
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("AudioContext", class {
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData: read }; }
    createMediaStreamSource() { return { connect() {} }; }
    close = close;
  });
  sample = 112;
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(child: ReactElement) {
  return act(async () => root.render(createElement(StrictMode, null, createElement(Profiler, { id: "voice", onRender: commits }, child))));
}

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label);
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => button.click());
}

function expectMeter(className: string, level: number, percent: number) {
  const meter = host.querySelector('[role="meter"]');
  expect(meter?.className).toBe(className);
  expect(meter?.getAttribute("aria-label")).toBe("Microphone level");
  expect(meter?.getAttribute("aria-valuemin")).toBe("0");
  expect(meter?.getAttribute("aria-valuemax")).toBe("100");
  expect(meter?.getAttribute("aria-valuenow")).toBe(String(percent));
  expect(meter?.querySelector("span")?.style.transform).toBe(`scaleX(${level})`);
}

it("updates the Desk meter every frame without React commits while the call request is pending", async () => {
  await render(createElement(DeskCheck));
  await click("Call Maya");
  expectMeter("desk-meter", 0.3125, 31);
  expect(read).toHaveBeenCalledOnce();
  commits.mockClear();
  for (const [value, level, percent] of [[160, 0.625, 63], [0, 1, 100], [128, 0, 0], [128, 0, 0], [129, 0.01953125, 2]]) {
    sample = value;
    await act(async () => { vi.advanceTimersToNextFrame(); });
    expectMeter("desk-meter", level, percent);
  }
  expect(read).toHaveBeenCalledTimes(6);
  expect(commits).not.toHaveBeenCalled();
  await render(createElement(DeskCheck));
  expectMeter("desk-meter", 0.01953125, 2);
  await click("Not now");
  expect(host.querySelector('[role="meter"]')).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("stops sampling across a failed recheck, a silent retry and unmount", async () => {
  await render(createElement(DeskCheck));
  await click("Call Maya");
  getUserMedia.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  await click("Check again");
  expect(host.querySelector('[role="meter"]')).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect(stop).toHaveBeenCalledOnce();
  sample = 128;
  await click("Check again");
  expectMeter("desk-meter", 0, 0);
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => root.render(null));
  expect(vi.getTimerCount()).toBe(0);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
});

it("keeps the admin meter in sync and clears it when the connection fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  await render(createElement(VoicePanel, {
    callId: "call", childName: null, started: true, onUpdate: async () => {}, onEnded: async () => {}, onCancel: vi.fn(), busy: false,
  }));
  await click("Check the microphone");
  expectMeter("mv-meter", 0.3125, 31);
  commits.mockClear();
  sample = 152;
  await act(async () => { vi.advanceTimersToNextFrame(); });
  expectMeter("mv-meter", 0.46875, 47);
  expect(commits).not.toHaveBeenCalled();
  await click("Connect again");
  expectMeter("mv-meter", 0, 0);
  expect(vi.getTimerCount()).toBe(0);
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
