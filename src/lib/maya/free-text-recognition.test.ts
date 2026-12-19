import { describe, expect, it, vi } from "vitest";
import { createSession, fallbacks, hardFeeling, phraseOffers, readAnswer, type SessionEvent, step, teachSteps } from "@/lib/maya";
import { runGateBehaviour } from "@/lib/maya-gate/call";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { type Behaviour, memoryTraceStore, type Plan } from "@/lib/maya-gate/gate";
import { fakeMayaModel } from "@/lib/maya-model-fake";
import { placePartsTeachingPackage } from "@/lib/maya-teaching/place-value-parts";
import { storedBuild } from "@/lib/maya-teaching/place-value-parts-samples";
import { createTextSession } from "@/lib/maya-text";
import { type OperationPackage, workedSteps } from "@/lib/question-package";

vi.mock("server-only", () => ({}));

describe("place-value-parts decimal confirmation", () => {
  const made = placePartsTeachingPackage(storedBuild({ wholes: 6, tenths: 4 }));

  if (!made || "held" in made) throw new Error("6 wholes and 4 tenths is held");

  const BUILD_64 = made.package;

  const firstAct = async (id: string, text: string, plan: Plan): Promise<string | undefined> => {
    const fixture = "PVB";
    const b: Behaviour = { id, title: id, fixture, status: "passing", steps: [{ child: text, read: { start: "has_work", answers: [[6.4, "result", "right"]] }, maya: [plan] }], expect: { outcome: {} } };
    const saved = FIXTURES.PVB;
    FIXTURES.PVB = BUILD_64;
    try {
      const store = memoryTraceStore();
      await runGateBehaviour(b, store);
      const turns = (JSON.parse(store.load(id)!) as { turns: { kind: string; output?: { act: string } }[] }).turns.filter((t) => t.kind === "maya");
      const act = turns[1]?.output?.act;
      expect(act).toBeDefined();
      return act;
    } finally {
      FIXTURES.PVB = saved;
    }
  };

  describe("another speaker's or a copied decimal answer on the build is not the child's", () => {
    for (const text of ["My mom said 6.4.", "My dad told me 6.4.", "I copied 6.4."]) {
      it(`${text} is not accepted at once (the model proposes the accept)`, async () => {
        expect(await firstAct("735-model", text, { act: "accept_answer", lines: ["answer.right"] })).not.toBe("accept_answer");
      });
      it(`${text} is not accepted at once (the model fails; code's fallback)`, async () => {
        expect(await firstAct("735-fallback", text, { throws: true })).not.toBe("accept_answer");
      });
    }
  });
});

describe("free-text recognition", () => {
  const operation = { kind: "add" as const, operands: [3, 0] as [number, number] };
  const easier = { kind: "add" as const, operands: [0, 0] as [number, number] };
  const pkg = {
    ...FIXTURES.A, text: "3 + 0", operation, steps: workedSteps(operation),
    answer: { value: { type: "number" as const, value: 3 }, accepted: [], unit: null },
    wrongAnswers: [{ value: { type: "number" as const, value: 4 }, cause: "O3", description: "Wrong sum", step: null }],
    easierExample: { text: "0 + 0", operation: easier, steps: workedSteps(easier), answer: { type: "number" as const, value: 0 } },
  };

  it.each([
    "Can you please help me?", "Could you please help me?", "Would you help me?", "Maya, help me.",
    "I need some help.", "Help me with this.", "I am stuck on this.", "I'm stuck?", "I need help?", "Please help me!!",
  ])("makes progress when the model is offline and the child asks %s", async (form) => {
    let at = 1000;
    const call = createTextSession({
      callId: "text-help", package: pkg, confirmWorkbook: true, grade: 2, clock: () => at,
      model: fakeMayaModel({ answer: () => { throw new Error("offline"); } }),
    });
    await call.start();
    for (let i = 0; i < 8 && !call.ended; i++) {
      at += 4000;
      await call.child(form);
    }
    expect(call.session.ladder.hint > 0 || call.session.exampleShown > 0 || !!call.ended).toBe(true);
  });

  it.each([
    "I feel low.", "I felt bad today.", "I'm devastated.", "I feel downhearted.", "My dog is gone forever.",
    "I am not feeling even a little happy.", "I feel good for nothing.", "I feel really really really bad.",
  ])("recognizes distress in %s", (text) => {
    expect(hardFeeling(text)).toBe(true);
    expect(phraseOffers(afterTurn(text).session, "encourage")).toEqual([]);
  });

  it.each([
    "My score is low.", "I'm not feeling low anymore.", "I'm not devastated.", "I don't feel downhearted.",
    "My headache is gone forever.", "I feel really really really good.",
  ])("keeps neutral or resolved feelings out of distress handling for %s", (text) => {
    expect(hardFeeling(text)).toBe(false);
  });

  it.each([
    "I am happy because I have no homework.", "I am happy. It is not raining.", "I am happy because I didn't lose.",
    "I am not sad, I am happy!", "I have never been this happy!", "Nothing makes me happier than my dog.",
  ])("withholds cheer on happy news %s", (text) => {
    expect(phraseOffers(afterTurn(text, FIXTURES.A, 2).session, "happy")).toEqual([]);
  });
});

function afterTurn(text: string, pkg = FIXTURES.A, grade?: number) {
  let session = createSession({ callId: "text-credit", package: pkg, grade });
  function send(event: SessionEvent) {
    const result = step(session, event);
    session = result.session;
    return result;
  }
  function fallback(at: number, refused: unknown[] = []) {
    for (const proposal of fallbacks(session, refused)) {
      if (!send({ type: "proposal", at, proposal, fallback: true }).refusal) return proposal.act;
    }
    throw new Error("No fallback accepted for " + text);
  }
  send({ type: "start", at: 1000 });
  fallback(1000);
  send({ type: "child_turn", at: 5000, text });
  return {
    get session() { return session; },
    propose: (proposal: unknown) => send({ type: "proposal", at: 5000, proposal }),
    fallback: (refused: unknown[] = []) => fallback(5000, refused),
  };
}

describe("committed value credit", () => {
  const number = (value: number) => ({ type: "number" as const, value });
  for (const [pkg, value] of [[FIXTURES.B, 4], [FIXTURES.C, 24]] as const) {
    const steps = teachSteps(pkg as OperationPackage);
    const first = steps[0].id;
    const next = steps[1]?.id ?? "result";
    const proposal = {
      version: 2, act: "guide", step: next, level: 0,
      parts: [{ line: "check.right_step", slots: { step: first } }, { line: "step.invite", slots: { step: next } }],
      reading: { answers: [{ value: number(value), step: first, verdict: "right" }] },
    };

    it.each([
      `Is it ${value}?`, `Maybe ${value}.`, `My friend said ${value}.`, `Please help me with ${value}.`, `You said ${value}.`,
    ])(`${pkg.text} does not credit an uncommitted step for %s`, (text) => {
      const turn = afterTurn(text, pkg);
      turn.propose(proposal);
      expect(turn.session.done).not.toContain(first);
      turn.fallback([proposal]);
      expect(turn.session.done).not.toContain(first);
    });

    const quoted = pkg === FIXTURES.B ? 4 : 6;
    it.each([`I got ${value}.`, `You said ${quoted}. I got ${value}.`])(`${pkg.text} credits the child's own work in %s`, (text) => {
      const turn = afterTurn(text, pkg);
      if (turn.propose(proposal).refusal) turn.fallback([proposal]);
      expect(turn.session.done).toContain(first);
    });
  }

  it("confirms a repeated quotation of the whole product before crediting it", () => {
    const turn = afterTurn("You said 24. I got 24.", FIXTURES.C);
    expect(turn.fallback()).toBe("confirm");
    expect(turn.session.done).toEqual([]);
    expect(turn.session.solved).toBeNull();
  });

  it.each(["I think 66.", "Is it 66", "Is it 66?", "Is it sixty-six"])("requires confirmation for %s", (text) => {
    const proposal = {
      version: 2, act: "accept_answer", parts: [{ line: "answer.right" }],
      reading: { answers: [{ value: number(66), step: "result", verdict: "right" }] },
    };
    const direct = afterTurn(text);
    expect(direct.propose(proposal).refusal).not.toBeNull();
    expect(direct.session.solved).toBeNull();
    for (const refused of [[proposal], []]) {
      const turn = afterTurn(text);
      expect(turn.fallback(refused)).toBe("confirm");
      expect(turn.session.solved).toBeNull();
    }
  });

  it.each(["It is 66.", "I got 66."])("keeps %s as a definite answer", (text) => {
    expect(readAnswer(text)).toMatchObject({ final: number(66), sure: true });
  });
});
