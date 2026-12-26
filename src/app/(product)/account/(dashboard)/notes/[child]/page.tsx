import { memoryAvailable } from "@/lib/maya-memory-settings";
import Link from "next/link";
import { SupportPage } from "@/components/support-page";
import { ParentMayaMemory } from "@/components/parent-maya-memory";
import { parentMemory } from "@/lib/maya-memory-server";
import { adminClient } from "@/lib/supabase-auth";
import { NoteCard, ParentNotesList } from "@/components/parent-maya-notes";
import { MayaChatRow } from "@/components/parent-home-rows";
import { mayaWeek, parentNotesFamily } from "@/lib/parent-maya-notes-server";
import { listParentMayaNotes, notesPath } from "@/lib/parent-maya-notes";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: "/account/notes", title: "Notes from Maya", description: "Your child's notes from Maya.", index: false });

export default async function ParentNotes({ params, searchParams }: PageProps<"/account/notes/[child]">) {
  const { child: childId } = await params;
  const { db, parent, child, zone, mayaTab, shell } = await parentNotesFamily(childId);
  const showMemory = memoryAvailable(process.env.MAYA_MEMORY) && child.grade >= 3;
  const [{ notes, older, newer }, week, memory] = await Promise.all([
    listParentMayaNotes(db, parent, child.id, (await searchParams).cursor),
    mayaTab ? mayaWeek(db, parent, zone, child) : null,
    showMemory ? parentMemory(adminClient(), parent, child.id, zone) : null,
  ]);
  const pageLink = (cursor: string) => cursor === "start" ? notesPath(child.id) : `${notesPath(child.id)}?cursor=${cursor}`;
  const empty = newer ? "There are no older notes." : "There are no notes from Maya yet.";
  const memoryPanel = showMemory && <ParentMayaMemory key={child.id} child={child.id} name={child.first_name} initial={memory} />;
  const nav = (newer || older) && <nav className="maya-notes-nav" aria-label="Notes pages">
    {newer && <Link href={pageLink(newer)}>← Newer notes</Link>}
    {older && <Link href={pageLink(older)}>Older notes →</Link>}
  </nav>;
  if (shell) {
    return <ParentNotesList title={mayaTab ? "Maya notes" : "Notes from Maya"} parent={mayaTab ? undefined : { label: "Home", href: "/account" }}
      name={child.first_name} notes={notes} zone={zone} chat={week?.chat} memory={memoryPanel} empty={empty} nav={nav} />;
  }
  return <SupportPage title={mayaTab ? `Maya for ${child.first_name}` : `Notes from Maya for ${child.first_name}`}>
    {mayaTab
      ? week?.chat && <div className="maya-tab-week"><MayaChatRow name={child.first_name} chat={week.chat} /></div>
      : <Link className="maya-notes-back" href="/account">← Back to your account</Link>}
    {memoryPanel}
    {mayaTab && <h2 className="maya-tab-notes">Notes from Maya</h2>}
    {notes.length ? <ul className="maya-notes-list">{notes.map((note) => <li key={note.call_id}>
      <NoteCard note={note} name={child.first_name} zone={zone} />
    </li>)}</ul> : <p>{empty}</p>}
    <nav className="maya-notes-nav" aria-label="Notes pages">
      {newer && <Link href={pageLink(newer)}>← Newer notes</Link>}
      {older && <Link href={pageLink(older)}>Older notes →</Link>}
    </nav>
  </SupportPage>;
}
