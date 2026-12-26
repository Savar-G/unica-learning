import type { BoardReceiver, BoardResponse, BoardTransport } from "@/lib/board-protocol";
export const BOARD_RPC = "maya.board";
export interface RpcPeer {
  performRpc(args: { destinationIdentity: string; method: string; payload: string; responseTimeout: number }): Promise<string>;
}
const PART_CHARS = 1000;
const MAX_PARTS = 4096;
const MAX_PAYLOAD_CHARS = 8000;
const MAX_WHOLE_BYTES = 12_000;
// External (LiveKit RPC): the code a caller gets when the other side's handler throws.
const HANDLER_THREW = 1500;

export function boardRpcTransport(peer: RpcPeer, destinationIdentity: string, newId: () => string): BoardTransport {
  let whole = true;
  const inOne = async (text: string): Promise<string | null> => {
    const payload = JSON.stringify({ id: newId(), index: 0, count: 1, data: text, commit: true });
    if (!whole || payload.length > MAX_PAYLOAD_CHARS || new TextEncoder().encode(payload).length > MAX_WHOLE_BYTES) return null;
    try {
      return await peer.performRpc({ destinationIdentity, method: BOARD_RPC, responseTimeout: 5000, payload });
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== HANDLER_THREW) throw error;
      return null;
    }
  };
  return { async call(request) {
    const text = JSON.stringify(request);
    const quick = await inOne(text);
    if (quick !== null) return JSON.parse(quick) as BoardResponse;
    const id = newId();
    const count = Math.ceil(text.length / PART_CHARS);
    if (count > MAX_PARTS) throw new Error("The board request is too large.");
    for (let index = 0; index < count; index++) {
      await peer.performRpc({ destinationIdentity, method: BOARD_RPC, responseTimeout: 5000,
        payload: JSON.stringify({ id, index, count, data: text.slice(index * PART_CHARS, (index + 1) * PART_CHARS) }) });
    }
    const answer = await peer.performRpc({ destinationIdentity, method: BOARD_RPC, responseTimeout: 5000, payload: JSON.stringify({ id, commit: true }) });
    if (text.length <= PART_CHARS) whole = false;
    return JSON.parse(answer) as BoardResponse;
  } };
}

export function boardRpcHandler(receiver: BoardReceiver, options: { allowed(identity: string): boolean; changed(restored: boolean): void }) {
  const transfers = new Map<string, { caller: string; count: number; parts: string[] }>();
  const answer = (text: string): string => {
    const response = receiver.handle(JSON.parse(text));
    options.changed(response.ok && response.type === "reset");
    return JSON.stringify(response);
  };
  return (caller: string, payload: string): string => {
    if (!options.allowed(caller)) throw new Error("This worker does not own the board.");
    const p = JSON.parse(payload);
    if (typeof p.id !== "string" || !p.id || p.id.length > 100 || payload.length > MAX_PAYLOAD_CHARS) throw new Error("Invalid board RPC.");
    if (p.commit === true && p.index === 0 && p.count === 1 && typeof p.data === "string") return answer(p.data);
    let transfer = transfers.get(p.id);
    if (p.commit === true) {
      if (!transfer || transfer.caller !== caller || transfer.parts.length !== transfer.count) throw new Error("Incomplete board request.");
      return answer(transfer.parts.join(""));
    }
    if (!Number.isSafeInteger(p.index) || !Number.isSafeInteger(p.count) || p.index < 0 || p.count < 1 || p.count > MAX_PARTS || p.index >= p.count || typeof p.data !== "string" || p.data.length > PART_CHARS) throw new Error("Invalid board part.");
    if (p.index === 0) {
      if (!transfers.has(p.id) && transfers.size >= 4) transfers.delete(transfers.keys().next().value!);
      transfer = { caller, count: p.count, parts: [] };
      transfers.set(p.id, transfer);
    }
    if (!transfer || transfer.caller !== caller || transfer.count !== p.count || p.index !== transfer.parts.length) throw new Error("Unordered board part.");
    transfer.parts.push(p.data);
    return "ok";
  };
}
