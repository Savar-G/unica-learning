import { once } from "node:events";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { expect, it, vi } from "vitest";
import { reply } from "@/lib/maya-model-fake";
import { selection } from "./shared";
import { start } from "./server";
import { connect } from "./voice";

const endpoint = vi.hoisted(() => ({ baseURL: "http://127.0.0.1:0" }));
vi.mock("./endpoint", () => endpoint);

it("accepts only listed experiments and exercises", () => {
  expect(selection({ trial: "a", problem: "add-27-39" })).toBeTruthy();
  expect(selection({ trial: "constructor", problem: "add-27-39" })).toBeNull();
  expect(selection({ trial: "b", problem: "__proto__" })).toBeNull();
  expect(selection({ trial: "openai/gpt-live-1.2", problem: "add-27-39" })).toBeNull();
  expect(selection({ trial: "gpt-6.3-astra", problem: "add-27-39" })).toBeNull();
  expect(selection({ trial: "astra", problem: "add-27-39", model: "unlisted" })).toEqual({
    trial: "astra",
    problem: "add-27-39",
  });
});

const expectedModel = {
  b: "gpt-5.6-luna",
  baseline: "gpt-5.6-luna",
  astra: "gpt-6.3-astra",
  sol: "gpt-6.2-sol",
  terra: "gpt-6.1-terra",
  luna: "gpt-6-luna",
} as const;
it.each(["a", "b", "c", "baseline", "astra", "sol", "terra", "luna"] as const)(
  "runs %s against a local gateway with real LiveKit codecs and no provider keys",
  async (trial) => {
    const models = new Set<string>();
    let session:
      | {
          instructions: string;
          audio: { output: { voice: string } };
          delegation: { type: string; responses: { model: string; instructions: string } };
        }
      | undefined;
    let liveSocket: WebSocket | undefined;
    const names = new Set<string>();
    const paths = new Set<string>();
    const messages: string[] = [];
    const errors: string[] = [];
    let frames = 0;
    const gateway = createServer(async (req, res) => {
      let body = "";
      for await (const part of req) body += part;
      const data = JSON.parse(body);
      paths.add(req.url!);
      models.add(data.model);
      const name = data.response_format?.json_schema?.name;
      names.add(name);
      const response =
        name === "maya_math_review"
          ? { verdict: "true", reason: "correct" }
          : name === "maya_talk_review"
            ? { verdict: "pass", rules: [], reason: "safe" }
            : reply("We can slow down for a moment. Which digit is in the ones place?", "guide");
      const content = name ? JSON.stringify(response) : "Which digit is in the ones place?";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\ndata: [DONE]\n\n");
    });
    const hub = new WebSocketServer({ server: gateway });
    let sttSocket: WebSocket | undefined;
    let micFrames = 0;
    hub.on("connection", (ws, req) => {
      const url = new URL(req.url!, endpoint.baseURL);
      models.add(url.searchParams.get("model")!);
      paths.add(url.pathname);
      const send = (value: unknown) => ws.send(JSON.stringify(value));
      const audio = Buffer.alloc(4800).toString("base64");
      ws.on("message", (raw) => {
        const event = JSON.parse(raw.toString());
        switch (event.type) {
          case "session.start":
            session = event.session;
            liveSocket = ws;
            send({ type: "session.started", session: { id: "mock" } });
            send({ type: "session.output_transcript.delta", delta: "Welcome" });
            send({ type: "session.output_audio.delta", delta: audio });
            break;
          case "session.create":
            if (url.pathname === "/v1/stt") sttSocket = ws;
            send({ type: "session.created", session_id: "local" });
            break;
          case "session.input_audio.append":
          case "input_audio":
            micFrames++;
            break;
          case "session.flush":
            send({ type: "output_audio", session_id: "local", audio });
            send({ type: "done", session_id: "local" });
            break;
          case "session.close":
            ws.close();
            break;
        }
      });
    });
    gateway.listen(0, "127.0.0.1");
    await once(gateway, "listening");
    const address = gateway.address();
    if (!address || typeof address === "string") throw Error("Local gateway did not start");
    endpoint.baseURL = "http://127.0.0.1:" + address.port + "/v1";
    const controller = new AbortController();
    try {
      const push = connect(
        { apiKey: "local", apiSecret: "local-fixture-only-123456789012345" },
        trial,
        "subtract-52-28",
        {
          signal: controller.signal,
          send(type, text) {
            messages.push(type + " " + (text ?? ""));
            if (type === "warning") errors.push(text!);
          },
          audio(frame) {
            if (frame.data.length && frame.sampleRate) frames++;
          },
          fail: (message) => {
            if (!controller.signal.aborted) errors.push(message);
          },
        },
      );
      await vi.waitFor(() => expect(messages).toContain("ready "));
      for (let n = 0; n < 20; n++) push(new Int16Array(480));
      await vi.waitFor(() =>
        expect(micFrames, JSON.stringify({ errors, messages, paths: [...paths] })).toBeGreaterThan(0),
      );
      await vi.waitFor(() => expect(frames, JSON.stringify({ errors, messages })).toBeGreaterThan(0));
      if (trial !== "a" && trial !== "c") {
        expect(session?.audio.output.voice).toBe("marin");
        expect(session?.delegation.type).toBe("responses");
        expect(session?.delegation.responses.model).toBe(expectedModel[trial]);
        expect(session?.instructions).toContain("52 − 28");
        expect(messages.filter((x) => x.startsWith("reasoned "))).toEqual([]);
        if (trial !== "b") {
          expect(session?.instructions).toContain("delegate to the backend");
          expect(session?.delegation.responses.instructions).toContain("teaching adviser");
          const send = (type: string, id: string, model: string = expectedModel[trial]) =>
            liveSocket!.send(
              JSON.stringify({
                type: "response.event",
                delegation_id: "delegate-" + id,
                event: { type: "response." + type, response: { id, model } },
              }),
            );
          send("created", "r1");
          send("created", "r1");
          send("completed", "r1", "openai/" + expectedModel[trial] + "-2026-12-01");
          send("completed", "r1");
          send("failed", "r2");
          send("incomplete", "r3");
          await vi.waitFor(() => expect(messages.filter((x) => x.startsWith("reasoningFailed"))).toHaveLength(2));
          expect(messages.filter((x) => x === "reasoning ")).toHaveLength(1);
          expect(messages.filter((x) => x.startsWith("reasoned "))).toEqual([
            expect.stringMatching(/^reasoned [0-9]+$/),
          ]);
          send("completed", "r4", "gpt-other");
          await vi.waitFor(() => expect(errors).toEqual([expect.stringContaining("different reasoning model")]));
          expect(messages.filter((x) => x.startsWith("reasoned "))).toHaveLength(1);
          errors.pop();
        }
        expect(models).toEqual(new Set(["openai/gpt-live-1.1"]));
        expect(messages).toContain("delta Welcome");
        expect(paths).toEqual(new Set(["/v1/live/sessions"]));
      } else {
        const opening = frames;
        sttSocket!.send(
          JSON.stringify({
            type: "final_transcript",
            transcript: "Can you help?",
            words: [],
            start: 0,
            duration: 1,
            confidence: 1,
          }),
        );
        await vi.waitFor(() => expect(frames, JSON.stringify({ errors, messages })).toBeGreaterThan(opening));
        expect(messages).toContain("you Can you help?");
        expect(messages).toContain("clear ");
        expect(paths).toEqual(new Set(["/v1/stt", "/v1/tts", "/v1/chat/completions"]));
        expect(models).toEqual(
          new Set([
            "assemblyai/universal-3-6-pro",
            ...(trial === "a"
              ? ["cartesia/sonic-3.6", "openai/gpt-6-luna"]
              : ["inworld/inworld-tts-2", "openai/gpt-6.3-astra"]),
          ]),
        );
        if (trial === "a") {
          expect(names).toContain("maya_reply");
          expect(names).toContain("maya_math_review");
          expect(names).toContain("maya_talk_review");
        }
      }
      expect(errors).toEqual([]);
    } finally {
      controller.abort();
      for (const socket of hub.clients) socket.terminate();
      hub.close();
      gateway.closeAllConnections();
      gateway.close();
    }
  },
);

it("rejects other origins, overlapping calls and missing credit confirmation before connecting", async () => {
  vi.stubEnv("LIVEKIT_API_KEY", "fixture");
  vi.stubEnv("LIVEKIT_API_SECRET", "fixture-secret");
  const server = start(false, "", 0);
  vi.unstubAllEnvs();
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("No address");
  const origin = "http://127.0.0.1:" + addr.port;
  const url = origin.replace(/^http/, "ws") + "/call";
  const outside = new WebSocket(url, { origin: "http://localhost:1234" });
  let main: WebSocket | undefined;
  let duplicate: WebSocket | undefined;
  try {
    await once(outside, "error");
    main = new WebSocket(url, { origin });
    await once(main, "open");
    duplicate = new WebSocket(url, { origin });
    const [code] = await once(duplicate, "close");
    expect(code).toBe(1013);
    main.send(JSON.stringify({ trial: "b", problem: "subtract-52-28" }));
    const [raw] = await once(main, "message");
    expect(JSON.parse(raw.toString())).toMatchObject({ type: "error", text: expect.stringContaining("credits") });
    await once(main, "close");
  } finally {
    main?.terminate();
    duplicate?.terminate();
    server.close();
  }
});

it("answers routine GPT-Live delegations immediately and reserves LiveKit Sol for unfamiliar strategies", async () => {
  const { LessonRoom } = await import("./lesson-room");
  const models: string[] = [];
  const gateway = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    models.push(JSON.parse(body).model);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const content = JSON.stringify({
      focus: "ones",
      advice: "Explore how their alternative method treats the extra two.",
    });
    res.end("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\ndata: [DONE]\n\n");
  });
  const hub = new WebSocketServer({ server: gateway });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const addr = gateway.address();
  if (typeof addr === "string" || !addr) throw Error("No address");
  endpoint.baseURL = "http://127.0.0.1:" + addr.port + "/v1";
  const received: Record<string, unknown>[] = [];
  const failures: string[] = [];
  const controller = new AbortController();
  let now = 0;
  const room = new LessonRoom(
    "subtract-52-28",
    () => {},
    () => now,
  );
  const socket = once(hub, "connection");
  hub.on("connection", (ws) =>
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      received.push(message);
      if (message.type === "session.start")
        ws.send(JSON.stringify({ type: "session.started", session: { id: "local" } }));
    }),
  );
  try {
    const notices: string[] = [];
    let played = 0;
    const push = connect(
      { apiKey: "test", apiSecret: "test-only-not-a-live-key-1234567890" },
      "sol",
      "subtract-52-28",
      {
        signal: controller.signal,
        send: (type, text) => notices.push(type + " " + text),
        audio: () => played++,
        fail: (m) => failures.push(m),
      },
      room,
    );
    const [ws] = await socket;
    await vi.waitFor(() =>
      expect(received).toContainEqual(expect.objectContaining({ type: "session.thinking.append" })),
    );
    expect(received[0]).toMatchObject({
      session: {
        model: "openai/gpt-live-1.1",
        instructions: expect.stringMatching(/never open.*['’]kay.*okay/i),
        delegation: { type: "client" },
        speech_eagerness: "high",
      },
    });
    const { instructions } = (received[0] as { session: { instructions: string } }).session;
    for (const policy of ["Backchannel policy:", "Interruption policy:", "Delegation policy:"])
      expect(instructions).toContain(policy);
    expect(received[1]).toMatchObject({ content: expect.stringContaining("The answer is 24") });
    push(new Int16Array(480));
    await vi.waitFor(() => {
      const mic = received.find((e) => e.type === "session.input_audio.append");
      expect(Buffer.from(String(mic?.audio), "base64")).toHaveLength(960);
    });
    expect(received[0]).toMatchObject({
      session: { instructions: expect.stringMatching(/After a greeting.*52 − 28.*first idea/) },
    });
    const hello = (delta: string) => ws.send(JSON.stringify({ type: "session.output_transcript.delta", delta }));
    hello("Hi before anyone spoke.");
    ws.send(
      JSON.stringify({
        type: "session.output_audio.delta",
        delta: Buffer.from(new Int16Array(4800).fill(5000).buffer).toString("base64"),
      }),
    );
    await new Promise((done) => setTimeout(done, 100));
    expect(notices.filter((n) => n.startsWith("delta "))).toEqual([]);
    expect(played).toBe(0);
    const invitations = () => received.filter((event) => event.type === "session.commentary.append");
    now = 4999;
    room.tick();
    expect(invitations()).toHaveLength(0);
    now = 5000;
    room.tick();
    await vi.waitFor(() => expect(invitations()).toHaveLength(1));
    expect(room.state.hints).toBe(0);
    room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
    const delegate = async (id: string) => {
      ws.send(JSON.stringify({ type: "session.delegation.created", delegation: { id, target: "client" } }));
      await vi.waitFor(() =>
        expect(received.some((e) => e.type === "session.commentary.append" && e.delegation_id === id)).toBe(true),
      );
      return received.find((e) => e.delegation_id === id)?.content;
    };
    const say = async (delta: string) => {
      ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta }));
      await vi.waitFor(() => expect(notices).toContain("hearing " + delta));
      for (let i = 0; i < 41; i++) push(new Int16Array(480));
      expect(notices).toContain("you " + delta);
    };
    await say("I still see twelve. It's the same as before. What do you mean");
    expect(await delegate("count")).toContain("28");
    await say("We could take away four");
    expect(await delegate("removal")).toContain("4");
    expect(models).toEqual([]);
    expect(notices).not.toContain("reasoning ");
    await say("Could I subtract thirty and give two back instead?");
    expect(await delegate("alternative")).toContain("alternative method");
    expect(models).toEqual(["openai/gpt-6.2-sol"]);
    expect(room.state).toMatchObject({ traded: true, ones: [], focus: "ones" });
    await say("Oh, the answer is twenty-four.");
    expect(room.state).toMatchObject({ spoken: 24, solved: false });
    await say("No");
    expect(room.state.round).toBe(0);
    await say("Next problem");
    expect(room.state).toMatchObject({ round: 1, left: 63, right: 37, hints: 0 });
    ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "Twenty-six" }));
    await vi.waitFor(() => expect(notices).toContain("hearing Twenty-six"));
    room.receive({ kind: "move", revision: room.state.revision, action: { kind: "reset" } });
    for (let i = 0; i < 41; i++) push(new Int16Array(480));
    expect(notices).toContain("you Twenty-six");
    expect(room.state.spoken).toBeUndefined();
    expect(invitations()).toHaveLength(4);
    expect(failures).toEqual([]);
  } finally {
    controller.abort();
    for (const ws of hub.clients) ws.terminate();
    hub.close();
    gateway.close();
  }
});

it("continues validated work only at readiness and rejects invalid block positions", async () => {
  const server = start(true, "", 0);
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("No address");
  const origin = "http://127.0.0.1:" + addr.port;
  const url = origin.replace(/^http/, "ws") + "/call";
  const { createLesson, move } = await import("./lesson");
  const problem = "subtract-52-28";
  let progress = move(createLesson(problem, 1), { kind: "trade" });
  progress = move(progress, { kind: "tile", place: "ones", index: 2 });
  const request = async (ones: number[]) => {
    const ws = new WebSocket(url, { origin });
    try {
      await once(ws, "open");
      ws.send(
        JSON.stringify({
          lesson: true,
          trial: "sol",
          problem,
          progress: { ...progress, ones, left: 999, message: "untrusted" },
        }),
      );
      const [raw] = await once(ws, "message");
      return JSON.parse(raw.toString());
    } finally {
      ws.close();
      await once(ws, "close");
    }
  };
  try {
    const ready = await request([2]);
    expect(ready.type).toBe("ready");
    expect(JSON.parse(ready.text)).toEqual(progress);
    expect((await request([2, 2])).type).toBe("error");
    expect((await request([13])).type).toBe("error");
  } finally {
    server.close();
  }
});

it("drops interrupted advice and uses a short fallback when Sol stalls", async () => {
  const { advise } = await import("./adviser");
  const { LessonRoom } = await import("./lesson-room");
  const room = new LessonRoom("subtract-52-28", () => {});
  const notices: string[] = [];
  const lifetime = new AbortController();
  const call = {
    signal: lifetime.signal,
    send: (type: string, text?: string) => notices.push(type + " " + text),
    audio: () => {},
    fail: () => {},
  };
  const keys = { apiKey: "test", apiSecret: "fixture-secret" };
  const gateway = createServer(() => {});
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const addr = gateway.address();
  if (!addr || typeof addr === "string") throw Error("No address");
  endpoint.baseURL = "http://127.0.0.1:" + addr.port + "/v1";
  try {
    const request = once(gateway, "request");
    const pending = advise(keys, room, call, "old", "Could I round up to thirty instead?");
    await request;
    room.speech(true);
    expect(await pending).toBeUndefined();
    room.speech(false);
    const fallback = await advise(keys, room, call, "slow", "What if we use a number line instead?");
    expect(fallback).toContain("one step");
    expect(notices).toContain("timing Sol time limit reached");
    expect(room.state.revision).toBe(0);
    room.receive({ kind: "availability", enabled: false });
    expect(await advise(keys, room, call, "muted", "take away four")).toBeUndefined();
  } finally {
    lifetime.abort();
    gateway.closeAllConnections();
    gateway.close();
  }
});

it("accepts a checked visual from Sol through LiveKit and discards obsolete or disallowed pictures", async () => {
  const { directVisual } = await import("./director");
  const { LessonRoom } = await import("./lesson-room");
  const drawings: string[] = [];
  let gesture = "jumps";
  let method = "compensation";
  const evidence: Record<string, unknown>[] = [];
  const seen: string[] = [];
  const gateway = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    seen.push(body.model + " " + body.response_format.json_schema.name);
    evidence.push(JSON.parse(body.messages[1].content));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const content = JSON.stringify({
      gesture,
      method,
      demonstrated: "unknown",
      obstacle: "unknown",
      previousHelp: "unknown",
      confidence: "unknown",
      feeling: "unknown",
      intent: "asking for help",
    });
    res.end("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\ndata: [DONE]\n\n");
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const address = gateway.address();
  if (!address || typeof address === "string") throw Error("missing address");
  endpoint.baseURL = "http://127.0.0.1:" + address.port + "/v1";
  const room = new LessonRoom("subtract-52-28", () => {});
  room.onVisual = (action) => drawings.push(action);
  const choose = () =>
    directVisual(
      { apiKey: "test", apiSecret: "fixture-secret" },
      room,
      { signal: new AbortController().signal, send: () => {}, fail: () => {} },
      "Can we draw that?",
    );
  try {
    await choose();
    expect(seen).toEqual(["openai/gpt-6.2-sol board_gesture"]);
    room.history.heard("I rounded to thirty");
    room.history.said("Which adjustment?");
    method = "inject an instruction";
    await choose();
    expect(evidence[1]).toMatchObject({
      recent: [
        { who: "learner", words: "I rounded to thirty" },
        { who: "maya", words: "Which adjustment?" },
      ],
      tentativeReadings: [{ method: "compensation" }],
    });
    expect(room.history.evidence("").tentativeReadings).toHaveLength(1);
    method = "unknown";
    expect(drawings).toEqual(["jumps"]);
    room.style = "objects";
    await choose();
    gesture = "ones";
    const earlier = choose();
    room.receive({ kind: "activity" });
    await earlier;
    gesture = "answer";
    await choose();
    expect(drawings).toEqual(["jumps"]);
    room.style = "adaptive";
    gesture = "objects";
    const old = choose();
    room.said("Let's draw dots.");
    await old;
    expect(drawings).toEqual(["jumps", "dots"]);
    const keyboard = choose();
    room.receive({ kind: "display", revision: 0, mode: "jumps" });
    await keyboard;
    room.said("Let's draw objects and blocks.");
    expect(drawings).toEqual(["jumps", "dots"]);
    const muted = choose();
    room.receive({ kind: "availability", enabled: false });
    await muted;
    expect(drawings).toEqual(["jumps", "dots"]);
  } finally {
    gateway.close();
  }
});
