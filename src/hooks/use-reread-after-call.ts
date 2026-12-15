// The desk's chat (src/components/desk.tsx) is read again after a voice call (#1200).
import { useEffect, useRef } from "react";

/** After a call the chat may have moved into it (ended on the server): read it again so the desk shows that. */
export function useRereadAfterCall(engaged: boolean, readChat: () => unknown) {
  const wasCalling = useRef(false);
  useEffect(() => {
    if (engaged) wasCalling.current = true;
    else if (wasCalling.current) { wasCalling.current = false; void readChat(); }
  }, [engaged, readChat]);
}
