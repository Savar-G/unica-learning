import type { OperationPackage } from "@/lib/question-package";
import type { SessionClaim } from "./claim";
import { digitAt, placeIndex } from "@/lib/question-package-place-value";

export function placeClaim(pkg: OperationPackage): SessionClaim | null {
  const op = pkg.operation;
  if (op.kind !== "place-value" || op.ask !== "compare") return null;
  const region = pkg.item?.regions.find((r) => r.kind === "choice");
  if (region?.kind !== "choice" || region.choices.length !== 2 || region.choices[0] !== "true" || region.choices[1] !== "false" || pkg.answer.value.type !== "choice") return null;
  const a = digitAt(op.operands[0], placeIndex(op.place));
  const b = digitAt(op.operands[0], placeIndex(op.second));
  const holds = a > b;
  const word = pkg.answer.value.value;
  if (word !== (holds ? "true" : "false")) return null;
  return { choices: ["true", "false"], relation: "greater", value: a, shown: b, holds, word, other: holds ? "false" : "true" };
}
