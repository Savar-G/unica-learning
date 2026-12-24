import { expect, it } from "vitest";
import { firstLookRequest, secondLookRequest } from "@/lib/scan-marking-request";

type Region = Parameters<typeof secondLookRequest>[1][number];
const region = (n: number) => ({ kind: "number", id: "a", answer: n, wholeOnly: true, item: `i${n}`, region: `r${n}`, box: { x: n, y: 0, width: 10, height: 10 }, reach: { x: n, y: 0, width: 20, height: 20 } }) as unknown as Region;
const image = new Uint8Array([1]);
const closeUps = (content: readonly { type: string }[]) => content.slice(2).map((c) => "text" in c ? c.text : "data" in c ? Array.from(c.data as Uint8Array) : null);

it("keeps each close-up beside its own caption, in page order, whichever is cut first", async () => {
  const zoom = async (_image: Uint8Array, reach: { x: number }) => { await new Promise((r) => setTimeout(r, 12 - reach.x * 3)); return new Uint8Array([reach.x]); };
  const read = await firstLookRequest(image, [region(1), region(2), region(3)], zoom);
  expect(closeUps(read!.content)).toEqual(["Close-up of item i1, region r1", [1], "Close-up of item i2, region r2", [2], "Close-up of item i3, region r3", [3]]);
});

it("leaves out only the close-up that fails or comes back empty", async () => {
  const zoom = async (_image: Uint8Array, reach: { x: number }) => { if (reach.x === 1) throw Error("synthetic"); return reach.x === 2 ? null : new Uint8Array([reach.x]); };
  const read = await secondLookRequest(image, [region(1), region(2), region(3)], zoom);
  expect(closeUps(read.content)).toEqual(["Zoomed reach for item i3, region r3:", [3]]);
});
