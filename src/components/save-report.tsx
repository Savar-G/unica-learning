"use client";

// The page the report email's save link opens (/start/save#t=<token>, UNI-345). The token is in the fragment, which no
// request carries, so the page reads it here and posts it in a JSON body: first to show what the link will save (that
// changes nothing, so a mail scanner that opens the link cannot use it), then when the parent presses the button, which
// saves the report to the account of the link's email and signs this device in. A refused press shows its reason in
// place, and each state offers one next step that works (save-page.ts linkPageCopy). Without JavaScript the page can
// read no token, so it says so. Every request has a time limit and is never sent again by itself.
import Link from "next/link";
import { useRef, useState } from "react";
import { mayActAsParent } from "@/components/desk-guard";
import { browserClient } from "@/lib/supabase-browser";
import {
  linkPageCopy, parentNameOf, pressSaveLink, readSaveLink, saveLinkTokenOf, PARENT_NAME_MIN, type ClaimLinkPage, type LinkPageAction,
  type LinkPageError,
} from "@/lib/assessment-v2-attempt/save-page";

export const SAVE_READ_FAILED = "We could not open the link right now. Check your connection, then try again.";

type State =
  | { step: "reading" }
  | { step: "read_failed" }
  | { step: "page"; page: ClaimLinkPage; error: LinkPageError | null };

export function SaveReport() {
  const [state, setState] = useState<State>({ step: "reading" });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const linkToken = useRef<string | null | undefined>(undefined);

  /** Reads what the link will save; `error` is the refusal of the press that led here, if any. */
  const read = async (error: LinkPageError | null) => {
    const token = linkToken.current;
    if (!token) return setState({ step: "page", page: { kind: "unknown" }, error: null });
    const answer = await readSaveLink(token);
    setState(answer ? { step: "page", page: answer.page, error } : { step: "read_failed" });
  };
  const onRoot = (node: HTMLDivElement | null) => {
    if (!node || linkToken.current !== undefined) return;
    const { hash, pathname, search } = window.location;
    linkToken.current = saveLinkTokenOf(hash);
    if (hash) window.history.replaceState(window.history.state, "", pathname + search);
    void read(null);
  };

  const press = async (page: Extract<ClaimLinkPage, { kind: "open" }>) => {
    const token = linkToken.current;
    if (busy || !token) return;
    // The name rule of the database (characters as Postgres counts them), before any request.
    if (page.needsName && !parentNameOf(name)) return setState({ step: "page", page, error: "name_required" });
    setBusy(true);
    const answer = await pressSaveLink(token, page.needsName ? name : null);
    if (answer?.status === "opened") return window.location.assign(answer.path);
    await read(answer?.status === "refused" ? answer.error : "failed");
    setBusy(false);
  };

  const signOutThen = async (then: string) => {
    if (!(await mayActAsParent())) return;
    await browserClient().auth.signOut({ scope: "local" });
    window.location.assign(then);
  };

  const action = (a: LinkPageAction) => a.kind === "link"
    ? <p><Link className="btn" href={a.href}>{a.label} <span className="arr">→</span></Link></p>
    : <p><button className="btn" type="button" onClick={() => void signOutThen(a.then)}>{a.label} <span className="arr">→</span></button></p>;

  if (state.step !== "page") {
    return (
      <div ref={onRoot} data-part="save-report">
        <h1>Save the placement report</h1>
        <noscript><p className="lead">Turn on JavaScript in your browser, then open the link from the email again. This page needs it to read the link.</p></noscript>
        {state.step === "reading"
          ? <p className="lead" role="status">Opening the link…</p>
          : (
            <>
              <p role="alert" className="acct-alert">{SAVE_READ_FAILED}</p>
              <p><button className="btn" type="button" onClick={() => { setState({ step: "reading" }); void read(null); }}>Try again <span className="arr">→</span></button></p>
            </>
          )}
      </div>
    );
  }

  const { page, error } = state;
  const copy = linkPageCopy(page, error);
  return (
    <div ref={onRoot} data-part="save-report">
      <h1>{copy.title}</h1>
      <p className="lead">{copy.lead}</p>
      {copy.alert && <p role={error ? "alert" : "status"} className="acct-alert">{copy.alert}</p>}
      {copy.form && page.kind === "open" && (
        <form className="acct-form" onSubmit={(e) => { e.preventDefault(); void press(page); }}>
          {page.needsName && (
            <div className={`fld${error === "name_required" ? " bad" : ""}`}>
              <label htmlFor="save-name">Your first name</label>
              <input id="save-name" name="name" type="text" autoComplete="given-name" required value={name} onChange={(e) => setName(e.target.value)} aria-describedby="save-name-help" />
              <span id="save-name-help" className="small">At least {PARENT_NAME_MIN} letters.</span>
            </div>
          )}
          <button className="btn" type="submit" disabled={busy}>Save the report <span className="arr">→</span></button>
        </form>
      )}
      {copy.action && action(copy.action)}
    </div>
  );
}
