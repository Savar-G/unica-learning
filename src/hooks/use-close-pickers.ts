// The desk's pickers (src/components/desk.tsx) close when a call takes the desk over.
import { useEffect, type RefObject } from "react";

/** When `engaged` turns true, closes the question picker and the book picker if they are open. */
export function useClosePickers(engaged: boolean, picker: RefObject<HTMLDialogElement | null>, books: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    if (!engaged) return;
    if (picker.current?.open) picker.current.close();
    if (books.current?.open) books.current.close();
  }, [engaged, picker, books]);
}
