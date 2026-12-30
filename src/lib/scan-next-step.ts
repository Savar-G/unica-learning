const pages = (n: number) => (n === 1 ? "1 page is" : `${n} pages are`);
const photos = (n: number) => (n === 1 ? "1 photo has" : `${n} photos have`);

export type FixKind = "retake" | "upload" | "check";

export function fixLine(kind: FixKind, n: number): string {
  if (kind === "upload") return `${n === 1 ? "1 photo" : `${n} photos`} did not upload`;
  if (kind === "check") return `${pages(n)} not checked yet`;
  return n === 1 ? "1 page needs another photo" : `${n} pages need another photo`;
}

export function waitLine(o: { uploading: number; checking: number; unsent: number }): string | null {
  const parts = [
    o.uploading && `${photos(o.uploading)} not uploaded yet.`,
    o.checking && `${pages(o.checking)} still being checked.`,
    o.unsent && `${pages(o.unsent)} not sent for marking yet.`,
  ].filter(Boolean);
  return parts.length ? `Keep this page open. ${parts.join(" ")}` : null;
}

export function closeLine(o: { child: string | null; marking: boolean; emails: boolean; sent: number; team: number; saved: number; sentElsewhere: boolean }): string {
  const parts = [
    o.sent && `${pages(o.sent)} sent for marking.`,
    o.team && `Our team is checking ${o.team === 1 ? "1 page" : `${o.team} pages`}.`,
    o.saved && `${pages(o.saved)} saved${o.sent || o.team ? ", not sent" : ""}.`,
  ].filter(Boolean).join(" ");
  const marks = !o.sent && !o.sentElsewhere ? null
    : !o.marking ? "Marking is not ready yet. The pages wait here."
      : o.emails ? "If you do, we email you when the marks are ready." : "The marks will be here when you come back.";
  return [parts && (o.child ? `${o.child}: ${parts}` : parts), "You can close this page.", marks].filter(Boolean).join(" ");
}
