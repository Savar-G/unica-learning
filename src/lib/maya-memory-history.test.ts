import { describe, expect, it, vi } from "vitest";
import { memoryFor, type Evidence } from "@/lib/maya-memory";
import { memoryChildProfiles } from "@/lib/child-profile-memory";
import { rebuildChildProfile, readChildProfile } from "@/lib/child-profile";
import { learningEvents } from "@/lib/learning-events";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls, type CallResult } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";

const parentId = "11111111-1111-4111-8111-111111111111";
const childId = "22222222-2222-4222-8222-222222222222";
const workbookId = "44444444-4444-4444-8444-444444444444";
const ok = (r: CallResult) => { if (!r.ok) throw Error(r.error); return r; };
const input = (id: string, question: number) => ({
  parentId, childId, childName: "Ava", grade: 3, startedBy: parentId,
  package: { ...SAMPLE_PACKAGES[id], ref: { source: "workbook" as const, workbookId, page: 1, question } },
});

async function run(prior: "independent" | "guided" | "given" | "tens", voice: boolean, tutorFamilies: boolean, style: "worked" | "pictures" = "worked") {
  let now = Date.UTC(2026, 10, 15);
  let n = 0;
  const clock = () => now;
  const records = memoryChildProfiles({ children: [{ id: childId, parentId, grade: 3 }], learning: { [childId]: { styles: [style], interests: [], feeling: null, goal: null, weeklyTime: null } } });
  const store = memoryCallStore({ testFamilies: [], clock });
  const close = reply("Bye for now.", "close");
  const turns = prior === "tens" ? ["12 minus 8 is 4.", "I need help with the tens.", "It's 24."] : prior === "independent" ? ["It's 24."] : prior === "guided" ? ["I need help.", "4 minus 2 is 2.", "It's 24."] : ["I need help.", "It's 24."];
  const script = prior === "tens" ? [reply("Now the tens. What is 4 minus 2?", "guide"), reply("4 minus 2 is 2. What is the whole answer?", "guide"), close] : prior === "independent" ? [close] : prior === "guided" ?
    [reply("Start with the ones. 12 minus 8 is 4. What is 4 minus 2?", "guide"), reply("Now the whole answer?", "guide"), close] :
    [reply("52 minus 28 is 24. Write 24 on your paper.", "guide"), close];
  const model = conversationalFake({ id: "fake-v3", answer: (_b, i) => script[i] ?? close });
  const common = {
    store, connections: memoryConnectionLog(store, clock), history: memoryWordingHistoryStore(),
    events: learningEvents(records.events),
    rebuild: async () => (await rebuildChildProfile(childId, records)).built,
    reviewer: () => fakeTalkReviewer(), mathReviewer: () => fakeMathReviewer(),
    isTestFamily: async () => false, canChat: async () => true, canCallVoice: async () => true,
    alerts: { send: async () => {}, list: async () => [] }, clock,
    newId: () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"), seed: () => 42,
  };
  const updates = vi.spyOn(store, "update");
  const first = mayaCalls({ ...common, tutorFamilies: true, model: () => model, teaching: async () => ({ revision: 1, turns: [] }) });
  let r = ok(await first.start({ ...input("subtract-52-28", 1), kind: "chat" }));
  for (const text of turns) {
    now += 5000;
    r = ok(await first.input(r.view.id, r.view.revision, { type: "child", text }, "Ava"));
  }
  if ((await store.get(r.view.id))?.status !== "ended") ok(await first.input(r.view.id, r.view.revision, { type: "end" }, "Ava"));
  const profile = await readChildProfile(records.profiles, childId);
  expect(profile?.profile.events.counted).toBe(1);
  const event = (await records.events.range(childId, {from:"2026-11-14", to:"2026-11-17"}))[0];
  expect(event.result).toBe(prior === "independent" ? "right" : "right_with_help");
  expect(profile?.profile.preferences.styles).toEqual([style]);
  const before = { style, result: event.result, stuck: event.stuckStep, hints: event.hints, assistance: (await store.get(r.view.id))?.outcome?.assistance, right: profile!.profile.standards[0].events.right, rightWithHelp: profile!.profile.standards[0].events.rightWithHelp };
  now = Date.UTC(2028, 10, 16);
  const next = conversationalFake({ id:"fake-v3", answer: () => reply("What is 13 minus 6?", "guide", {step:"ones"}) });
  const log = updates.mock.calls.find(([, , c]) => c.status === "ended")?.[2].live?.teaching;
  expect(log).toBeDefined();
  const row: Evidence = {
    at: Date.parse(event.occurredAt), id: r.view.id, item: [workbookId, 1, 1].join("/"),
    pkg: input("subtract-52-28", 1).package, channel: "chat", hintStep: event.stuckStep ?? undefined,
    result: before.assistance === "answer_given" ? "revealed" : event.result === "right" ? "independent" : "assisted",
    turns: log!.turns,
  };
  const calls = mayaCalls({ ...common, tutorFamilies, model: () => next,
    teaching: async (_parent, _child, pkg, channel) => memoryFor({
      revision: 1, preference: "auto", styles: profile!.profile.preferences.styles, assessment: [], evidence: [row],
    }, pkg, channel, now),
  });
  const start = input("subtract-83-46", 2);
  const text = "I need help.";
  if (voice) {
    const id = ok(await calls.startVoice({ ...start, kind: "family" })).view.id;
    const opened = await calls.openVoice(id, { speechToText: "fake", voice: "fake" }, "Ava");
    if (!opened.ok) throw Error(opened.error);
    await opened.call.start();
    now += 5000;
    await opened.call.child(text);
    await opened.call.settled();
    await opened.call.end({ reason: "child_stopped" });
  } else {
    const chat = ok(await calls.start({ ...start, kind: "chat" }));
    now += 5000;
    ok(await calls.input(chat.view.id, chat.view.revision, { type: "child", text }, "Ava"));
  }
  const brief = next.briefs[0];
  expect(brief.childTurn).toBe(text);
  expect("mode" in brief && brief.mode === "tutor").toBe(tutorFamilies);
  expect(brief.question?.text).toContain("83");
  return { before, brief };
}

describe("Maya input two years after a prior session", () => {
  for (const voice of [false, true]) for (const tutor of [false, true]) it(JSON.stringify({voice,tutor}), async () => {
    const a = await run("independent", voice, tutor);
    const b = await run("guided", voice, tutor);
    const c = await run("given", voice, tutor);
    const d = await run("tens", voice, tutor);
    const e = await run("tens", voice, tutor, "pictures");
    expect(d.before.stuck).toBe("tens");
    expect(b.before.stuck).toBe("ones");
    expect(a.before.right).toBe(1);
    expect(b.before.rightWithHelp).toBe(1);
    expect(b.before.assistance).not.toBe("answer_given");
    expect(c.before.assistance).toBe("answer_given");
    const prompts = [a, b, c, d, e].map(({ brief }) => brief.notes.find(note => note.startsWith("Optional teaching cue")) ?? "");
    expect(prompts[0]).toContain("try first");
    expect(prompts[1]).toContain("ones step");
    expect(prompts[2]).toContain("before showing any work");
    expect(prompts[3]).toContain("tens step");
    expect(prompts[4]).toContain("drawing");
    expect(new Set(prompts).size).toBe(5);
    for (const prompt of prompts) expect(prompt).not.toMatch(/52|28|24|Ava|00000000/);
  });
});
