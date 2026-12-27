"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import type { ScanPreview as Preview } from "@/lib/scan-crops";
import { REFUSED, retakeGuidance } from "@/lib/scan-refusal-copy";
import { readRetakeCause } from "@/lib/scan-retake-cause";
import { PHOTO_CHECK_POLL_MS, PHOTO_CHECK_WAIT_MS, PHOTO_PROBLEM_TEXT, type PhotoCheckView, type PhotoProblem } from "@/lib/scan-photo-check-text";

const WAIT_TRIES = 15;

const UNAVAILABLE = {
  "no-contract": "This workbook was printed before we could check pages. Your photo stays here, but checking is not available for this workbook.",
  "other-revision": "This photo is of an earlier printing of this page. Your photo stays here, but checking is not available for it.",
  "photo-ended": "This photo is no longer available.",
};

const listed = (numbers: number[]) => (numbers.length < 2 ? `${numbers[0]}` : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`);

export function ScanPreview({ photo, child, onRetake, onSendAnyway, onProblem }: {
  photo: string; child?: string;
  onRetake?: () => void;
  onSendAnyway?: () => void;
  onProblem?: (photo: string, problem: PhotoProblem | null) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [check, setCheck] = useState<PhotoCheckView>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [canRetry, setCanRetry] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checkTimer: ReturnType<typeof setTimeout> | undefined;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let stopWaiting: (() => void) | undefined;
    const base = `/api/account/scans/${photo}/preview`;
    const imageRequests = new AbortController();
    const { signal } = imageRequests;
    const urls: string[] = [];
    const clearImages = () => {
      if (signal.aborted) return;
      imageRequests.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.length = 0;
      setImages({});
    };
    const loadImage = async (part: string) => {
      try {
        const image = await fetch(`${base}/${part}`, { cache: "no-store", signal });
        if (signal.aborted) return;
        if (!image.ok) throw new Error("unavailable");
        const blob = await image.blob();
        if (signal.aborted) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        setImages((held) => ({ ...held, [part]: url }));
      } catch {
        if (signal.aborted) return;
        clearImages();
        setFailed(true);
      }
    };
    const load = async (tries: number) => {
      const response = await fetch(base, { method: "POST", cache: "no-store" });
      if (!live) return;
      if (!response.ok) { setFailed(true); return; }
      const body: { preview: Preview; photoCheck?: PhotoCheckView } = await response.json();
      const answer = body.preview;
      if (!live) return;
      setCheck(body.photoCheck ?? null);
      if (answer.status === "ready" && body.photoCheck?.state === "pending") {
        const waiting = new AbortController();
        stopWaiting = () => waiting.abort();
        deadlineTimer = setTimeout(() => {
          waiting.abort();
          if (live) setCheck((held) => (held?.state === "pending" ? { state: "unknown" } : held));
        }, PHOTO_CHECK_WAIT_MS);
        const poll = async () => {
          for (;;) {
            await new Promise<void>((resolve) => { checkTimer = setTimeout(resolve, PHOTO_CHECK_POLL_MS); });
            if (!live || waiting.signal.aborted) return;
            const again = await fetch(base, { cache: "no-store", signal: waiting.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
            if (!live || waiting.signal.aborted) return;
            const view: PhotoCheckView = again?.photoCheck ?? null;
            if (view?.state === "pending") continue;
            clearTimeout(deadlineTimer);
            setCheck(view);
            return;
          }
        };
        void poll();
      }
      if (answer.status === "busy" && tries > 0) { timer = setTimeout(() => { void load(tries - 1).catch(() => { if (live) setFailed(true); }); }, 2000); return; }
      if (answer.status === "busy") { setFailed(true); return; }
      setPreview(answer);
      if (answer.status === "refused" && answer.reason === "check-timeout") { timer = setTimeout(() => setCanRetry(true), answer.retryInMs ?? 0); return; }
      if (answer.status !== "ready") return;
      for (const { part } of [answer.straight, ...answer.crops]) void loadImage(part);
    };
    void load(WAIT_TRIES).catch(() => { if (live) setFailed(true); });
    const dispose = () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(checkTimer);
      clearTimeout(deadlineTimer);
      stopWaiting?.();
      clearImages();
    };
    window.addEventListener("pagehide", dispose);
    return () => { window.removeEventListener("pagehide", dispose); dispose(); };
  }, [photo, attempt]);

  const problem = check?.state === "done" ? check.problem : null;
  useEffect(() => { onProblem?.(photo, problem); }, [photo, problem, onProblem]);

  const heading = <h3>How we read this page</h3>;
  if (failed) {
    return <section className="scan-preview" aria-label="How we read this page">{heading}
      <p role="alert" className="acct-alert">We cannot show this now. Your photo is still here.</p>
      <button type="button" className="btn ghost" onClick={() => { setFailed(false); setPreview(null); setAttempt((n) => n + 1); }}>Try again</button>
    </section>;
  }
  if (!preview || preview.status === "busy" || preview.status === "not-started") {
    return <section className="scan-preview" aria-label="How we read this page">{heading}<p role="status" className="small">Lining up the page...</p></section>;
  }
  if (preview.status === "refused" || preview.status === "unavailable") {
    const text = preview.status === "refused" ? `${retakeGuidance(readRetakeCause(preview.retakeCause)) ?? REFUSED[preview.reason]} Your photo is still here.` : UNAVAILABLE[preview.reason];
    return <section className="scan-preview" aria-label="How we read this page">{heading}<p role="status" className="acct-alert">{text}</p>
      {preview.status === "refused" && preview.reason === "check-timeout" && <button type="button" className="btn ghost" disabled={!canRetry} onClick={() => { setCanRetry(false); setPreview(null); setAttempt((n) => n + 1); }}>Try again</button>}
    </section>;
  }
  return <section className="scan-preview" aria-label="How we read this page">
    {problem && <div className="scan-check-problem" role="alert">
      <p>{PHOTO_PROBLEM_TEXT[problem]}</p>
      <div className="scan-check-actions">
        {onRetake ? <button type="button" className="btn" onClick={onRetake}>Take again</button> : <p className="small">Take it again with your phone. The page waits there.</p>}
        {onSendAnyway && <button type="button" className="btn ghost" onClick={onSendAnyway}>Send anyway</button>}
      </div>
    </div>}
    {heading}
    {check?.state === "pending" && <p role="status" className="small">Checking the photo...</p>}
    <p className="small">No marks yet. This shows what we would check.</p>
    <div className="scan-preview-layout">
      <figure className="scan-straight">
        {images[preview.straight.part]
          ? <Image unoptimized width={preview.straight.width} height={preview.straight.height} src={images[preview.straight.part]} alt={preview.original ? "" : `Straightened page for ${child ?? "your child"}`} />
          : <span className="scan-holder" style={{ aspectRatio: `${preview.straight.width} / ${preview.straight.height}` }} />}
        <figcaption>{preview.original ? "Your photo" : "Your photo, straightened"}</figcaption>
      </figure>
      <div className="scan-answers">
        {preview.crops.length > 0
          ? <ol className="scan-crops">{preview.crops.map((c) => <li key={c.part}>
            <span className="scan-number">Question {c.number}</span>
            {images[c.part]
              ? <Image unoptimized width={c.width} height={c.height} src={images[c.part]} alt={`Answer space for question ${c.number}`} />
              : <span className="scan-holder" style={{ aspectRatio: `${c.width} / ${c.height}` }} />}
          </li>)}</ol>
          : <p className="acct-alert">This page has no answers we can show yet.</p>}
        {preview.crops.length > 0 && preview.notSupported.length > 0 && <p className="small">We cannot show the {preview.notSupported.length === 1 ? "answer to question" : "answers to questions"} {listed(preview.notSupported)} yet.</p>}
        {preview.cutOff && preview.cutOff.length > 0 && <p className="small">{preview.cutOff.length === 1 ? "Question" : "Questions"} {listed(preview.cutOff)} {preview.cutOff.length === 1 ? "is" : "are"} cut off at the edge of your photo. Our team will check {preview.cutOff.length === 1 ? "it" : "them"}, or you can send a new photo that shows the whole page.</p>}
      </div>
    </div>
  </section>;
}
