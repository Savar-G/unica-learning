"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import "./test-base.css";

export interface ChoiceOption<T extends string> {
  value: T;
  label: ReactNode;
  name?: string;
}

export interface ChoicesProps<T extends string> {
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  labelledBy: string;
}

export function Choices<T extends string>({ options, value, onChange, labelledBy }: ChoicesProps<T>) {
  const group = useRef<HTMLDivElement>(null);
  const tabStop = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const rows = Array.from(group.current?.querySelectorAll<HTMLButtonElement>("[role=radio]") ?? []);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = (Math.max(0, at) + step + rows.length) % rows.length;
    rows[next]?.focus();
    onChange(options[next].value);
  };

  return (
    <div ref={group} className="test-choices" role="radiogroup" aria-labelledby={labelledBy} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={i === tabStop ? 0 : -1} aria-label={o.name} className="test-choice" onClick={() => onChange(o.value)}>
          <span className="test-dot" aria-hidden />
          {o.label}
        </button>
      ))}
    </div>
  );
}
