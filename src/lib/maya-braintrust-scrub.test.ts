import { describe, expect, it } from "vitest";
import { capEvent, cutBytes, scrubTraceText, scrubTraceValue } from "@/lib/maya-braintrust-scrub";

describe("Braintrust trace scrubbing", () => {
  it("removes secrets: configured values, API keys, bearer values, signed addresses and QR tokens", () => {
    const text = scrubTraceText(
      "key my-configured-secret-value, sk-or-v1-abcdefghijklmnop, Bearer abc.def, https://store.example.com/a.wav?X-Amz-Signature=abc123&Expires=1 and api_key=zzz",
      { secrets: ["my-configured-secret-value"] },
    );
    expect(text).not.toMatch(/my-configured|sk-or-v1|abc\.def|X-Amz|abc123|zzz/);
    expect(text).toContain("https://store.example.com/a.wav");
  });

  it("removes a parent's email, phone number and street address, and keeps a child's numbers", () => {
    const text = scrubTraceText("Mail jo.parent@example.com or call +44 7700 900123 or 07700 900123 at 12 Oak Tree Road, AB1 2CD. 5 cars in the park, 345 - 120 = 225.");
    expect(text).not.toMatch(/jo\.parent|7700|Oak Tree|AB1 2CD/);
    expect(text).toContain("[email]");
    expect(text).toContain("[phone]");
    expect(text).toContain("[address]");
    expect(text).toContain("5 cars in the park, 345 - 120 = 225.");
  });

  it("removes the ten-digit phone forms and a lowercase street address", () => {
    for (const phone of ["(555) 123-4567", "555 123 4567", "555-123-4567", "5551234567"]) expect(scrubTraceText(`call ${phone} today`)).toBe("call [phone] today");
    expect(scrubTraceText("we live at 12 oak tree road now")).toBe("we live at [address] now");
    expect(scrubTraceText("12 Elm Way")).toBe("[address]");
  });

  it("keeps word problems and a child's numbers", () => {
    for (const text of ["5 cars in the park", "12 cars on the road", "7 birds sat close by", "3 kids went the long way", "345 + 120 = 465", "12345 is the answer"]) expect(scrubTraceText(text)).toBe(text);
  });

  it("drops a number or a flag under a private key", () => {
    expect(scrubTraceValue({ phone: 5551234567, api_key: 123, has_audio: true, email: null, tokens: 9, contacts: { phone: 1 } }))
      .toEqual({ phone: "[hidden]", api_key: "[secret]", has_audio: "[binary]", email: null, tokens: 9, contacts: { phone: "[hidden]" } });
  });

  it("writes the child's name as {name}, keeps {name} tokens and our own ids", () => {
    const id = "6f1c2b9a-3d4e-4f50-8a1b-2c3d4e5f6a7b";
    expect(scrubTraceText(`Zoë said 7. {name} is right. child ${id}`, { childName: "Zoe" })).toBe(`{name} said 7. {name} is right. child ${id}`);
  });

  it("drops raw audio and base64 blobs", () => {
    const blob = "A".repeat(300);
    expect(scrubTraceText(`audio data:audio/wav;base64,${blob} and ${blob}`)).toBe("audio [binary] and [binary]");
    expect(scrubTraceValue({ audio: "short", pcm: new Uint8Array(4), note: "ok" })).toEqual({ audio: "[binary]", pcm: "[binary]", note: "ok" });
  });

  it("empties private keys, keeps numbers and token counts", () => {
    expect(scrubTraceValue({ apiKey: "x", authorization: "y", email: "e", phone: "p", qr_token: "q", prompt_tokens: 12, parent_id: "pid", childId: "cid" }))
      .toEqual({ apiKey: "[secret]", authorization: "[secret]", email: "[hidden]", phone: "[hidden]", qr_token: "[secret]", prompt_tokens: 12, parent_id: "[hidden]", childId: "[hidden]" });
  });

  it("cuts each string by bytes on a whole character, and caps depth and width", () => {
    const cut = cutBytes("é".repeat(100), 21);
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(21);
    expect(cut.endsWith("[cut]")).toBe(true);
    expect(scrubTraceValue("ab ".repeat(20), { maxFieldBytes: 10 })).toBe("ab ab[cut]");
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    expect(JSON.stringify(scrubTraceValue(deep))).toContain("[deep]");
    const wide = scrubTraceValue(Array.from({ length: 60 }, (_, i) => i)) as unknown[];
    expect(wide).toHaveLength(51);
  });

  it("caps an event's total size by emptying the content, keeping ids and metrics", () => {
    const event = { id: "s", input: "x".repeat(5_000), output: "y".repeat(5_000), metadata: { a: 1 }, metrics: { start: 1 } };
    const capped = capEvent(event, 6_000);
    expect(capped).toMatchObject({ id: "s", input: "[dropped: too large]", metadata: { a: 1 }, metrics: { start: 1 } });
    expect(capped.output).toBe("y".repeat(5_000));
    expect(event.input).toHaveLength(5_000);
  });
});
