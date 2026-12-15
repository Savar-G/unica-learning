// The checked division lesson's words (#1155): code's own sentence for every step, from checked DivisionFacts, never an
// unexplained bring-down. checked-division.ts re-exports them.
import { TRANSFER_GOODBYE, TRANSFER_OFFER } from "./transfer";
import { groups, readDivisionTransferOperands, unit, type DivisionFacts, type DivisionInstruction } from "./checked-division";

export function divisionStartLine(facts: DivisionFacts): string {
  return `${facts.example ? "Use a separate example: " : ""}${facts.dividend} is ${groups({ tens: facts.tens, ones: facts.ones })}.`;
}

export function divisionShareLine(facts: DivisionFacts): string {
  const each = unit(facts.tensPerGroup, "ten", "tens");
  return facts.remainingTens === 0
    ? `${facts.tens} tens shared into ${facts.divisor} equal groups gives ${each} in each group, using ${facts.sharedTens} tens with 0 tens left.`
    : `${facts.tens} tens shared into ${facts.divisor} equal groups gives ${each} in each group, using ${facts.sharedTens} tens with 1 ten left over.`;
}

function writtenShareLine(facts: DivisionFacts): string {
  const each = unit(facts.tensPerGroup, "ten", "tens");
  return facts.remainingTens === 0
    ? `In the written division, ${facts.tensPerGroup} above the tens records ${each} per group, subtracting ${facts.sharedTens} tens leaves 0 tens, and ${unit(facts.ones, "one", "ones")} remain to share.`
    : `In the written division, ${facts.tensPerGroup} above the tens records ${each} per group, and subtracting ${facts.sharedTens} tens leaves 1 remaining ten.`;
}

function writtenExchangeLine(facts: DivisionFacts): string {
  return `In the written division, writing ${facts.ones} beside the 1 remaining ten records those ${facts.onesAfterExchange} ones.`;
}

/** Demonstration words when Maya shows sharing (and exchange if needed) without waiting for a button tap. */
export function divisionDemoWords(facts: DivisionFacts, show: boolean, shared: boolean): string[] {
  return [
    ...(show ? [divisionStartLine(facts)] : []),
    ...(shared ? [] : [divisionShareLine(facts)]),
    ...(facts.remainingTens > 0
      ? [
          "Trade 1 remaining ten for 10 ones.",
          `Now we have ${facts.sharedTens} tens and ${facts.onesAfterExchange} ones, which is still ${facts.dividend}.`,
        ]
      : []),
    `How many ones go in each of the ${facts.divisor} equal groups?`,
  ];
}

/** Prompt words when the child explicitly asks to try sharing or exchanging on the board. */
export function divisionPromptWords(facts: DivisionFacts, show: boolean, action: "share" | "exchange"): string[] {
  if (action === "exchange") {
    return [
      "There is 1 ten left over. Trade 1 ten for 10 ones to combine with the ones.",
      "Use the Exchange one ten button on the board.",
    ];
  }
  return [
    ...(show ? [divisionStartLine(facts)] : []),
    `Share the ${facts.tens} tens equally into ${facts.divisor} groups. Use the Share the tens button on the board.`,
  ];
}

/** Code-owned division lesson prompts. Every quantity comes from checked DivisionFacts; never uses an unexplained bring-down. */
export function divisionWords(facts: DivisionFacts, instruction: unknown, show: boolean, shared = false): string[] | null {
  if (!instruction || typeof instruction !== "object") return null;
  const { step, usePlaceValueTerms, fromShare, offerAction, transfer } = instruction as DivisionInstruction;
  const related = transfer === undefined ? null : readDivisionTransferOperands(transfer);
  if (transfer !== undefined && (!related || related[0] !== facts.dividend || related[1] !== facts.divisor || facts.example)) return null;

  switch (step) {
    case "div_check_place":
      return [usePlaceValueTerms ? `What is the tens digit in ${facts.dividend}?` : `How many tens are in ${facts.dividend}?`];
    case "div_check_share":
      return [usePlaceValueTerms
        ? `What is ${facts.tens} tens divided equally into ${facts.divisor} groups?`
        : `If we share ${facts.tens} tens equally into ${facts.divisor} groups, how many tens go in each group?`];
    case "div_check_exchange":
      return facts.remainingTens === 1
        ? [usePlaceValueTerms
            ? "1 ten remains unshared. What can you exchange it for to regroup into ones?"
            : "There is 1 ten left over. What can you trade that ten for to make more ones?"]
        : null;
    case "div_independent":
      return ["Try the whole division on your own."];
    case "div_place_gap":
    case "div_guide_share":
      return [
        ...(show || step === "div_place_gap" ? [divisionStartLine(facts)] : []),
        `Start by sharing the ${facts.tens} tens equally into ${facts.divisor} groups.`,
        "Use the Share the tens button to share the tens.",
      ];
    case "div_wrong_op":
      return [
        `Division shares ${facts.dividend} into ${facts.divisor} equal groups, rather than subtracting or multiplying.`,
        ...(show ? [divisionStartLine(facts)] : []),
        ...(offerAction === "share"
          ? [`Start by sharing the ${facts.tens} tens equally into ${facts.divisor} groups.`, "Use the Share the tens button to share the tens."]
          : offerAction === "exchange"
            ? ["Use the Exchange one ten button to trade the remaining ten."]
            : [`Share ${unit(facts.onesAfterExchange, "one", "ones")} into ${facts.divisor} equal groups. How many ones go in each group?`]),
      ];
    case "div_drop_remainder":
      if (facts.remainingTens !== 1) return null;
      return [
        `We cannot leave the remaining ten out. That 1 remaining ten equals 10 ones, so with ${unit(facts.ones, "one", "ones")} there are ${facts.onesAfterExchange} ones to share.`,
        ...(show ? [divisionStartLine(facts)] : []),
        ...(offerAction === "share"
          ? ["Use the Share the tens button to share the tens."]
          : offerAction === "exchange"
            ? ["Use the Exchange one ten button to trade the remaining ten."]
            : [`Share ${facts.onesAfterExchange} ones into ${facts.divisor} equal groups. How many ones go in each group?`]),
      ];
    case "div_ten_as_one":
      if (facts.remainingTens !== 1) return null;
      return [
        `The 1 left over is 1 ten, not 1 one. Trading 1 ten gives 10 ones, and 10 ones plus ${unit(facts.ones, "one", "ones")} makes ${facts.onesAfterExchange} ones.`,
        ...(show ? [divisionStartLine(facts)] : []),
        ...(offerAction === "share"
          ? ["Use the Share the tens button to share the tens."]
          : offerAction === "exchange"
            ? ["Use the Exchange one ten button to trade the remaining ten."]
            : [`Share ${facts.onesAfterExchange} ones into ${facts.divisor} equal groups. How many ones go in each group?`]),
      ];
    case "div_guide_exchange":
      if (facts.remainingTens !== 1) return null;
      return fromShare
        ? [
            divisionShareLine(facts),
            writtenShareLine(facts),
            "We can trade that 1 remaining ten for 10 ones to combine with the ones.",
            "Use the Exchange one ten button to make the trade.",
          ]
        : [
            ...(show ? [divisionStartLine(facts)] : []),
            ...(shared ? [] : [divisionShareLine(facts)]),
            "There is 1 ten left over. We can trade 1 ten for 10 ones and keep the same amount.",
            "Use the Exchange one ten button to make the trade.",
          ];
    case "div_connect_share":
      return [
        divisionShareLine(facts),
        writtenShareLine(facts),
        facts.example
          ? "Try the same equal sharing on your own question."
          : `Share ${unit(facts.onesAfterExchange, "one", "ones")} into ${facts.divisor} equal groups. How many ones go in each group?`,
      ];
    case "div_connect_exchange":
      if (facts.remainingTens !== 1) return null;
      return [
        "Trade 1 remaining ten for 10 ones.",
        `Now we have ${facts.sharedTens} tens and ${facts.onesAfterExchange} ones, which is still ${facts.dividend}.`,
        writtenExchangeLine(facts),
        facts.example
          ? "Try the same sharing and trade on your own question."
          : `Share ${facts.onesAfterExchange} ones into ${facts.divisor} equal groups. How many ones go in each group?`,
      ];
    case "div_ones":
      return [`Share ${unit(facts.onesAfterExchange, "one", "ones")} into ${facts.divisor} equal groups. How many ones go in each group?`];
    case "div_combine":
      return ["Put the tens and ones for each group together. What is the whole quotient?"];
    case "div_explain":
      return ["How did you get that? Tell me how many tens and how many ones go in each group."];
    case "div_correct":
      return ["You found the quotient."];
    case "offer":
      return ["You found the quotient.", TRANSFER_OFFER];
    case "decline":
      return [`Okay. ${TRANSFER_GOODBYE}`];
    case "transfer":
      return related ? [`Here is one more: ${related[0]} divided by ${related[1]}.`, "Try it on your own. What is the quotient?"] : null;
    case "transfer_retry":
      return related ? [`Try ${related[0]} divided by ${related[1]} again. What is the quotient?`] : null;
    case "transfer_correct":
      return related ? [`You found the quotient. ${TRANSFER_GOODBYE}`] : null;
    default:
      return null;
  }
}
