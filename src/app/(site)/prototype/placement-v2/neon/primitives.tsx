"use client";

import type { ReactNode } from "react";
import { REQUIRED_COPY } from "../types";

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`nv-wordmark ${className}`.trim()} data-part="wordmark">
      Unica Learning
      <span className="nv-wordmark-sq" aria-hidden="true" />
    </span>
  );
}

export function BackspaceIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 5H9l-7 7 7 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" />
      <path d="m17 9-6 6" />
      <path d="m11 9 6 6" />
    </svg>
  );
}

export function StackedFraction({
  num,
  den,
  className = "",
}: {
  num: string;
  den: string;
  className?: string;
}) {
  return (
    <span className={`nv-frac ${className}`.trim()} aria-label={`${num} over ${den}`}>
      <span className="nv-frac-top">{num}</span>
      <span className="nv-frac-bar" aria-hidden="true" />
      <span className="nv-frac-bot">{den}</span>
    </span>
  );
}

export function FinishLaterAction({
  sent,
  onTrigger,
  className = "",
}: {
  sent: boolean;
  onTrigger: () => void;
  className?: string;
}) {
  return (
    <div className={`nv-finish-later ${className}`.trim()} data-part="finish-later">
      {sent ? (
        <span className="nv-finish-sent" role="status">
          <span className="nv-finish-dot" aria-hidden="true" />
          One-time link sent — email not saved
        </span>
      ) : (
        <button type="button" className="nv-finish-btn" onClick={onTrigger}>
          {REQUIRED_COPY.finishLater}
        </button>
      )}
    </div>
  );
}

export function VerificationCodeInput({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (next: string) => void;
  id: string;
}) {
  const digits = value.replace(/\D/g, "").slice(0, 6);
  return (
    <div className="nv-code-wrap">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={digits}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        placeholder="000000"
        aria-label="6-digit verification code"
        className="nv-code-input"
      />
      <div className="nv-code-slots" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => {
          const ch = digits[i] ?? "";
          const isCurrent = i === Math.min(digits.length, 5);
          return (
            <span
              key={i}
              className={`nv-code-slot ${ch ? "is-filled" : ""} ${isCurrent ? "is-next" : ""}`}
            >
              {ch || "·"}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ScreenBox({
  children,
  className,
}: {
  children: ReactNode;
  className: string;
}) {
  return <div className={className}>{children}</div>;
}
