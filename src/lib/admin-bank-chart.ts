import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { displayCode } from "@/lib/workbook-v2-bank/snapshot-items";
import type { BankStore, LevelRows, SnapshotItemRow, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

export const SHEETS_PER_TOPIC = 10;
export const PAGES_PER_TOPIC = 2 * SHEETS_PER_TOPIC;

export const topicPages = (n: number): { first: number; last: number } => ({ first: (n - 1) * PAGES_PER_TOPIC + 1, last: n * PAGES_PER_TOPIC });

export interface ChartTopic { number: number; code: string; title: string; first: number; last: number; sheets: number }
export interface LadderChart {
  levelId: string;
  levelName: string;
  source: string;
  testOnly?: boolean;
  topics: ChartTopic[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string): boolean => UUID.test(value);

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);

const sourceLabel = (meta: { version: number; scope?: SnapshotMeta["scope"] }): string =>
  `Version ${meta.version}${meta.scope === "test" ? " (test only)" : ""}`;

const topicOf = (number: number, code: string, title: string, sheets: number): ChartTopic => ({ number, code, title, ...topicPages(number), sheets });

export function workingChart(rows: LevelRows): LadderChart | null {
  if (!rows.level) return null;
  const name = rows.level.display_name;
  const live = rows.topics.filter((t) => t.status !== "retired").sort((a, b) => a.position - b.position);
  const sheets = rows.sheets.filter((s) => s.status !== "retired");
  return {
    levelId: rows.level.id, levelName: levelLabel(name), source: "Working copy",
    topics: live.map((t, i) => topicOf(i + 1, displayCode(name, i + 1), t.title, sheets.filter((s) => s.topic_id === t.id).length)),
  };
}

export function snapshotChart(meta: Pick<SnapshotMeta, "level_id" | "version"> & { scope?: SnapshotMeta["scope"] }, items: readonly SnapshotItemRow[]): LadderChart | null {
  const header = items.find((item) => item.kind === "level")?.content;
  const level = isRec(header?.level) ? header.level : null;
  if (!level || typeof level.name !== "string") return null;
  const topics = items.filter((item) => item.kind === "topic").sort((a, b) => a.position - b.position);
  const testOnly = meta.scope === "test";
  return {
    levelId: meta.level_id, levelName: levelLabel(level.name), source: sourceLabel(meta), ...(testOnly ? { testOnly } : {}),
    topics: topics.map((item, i) => topicOf(
      i + 1, typeof item.content.code === "string" ? item.content.code : displayCode(level.name as string, i + 1),
      typeof item.content.title === "string" ? item.content.title : "", Array.isArray(item.content.sheets) ? item.content.sheets.length : 0,
    )),
  };
}


const WIDTH = 760;
export const CHART_WIDTH = WIDTH;
const PAD = 32;
const HEAD = 96;
const ROW = 30;
const COL_CODE = PAD;
const COL_TITLE = PAD + 86;
const COL_PAGES = WIDTH - PAD;
const MOST_TITLE = 58;
const PAGES_ROOM = 76;
const TITLE_WIDTH = COL_PAGES - PAGES_ROOM - COL_TITLE;

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (text: string): string => ([...text].length > MOST_TITLE ? `${[...text].slice(0, MOST_TITLE - 1).join("").trimEnd()}…` : text);

export const chartFileName = (chart: LadderChart): string =>
  `${chart.levelName}-ladder-chart-${chart.source}.svg`.toLowerCase().replace(/[^a-z0-9.]+/g, "-");

export const chartHeight = (topics: number): number => HEAD + Math.max(1, topics) * ROW + PAD;

export function chartSvg(chart: LadderChart): string {
  const height = chartHeight(chart.topics.length);
  const lines = chart.topics.map((t, i) => {
    const y = HEAD + i * ROW;
    const short = chart.testOnly || t.sheets === SHEETS_PER_TOPIC ? "" : `  (${t.sheets} of ${SHEETS_PER_TOPIC} sheets)`;
    return [
      i % 2 === 0 ? `<rect x="${PAD - 8}" y="${y}" width="${WIDTH - 2 * PAD + 16}" height="${ROW}" fill="#f6f4ef"/>` : "",
      `<text x="${COL_CODE}" y="${y + 20}" class="code">${escape(t.code)}</text>`,
      `<text x="${COL_TITLE}" y="${y + 20}" clip-path="url(#title-col)">${escape(cut(t.title))}<tspan class="note">${escape(short)}</tspan></text>`,
      `<text x="${COL_PAGES}" y="${y + 20}" class="pages">${t.first}–${t.last}</text>`,
    ].join("");
  });
  const empty = chart.topics.length === 0 ? `<text x="${PAD}" y="${HEAD + 20}" class="note">This level has no topics yet.</text>` : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${escape(`${chart.levelName} ladder chart, ${chart.source}`)}">`,
    `<style>text{font:15px system-ui,-apple-system,Segoe UI,sans-serif;fill:#1d1d1b}.title{font-size:22px;font-weight:700}.sub{font-size:13px;fill:#5d5a53}.head{font-size:12px;font-weight:700;fill:#5d5a53;text-transform:uppercase;letter-spacing:.04em}.code{font-weight:700;font-variant-numeric:tabular-nums}.pages{text-anchor:end;font-variant-numeric:tabular-nums}.note{font-size:13px;fill:#a8380f}</style>`,
    `<defs><clipPath id="title-col"><rect x="${COL_TITLE}" y="0" width="${TITLE_WIDTH}" height="${height}"/></clipPath></defs>`,
    `<rect width="${WIDTH}" height="${height}" fill="#fff"/>`,
    `<text x="${PAD}" y="${PAD + 10}" class="title">${escape(chart.levelName)} ladder chart</text>`,
    `<text x="${PAD}" y="${PAD + 30}" class="sub">${escape(chart.source)}. ${chart.topics.length} topics${chart.testOnly ? "" : `, ${SHEETS_PER_TOPIC} sheets (${PAGES_PER_TOPIC} pages) each`}.</text>`,
    `<text x="${COL_CODE}" y="${HEAD - 6}" class="head">Topic</text><text x="${COL_TITLE}" y="${HEAD - 6}" class="head">Title</text><text x="${COL_PAGES}" y="${HEAD - 6}" class="head pages">Pages</text>`,
    ...lines, empty,
    `</svg>`,
  ].join("\n");
}


export async function readChart(bank: BankStore, levelId: string, snapshotId: string | null): Promise<LadderChart | "not-found"> {
  if (snapshotId === null) return workingChart(await bank.readLevel(levelId)) ?? "not-found";
  if (!isUuid(snapshotId)) return "not-found";
  const meta = await bank.readSnapshotMeta(snapshotId);
  if (!meta || meta.level_id !== levelId) return "not-found";
  return snapshotChart(meta, await bank.readSnapshotItems(snapshotId, [])) ?? "not-found";
}

export const chartSources = (snapshots: readonly (Pick<SnapshotMeta, "id" | "version"> & { scope?: SnapshotMeta["scope"] })[]): { id: string | null; label: string }[] =>
  [{ id: null, label: "Working copy" }, ...[...snapshots].sort((a, b) => b.version - a.version).map((s) => ({ id: s.id, label: sourceLabel(s) }))];

export function chartPath(levelId: string, snapshotId: string | null, download = false): string {
  const query = new URLSearchParams();
  if (snapshotId) query.set("snapshot", snapshotId);
  if (download) query.set("download", "1");
  const q = query.toString();
  return `/api/admin/bank/levels/${encodeURIComponent(levelId)}/chart${q ? `?${q}` : ""}`;
}
