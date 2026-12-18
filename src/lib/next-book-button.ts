export type NextBookButtonState = "hidden" | "not-ready" | "ready" | "unavailable";

export async function nextBookButtonState(input: { ready: boolean; book1Id: string | null; delivered(bookId: string): Promise<boolean> }): Promise<NextBookButtonState> {
  if (!input.book1Id) return "hidden";
  if (!input.ready) return "not-ready";
  try {
    return await input.delivered(input.book1Id) ? "ready" : "hidden";
  } catch {
    return "unavailable";
  }
}
