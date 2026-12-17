import Link from "next/link";
import type { OlderReportNote as Note } from "@/lib/older-report";

/** The next step of an older report once the child's newest test is below the levels sold (UNI-383). */
export function OlderReportNote({ note }: { note: Note }) {
  return <>
    <p>{note.text}</p>
    {note.link && <p><Link href={note.link.href}>{note.link.label}</Link></p>}
  </>;
}
