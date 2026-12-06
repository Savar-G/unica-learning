import type { rushPresentation } from "@/lib/assessment-v2-report/rush-server";

export function ReportRushNotice({ words, retake, seeAnyway }: {
  words: ReturnType<typeof rushPresentation>;
  retake: () => Promise<void>;
  seeAnyway: () => Promise<void>;
}) {
  const retakeForm = words.retake && <form action={retake}><button type="submit">{words.retake}</button></form>;
  if (!words.gate) return <aside id="report-rush-title" className="report-v2-section" aria-label={words.heading}>
    <p>{words.caution}</p>
    {retakeForm}
  </aside>;

  return <article className="report-v2-section" aria-labelledby="report-rush-title">
    <h1 id="report-rush-title">{words.heading}</h1>
    <p>{words.body}</p>
    {retakeForm}
    <form action={seeAnyway}><button type="submit">{words.seeAnyway}</button></form>
  </article>;
}
