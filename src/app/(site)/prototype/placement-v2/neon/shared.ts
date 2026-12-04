"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CANADA_PROVINCES,
  SAMPLE_FACTS,
  US_STATES,
  type PrototypeScreen,
} from "../types";

export type PadKey =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "."
  | "-"
  | "backspace";

export type FractionField = "num" | "den";
export type RemainderField = "quotient" | "remainder";
export type CountryCode = "CA" | "US";

export interface SolvedFact {
  prompt: string;
  typed: string;
}

const MAX_FIELD_LEN = 6;
const INITIAL_FACTS_SECONDS = 102; // 1:42

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function applyPadKey(current: string, key: PadKey, allowDecimalAndSign: boolean): string {
  if (key === "backspace") {
    return current.slice(0, -1);
  }
  if (key === "-") {
    if (!allowDecimalAndSign) return current;
    if (current.startsWith("-")) return current.slice(1);
    if (current.length >= MAX_FIELD_LEN) return current;
    return `-${current}`;
  }
  if (key === ".") {
    if (!allowDecimalAndSign) return current;
    if (current.includes(".") || current.length >= MAX_FIELD_LEN) return current;
    return current === "" || current === "-" ? `${current}0.` : `${current}.`;
  }
  if (current.length >= MAX_FIELD_LEN) return current;
  return `${current}${key}`;
}

export function usePlacementFlow(
  screen: PrototypeScreen,
  onNavigate: (next: PrototypeScreen) => void
) {
  // Facts state
  const [factIndex, setFactIndex] = useState(0);
  const [factAnswer, setFactAnswer] = useState("");
  const [solvedFacts, setSolvedFacts] = useState<SolvedFact[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(INITIAL_FACTS_SECONDS);
  const [factHint, setFactHint] = useState(false);

  // Fraction question state
  const [fracNum, setFracNum] = useState("");
  const [fracDen, setFracDen] = useState("");
  const [fracFocus, setFracFocus] = useState<FractionField>("num");

  // Remainder question state
  const [quotient, setQuotient] = useState("");
  const [remainder, setRemainder] = useState("");
  const [remFocus, setRemFocus] = useState<RemainderField>("quotient");

  // Finish later inline confirmation
  const [finishLaterSent, setFinishLaterSent] = useState(false);

  // End + Email state
  const [parentEmail, setParentEmail] = useState("");
  const [emailStep, setEmailStep] = useState<"email" | "code">("email");
  const [verifyCode, setVerifyCode] = useState("");

  // Region + Goals state
  const [country, setCountry] = useState<CountryCode>("CA");
  const [region, setRegion] = useState<string>(CANADA_PROVINCES[1]); // British Columbia
  const [goals, setGoals] = useState<Record<string, string>>({});
  const [reportReady, setReportReady] = useState(false);

  // Calm 1-second countdown only while on the Facts screen
  useEffect(() => {
    if (screen !== "facts") return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [screen]);

  const currentFact = SAMPLE_FACTS[factIndex % SAMPLE_FACTS.length];

  const handleFactKey = useCallback((key: PadKey) => {
    setFactHint(false);
    setFactAnswer((prev) => applyPadKey(prev, key, false));
  }, []);

  const submitFact = useCallback(() => {
    if (!factAnswer.trim()) {
      setFactHint(true);
      return;
    }
    setFactHint(false);
    setSolvedFacts((prev) => [
      ...prev.slice(-4),
      { prompt: currentFact.prompt, typed: factAnswer.trim() },
    ]);
    setFactAnswer("");
    setFactIndex((prev) => prev + 1);
  }, [currentFact.prompt, factAnswer]);

  const handleFractionKey = useCallback(
    (key: PadKey) => {
      if (fracFocus === "num") {
        setFracNum((prev) => applyPadKey(prev, key, true));
      } else {
        setFracDen((prev) => applyPadKey(prev, key, true));
      }
    },
    [fracFocus]
  );

  const handleRemainderKey = useCallback(
    (key: PadKey) => {
      if (remFocus === "quotient") {
        setQuotient((prev) => applyPadKey(prev, key, true));
      } else {
        setRemainder((prev) => applyPadKey(prev, key, true));
      }
    },
    [remFocus]
  );

  const handleCountryChange = useCallback((nextCountry: CountryCode) => {
    setCountry(nextCountry);
    setRegion(nextCountry === "CA" ? CANADA_PROVINCES[1] : US_STATES[0]);
    setReportReady(false);
  }, []);

  const selectGoal = useCallback((questionId: string, option: string) => {
    setGoals((prev) => ({ ...prev, [questionId]: option }));
    setReportReady(false);
  }, []);

  const sendEmailCode = useCallback(() => {
    setEmailStep("code");
  }, []);

  // Optional physical keyboard entry on math screens (ignores ArrowLeft/ArrowRight used by PrototypeShell)
  useEffect(() => {
    if (
      screen !== "facts" &&
      screen !== "question-fraction" &&
      screen !== "question-remainder"
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      ) {
        return;
      }

      const key = e.key;
      if (key >= "0" && key <= "9") {
        e.preventDefault();
        const padKey = key as PadKey;
        if (screen === "facts") handleFactKey(padKey);
        else if (screen === "question-fraction") handleFractionKey(padKey);
        else handleRemainderKey(padKey);
        return;
      }
      if (key === "." || key === "-") {
        if (screen === "question-fraction") {
          e.preventDefault();
          handleFractionKey(key);
        } else if (screen === "question-remainder") {
          e.preventDefault();
          handleRemainderKey(key);
        }
        return;
      }
      if (key === "Backspace") {
        e.preventDefault();
        if (screen === "facts") handleFactKey("backspace");
        else if (screen === "question-fraction") handleFractionKey("backspace");
        else handleRemainderKey("backspace");
        return;
      }
      if (key === "Enter") {
        e.preventDefault();
        if (screen === "facts") submitFact();
        else if (screen === "question-fraction") onNavigate("question-remainder");
        else onNavigate("end-email");
        return;
      }
      if (key === "/" || key === "ArrowDown" || key === "ArrowUp") {
        if (screen === "question-fraction") {
          e.preventDefault();
          setFracFocus((prev) => (prev === "num" ? "den" : "num"));
        } else if (screen === "question-remainder") {
          e.preventDefault();
          setRemFocus((prev) => (prev === "quotient" ? "remainder" : "quotient"));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleFactKey,
    handleFractionKey,
    handleRemainderKey,
    onNavigate,
    screen,
    submitFact,
  ]);

  const regions = country === "CA" ? CANADA_PROVINCES : US_STATES;
  const displayEmail = parentEmail.trim() || "parent@example.com";

  return {
    // Facts
    currentFact,
    factIndex,
    factAnswer,
    solvedFacts,
    secondsLeft,
    clockLabel: formatClock(secondsLeft),
    factHint,
    handleFactKey,
    submitFact,
    // Fraction
    fracNum,
    fracDen,
    fracFocus,
    setFracFocus,
    handleFractionKey,
    // Remainder
    quotient,
    remainder,
    remFocus,
    setRemFocus,
    handleRemainderKey,
    // Finish later
    finishLaterSent,
    triggerFinishLater: () => setFinishLaterSent(true),
    resetFinishLater: () => setFinishLaterSent(false),
    // End + Email
    parentEmail,
    setParentEmail,
    displayEmail,
    emailStep,
    setEmailStep,
    sendEmailCode,
    verifyCode,
    setVerifyCode,
    // Region + Goals
    country,
    handleCountryChange,
    region,
    setRegion,
    regions,
    goals,
    selectGoal,
    reportReady,
    setReportReady,
  };
}
