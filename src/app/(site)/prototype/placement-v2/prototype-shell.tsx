"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Agentation } from "agentation";
import { NEON_VARIANTS } from "./neon";
import { OPUS_VARIANTS } from "./opus";
import { SOL_VARIANTS } from "./sol";
import {
  ROUND2_CENTERED_VARIANTS,
  ROUND2_SPLIT_VARIANTS,
  ROUND2_VARIANTS,
} from "./round2";
import { ROUND3_VARIANTS } from "./round3";
import { ROUND4_FINAL, ROUND4_VARIANTS } from "./round4";
import {
  SCREEN_ORDER,
  type PrototypeScreen,
  type PrototypeViewport,
  type VariantDefinition,
} from "./types";
import "./prototype-shell.css";

const ROUND1_ALL: readonly VariantDefinition[] = [
  ...NEON_VARIANTS,
  ...OPUS_VARIANTS,
  ...SOL_VARIANTS,
];

const ROUND1_LIKED_IDS = new Set([
  "neon-1",
  "neon-2",
  "opus-1",
  "opus-3",
  "sol-4",
]);

const ALL_VARIANTS: readonly VariantDefinition[] = [
  ...ROUND4_VARIANTS,
  ...ROUND3_VARIANTS,
  ...ROUND2_VARIANTS,
  ...ROUND1_ALL,
];

const IDENTIFYING_ATTRS = ["data-variant", "data-screen", "data-part"] as const;
const PICKS_KEY = "unica-uni-320-picks-r2";

type PickState = "like" | "cut";
type ViewMode = "board" | "focus";
type RoundView = "r4" | "r3" | "r2" | "r1-liked" | "r1-all";

function isScreen(value: string | null): value is PrototypeScreen {
  return Boolean(value && SCREEN_ORDER.some((s) => s.id === value));
}

function ScaledDesktopCard({ children }: { children: React.ReactNode }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / 1280);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={hostRef} className="proto-card-canvas-desktop">
      <div
        className="proto-scale-frame"
        style={{ transform: `scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  );
}

export function PrototypeShell() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const roundParam = searchParams.get("round");
  const viewParam = searchParams.get("view");
  const variantParam = searchParams.get("variant");
  const screenParam = searchParams.get("screen");
  const viewportParam = searchParams.get("viewport");

  const roundView: RoundView =
    roundParam === "r1-all"
      ? "r1-all"
      : roundParam === "r1-liked"
        ? "r1-liked"
        : roundParam === "r2"
          ? "r2"
          : roundParam === "r3"
            ? "r3"
            : "r4";
  const viewMode: ViewMode = viewParam === "board" ? "board" : "focus";

  const activePool = useMemo(() => {
    if (roundView === "r4") return [ROUND4_FINAL];
    if (roundView === "r3") return ROUND3_VARIANTS;
    if (roundView === "r2") return ROUND2_VARIANTS;
    if (roundView === "r1-liked")
      return ROUND1_ALL.filter((v) => ROUND1_LIKED_IDS.has(v.id));
    return ROUND1_ALL;
  }, [roundView]);

  const activeIndex = useMemo(() => {
    const idx = ALL_VARIANTS.findIndex((v) => v.id === variantParam);
    return idx >= 0 ? idx : 0;
  }, [variantParam]);

  const activeVariant = ALL_VARIANTS[activeIndex];
  const screen: PrototypeScreen = isScreen(screenParam) ? screenParam : "start";
  const viewport: PrototypeViewport =
    viewportParam === "phone" ? "phone" : "desktop";

  const [childName, setChildName] = useState("Leah");
  const [grade, setGrade] = useState(5);
  // useSearchParams makes this shell render on the client only, so reading storage here is safe.
  const [picks, setPicks] = useState<Record<string, PickState>>(() => {
    try {
      const saved =
        typeof window === "undefined"
          ? null
          : window.localStorage.getItem(PICKS_KEY);
      return saved ? (JSON.parse(saved) as Record<string, PickState>) : {};
    } catch {
      return {};
    }
  });
  const [copiedPicks, setCopiedPicks] = useState(false);

  const togglePick = useCallback((variantId: string, next: PickState) => {
    setPicks((prev) => {
      const updated = { ...prev };
      if (updated[variantId] === next) {
        delete updated[variantId];
      } else {
        updated[variantId] = next;
      }
      try {
        window.localStorage.setItem(PICKS_KEY, JSON.stringify(updated));
      } catch {
        // ignore storage errors in prototype
      }
      return updated;
    });
  }, []);

  const updateUrl = useCallback(
    (next: {
      round?: RoundView;
      view?: ViewMode;
      variant?: string;
      screen?: PrototypeScreen;
      viewport?: PrototypeViewport;
    }) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("round", next.round ?? roundView);
      params.set("view", next.view ?? viewMode);
      params.set("variant", next.variant ?? activeVariant.id);
      params.set("screen", next.screen ?? screen);
      params.set("viewport", next.viewport ?? viewport);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [
      activeVariant.id,
      pathname,
      roundView,
      router,
      screen,
      searchParams,
      viewMode,
      viewport,
    ],
  );

  const stepVariant = useCallback(
    (delta: number) => {
      const poolIdx = activePool.findIndex((v) => v.id === activeVariant.id);
      const baseIdx = poolIdx >= 0 ? poolIdx : 0;
      const next =
        activePool[(baseIdx + delta + activePool.length) % activePool.length];
      updateUrl({ view: "focus", variant: next.id });
    },
    [activePool, activeVariant.id, updateUrl],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== "focus") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      // A two-box question owns every arrow key (it switches boxes).
      if (document.querySelector("[data-r4o-boxes]")) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepVariant(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepVariant(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepVariant, viewMode]);

  const likedList = useMemo(
    () => activePool.filter((v) => picks[v.id] === "like"),
    [activePool, picks],
  );
  const cutList = useMemo(
    () => activePool.filter((v) => picks[v.id] === "cut"),
    [activePool, picks],
  );

  const copyPicksSummary = useCallback(() => {
    const lines = [
      `## UNI-320 ${roundView === "r4" ? "Round 4" : roundView === "r3" ? "Round 3" : roundView === "r2" ? "Round 2" : "Round 1"} Picks`,
      `Liked (${likedList.length}): ${likedList.map((v) => `${v.id} (${v.name})`).join(", ") || "none yet"}`,
      `Cut (${cutList.length}): ${cutList.map((v) => `${v.id} (${v.name})`).join(", ") || "none yet"}`,
    ];
    void navigator.clipboard?.writeText(lines.join("\n"));
    setCopiedPicks(true);
    window.setTimeout(() => setCopiedPicks(false), 1800);
  }, [cutList, likedList, roundView]);

  const boardGroups = useMemo(() => {
    if (roundView === "r4") {
      return [
        {
          title: "Final design",
          subtitle:
            "Start, Rules and End + Email use White Desk. Facts, Questions and Region + Goals use Spotlight. Open Rules to compare 4 rules looks; open a question to compare 4 progress looks.",
          variants: [ROUND4_FINAL],
        },
      ];
    }
    if (roundView === "r3") {
      return [
        {
          title: "Round 3 · Pick the layout",
          subtitle:
            "Both have your notes: white question area, the 12-segment progress bar and the r2-3 math type. Only the layout differs.",
          variants: ROUND3_VARIANTS,
        },
      ];
    }
    if (roundView === "r2") {
      return [
        {
          title: "Family A · Warm Split Desk (3×4 Phone-Order Pad)",
          subtitle: "Merging neon-1 (Notebook Spread) + opus-1 (Calm Desk)",
          variants: ROUND2_SPLIT_VARIANTS,
        },
        {
          title: "Family B · Open Centered + Horizontal Bottom Dock",
          subtitle:
            "Merging neon-2 (Quiet Stage) + opus-3 (Spotlight) + sol-4 (Field Notes)",
          variants: ROUND2_CENTERED_VARIANTS,
        },
      ];
    }
    if (roundView === "r1-liked") {
      return [
        {
          title: "Round 1 Shortlist (Your 5 Likes)",
          subtitle: "Reference comparison against Round 2 hybrids",
          variants: activePool,
        },
      ];
    }
    return [
      {
        title: "Round 1 · Neon High",
        subtitle: "4 variations",
        variants: NEON_VARIANTS,
      },
      {
        title: "Round 1 · Opus 5.5 High",
        subtitle: "4 variations",
        variants: OPUS_VARIANTS,
      },
      {
        title: "Round 1 · GPT-6.1 Sol High",
        subtitle: "4 variations",
        variants: SOL_VARIANTS,
      },
    ];
  }, [activePool, roundView]);

  const ActiveComponent = activeVariant.Component;

  return (
    <div className="proto-host">
      {viewMode === "board" ? (
        <main className="proto-board">
          <header className="proto-board-header">
            <div className="proto-board-title-group">
              <span className="proto-board-eyebrow">
                {roundView === "r4"
                  ? "UNI-320 · Round 4"
                  : roundView === "r3"
                    ? "UNI-320 · Round 3 Finalists"
                    : roundView === "r2"
                      ? "UNI-320 · Round 2 Focused Hybrids"
                      : "UNI-320 · Round 1 Archive"}
              </span>
              <h1 className="proto-board-title">
                {roundView === "r4"
                  ? "Placement Test v2 - Final Flow"
                  : roundView === "r3"
                    ? "Placement Test v2 - 2 Finalists"
                    : roundView === "r2"
                      ? "Placement Test v2 — 4 Refined Hybrids"
                      : roundView === "r1-liked"
                        ? "Round 1 — Your 5 Shortlisted Directions"
                        : "Round 1 — All 12 Original Variations"}
              </h1>
              <p className="proto-board-sub">
                Compare both layout families side-by-side across all 7 screens
                &amp; Phone, click 1:1 Focus to tap-test the answer pads, or
                leave comments on any element with the Vercel toolbar (Comment).
              </p>
            </div>
            <div className="proto-board-summary">
              <span className="proto-stat-pill is-like">
                Liked: {likedList.length}
              </span>
              <span className="proto-stat-pill is-cut">
                Cut: {cutList.length}
              </span>
              <button
                type="button"
                className="proto-copy-btn"
                onClick={copyPicksSummary}
              >
                {copiedPicks ? "Copied picks!" : "Copy picks summary"}
              </button>
            </div>
          </header>

          <div
            className="proto-filter-row"
            role="group"
            aria-label="Switch design round"
          >
            <button
              type="button"
              className={`proto-filter-chip ${roundView === "r4" ? "is-active" : ""}`}
              onClick={() => updateUrl({ round: "r4", view: "board" })}
            >
              Final design
            </button>
            <button
              type="button"
              className={`proto-filter-chip ${roundView === "r3" ? "is-active" : ""}`}
              onClick={() => updateUrl({ round: "r3", view: "board" })}
            >
              Round 3 · 2 Finalists
            </button>
            <button
              type="button"
              className={`proto-filter-chip ${roundView === "r2" ? "is-active" : ""}`}
              onClick={() => updateUrl({ round: "r2", view: "board" })}
            >
              Round 2 · 4 Hybrids
            </button>
            <button
              type="button"
              className={`proto-filter-chip ${roundView === "r1-liked" ? "is-active" : ""}`}
              onClick={() => updateUrl({ round: "r1-liked", view: "board" })}
            >
              Round 1 · Your 5 Likes
            </button>
            <button
              type="button"
              className={`proto-filter-chip ${roundView === "r1-all" ? "is-active" : ""}`}
              onClick={() => updateUrl({ round: "r1-all", view: "board" })}
            >
              Round 1 · All 12
            </button>
          </div>

          {boardGroups.map((group) => (
            <section key={group.title} className="proto-group">
              <div className="proto-group-head">
                <h2 className="proto-group-title">{group.title}</h2>
                <span className="proto-group-meta">
                  {group.subtitle} · {screen} · {viewport}
                </span>
              </div>

              <div
                className={
                  viewport === "phone"
                    ? "proto-grid-phone"
                    : "proto-grid-desktop"
                }
              >
                {group.variants.map((v) => {
                  const Comp = v.Component;
                  const vote = picks[v.id];
                  const rendered = (
                    <div
                      data-variant={v.id}
                      data-screen={screen}
                      style={{ height: "100%" }}
                    >
                      <Comp
                        screen={screen}
                        onNavigate={(nextScreen) =>
                          updateUrl({ screen: nextScreen })
                        }
                        viewport={viewport}
                        childName={childName}
                        onChildNameChange={setChildName}
                        grade={grade}
                        onGradeChange={setGrade}
                      />
                    </div>
                  );

                  return (
                    <article
                      key={v.id}
                      data-variant={v.id}
                      className={`proto-card ${
                        vote === "like"
                          ? "is-liked"
                          : vote === "cut"
                            ? "is-cut"
                            : ""
                      }`}
                    >
                      <div className="proto-card-bar">
                        <div className="proto-card-meta">
                          <div className="proto-card-name-row">
                            <span className="proto-card-id">{v.id}</span>
                            <span className="proto-card-name">{v.name}</span>
                            <span className="proto-card-id">{v.model}</span>
                          </div>
                          {v.summary && (
                            <span className="proto-card-desc">{v.summary}</span>
                          )}
                        </div>
                        <div className="proto-card-actions">
                          <button
                            type="button"
                            className={`proto-vote-btn ${vote === "like" ? "is-like-on" : ""}`}
                            onClick={() => togglePick(v.id, "like")}
                          >
                            Like
                          </button>
                          <button
                            type="button"
                            className={`proto-vote-btn ${vote === "cut" ? "is-cut-on" : ""}`}
                            onClick={() => togglePick(v.id, "cut")}
                          >
                            Cut
                          </button>
                          <button
                            type="button"
                            className="proto-expand-btn"
                            onClick={() =>
                              updateUrl({ view: "focus", variant: v.id })
                            }
                          >
                            1:1 Focus →
                          </button>
                        </div>
                      </div>

                      {viewport === "phone" ? (
                        <div className="proto-card-canvas-phone">
                          <div className="proto-phone-mini">
                            <div
                              className="proto-phone-notch"
                              aria-hidden="true"
                            >
                              <span>9:41</span>
                              <span className="proto-phone-pill" />
                              <span>5G</span>
                            </div>
                            <div className="proto-phone-viewport">
                              {rendered}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <ScaledDesktopCard>{rendered}</ScaledDesktopCard>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </main>
      ) : viewport === "phone" ? (
        <div className="proto-stage-phone-wrap">
          <div className="proto-phone-bezel">
            <div className="proto-phone-notch" aria-hidden="true">
              <span>9:41</span>
              <span className="proto-phone-pill" />
              <span>5G</span>
            </div>
            <div className="proto-phone-viewport">
              <div
                data-variant={activeVariant.id}
                data-screen={screen}
                style={{ height: "100%" }}
              >
                <ActiveComponent
                  screen={screen}
                  onNavigate={(nextScreen) => updateUrl({ screen: nextScreen })}
                  viewport={viewport}
                  childName={childName}
                  onChildNameChange={setChildName}
                  grade={grade}
                  onGradeChange={setGrade}
                />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="proto-stage-desktop">
          <div
            data-variant={activeVariant.id}
            data-screen={screen}
            style={{ height: "100%" }}
          >
            <ActiveComponent
              screen={screen}
              onNavigate={(nextScreen) => updateUrl({ screen: nextScreen })}
              viewport={viewport}
              childName={childName}
              onChildNameChange={setChildName}
              grade={grade}
              onGradeChange={setGrade}
            />
          </div>
        </div>
      )}

      <>
        <nav className="proto-bar" aria-label="Prototype switcher">
          <div className="proto-bar-group">
            <button
              type="button"
              className={`proto-mode-btn ${viewMode === "board" ? "is-active" : ""}`}
              onClick={() => updateUrl({ view: "board" })}
            >
              Board
            </button>
            <button
              type="button"
              className={`proto-mode-btn ${viewMode === "focus" ? "is-active" : ""}`}
              onClick={() =>
                updateUrl({
                  view: "focus",
                  variant: activePool[0]?.id ?? "r2-1",
                })
              }
            >
              1:1 Focus
            </button>
          </div>

          {viewMode === "focus" && (
            <>
              <span className="proto-bar-sep" aria-hidden="true" />
              <div className="proto-bar-group">
                <button
                  type="button"
                  className="proto-arrow"
                  onClick={() => stepVariant(-1)}
                  title="Previous variation (Left arrow)"
                  aria-label="Previous variation"
                >
                  ←
                </button>
                <select
                  className="proto-variant-select"
                  aria-label="Choose design variation"
                  value={activeVariant.id}
                  onChange={(e) =>
                    updateUrl({ view: "focus", variant: e.target.value })
                  }
                >
                  {activePool.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      {i + 1}/{activePool.length} · {v.shortLabel} — {v.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="proto-arrow"
                  onClick={() => stepVariant(1)}
                  title="Next variation (Right arrow)"
                  aria-label="Next variation"
                >
                  →
                </button>
                <button
                  type="button"
                  className={`proto-vp-btn ${picks[activeVariant.id] === "like" ? "is-active" : ""}`}
                  onClick={() => togglePick(activeVariant.id, "like")}
                >
                  {picks[activeVariant.id] === "like" ? "Liked ✓" : "Like"}
                </button>
              </div>
            </>
          )}

          <span className="proto-bar-sep" aria-hidden="true" />

          <div
            className="proto-screens"
            role="tablist"
            aria-label="Test flow screens"
          >
            {SCREEN_ORDER.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={screen === s.id}
                className={`proto-tab ${screen === s.id ? "is-active" : ""}`}
                onClick={() => updateUrl({ screen: s.id })}
              >
                {s.label}
              </button>
            ))}
          </div>

          {process.env.NODE_ENV !== "production" && (
            <span className="proto-bar-sep" aria-hidden="true" />
          )}

          {process.env.NODE_ENV !== "production" && (
            <div className="proto-bar-group">
              <button
                type="button"
                className={`proto-vp-btn ${viewport === "desktop" ? "is-active" : ""}`}
                onClick={() => updateUrl({ viewport: "desktop" })}
              >
                Desktop
              </button>
              <button
                type="button"
                className={`proto-vp-btn ${viewport === "phone" ? "is-active" : ""}`}
                onClick={() => updateUrl({ viewport: "phone" })}
              >
                Phone
              </button>
            </div>
          )}
        </nav>

        {process.env.NODE_ENV !== "production" && (
          <Agentation
            endpoint="http://localhost:4747"
            appName="Unica Learning · UNI-320 Placement v2"
            identifyingAttributes={IDENTIFYING_ATTRS}
          />
        )}
      </>
    </div>
  );
}
