import { ADAPTIVE_QUESTION_LIMIT } from "@/lib/assessment/constants";
import "./test-base.css";
import "./test-parts.css";

export type ProgressAt = "question" | "check" | "halfway" | "facts" | "help" | "end";

export interface TestProgressProps {
  answered: number;
  block?: { first: number; end: number };
  total: number;
  breakAfter: number;
  at: ProgressAt;
  current?: number;
}

const LABEL: Record<Exclude<ProgressAt, "question">, string> = { check: "Check", halfway: "Halfway", facts: "Quick facts", help: "Almost done", end: "Done" };

export function TestProgress({ answered, block, total, breakAfter, at, current: shown }: TestProgressProps) {
  if (block) {
    const count = block.end - block.first + 1;
    const done = Math.min(count, Math.max(0, answered - block.first + 1));
    const current = shown ?? answered;
    return <div className="test-progress"><div className="test-progress-bar" role="progressbar" aria-label="Part progress" aria-valuemin={0} aria-valuemax={count} aria-valuenow={done}>
      <div className="test-progress-seg" aria-hidden>{Array.from({ length: count }, (_,i) => <span key={i} className={i + block.first - 1 === current ? "is-now" : i < done ? "is-done" : undefined} />)}</div>
    </div><span className="test-progress-count">{at === "halfway" ? "Break" : at === "facts" ? "Quick facts" : at === "check" && shown === undefined ? "Check" : `Question ${current + 1}`}</span></div>;
  }
  const ringAt = at === "halfway" || at === "facts";
  const current = shown ?? (at === "question" ? answered : -1);
  const onQuestion = at === "question" || (at === "check" && current >= 0);
  const now = onQuestion ? current : -1;
  const segment = (i: number) => (
    <span key={i} className={i === now ? "is-now" : i < answered ? "is-done" : undefined} />
  );
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => segment(from + k));
  const ring = answered > breakAfter || (answered === breakAfter && at === "question") ? "is-done" : ringAt ? "is-now" : undefined;
  const label = onQuestion ? `${current + 1} of ${total}` : LABEL[at];
  const text = onQuestion ? `Question ${current + 1} of ${total}` : ringAt ? `Halfway: ${answered} of ${total} questions done` : `${answered} of ${total} questions done`;
  return (
    <div className="test-progress">
      <div className="test-progress-bar" role="progressbar" aria-label="Test progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered} aria-valuetext={text}>
        <div className="test-progress-seg" aria-hidden>{range(0, breakAfter)}</div>
        <span className={`test-progress-ring ${ring ?? ""}`.trim()} aria-hidden />
        <div className="test-progress-seg" aria-hidden>{range(breakAfter, total)}</div>
      </div>
      <span className="test-progress-count" aria-hidden>{label}</span>
    </div>
  );
}

export function AdaptiveBreakProgress({ answered }: { answered: number }) {
  const segments = 6;
  const perSegment = ADAPTIVE_QUESTION_LIMIT / segments;
  return (
    <div className="test-progress">
      <div className="test-progress-bar" role="progressbar" aria-label="Test progress"
        aria-valuemin={0} aria-valuemax={ADAPTIVE_QUESTION_LIMIT} aria-valuenow={answered}
        aria-valuetext={`${answered} questions done, up to ${ADAPTIVE_QUESTION_LIMIT} in the test`}>
        <div className="test-progress-seg" aria-hidden>
          {Array.from({ length: segments }, (_, i) => <span key={i} className={(i + 1) * perSegment <= answered ? "is-done" : undefined} />)}
        </div>
      </div>
      <span className="test-progress-count">Break</span>
    </div>
  );
}
