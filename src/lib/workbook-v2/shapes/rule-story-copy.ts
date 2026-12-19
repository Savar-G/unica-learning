type Relation = "sum" | "difference" | "equal" | "exceeds";
interface RuleStory { setup: string; first: string; second: string; relation: Relation; gap?: number }

interface Copy {
  prompt: string;
  first: string;
  second: string;
  relation: Relation;
  gap?: string;
}

const copy: Record<string, Copy> = {
  "paper-packets": {
    prompt: "A studio assistant opens @a packets of paper in the morning and @b in the afternoon. Each holds x sheets. Write and simplify the total number of sheets.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "stage-lights": {
    prompt: "A stage crew brings @a boxes and @b loose lights, then @c boxes and @d loose lights. Each box holds x lights. Write and simplify the total number of lights.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "ticket-total": {
    prompt: "A box office clerk sets out @a bundles and @b loose tickets. Another clerk adds one bundle and @c loose tickets. Each bundle holds x tickets. Write and simplify the total.",
    first: "@ax + @b", second: "x + @c", relation: "sum",
  },
  "ticket-difference": {
    prompt: "One window sells @a bundles and @b loose tickets, then another bundle and @c tickets. A second window sells @d bundles and @e loose tickets. Each bundle holds x tickets. How many more did the first window sell?",
    first: "@ax + @b + (x + @c)", second: "@dx + @e", relation: "difference",
  },
  "paper-packets-extra": {
    prompt: "A studio assistant puts x sheets and @b extra in each of @a packets and sets aside @c loose sheets. Write and simplify the total number of sheets.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "paper-two-orders": {
    prompt: "A studio assistant makes @a packets with x sheets plus @b extra in each, and @c packets with x sheets plus @d extra in each. Write and simplify the total.",
    first: "@a(x + @b)", second: "@c(x + @d)", relation: "sum",
  },
  "label-shares": {
    prompt: "A studio assistant splits @a bundles and @b loose labels among @c trays, then @d bundles and @e loose labels among @f trays. Each bundle holds x labels. Write and simplify the number in one tray from each set together.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "label-pairs": {
    prompt: "A studio assistant splits @a bundles and @b loose labels into @c equal piles, then @d bundles and @e loose labels into @f equal piles. Each bundle holds x labels. There are two pairs, each with one pile from each set. Find the total labels.",
    first: "2((@ax + @b)/@c)", second: "2((@dx + @e)/@f)", relation: "sum",
  },
  "library-cart": {
    prompt: "A librarian takes @a books off a cart. There are @b books left. Let x be the starting number of books. Write an equation and find x.",
    first: "x - @a", second: "@b", relation: "equal",
  },
  "library-delivery": {
    prompt: "A librarian opens @a boxes of x books and adds @b loose books to the cart. The cart now holds @c books. Write an equation and find the number of books in each box.",
    first: "@ax + @b", second: "@c", relation: "equal",
  },
  "camp-water": {
    prompt: "A camp counselor splits x L of water equally among @a containers. One container holds @b L. Write an equation and find the starting amount of water.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "camp-water-split": {
    prompt: "A camp counselor fills @a jugs with x L plus @b L each. The total equals half the water in @c jugs of x L each and @d L of extra water together. Write an equation and find x.",
    first: "@a(x + @b)", second: "(1/2)(@cx + @d)", relation: "equal",
  },
  "print-shop-equal": {
    prompt: "A print shop divides @a stacks of x sheets plus @b sheets among @c trays, and one stack plus @e sheets among @f other trays. Each tray holds the same number of sheets. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "print-shop-extra": {
    prompt: "A print shop divides @a stacks of x sheets plus @b sheets among @c trays, and one stack plus @e sheets among @f other trays. Each tray in the first set holds @g extra sheets. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", gap: "@g", relation: "exceeds",
  },
  "booking-fees": {
    prompt: "An attendant offers two rates for x hours. One costs $@a per hour plus $@b. The other costs $@c per hour plus $@d. The bookings cost the same. Write an equation and find x.",
    first: "@ax + @b", second: "@cx + @d", relation: "equal",
  },
  "booking-time": {
    prompt: "An attendant charges $@a per hour for x hours plus @b extra hours. Another charges $@c per hour for x hours plus @d extra hours. The costs are equal. Write an equation and find x.",
    first: "@a(x + @b)", second: "@c(x + @d)", relation: "equal",
  },
};

export const hasRuleStoryCopy = (id: string): boolean => Object.hasOwn(copy, id);

function fields(pattern: string, value: string, found: Record<string, string>): boolean {
  const names = [...pattern.matchAll(/@[a-g]/g)].map(([name]) => name);
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/@[a-g]/g, "(\\d+(?:\\.\\d+)?)");
  const matches = new RegExp(`^${escaped}$`).exec(value)?.slice(1);
  return !!matches && names.every((name, i) => {
    found[name] ??= matches[i];
    return found[name] === matches[i];
  });
}

const fill = (pattern: string, values: Record<string, string>) => pattern.replace(/@[a-g]/g, name => values[name]);

export function ruleStoryPrompt(story: RuleStory): string | null {
  if (!hasRuleStoryCopy(story.setup)) return null;
  const spec = copy[story.setup];
  const values: Record<string, string> = {};
  return story.relation === spec.relation && fields(spec.first, story.first, values) && fields(spec.second, story.second, values) &&
    (!spec.gap || fields(spec.gap, String(story.gap), values)) ? fill(spec.prompt, values) : null;
}

export function readRuleStoryPrompt(prompt: string): RuleStory | null {
  for (const [setup, spec] of Object.entries(copy)) {
    const values: Record<string, string> = {};
    if (fields(spec.prompt, prompt, values)) return {
      setup, first: fill(spec.first, values), second: fill(spec.second, values), relation: spec.relation,
      ...(spec.gap && { gap: Number(fill(spec.gap, values)) }),
    };
  }
  return null;
}
