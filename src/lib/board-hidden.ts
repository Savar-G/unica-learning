export const BOARD_KEY = "unica.test.boardHidden";

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readBoardHidden(store: () => Store): boolean {
  try {
    return store().getItem(BOARD_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeBoardHidden(store: () => Store, hidden: boolean): void {
  try {
    store().setItem(BOARD_KEY, hidden ? "1" : "0");
  } catch {}
}

export function boardStartsOpen(hasWork: boolean, hidden: boolean): boolean {
  return hasWork || !hidden;
}
