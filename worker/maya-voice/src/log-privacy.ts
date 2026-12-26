// External (LiveKit Agents 1.9.5): the kit logs spoken words under "lk.pii." keys, even with recording off. Every logger it makes inherits the root logger's write step.
import { log } from "@livekit/agents";

const PRIVATE = "lk.pii.";
const cleaned = new WeakSet<object>();

type Write = (this: unknown, fields: unknown, ...rest: unknown[]) => unknown;

export function keepWordsOutOfLogs(logger: object = log()): void {
  if (cleaned.has(logger)) return;
  let owner: object | null = logger;
  let key: symbol | undefined;
  while (owner && !key) {
    key = Object.getOwnPropertySymbols(owner).find((s) => s.description === "pino.write");
    owner = Object.getPrototypeOf(owner);
  }
  if (!key) throw new Error("the voice kit's logger changed, so spoken words could reach the logs");
  const target = logger as Record<symbol, Write>;
  const write = target[key];
  target[key] = function (fields, ...rest) {
    const kept = fields && typeof fields === "object" && !(fields instanceof Error) ? Object.fromEntries(Object.entries(fields).filter(([name]) => !name.startsWith(PRIVATE))) : fields;
    return write.call(this, kept, ...rest);
  };
  cleaned.add(logger);
}
