"use client";

import { getImageProps } from "next/image";
import { useState, type AnimationEvent, type CSSProperties } from "react";
import { BOOK, Mark } from "./whats-included-parts";
import { Fit } from "./fit";

const BOOKS = {
  leah: { name: "Leah", level: "Grade 3", title: "Adding and subtracting", pages: ["leah-cover", "leah-plan", "leah-page-1", "leah-page-2", "leah-page-3", "leah-page-4", "leah-page-5", "leah-page-6", "leah-page-7", "leah-page-8"] },
  mateo: { name: "Mateo", level: "Grade 6", title: "Fractions", pages: ["mateo-cover", "mateo-plan", "mateo-page-1", "mateo-page-2", "mateo-page-3", "mateo-page-4", "mateo-page-5", "mateo-page-6", "mateo-page-7", "mateo-page-8"] },
} as const;
type BookKey = keyof typeof BOOKS;

const LEAVES = 5;
const HALF = 220;

function pageImage(page: string) {
  const { props } = getImageProps({ src: `${BOOK}/${page}.webp`, width: 440, height: 570, alt: "" });
  return `url("${props.src}")`;
}

const face = (backgroundImage: string, x: number): CSSProperties => ({ backgroundImage, backgroundPosition: `${x}px 0` });

const ARROW_L = <svg viewBox="0 0 24 24" fill="none" stroke="#0c0c0e" strokeWidth="2" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;
const ARROW_R = <svg viewBox="0 0 24 24" fill="none" stroke="#0c0c0e" strokeWidth="2" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>;

export function WorkbookReader() {
  const [key, setKey] = useState<BookKey>("leah");
  const [f, setF] = useState(1);
  const [anim, setAnim] = useState<Record<number, "fwd" | "bwd">>({});
  const book = BOOKS[key];

  const turn = (dir: 1 | -1) => {
    const i = dir > 0 ? f : f - 1;
    if ((dir > 0 && f >= LEAVES) || (dir < 0 && f <= 1) || anim[i]) return;
    setAnim((a) => ({ ...a, [i]: dir > 0 ? "fwd" : "bwd" }));
    setF(f + dir);
  };
  const done = (i: number) => (e: AnimationEvent) => {
    if (e.target === e.currentTarget && e.animationName === "wi-lfturn") setAnim((a) => {
      const rest = { ...a };
      delete rest[i];
      return rest;
    });
  };
  const pick = (k: BookKey) => { setKey(k); setF(1); setAnim({}); };

  return (
    <>
      <Fit w={1104} h={680} className="wi-book-fit">
        <div className="wi-rd is-open">
          <div className="wi-rd-stage">
            <div
              className={`wi-rd-body${Object.keys(anim).length ? " turning" : ""}`}
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                turn(e.clientX > b.left + b.width / 2 ? 1 : -1);
              }}
            >
              <div className="wi-rd-board" />
              <div className="wi-rd-sh" />
              <div className="wi-rd-end">{book.name}&apos;s workbook goes on: Days 2 to 10.</div>
              <div className="wi-rd-sp"><Mark /><b>{`${book.name} · ${book.level} · ${book.title}`.toUpperCase()}</b></div>
              <div className="wi-rd-bt" />
              <div className="wi-rd-re" />
              {Array.from({ length: LEAVES }, (_, i) => {
                const fr = pageImage(book.pages[2 * i]), bk = pageImage(book.pages[2 * i + 1]);
                // External (Browsers): flatten 3D transforms at rest because preserve-3d/translateZ forces texture resampling that blurs page text.
                const cls = ["wi-lf", i === 0 && "is-cover", i < f && "flipped", (i === f - 1 || i === f) && "shown", anim[i]].filter(Boolean).join(" ");
                return (
                  <div key={`${key}-${i}`} className={cls} style={{ "--z": `${-i}px` } as CSSProperties} onAnimationEnd={done(i)}>
                    <div className="wi-hf in">
                      <div className="wi-fc front" style={face(fr, 0)} />
                      <div className="wi-fc back" style={face(bk, -HALF)} />
                      <div className="wi-hf out">
                        <div className="wi-fc front" style={face(fr, -HALF)} />
                        <div className="wi-fc back" style={face(bk, 0)} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <button type="button" className="wi-rd-nav p" aria-label="Previous page" disabled={f <= 1} onClick={() => turn(-1)}>{ARROW_L}</button>
          <button type="button" className="wi-rd-nav n" aria-label="Next page" disabled={f >= LEAVES} onClick={() => turn(1)}>{ARROW_R}</button>
        </div>
      </Fit>
      <div className="wi-lvl" role="group" aria-label="Sample workbook">
        {(Object.keys(BOOKS) as BookKey[]).map((k) => (
          <button type="button" key={k} className={k === key ? "on" : ""} aria-pressed={k === key} onClick={() => pick(k)}>
            {BOOKS[k].name} · {BOOKS[k].level}
          </button>
        ))}
      </div>
    </>
  );
}
