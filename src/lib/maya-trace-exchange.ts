// A saved trace's check of a checked exchange turn (#1144, #1155): the output is code's own words and board batch count
// for the proposal, read from the proposal alone. maya-trace.ts reads every controller and fallback turn with it.
import { checkDivisionOutput } from "@/lib/maya/checked-division";
import { exchangeChildWords, exchangeFacts, exchangePromptWords, exchangeWords, readExchangeTarget, regroupingWords } from "@/lib/maya/checked-exchange";

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function checkedExchangeOutput(proposal: unknown, output: unknown): boolean {
  if (!isObject(proposal) || proposal.checkedExchange !== 1 || typeof proposal.value !== "number" ||
    typeof proposal.example !== "boolean" || typeof proposal.show !== "boolean" || !isObject(output)) return false;
  if (proposal.divisor !== undefined) return checkDivisionOutput(proposal, output, readExchangeTarget);
  const facts = exchangeFacts(proposal.value, proposal.example);
  if (!facts || !Array.isArray(output.say) || output.say.length !== 1 || !Array.isArray(output.board)) return false;
  // #1144: a declined offer and a finished related question close the call; the related question's start shows it.
  const step = isObject(proposal.instruction) ? proposal.instruction.step : undefined;
  if (output.act !== (step === "decline" || step === "transfer_correct" ? "close" : "guide")) return false;
  if (proposal.instruction !== undefined) {
    const words = regroupingWords(facts, proposal.instruction, proposal.show);
    return !!words && output.say[0] === words.join(" ") &&
      output.board.length === Number(proposal.show || readExchangeTarget(proposal.childAction) !== null);
  }
  if (proposal.prompt === true) return output.say[0] === exchangePromptWords(facts, proposal.show).join(" ") && output.board.length === Number(proposal.show);
  if (readExchangeTarget(proposal.childAction)) return !proposal.show && output.say[0] === exchangeChildWords(facts).join(" ") && output.board.length === 1;
  return output.say[0] === exchangeWords(facts, proposal.show).join(" ") && output.board.length === (proposal.show ? 2 : 1);
}
