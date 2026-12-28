import type { Batch } from "@/lib/board";
import type { BoardSpeech, SpeechScope } from "@/lib/board-speech";
import { fitsMessage, newLines, type NewLines, type SpokenLine } from "@/lib/maya-voice-lines";
import { monitorProduct } from "@/lib/product-monitoring";

export class Captions {
  private told: readonly SpokenLine[] = [];
  constructor(private readonly send: (update: { more?: NewLines }) => void) {}

  restart() { this.told = []; }

  tell(lines: readonly SpokenLine[]) {
    const more = newLines(this.told, lines);
    if (!more) return;
    this.told = lines;
    this.send(fitsMessage(more) ? { more } : {});
  }
}

export interface DrawingsHost {
  readonly callId: string;
  readonly segment: number;
  readonly board?: BoardSpeech;
  over(): boolean;
  refused(batchIds: string[]): void;
}

export class Drawings {
  private queue: Promise<void> = Promise.resolve();
  private readonly held: { batches: readonly Batch[]; again: boolean }[] = [];
  private unsure: string[] = [];
  private here = false;
  private on = false;
  private count = 0;
  private releasing = false;
  private scope: SpeechScope | null = null;
  private cut: () => void = () => {};
  constructor(private readonly host: DrawingsHost) {}

  connect(): Promise<boolean> {
    const { board } = this.host;
    if (!board) return Promise.resolve(true);
    this.here = true;
    const connected = this.reach(board);
    const left = new Promise<false>((resolve) => { this.cut = () => resolve(false); });
    this.queue = this.queue.then(async () => { this.on = await Promise.race([connected, left]); });
    this.show([]);
    return connected;
  }

  off() {
    this.here = this.on = false;
    this.cut();
  }

  show(batches: readonly Batch[]) {
    const { board } = this.host;
    if (!board) return;
    this.queue = this.queue.then(async () => {
      if (batches.length) this.held.push({ batches, again: false });
      if (!(this.held.length || this.unsure.length) || !this.here || this.host.over()) return;
      const on = this.on || await this.reach(board);
      if (!this.here) return;
      this.on = on;
      if (on && this.unsure.length) this.host.refused(this.unsure.splice(0));
      while (this.on && this.held.length && !this.host.over()) {
        const next = this.held.shift()!;
        board.redraws(next.batches.map((b) => b.transactionId));
        await this.draw(board, next.batches).catch(() => {
          this.on = false;
          if (!next.again) this.held.unshift({ ...next, again: true });
          else {
            board.redraws([]);
            const ids = next.batches.map((b) => b.transactionId);
            if (this.releasing) {
              this.unsure = ids;
              this.show([]);
            } else this.host.refused(ids);
          }
          monitorProduct("maya.recovery_failed", { callId: this.host.callId, mode: "voice", step: "stream" });
        });
      }
    });
  }

  async settled(childHere: boolean) {
    this.cut();
    await this.queue;
    if (childHere) await this.host.board?.settled().catch(() => {});
  }

  private reach(board: BoardSpeech): Promise<boolean> {
    const last = this.scope;
    this.scope = null;
    return (last ? board.reconnect(last) : board.connect()).then(() => true, () => false);
  }

  private async draw(board: BoardSpeech, batches: readonly Batch[]) {
    this.releasing = false;
    const id = `live-${this.host.segment}-${++this.count}`;
    const staging = board.stage(id, batches.map((batch) => ({ batch, word: 1 })));
    const scope = this.scope = board.capture(id);
    const { refused } = await staging;
    if (refused.length) this.host.refused(refused.map((x) => x.batchId));
    if (!scope || !board.owns(scope)) throw new Error("the board was connected again before this was drawn");
    this.releasing = true;
    await board.show(scope);
  }
}
