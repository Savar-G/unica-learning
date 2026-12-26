export const MAYA_NOTICE_VERSION = "2026-12-22";

export const MAYA_NOTICE_DESK_LINE = "Ask a grown-up to turn on Maya from their account.";

export const MAYA_NOTICE: readonly { title: string; text: string }[] = [
  { title: "What Maya does", text: "Your child types a message on the desk, or calls Maya and talks out loud. Maya helps with one workbook question, one step at a time, on a shared board. Maya is an AI, not a person, and can make a mistake." },
  { title: "Where your child's words go", text: "We send your child's messages, the question and Maya's recent lines to an AI company. The AI writes Maya's words. In a chat, our code checks each reply before your child sees it: the math must be correct, Maya must not give the final answer, and the reply must be short, kind and safe. In most calls, Maya answers at once, so our checks run while Maya talks. If a check finds wrong math, we tell Maya to correct it out loud. When your child asks to see the work, Maya can show all of it, with the answer. Maya's lines can hold your child's first name. After a chat or call ends, we can also send its text to the AI company, so that the AI can pick one sentence for your note. We hide your child's first name there, but other personal details your child typed or said can remain. We do not send your name, email address or postal code. In a call, the sound of your child's voice goes to a company that runs the call and to the AI companies it uses. They listen to your child, turn the speech into text and make Maya's voice. Please ask your child not to type or say full names, addresses or phone numbers." },
  { title: "What we keep", text: "We keep each chat or call as text, a note about it and a learning record. For a call, we also keep how it went, such as how fast Maya answered, where your child got stuck and any mistake Maya made. We use this to make Maya better. You can read the note and the whole chat in your account, and we email you a recap each week your child uses Maya, with up to 10 chats or calls across your family. A recap can come late if a note is not ready. Our team can read them too. A company that stores our records holds them, and a company that sends our email handles the recap. We delete them with your family account." },
  { title: "How Maya remembers each child", text: "Memory is on by default for each child in Grade 3 and up when you agree. Maya uses past sessions, workbook marks, assessment results and learning preferences to choose hints. She remembers common questions, which steps need practice and what helped, even across school years. We can send the AI a short teaching suggestion. Our team can review how your child does on similar questions. This can guide review questions in future workbooks. You can clear memory or turn it off for one child in Notes from Maya. Either choice clears that child’s memory, but keeps their chats, notes and learning records." },
  { title: "If your child may not be safe", text: "If your child writes or says something that suggests they may not be safe, Maya stops the math and tells your child to talk to a grown-up they trust. Our team gets an alert, and your note says it happened. Maya cannot call for help, and Maya is not an emergency service." },
  { title: "What we do not keep", text: "We do not save any audio. The company that runs calls says that it and the AI companies it uses do not keep the audio or the words." },
  { title: "Limits", text: "Chat and calls are for Grade 3 and up. Each child can send Maya up to 60 messages a day. A call lasts at most 10 minutes, and each child can talk with Maya for at most 30 minutes a week." },
];

export const NOTICE_BASES = ["agreed", "plan_start", "carried_over"] as const;
export type NoticeBasis = (typeof NOTICE_BASES)[number];

export interface NoticeAcceptance {
  parentId: string;
  version: string;
  acceptedBy: string | null;
  acceptedAt: string;
  basis: NoticeBasis;
}

export type NoticeSave = "saved" | "unavailable" | "withdrawn";

export interface NoticeStore {
  read(parentId: string, version: string): Promise<NoticeAcceptance | null>;
  save(row: { parentId: string; version: string; acceptedBy: string; acceptedAt: Date }): Promise<NoticeSave>;
}

export const callNeedsNotice = (kind: string) => kind !== "admin_test";

export function mayaNotice(store: NoticeStore, version: string = MAYA_NOTICE_VERSION) {
  return {
    acceptance: (parentId: string) => store.read(parentId, version),
    accepted: async (parentId: string) => (await store.read(parentId, version)) !== null,
    async accept(parentId: string, acceptedBy: string, seen: unknown, acceptedAt: Date): Promise<NoticeSave | "old_version"> {
      if (seen !== version) return "old_version";
      return store.save({ parentId, version, acceptedBy, acceptedAt });
    },
  };
}

export type MayaNotice = ReturnType<typeof mayaNotice>;

export async function noticeDue(parentId: string, notice: Pick<MayaNotice, "accepted">, mayaOpen: (parentId: string) => Promise<boolean>): Promise<boolean> {
  try {
    return !(await notice.accepted(parentId)) && await mayaOpen(parentId);
  } catch {
    return false;
  }
}
