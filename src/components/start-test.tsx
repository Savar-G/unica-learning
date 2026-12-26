"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { FamilyTime as When } from "@/components/family-time";
import type { StartState } from "@/lib/assessment";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { track } from "@/lib/track";

function startView(state: Exclude<StartState, { kind: "wait" }>, name: string, when: string): { label: string; note: ReactNode; status: string } {
  switch (state.kind) {
    case "resume":
      return { label: "Continue test", note: <>The answers are saved. {name} can continue until <When at={state.resumeUntil} text={when} />.</>, status: "in_progress" };
    case "finish":
      return { label: "Finish test", note: <>All of {name}&apos;s answers are in, but the test was not sent. Open it to finish. We then email you a link to the report.</>, status: "finish" };
    case "expired":
      return { label: "Start again", note: "The last test closed before a report could be made. The new test has new questions.", status: "expired" };
    case "start":
      return state.retake
        ? { label: "Start test", note: "The next test is open. It has new questions.", status: "retake" }
        : { label: "Start test", note: null, status: "new" };
  }
}

export function StartTest({ childId, name, state, report, when, late = false, lateShown = false }: { childId: string; name: string; state: StartState; report?: string; when: string; late?: boolean; lateShown?: boolean }) {
  const noteId = useId();
  if (state.kind === "wait") {
    if (!report) {
      return (
        <span className="small acct-done">
          {lateShown
            ? <>Test done.</>
            : late
              ? <>Test done. {name}&apos;s new result is taking longer than it should. Please email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> and we will look into it.</>
              : <>Test done. We will email you a link to the report.</>}
          {" "}The next test opens at <When at={state.opensAt} text={when} />.
        </span>
      );
    }
    return (
      <span className="acct-start">
        <Link className="btn ghost" href={report}>See the report <span className="sr-only">for {name}</span> <span className="arr">→</span></Link>
        <span className="small">The next test opens at <When at={state.opensAt} text={when} />.</span>
      </span>
    );
  }
  const { label, note, status } = startView(state, name, when);
  return (
    <span className="acct-start">
      <Link className="btn" href={`/account/test/${childId}`} aria-describedby={note ? noteId : undefined} onClick={() => track("test_start_click", { status })}>
        {label} <span className="sr-only">for {name}</span> <span className="arr">→</span>
      </Link>
      {note && <span id={noteId} className="small">{note}</span>}
      {report && <Link className="small" href={report}>See the last report<span className="sr-only"> for {name}</span></Link>}
    </span>
  );
}
