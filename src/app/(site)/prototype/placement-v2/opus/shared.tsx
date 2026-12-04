"use client";

// Shared state hooks and small primitives for the four Opus variations (UNI-320 throwaway prototype).
// Each variation owns its own layout, pad, and progress markup; only behaviour lives here.

import { useCallback, useState, type ReactNode } from "react";
import {
  CANADA_PROVINCES,
  GOAL_QUESTIONS,
  SAMPLE_FACTS,
  US_STATES,
} from "../types";
import "./opus.css";

/* ---------- answer pad keys ---------- */

export type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "-" | "del";

export function keyLabel(key: PadKey): string {
  if (key === "del") return "⌫";
  if (key === "-") return "−";
  return key;
}

export function keyAria(key: PadKey): string {
  if (key === "del") return "Delete";
  if (key === "-") return "Minus sign";
  if (key === ".") return "Decimal point";
  return key;
}

export function applyKey(value: string, key: PadKey, maxDigits = 4): string {
  if (key === "del") return value.slice(0, -1);
  if (key === "-") return value.startsWith("-") ? value.slice(1) : `-${value}`;
  if (key === ".") {
    if (value.includes(".")) return value;
    return value === "" || value === "-" ? `${value}0.` : `${value}.`;
  }
  if (value.replace(/[-.]/g, "").length >= maxDigits) return value;
  return value + key;
}

export function useAnswerBoxes<K extends string>(keys: readonly K[]) {
  const [values, setValues] = useState<Record<K, string>>(
    () => Object.fromEntries(keys.map((k) => [k, ""])) as Record<K, string>
  );
  const [focused, setFocused] = useState<K>(keys[0]);

  const press = useCallback(
    (key: PadKey) => setValues((v) => ({ ...v, [focused]: applyKey(v[focused], key) })),
    [focused]
  );

  const filled = keys.every((k) => values[k] !== "" && values[k] !== "-");
  return { keys, values, focused, setFocused, press, filled };
}

export type AnswerBoxes<K extends string> = ReturnType<typeof useAnswerBoxes<K>>;

/** Physical keyboard support for the answer pad. Uses a React 19 ref callback (with cleanup) instead of an effect. */
export function usePadKeyboard(press: (key: PadKey) => void, submit: () => void) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKey = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) press(e.key as PadKey);
        else if (e.key === "." || e.key === ",") press(".");
        else if (e.key === "-") press("-");
        else if (e.key === "Backspace") press("del");
        else if (e.key === "Enter" && tag !== "BUTTON") submit();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
    [press, submit]
  );
}

/** Gentle countdown from `start` seconds (1:42 by default). Ref callback starts and stops the interval. */
export function useCountdown(start = 102) {
  const [remaining, setRemaining] = useState(start);
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const id = window.setInterval(() => setRemaining((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const label = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const clock = { remaining, label, fraction: remaining / 120 };
  return [clock, ref] as const;
}

/* ---------- flows ---------- */

export function useFactsFlow(onDone: () => void) {
  const [index, setIndex] = useState(0);
  const [value, setValue] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const fact = SAMPLE_FACTS[Math.min(index, SAMPLE_FACTS.length - 1)];

  const press = useCallback((key: PadKey) => setValue((v) => applyKey(v, key, 3)), []);
  const submit = useCallback(() => {
    if (!value || value === "-") return;
    setAnswers((a) => [...a, value]);
    setValue("");
    if (index + 1 >= SAMPLE_FACTS.length) onDone();
    else setIndex((i) => i + 1);
  }, [index, onDone, value]);

  return { fact, index, total: SAMPLE_FACTS.length, value, answers, press, submit };
}

export type EndStep = "celebrate" | "email" | "code";

export function useEndFlow() {
  const [step, setStep] = useState<EndStep>("celebrate");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return { step, setStep, email, setEmail, emailValid, code, setCode, codeValid: code.length === 6 };
}

export type Country = "Canada" | "United States";

export function useGoalsFlow() {
  const [country, setCountryRaw] = useState<Country>("Canada");
  const [region, setRegion] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const regions: readonly string[] = country === "Canada" ? CANADA_PROVINCES : US_STATES;
  const setCountry = (c: Country) => {
    setCountryRaw(c);
    setRegion("");
  };
  const setAnswer = (id: string, option: string) => setAnswers((a) => ({ ...a, [id]: option }));
  const answeredCount = GOAL_QUESTIONS.filter((q) => answers[q.id]).length;
  const complete = region !== "" && answeredCount === GOAL_QUESTIONS.length;
  return { country, setCountry, region, setRegion, regions, answers, setAnswer, answeredCount, complete, done, setDone };
}

export function regionLabel(country: Country) {
  return country === "Canada" ? "Province" : "State";
}

/* ---------- primitives ---------- */

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`ov-mark ${className}`.trim()}>
      <b aria-hidden="true" />
      Unica Learning
    </span>
  );
}

export function AnswerBox({
  value,
  focused,
  label,
  onFocus,
  className = "",
}: {
  value: string;
  focused: boolean;
  label: string;
  onFocus: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`ov-ans ${focused ? "is-focus" : ""} ${className}`.trim()}
      aria-label={`${label}${value ? `: ${value}` : ", empty"}`}
      aria-pressed={focused}
      onClick={onFocus}
      onFocus={onFocus}
    >
      <span className="ov-ans-val">{value}</span>
      {focused && <span className="ov-caret" aria-hidden="true" />}
    </button>
  );
}

export function StaticFraction({ num, den }: { num: string; den: string }) {
  return (
    <span className="ov-frac" aria-label={`${num} over ${den}`}>
      <span className="ov-frac-num">{num}</span>
      <span className="ov-frac-bar" aria-hidden="true" />
      <span className="ov-frac-den">{den}</span>
    </span>
  );
}

export function FractionInput({ boxes }: { boxes: AnswerBoxes<"num" | "den"> }) {
  return (
    <span className="ov-frac ov-frac-in" data-part="fraction-input">
      <AnswerBox
        label="Numerator"
        value={boxes.values.num}
        focused={boxes.focused === "num"}
        onFocus={() => boxes.setFocused("num")}
      />
      <span className="ov-frac-bar" aria-hidden="true" />
      <AnswerBox
        label="Denominator"
        value={boxes.values.den}
        focused={boxes.focused === "den"}
        onFocus={() => boxes.setFocused("den")}
      />
    </span>
  );
}

export function RemainderInput({ boxes }: { boxes: AnswerBoxes<"q" | "r"> }) {
  return (
    <span className="ov-rem" data-part="remainder-input">
      <AnswerBox
        label="Quotient"
        value={boxes.values.q}
        focused={boxes.focused === "q"}
        onFocus={() => boxes.setFocused("q")}
      />
      <span className="ov-rem-r">R</span>
      <AnswerBox
        label="Remainder"
        value={boxes.values.r}
        focused={boxes.focused === "r"}
        onFocus={() => boxes.setFocused("r")}
      />
    </span>
  );
}

export function PadButton({
  k,
  onPress,
  className = "",
}: {
  k: PadKey;
  onPress: (key: PadKey) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`ov-key ${k === "del" ? "is-back" : ""} ${className}`.trim()}
      aria-label={keyAria(k)}
      onClick={() => onPress(k)}
    >
      {keyLabel(k)}
    </button>
  );
}

/** Six-cell verification code: one real numeric input laid over six display cells. */
export function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="ov-code" data-part="verify-code">
      <span className="ov-sr">6-digit code</span>
      <input
        className="ov-code-input"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={`ov-code-cell ${i === value.length ? "is-next" : ""}`} aria-hidden="true">
          {value[i] ?? ""}
        </span>
      ))}
    </label>
  );
}

export function FinishLater({ className = "" }: { className?: string }) {
  const [sent, setSent] = useState(false);
  return (
    <div className={`ov-later ${className}`.trim()} data-part="finish-later">
      <button type="button" className="ov-link" aria-expanded={sent} onClick={() => setSent((s) => !s)}>
        Email me a link to finish later
      </button>
      {sent && (
        <span className="ov-later-sent" role="status">
          <i aria-hidden="true" />
          One-time link sent. Email not saved.
        </span>
      )}
    </div>
  );
}

export function DoneBanner({ childName, className = "" }: { childName: string; className?: string }): ReactNode {
  return (
    <div className={`ov-done ${className}`.trim()} role="status" data-part="report-ready">
      <i aria-hidden="true" />
      <div>
        <strong>Placement report ready</strong>
        <span>{childName ? `${childName}'s` : "Your child's"} report is in your inbox.</span>
      </div>
    </div>
  );
}

export function rootClass(variant: string, viewport: "desktop" | "phone", screen: string) {
  return `ov-root ${variant} ${viewport === "phone" ? "ov-phone" : "ov-desktop"} ov-s-${screen}`;
}
