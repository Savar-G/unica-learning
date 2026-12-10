"use client";

// The main goal is required for the child's first test. Analytics receive only whether the step was saved.
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { GOAL_QUESTIONS, type ChildGoals } from "@/lib/child-goals";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { track } from "@/lib/track";
import "./child-goals.css";

const [question] = GOAL_QUESTIONS;

export function ChildGoalsForm({ childId, name, next }: { childId: string; name: string; next: string }) {
  const router = useRouter();
  const [goal, setGoal] = useState<ChildGoals["goal"] | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const firstOptionRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFailed(false);
    setMissing(goal === null);
    if (!goal) {
      firstOptionRef.current?.focus();
      return;
    }
    setBusy(true);
    let status = 0;
    try {
      const res = await fetch(`/api/account/children/${childId}/goals`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ goal }) });
      status = res.status;
    } catch {}
    if (status === 401) {
      router.push(`/sign-in?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`);
      return;
    }
    if (status !== 200) {
      setBusy(false);
      setFailed(true);
      return;
    }
    track("goals_saved");
    router.replace(next);
    router.refresh();
  };

  return (
    <form className="goals" onSubmit={(e) => void submit(e)} noValidate>
      <fieldset className={`goals-q${missing ? " bad" : ""}`} aria-describedby={missing ? "goal-error" : undefined}>
        <legend>{question.question.replace("{name}", name)}</legend>
        <div className="goals-picks">
          {question.options.map((option, index) => (
            <label key={option.id} className="goals-pick">
              <input ref={index === 0 ? firstOptionRef : undefined} type="radio" name="goal" value={option.id}
                checked={goal === option.id} onChange={() => { setGoal(option.id); setMissing(false); }} />
              {option.label}
            </label>
          ))}
        </div>
        {missing && <p className="goals-err" id="goal-error">Choose one answer.</p>}
      </fieldset>
      {failed && <p className="acct-alert" role="alert">We could not save your answer. Try again in a moment. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>}
      <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
        {busy ? <span className="spin" aria-label="Saving" /> : <>Continue <span className="arr" aria-hidden="true">→</span></>}
      </button>
    </form>
  );
}
