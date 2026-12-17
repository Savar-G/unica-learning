export type LeaveAction = "back" | "next" | { go: number | null } | { reopen: number };

export type Destination = { to: "question"; number: number } | { to: "newest" } | { to: "grid" } | { to: "stay" };

export interface QuestionPlace {
  reviewing: boolean;
  answered: readonly number[];
  viewing: number | null;
  newest: number;
  failed: number | null;
}

export interface QuestionButtons {
  main: "Next" | "Back to my answers";
}

export function questionButtons(place: Pick<QuestionPlace, "reviewing">): QuestionButtons {
  return { main: place.reviewing ? "Back to my answers" : "Next" };
}

export function leaveDestination(place: QuestionPlace, leave: LeaveAction): Destination {
  if (place.failed !== null) return { to: "question", number: place.failed };
  if (typeof leave === "object" && "reopen" in leave) return { to: "question", number: leave.reopen };
  const here = place.viewing ?? place.newest;
  const question = (n: number | undefined): Destination => (n === undefined ? { to: "stay" } : { to: "question", number: n });
  if (leave === "back") return question(place.answered.filter((n) => n < here).at(-1));
  if (leave === "next") {
    if (place.reviewing) return { to: "grid" };
    const following = place.answered.find((n) => n > here);
    return following === undefined ? { to: "newest" } : question(following);
  }
  if (leave.go !== null) return question(leave.go);
  if (place.reviewing) return { to: "grid" };
  return place.viewing === null ? { to: "stay" } : { to: "newest" };
}
