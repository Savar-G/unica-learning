// The checked multiplication lesson's words (#1154): code's own sentence for every step, so no model words reach the child.
import { readMultiplyTransferOperands, repeatedSum, unitDisplay, type MultiplyFacts, type MultiplyInstruction } from "./checked-multiply";
import { TRANSFER_GOODBYE, TRANSFER_OFFER } from "./transfer";

/** Code-owned prompts for every checked multiplication step. */
export function multiplyWords(facts: MultiplyFacts, instruction: unknown, show: boolean): string[] | null {
  if (!instruction || typeof instruction !== "object") return null;
  const { step, transfer } = instruction as MultiplyInstruction;
  const related = transfer === undefined ? null : readMultiplyTransferOperands(transfer);
  if (transfer !== undefined && (!related || related[0] !== facts.groups || related[1] !== facts.size || facts.example)) return null;

  const { groups, size, builtGroups, context } = facts;
  const gNoun = context.groupNoun;
  const gSing = context.groupSingular;
  const gWord = (n: number) => (n === 1 ? gSing : gNoun);
  const items = context.itemNoun;
  const unitName = unitDisplay(context.unit);
  const thingInGroup = items ? `${size} ${items}` : `${size}`;
  const totalAsk = items
    ? `How many ${items} are there in all?`
    : unitName
      ? `What is the product in ${unitName}?`
      : "What is the product?";
  const canAddGroup = builtGroups < groups;
  const nextActionLines = canAddGroup
    ? [
        ...(show ? [`Start with ${builtGroups} ${gWord(builtGroups)} of ${size}.`] : []),
        `Use the Add 1 group of ${size} button on the board, or draw all ${groups} ${gNoun} of ${size} on your paper.`,
      ]
    : [`Count all ${groups} rows of ${size} on the board.`, totalAsk];

  switch (step) {
    case "check_groups":
      if (context.contextual && items) {
        return [`How many ${gNoun} are there, and how many ${items} are in each ${gSing}?`];
      }
      return [`In ${groups} times ${size}, how many equal ${gNoun} are there, and how many are in each ${gSing}?`];

    case "check_meaning":
      return [`How can you find the total for ${groups} ${gNoun} of ${thingInGroup}?`];

    case "independent":
      return [
        context.contextual && items
          ? `Try finding the total ${items} for ${groups} ${gNoun} of ${size} on your own.`
          : `Try ${groups} times ${size} on your own.`,
        totalAsk,
      ];

    case "worked_example": {
      if (!facts.example) return null;
      const sum = repeatedSum(groups, size);
      return [
        ...(show ? [`Use a separate example: ${groups} groups of ${size}. Start with 1 row of ${size}.`] : []),
        `Build ${groups} equal rows of ${size}: ${sum} = ${facts.product}, so ${groups} times ${size} is ${facts.product}.`,
        "Now look at your question: how many equal groups are there, and how many are in each group?",
      ];
    }

    case "additive_error":
      return [
        `Adding puts ${groups} and ${size} together once, not in equal ${gNoun}. Multiplication counts ${groups} ${gNoun} of ${thingInGroup}.`,
        ...nextActionLines,
      ];

    case "swapped_factors":
      return [
        `Careful: that swaps the number of ${gNoun} and the size of each ${gSing}. There are ${groups} ${gNoun} with ${thingInGroup} in each ${gSing}, not ${size} ${gNoun} of ${groups}.`,
        ...nextActionLines,
      ];

    case "off_by_one":
      return [
        `Check how many equal ${gNoun} of ${size} you counted. We need ${groups} ${gNoun} of ${size}.`,
        ...nextActionLines,
      ];

    case "guide_groups":
      return [
        canAddGroup
          ? `Let's build ${groups} equal ${gNoun} of ${thingInGroup} on the board.`
          : `We already have ${groups} equal ${gNoun} of ${thingInGroup} on the board.`,
        ...nextActionLines,
      ];

    case "group_added": {
      if (builtGroups <= 0 || builtGroups >= groups) return null;
      const countLine = builtGroups === 1
        ? `Now we have 1 ${gSing} of ${size}.`
        : `Now we have ${builtGroups} ${gNoun} of ${size}: ${repeatedSum(builtGroups, size)} = ${builtGroups * size}.`;
      return [countLine, `Add 1 more group of ${size} to reach ${groups} ${gNoun}.`];
    }

    case "paper_groups":
      return [
        `You drew ${groups} ${gNoun} of ${thingInGroup}.`,
        `That matches ${repeatedSum(groups, size)} and ${groups} times ${size}.`,
        totalAsk,
      ];

    case "connect_notation": {
      const sum = repeatedSum(groups, size);
      return [
        `Now we have ${groups} ${gNoun} of ${thingInGroup}, shown as ${groups} rows of ${size}.`,
        `That matches ${sum} and ${groups} times ${size}.`,
        totalAsk,
      ];
    }

    case "skip_count": {
      const prev = groups - 1;
      return [
        `${prev} ${gWord(prev)} of ${size} makes ${prev * size}.`,
        `Add 1 more ${gSing} of ${size}.`,
        totalAsk,
      ];
    }

    case "wrong_unit": {
      const want = unitName ?? items ?? "the items the question asks for";
      return [`Check the unit. The question asks for ${want}. What is your answer with the right unit?`];
    }

    case "correct":
      return ["You found the product."];

    case "offer":
      return ["You found the product.", TRANSFER_OFFER];

    case "decline":
      return [`Okay. ${TRANSFER_GOODBYE}`];

    case "transfer":
      return related ? [`Here is one more: ${related[0]} times ${related[1]}.`, "Try it on your own. What is the product?"] : null;

    case "transfer_retry":
      return related ? [`Try ${related[0]} times ${related[1]} again. What is the product?`] : null;

    case "transfer_hint":
      return related ? [`Think of ${related[0]} equal groups of ${related[1]}. Add ${related[1]} ${related[0]} times. What is the product?`] : null;

    case "transfer_show": {
      if (!related) return null;
      const prev = related[0] - 1;
      return [`Picture ${related[0]} rows of ${related[1]}: ${prev} rows make ${prev * related[1]}. Add 1 more row of ${related[1]}. What is the product?`];
    }

    case "transfer_correct":
      return related ? [`You found the product. ${TRANSFER_GOODBYE}`] : null;

    default:
      return null;
  }
}
