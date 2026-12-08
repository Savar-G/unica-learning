// The reference panel beside a sheet in review (UNI-271, AS 9.5, AS 11.2, PS 4.4 and PS 12.2): the reference pages the
// sheet cites, each with its photo (a short-lived link the server makes, admins only), its record as the readable view
// and its computed features, beside our rows' features. It is advice: nothing here refuses a freeze, and no engine or
// freeze module imports it (reference-isolation.test.ts). A sheet cites pages in its `basis`, outside `content`: each
// side's note (and the sheet's or a row's) may hold `cites`, a list of source refs such as "kumon:C:51a" (AS 9.2).
import { computeItemFeatures, type ItemFeatures } from "@/lib/reference-record/compute";
import { renderRecordToMarkdown } from "@/lib/reference-record/render-markdown";
import { isSourceRef, validateReferenceRecord } from "@/lib/reference-record/validate";
import type { PageRecord } from "@/lib/reference-record/types";
import type { JsonObject, SheetBasis, SheetRow } from "@/lib/workbook-v2-bank/types";

/** The most pages one sheet's panel reads: a side cites a handful, so more is a mistake in the basis. */
export const MOST_CITES = 12;

export interface ReferenceRecordRow {
  source_ref: string;
  kind: string;
  path: string | null;
  transcript: unknown;
  transcript_status: string;
}

/** What the panel reads, passed in so the page and the tests run the same code. */
export interface ReferenceReader {
  /** The rows of these source refs (any order; a ref with no row is left out). */
  readRecords(sourceRefs: readonly string[]): Promise<ReferenceRecordRow[]>;
  /** A short-lived link to a photo in the private bucket, or null when the bucket is not set up here. */
  photoLink(path: string): string | null;
}

export type CiteWhere = "sheet" | "front" | "back" | `row ${string}`;

export interface CitedPage {
  sourceRef: string;
  /** Where the basis cites it: the sheet, a side or a row. */
  where: CiteWhere[];
  /** False when the bank has no record of this page. */
  found: boolean;
  status: string | null;
  photo: string | null;
  /** Why there is no photo link: the record names no photo, or this server has no photo store keys. */
  noPhoto: "no-path" | "no-store" | null;
  /** The record as its readable view, or null when it could not be read. */
  markdown: string | null;
  features: string[];
  problem: string | null;
}

export interface OurSide { side: "front" | "back"; rows: { id: string; shape: string; items: number | null; limits: string }[] }

export interface ReferencePanel {
  /** Refs in the basis that are not source refs, shown so a typo is seen. */
  unreadable: string[];
  pages: CitedPage[];
  ours: OurSide[];
  /** Too many cites: only the first MOST_CITES were read. */
  cut: boolean;
}

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const citesOf = (note: JsonObject | undefined): unknown[] => (isObject(note) && Array.isArray(note.cites) ? note.cites : []);

/** The refs a sheet's basis cites, in order (sheet, front, back, then rows), each with where it is cited. */
export function citedRefs(basis: SheetBasis | null | undefined): { refs: { ref: string; where: CiteWhere[] }[]; unreadable: string[] } {
  const found = new Map<string, CiteWhere[]>();
  const unreadable: string[] = [];
  const add = (where: CiteWhere, list: unknown[]) => {
    for (const value of list) {
      const ref = typeof value === "string" ? value.trim() : "";
      if (!isSourceRef(ref) || ref.length > 80) { unreadable.push(typeof value === "string" ? value.slice(0, 80) : JSON.stringify(value)?.slice(0, 80) ?? String(value)); continue; }
      const places = found.get(ref) ?? [];
      if (!places.includes(where)) places.push(where);
      found.set(ref, places);
    }
  };
  if (basis) {
    add("sheet", citesOf(basis.sheet));
    add("front", citesOf(basis.front));
    add("back", citesOf(basis.back));
    for (const [id, note] of Object.entries(basis.rows ?? {})) add(`row ${id}`, citesOf(note));
  }
  return { refs: [...found].map(([ref, where]) => ({ ref, where })), unreadable };
}

const range = (values: number[]): string => {
  if (values.length === 0) return "";
  const low = Math.min(...values), high = Math.max(...values);
  return low === high ? String(low) : `${low} to ${high}`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The computed features of a page, as short lines: items, kinds, operations, operand digits, carries and borrows. */
export function pageFeatures(page: PageRecord): string[] {
  const all: ItemFeatures[] = page.sections.flatMap((section) => section.items.map((item) => computeItemFeatures(item)));
  const flat = all.flatMap((f) => (f.linked_parts ? [f, ...f.linked_parts] : [f]));
  const arith = flat.flatMap((f) => (f.arith ? [f.arith] : []));
  const lines = [`${plural(all.length, "item")} in ${plural(page.sections.length, "section")}`];
  const kinds = new Map<string, number>();
  for (const f of all) kinds.set(f.expr_kind ?? "not read", (kinds.get(f.expr_kind ?? "not read") ?? 0) + 1);
  if (kinds.size > 0) lines.push(`Kinds: ${[...kinds].map(([kind, n]) => `${kind} ${n}`).join(", ")}`);
  if (arith.length > 0) {
    lines.push(`Operations: ${[...new Set(arith.map((a) => a.op))].join(", ")}`);
    lines.push(`Operands: ${range(arith.map((a) => a.operand_count))} per item, ${range(arith.flatMap((a) => a.operand_digits))} digits`);
    const carry = arith.filter((a) => a.has_carry).length, borrow = arith.filter((a) => a.has_borrow).length, remainder = arith.filter((a) => a.has_remainder).length;
    lines.push(`With a carry ${carry}, a borrow ${borrow}, a remainder ${remainder}`);
  }
  const chains = flat.flatMap((f) => (f.chain ? [f.chain] : []));
  if (chains.length > 0) lines.push(`Chains: ${range(chains.map((c) => c.length))} terms, ${range(chains.map((c) => c.blank_count))} blanks`);
  return lines;
}

const limitText = (value: unknown): string => {
  if (!isObject(value)) return "";
  return Object.entries(value).map(([name, v]) => {
    if (isObject(v) && typeof v.min === "number" && typeof v.max === "number") return `${name} ${v.min === v.max ? v.min : `${v.min} to ${v.max}`}`;
    if (Array.isArray(v)) return `${name} ${v.join(", ")}`;
    return `${name} ${typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v)}`;
  }).join("; ");
};

/** Our rows' features, side by side with the pages': each row's shape, item count and limits. */
export function ourFeatures(sheet: Pick<SheetRow, "content">): OurSide[] {
  return (["front", "back"] as const).flatMap((side) => {
    const raw = sheet.content[side];
    if (!isObject(raw) || !Array.isArray(raw.rows)) return [];
    return [{ side, rows: raw.rows.filter(isObject).map((row) => ({
      id: String(row.id ?? ""), shape: String(row.shape ?? ""), items: typeof row.items === "number" ? row.items : null, limits: limitText(row.limits),
    })) }];
  });
}

/** The panel of one sheet. Reads only the pages it cites; a read that fails shows as a problem, never as a refusal. */
export async function referencePanel(sheet: Pick<SheetRow, "content" | "basis">, reader: ReferenceReader): Promise<ReferencePanel> {
  const { refs, unreadable } = citedRefs(sheet.basis);
  const asked = refs.slice(0, MOST_CITES);
  const rows = asked.length > 0 ? await reader.readRecords(asked.map((r) => r.ref)) : [];
  const byRef = new Map(rows.map((row) => [row.source_ref, row]));
  const pages = asked.map(({ ref, where }): CitedPage => {
    const row = byRef.get(ref);
    if (!row) return { sourceRef: ref, where, found: false, status: null, photo: null, noPhoto: null, markdown: null, features: [], problem: "The bank has no record of this page." };
    const photo = row.path ? reader.photoLink(row.path) : null;
    const seen = { sourceRef: ref, where, found: true, status: row.transcript_status, photo, noPhoto: photo ? null : row.path ? "no-store" as const : "no-path" as const };
    const read = validateReferenceRecord(row.transcript);
    if (!read.ok) return { ...seen, markdown: null, features: [], problem: "The record could not be read." };
    // One record that the views cannot handle shows as that page's problem; the other pages still show.
    try {
      return {
        ...seen, markdown: renderRecordToMarkdown(read.record),
        features: read.record.kind === "page" ? pageFeatures(read.record) : [`A contents chart of ${plural(read.record.topics.length, "topic")}`], problem: null,
      };
    } catch {
      return { ...seen, markdown: null, features: [], problem: "The record could not be shown." };
    }
  });
  return { unreadable, pages, ours: ourFeatures(sheet), cut: refs.length > MOST_CITES };
}
