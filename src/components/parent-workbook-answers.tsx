import Link from "next/link";
import { ListRow, ParentCard, ParentPage, StatusTag } from "@/components/parent-ui";
import type { ParentWorkbookAnswers } from "@/lib/parent-workbook-answers";
import { workbookAnswersPath } from "@/lib/parent-workbook-answers";
import { workbooksPath } from "@/lib/parent-shell";
import "./parent-workbooks.css";

type Page = ParentWorkbookAnswers["pages"][number];
type Question = Page["questions"][number];

function answerText(question: Question): string {
  if (question.kind === "unavailable") return "The answer is not available for this question.";
  if (question.kind === "open") return "There is no single fixed answer.";
  const parts = question.answers.map(answer => {
    const label = question.answers.length > 1 || answer.part > 1 ? `Part ${answer.part}: ` : "";
    const also = answer.alternatives.length > 0 ? ` Also accepted: ${answer.alternatives.join("; ")}` : "";
    return `${label}${answer.value}${also}`;
  }).join(" · ");
  return question.hasOpenWork ? `${parts}. Other parts of this question can have different answers.` : parts;
}

const questionTag = (question: Question) => question.kind === "example" ? <StatusTag tone="neutral">Example answers</StatusTag>
  : question.kind === "open" ? <StatusTag tone="neutral">Open</StatusTag> : null;

export function answerDays(pages: readonly Page[]): string[] {
  return [...new Set(pages.map(page => page.dayLabel).filter((day): day is string => Boolean(day)))];
}

export function ParentWorkbookAnswerKey({ answerKey, day = null }: { answerKey: ParentWorkbookAnswers; day?: string | null }) {
  const days = answerDays(answerKey.pages);
  const chosen = day && days.includes(day) ? day : null;
  const pages = chosen ? answerKey.pages.filter(page => page.dayLabel === chosen) : answerKey.pages;
  const path = workbookAnswersPath(answerKey.childId, answerKey.workbookId);
  return (
    <ParentPage title={`Workbook ${answerKey.number} answers`} parent={{ label: "Workbooks", href: workbooksPath(answerKey.childId) }} className="pw">
      {answerKey.pages.length === 0 ? <p className="pw-empty">No answers are available for this workbook.</p> : <>
        <p className="pw-intro">Use the page and question numbers to find an answer. Some questions have more than one correct answer.</p>
        {days.length > 1 && (
          <nav aria-label="Days">
            <ul className="pw-days">
              <li><Link className="pw-day" href={path} aria-current={chosen ? undefined : "page"} scroll={false}>All days</Link></li>
              {days.map(label => <li key={label}><Link className="pw-day" href={`${path}?day=${encodeURIComponent(label)}`} aria-current={chosen === label ? "page" : undefined} scroll={false}>{label}</Link></li>)}
            </ul>
          </nav>
        )}
        <div className="pw-grid">
          {pages.map(page => (
            <ParentCard key={page.number} title={`${page.dayLabel ? `${page.dayLabel} · ` : ""}Page ${page.number}`} labelledBy={`pw-answers-${page.number}`}>
              <ol className="pw-answers">
                {page.questions.map(question => (
                  <li key={question.number} value={question.number}>
                    <ListRow title={<span role="heading" aria-level={3}>Question {question.number}</span>} meta={answerText(question)} status={questionTag(question)} />
                  </li>
                ))}
              </ol>
            </ParentCard>
          ))}
        </div>
      </>}
    </ParentPage>
  );
}
