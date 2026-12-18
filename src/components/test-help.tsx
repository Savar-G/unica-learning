"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/ds";
import type { HelpAnswer } from "@/lib/assessment";
import { Choices, type ChoiceOption } from "./test-choices";
import "./test-base.css";
import "./test-help.css";

const CHOICES: ChoiceOption<HelpAnswer>[] = [
  { value: "yes", label: "Yes" },
  { value: "a-little", label: "A little" },
  { value: "no", label: "No" },
];

export interface TestHelpProps {
  onAnswer: (answer: HelpAnswer) => Promise<boolean>;
  problem: ReactNode;
}

export function TestHelp({ onAnswer, problem }: TestHelpProps) {
  const [value, setValue] = useState<HelpAnswer | null>(null);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value || sending) return;
    setSending(true);
    if (!(await onAnswer(value))) setSending(false);
  };

  return (
    <form className="test-split test-help" onSubmit={submit} aria-labelledby="test-help-title">
      <div className="test-pane test-pane-l">
        <p className="test-kicker">One last question</p>
        <div className="test-qrow">
          <h1 id="test-help-title" ref={heading} tabIndex={-1} className="test-prompt">Did anyone help you?</h1>
        </div>
        <p className="test-help-lead">Any answer is fine. It helps us pick the right level for you.</p>
        <Choices options={CHOICES} value={value} onChange={setValue} labelledBy="test-help-title" />
        {problem}
        <div className="test-next">
          <Button type="submit" disabled={!value || sending} aria-busy={sending}>{sending ? "Sending…" : "Finish"}</Button>
        </div>
      </div>
      <div className="test-pane test-pane-r test-field" aria-hidden />
    </form>
  );
}
