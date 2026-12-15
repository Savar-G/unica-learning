// The checked multiplication lesson's proposal (#1154): the record a planned turn sends through the session, the check that a
// proposal matches code's plan, a trace's check of a saved proposal and output, and the board commands of each batch.
import type { Command } from "@/lib/board";
import { isValidMultiplyContext, multiplyCommands, multiplyFacts, multiplyTransferBoard, multiplyWords, type MultiplyAction, type MultiplyProposal, type MultiplyTurn, type VisualSupport } from "./checked-multiply";
import { readExchangeTarget } from "./checked-exchange";
import type { TransferOperands } from "./transfer";

export function multiplyProposalOf(plan: MultiplyTurn, afterFailure?: boolean): MultiplyProposal {
  const show = plan.actions.some((a) => a.kind === "show" || a.kind === "replace" || a.kind === "question");
  return {
    checkedMultiply: 1,
    groups: plan.facts.groups,
    size: plan.facts.size,
    builtGroups: plan.facts.builtGroups,
    example: plan.facts.example,
    visualSupport: plan.facts.visualSupport,
    context: plan.facts.context,
    show,
    boardCount: plan.actions.length,
    ...(plan.prompt ? { prompt: true } : {}),
    ...(plan.childAction ? { childAction: plan.childAction } : {}),
    ...(afterFailure ? { afterFailure: true } : {}),
    instruction: plan.instruction,
  };
}

export function matchesMultiplyProposal(raw: Record<string, unknown>, plan: MultiplyTurn): boolean {
  const expected = multiplyProposalOf(plan, raw.afterFailure === true);
  return raw.noDraw !== "all" &&
    raw.groups === expected.groups &&
    raw.size === expected.size &&
    raw.builtGroups === expected.builtGroups &&
    raw.example === expected.example &&
    raw.visualSupport === expected.visualSupport &&
    raw.show === expected.show &&
    raw.boardCount === expected.boardCount &&
    (raw.prompt === true) === !!plan.prompt &&
    JSON.stringify(raw.context) === JSON.stringify(expected.context) &&
    JSON.stringify(raw.instruction) === JSON.stringify(expected.instruction);
}

/** Validates a trace's checkedMultiply proposal and output from the proposal alone. */
export function checkedMultiplyOutput(proposal: unknown, output: unknown): boolean {
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) return false;
  const p = proposal as Record<string, unknown>;
  if (p.checkedMultiply !== 1 || typeof p.groups !== "number" || typeof p.size !== "number" ||
    typeof p.builtGroups !== "number" || typeof p.example !== "boolean" || typeof p.show !== "boolean" ||
    typeof p.boardCount !== "number" || !isValidMultiplyContext(p.context) || !output || typeof output !== "object") {
    return false;
  }
  const facts = multiplyFacts(p.groups, p.size, p.builtGroups, p.example, p.visualSupport as VisualSupport, p.context);
  if (!facts) return false;
  const out = output as Record<string, unknown>;
  if (!Array.isArray(out.say) || out.say.length !== 1 || !Array.isArray(out.board)) return false;
  const step = p.instruction && typeof p.instruction === "object" ? (p.instruction as Record<string, unknown>).step : undefined;
  const closes = step === "decline" || step === "transfer_correct";
  if (out.act !== (closes ? "close" : "guide")) return false;
  if (closes && p.boardCount !== 0) return false;
  if (p.childAction !== undefined && !readExchangeTarget(p.childAction)) return false;
  const words = multiplyWords(facts, p.instruction, p.show);
  return !!words && out.say[0] === words.join(" ") && out.board.length === p.boardCount;
}

export function multiplyBatchCommands(action: MultiplyAction, plan: MultiplyTurn, transferOperands?: TransferOperands): Command[] {
  if (action.kind === "question") return multiplyTransferBoard(transferOperands!);
  return multiplyCommands(action.kind, plan.facts);
}
