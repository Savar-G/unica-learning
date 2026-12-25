import { gunzipSync, gzipSync } from "node:zlib";
import { sha256 } from "@/lib/workbook-v2/hash";
import type { LadderRead } from "./ladder-reader";

export const LOOKUP_MS = 150;

interface SavedLadder { hash: string; body: string }

const hashFor = (id: string, text: string): string => sha256(`${id}\n${text}`);

function saved(id: string, read: LadderRead): SavedLadder {
  if (!read.ok) throw new Error("A refused ladder is never saved.");
  const text = JSON.stringify(read);
  return { hash: hashFor(id, text), body: gzipSync(text).toString("base64") };
}

function opened(id: string, { hash, body }: SavedLadder): LadderRead {
  const text = gunzipSync(Buffer.from(body, "base64")).toString("utf8");
  if (hashFor(id, text) !== hash) throw new Error("The saved ladder does not match its hash.");
  return JSON.parse(text) as LadderRead;
}

export async function readSavedLadder(pins: string, build: () => Promise<LadderRead>): Promise<LadderRead> {
  const deployment = process.env.VERCEL_DEPLOYMENT_ID;
  if (!deployment) return build();
  const id = `${deployment}\n${pins}`;
  let building: Promise<LadderRead> | undefined;
  const make = () => (building ??= build());
  const look = async (): Promise<LadderRead> => {
    const { unstable_cache } = await import("next/cache");
    let missed = false;
    const fill = async () => {
      missed = true;
      return saved(id, await make());
    };
    // External (Next.js unstable_cache): the key holds the function's source text, which minifies differently in the route and page bundles; a bound function has the same text in both.
    const found = await unstable_cache(fill.bind(null), ["placement-ladder", sha256(id)])();
    return missed ? make() : opened(id, found);
  };
  const lookup = look().catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, LOOKUP_MS, null); });
  const found = await Promise.race([lookup, late]);
  clearTimeout(timer);
  if (found) return found;
  const made = make();
  return Promise.race([made, lookup.then((read) => read ?? made)]);
}
