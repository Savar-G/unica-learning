import { topicCodeParts } from "./level-names";

type Rec = Record<string, unknown>;

export interface FrozenOther { levelName: string; names: readonly string[]; position: number; topics: readonly Rec[] }

export interface BrokenLink { levelName: string; code: string; link: string; why: "order" | "missing" | "untested" | "retired" }

const linksOf = (topic: Rec): string[] => (Array.isArray(topic.buildsOn) ? topic.buildsOn.filter((link): link is string => typeof link === "string") : []);
const linkLevel = (link: string): string => topicCodeParts(link)?.levelName ?? "";
const testedIn = (topics: readonly Rec[]): Map<string, boolean> => new Map(topics.map((topic) => [String(topic.code), topic.tested === true]));
const why = (above: boolean, tested: boolean | undefined): BrokenLink["why"] | null =>
  !above ? "order" : tested === undefined ? "missing" : tested ? null : "untested";

function linksInto(others: readonly FrozenOther[], levelNames: readonly string[]): { levelName: string; position: number; code: string; link: string }[] {
  const names = new Set(levelNames);
  return others.flatMap((level) => level.topics.flatMap((topic) => linksOf(topic).filter((link) => names.has(linkLevel(link)))
    .map((link) => ({ levelName: level.levelName, position: level.position, code: String(topic.code), link }))));
}

export function linksFromAbove(others: readonly FrozenOther[], levelNames: readonly string[], position: number, mine: readonly { code: string; tested: boolean }[]): BrokenLink[] {
  const tested = new Map(mine.map((topic) => [topic.code, topic.tested]));
  return linksInto(others, levelNames).flatMap(({ position: from, ...link }) => {
    const broken = why(from > position, tested.get(link.link));
    return broken ? [{ ...link, why: broken }] : [];
  });
}

export function frozenNames(others: readonly FrozenOther[], levelName: string): Set<string> {
  const names = new Set(others.flatMap((level) => level.names));
  names.delete(levelName);
  return names;
}

export function linksIntoFrozen(topics: readonly Rec[], levelName: string, position: number, others: readonly FrozenOther[]): BrokenLink[] {
  return linksIntoNamed(topics, position, others, frozenNames(others, levelName));
}

function linksIntoNamed(topics: readonly Rec[], position: number, others: readonly FrozenOther[], frozen: ReadonlySet<string>): BrokenLink[] {
  return topics.flatMap((topic) => linksOf(topic).filter((link) => frozen.has(linkLevel(link))).flatMap((link) =>
    others.filter((level) => level.names.includes(linkLevel(link))).flatMap((level) => {
      const broken = why(level.position < position, testedIn(level.topics).get(link));
      return broken ? [{ levelName: level.levelName, code: String(topic.code), link, why: broken }] : [];
    })));
}

export function frozenHeaderName(header: unknown): string[] {
  const level = header && typeof header === "object" ? (header as Rec).level : undefined;
  const name = level && typeof level === "object" ? (level as Rec).name : undefined;
  return typeof name === "string" ? [name] : [];
}

export interface LevelPlace { position: number; retired: boolean }

export function linksBrokenByEdit(level: { levelName: string; names: readonly string[]; selfSnapshotName: string | null; topics: readonly Rec[] }, others: readonly FrozenOther[], from: LevelPlace, to: LevelPlace): { own: BrokenLink[]; others: BrokenLink[] } {
  if (to.retired) {
    return { own: [], others: from.retired ? [] : linksInto(others, level.names).map(({ levelName, code, link }) => ({ levelName, code, link, why: "retired" })) };
  }
  if (!from.retired && from.position === to.position) return { own: [], others: [] };
  const kept = (broken: BrokenLink) => from.retired || broken.why === "order";
  const outgoing = level.topics.map((topic) => ({ ...topic, buildsOn: linksOf(topic).filter((link) => linkLevel(link) !== level.selfSnapshotName) }));
  const mine = level.topics.map((topic) => ({ code: String(topic.code), tested: topic.tested === true }));
  return {
    own: linksIntoNamed(outgoing, to.position, others, new Set(others.flatMap((other) => other.names))).filter(kept),
    others: linksFromAbove(others, level.names, to.position, mine).filter(kept),
  };
}
