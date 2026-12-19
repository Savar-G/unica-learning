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
  "plant-trays": {
    prompt: "A nursery worker puts @a trays on one bench and @b trays on another. Each tray holds x seedlings. Write and simplify the total number of seedlings.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "relay-teams": {
    prompt: "A referee checks in @a teams at one gate and @b at another. Each team has x runners. Write and simplify the number of runners.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "market-crates": {
    prompt: "A grocer unloads @a crates from a van and @b crates from a truck. Each crate has x apples. Write and simplify the number of apples.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "library-boxes": {
    prompt: "A librarian unpacks @a boxes and @b loose books, then @c boxes and @d loose books. Each box holds x books. Write and simplify the total.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "market-total": {
    prompt: "A grocer has @a crates and @b loose pears on one cart and @c crates and @d loose pears on another. Each crate holds x pears. Write and simplify the total.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "event-difference": {
    prompt: "Each carton holds x cups. One vendor brings @a cartons and @b cups, then a carton and @c cups. Another brings @d cartons and @e cups. Write and simplify how many more the first brings.",
    first: "@ax + @b + (x + @c)", second: "@dx + @e", relation: "difference",
  },
  "gear-crates": {
    prompt: "A mechanic puts x washers plus @b extra in each of @a bins. There are @c spare washers on the bench. Write and simplify the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "lunch-kits": {
    prompt: "A cook packs @a boxes with x granola bars plus @b extra bars each. There are @c bars left on the counter. Write and simplify the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "garden-packs": {
    prompt: "A gardener packs @a bags with x bulbs and @b extra bulbs each. Another @c bulbs are on the bench. Write and simplify the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "bakery-orders": {
    prompt: "A baker packs @a boxes with x rolls plus @b extra rolls each, and @c boxes with x rolls plus @d extra each. Write and simplify the total.",
    first: "@a(x + @b)", second: "@c(x + @d)", relation: "sum",
  },
  "tank-shares": {
    prompt: "A keeper splits @a buckets of x L plus @b L among @c tanks. They split @d buckets plus @e L among @f other tanks. Write and simplify the volume in one tank from each set combined.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "fabric-shares": {
    prompt: "A tailor cuts @a rolls of x m plus @b m into @c equal lengths. They cut @d rolls plus @e m into @f other lengths. Write and simplify the total length of one cut from each set.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "soil-shares": {
    prompt: "A gardener shares @a bags of x kg plus @b kg among @c beds, and @d bags plus @e kg among @f other beds. Write and simplify the mass for one bed from each set combined.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "juice-shares": {
    prompt: "A cook shares @a bottles of x L plus @b L among @c pitchers, and @d bottles plus @e L among @f other pitchers. Write and simplify the volume in one pitcher from each set combined.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "dye-pairs": {
    prompt: "A dyer shares @a jugs of x L plus @b L among @c vats, and @d jugs plus @e L among @f other vats. Write and simplify the volume in two vats from each set.",
    first: "2((@ax + @b)/@c)", second: "2((@dx + @e)/@f)", relation: "sum",
  },
  "gravel-pairs": {
    prompt: "A builder splits @a bags of x kg plus @b kg into @c equal loads, and @d bags plus @e kg into @f other loads. Write and simplify the mass of two loads from each set.",
    first: "2((@ax + @b)/@c)", second: "2((@dx + @e)/@f)", relation: "sum",
  },
  "bike-rack": {
    prompt: "A mechanic takes @a bikes off a rack and sees @b left. Let x be the original number of bikes. Write an equation and find x.",
    first: "x - @a", second: "@b", relation: "equal",
  },
  "seed-shelf": {
    prompt: "A gardener takes @a seed packets from a shelf. There are @b packets left. Let x be the starting number of packets. Write an equation and find x.",
    first: "x - @a", second: "@b", relation: "equal",
  },
  "ribbon-cuts": {
    prompt: "A tailor cuts x m of ribbon into @a equal lengths. Each is @b m long. Write an equation and find x.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "paint-shares": {
    prompt: "A painter divides x L of paint equally among @a cans. Each can gets @b L. Write an equation and find x.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "trail-segments": {
    prompt: "A trail crew splits @a lengths of x m plus @b m of rope into @c equal pieces. It splits one length plus @e m into @f equal pieces of the same size. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "water-troughs": {
    prompt: "A keeper shares @a buckets of x L plus @b L equally among @c troughs. One bucket plus @e L fills @f more troughs to the same level. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "ribbon-bundles": {
    prompt: "A tailor cuts @a rolls of x m plus @b m into @c equal lengths. One roll plus @e m makes @f more lengths of the same size. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "irrigation-extra": {
    prompt: "A gardener shares @a cans of x L plus @b L among @c beds, and one can plus @e L among @f other beds. Each bed in the first set gets @g L more. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", gap: "@g", relation: "exceeds",
  },
  "garden-rental": {
    prompt: "A garden store rents out a cart for x hours. One plan charges $@a per hour plus $@b. Another charges $@c per hour plus $@d. Write an equation for equal costs and find x.",
    first: "@ax + @b", second: "@cx + @d", relation: "equal",
  },
  "studio-hire": {
    prompt: "A studio charges $@a per minute and a $@b fee. A second studio charges $@c per minute and a $@d fee. Both cost the same for x minutes. Write an equation and find x.",
    first: "@ax + @b", second: "@cx + @d", relation: "equal",
  },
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
    prompt: "Each ticket bundle holds x tickets. One clerk sells @a bundles and @b loose tickets, then a bundle and @c tickets. Another sells @d bundles and @e tickets. How many more did the first sell?",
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
    prompt: "A camp counselor shares x L of water equally among @a jugs. Each jug holds @b L. Write an equation and find x.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "camp-water-split": {
    prompt: "A camp counselor fills @a jugs with x L plus @b L each. The total equals half the water in @c jugs of x L each and @d L of extra water together. Write an equation and find x.",
    first: "@a(x + @b)", second: "(1/2)(@cx + @d)", relation: "equal",
  },
  "print-shop-equal": {
    prompt: "A print shop fills @c trays from @a stacks of x sheets and @b loose sheets. It fills @f more trays from one stack and @e loose sheets. Every tray holds the same number. Find x.",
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
