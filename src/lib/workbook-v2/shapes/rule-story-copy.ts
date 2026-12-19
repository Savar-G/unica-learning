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
    prompt: "A nursery worker puts @a trays on one bench and @b trays on another. Each tray holds x seedlings. Write and simplify an expression for the total number of seedlings.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "relay-teams": {
    prompt: "A referee checks in @a teams at one gate and @b at another. Each team has x runners. Write and simplify an expression for the number of runners.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "market-crates": {
    prompt: "A grocer unloads @a crates from a van and @b crates from a truck. Each crate has x apples. Write and simplify an expression for the number of apples.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "library-boxes": {
    prompt: "A librarian unpacks @a boxes and @b loose books, then @c boxes and @d loose books. Each box holds x books. Write and simplify an expression for the total.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "market-total": {
    prompt: "A grocer has @a crates and @b loose pears on one cart and @c crates and @d loose pears on another. Each crate holds x pears. Write and simplify an expression for the total.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "event-difference": {
    prompt: "Each carton holds x cups. One vendor brings @a cartons and @b cups, then a carton and @c cups. Another brings @d cartons and @e cups. Write and simplify an expression for how many more cups the first brings.",
    first: "@ax + @b + (x + @c)", second: "@dx + @e", relation: "difference",
  },
  "gear-crates": {
    prompt: "A mechanic fills @a bins. Each bin contains x washers and @b extra washers. There are @c spare washers on the bench. Write and simplify an expression for the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "lunch-kits": {
    prompt: "A cook packs @a boxes. Each box contains x granola bars and @b extra bars. There are @c bars left on the counter. Write and simplify an expression for the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "garden-packs": {
    prompt: "A gardener packs @a bags with x bulbs and @b extra bulbs each. Another @c bulbs are on the bench. Write and simplify an expression for the total.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "bakery-orders": {
    prompt: "A baker fills @a boxes with x rolls and @b extra rolls per box. The baker fills @c more boxes with x rolls and @d extra rolls per box. Write and simplify an expression for the total.",
    first: "@a(x + @b)", second: "@c(x + @d)", relation: "sum",
  },
  "tank-shares": {
    prompt: "Each bucket has x L of water. Pool @a buckets and @b extra L for @c tanks. Pool @d buckets and @e extra L for @f other tanks. Share equally in each set. Simplify an expression for the total in one tank from each set.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "fabric-shares": {
    prompt: "Each roll holds x m of fabric. Join @a rolls and @b extra m for @c equal pieces. Join @d rolls and @e extra m for @f equal pieces. Simplify an expression for the length of one piece from each set together.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "soil-shares": {
    prompt: "Each bag has x kg of soil. Share @a bags and @b extra kg equally among @c beds. Share @d bags and @e extra kg equally among @f other beds. Simplify an expression for the soil in one bed from each set together.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "juice-shares": {
    prompt: "Each bottle holds x L of juice. Share @a bottles and @b extra L equally among @c pitchers. Share @d bottles and @e extra L equally among @f others. Simplify an expression for the combined amount in one pitcher from each set.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "dye-pairs": {
    prompt: "Each jug has x L of dye. Share @a jugs and @b extra L equally among @c vats. Share @d jugs and @e extra L equally among @f others. Simplify an expression for the total in two vats from each set.",
    first: "2((@ax + @b)/@c)", second: "2((@dx + @e)/@f)", relation: "sum",
  },
  "gravel-pairs": {
    prompt: "Each bag has x kg of gravel. Divide @a bags and @b extra kg into @c equal loads. Divide @d bags and @e extra kg into @f equal loads. Simplify an expression for the total mass of two loads from each set.",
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
    prompt: "A painter shares x L of paint among @a cans, with @b L per can. Write an equation and find x.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "trail-segments": {
    prompt: "A trail crew joins @a ropes of x m each and a separate @b m piece, then cuts @c equal lengths. One rope and @e extra m make @f lengths of the same size. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "water-troughs": {
    prompt: "A keeper pools @a buckets of x L each and adds @b L of water for @c troughs. One bucket and @e extra L supply @f more troughs. Every trough receives the same volume. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "ribbon-bundles": {
    prompt: "A tailor joins @a rolls of x m each and @b extra m of ribbon, then cuts @c equal lengths. One roll and @e extra m make @f lengths of the same size. Write an equation and find x.",
    first: "(@ax + @b)/@c", second: "(x + @e)/@f", relation: "equal",
  },
  "irrigation-extra": {
    prompt: "Each can holds x L of water. Share @a cans and @b extra L equally among @c beds. Share one can and @e extra L equally among @f other beds. Each bed in the first set gets @g L more. Write an equation and find x.",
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
    prompt: "A studio assistant opens @a packets of paper in the morning and @b in the afternoon. Each holds x sheets. Write and simplify an expression for the total number of sheets.",
    first: "@ax", second: "@bx", relation: "sum",
  },
  "stage-lights": {
    prompt: "Two crews bring supplies. One brings @a boxes and @b loose lights. The other brings @c boxes and @d loose lights. Each box holds x lights. Write and simplify an expression for the total number of lights.",
    first: "@ax + @b", second: "@cx + @d", relation: "sum",
  },
  "ticket-total": {
    prompt: "A box office clerk sets out @a bundles and @b loose tickets. Another clerk adds one bundle and @c loose tickets. Each bundle holds x tickets. Write and simplify an expression for the total.",
    first: "@ax + @b", second: "x + @c", relation: "sum",
  },
  "ticket-difference": {
    prompt: "Each ticket bundle holds x tickets. One clerk sells @a bundles and @b loose tickets, then a bundle and @c tickets. Another sells @d bundles and @e tickets. Write and simplify an expression for how many more tickets the first clerk sold.",
    first: "@ax + @b + (x + @c)", second: "@dx + @e", relation: "difference",
  },
  "paper-packets-extra": {
    prompt: "A classroom helper fills @a packets. Each packet contains x sheets and @b extra sheets. There are also @c loose sheets. Write and simplify an expression for the total number of sheets.",
    first: "@a(x + @b)", second: "@c", relation: "sum",
  },
  "paper-two-orders": {
    prompt: "A print shop makes @a packets with x sheets and @b extra sheets per packet. It makes @c more packets with x sheets and @d extra sheets per packet. Simplify an expression for the total.",
    first: "@a(x + @b)", second: "@c(x + @d)", relation: "sum",
  },
  "label-shares": {
    prompt: "Each bundle holds x labels. Share @a bundles and @b loose labels equally among @c trays. Share @d bundles and @e loose labels equally among @f other trays. Simplify an expression for the labels in one tray from each set together.",
    first: "(@ax + @b)/@c", second: "(@dx + @e)/@f", relation: "sum",
  },
  "label-pairs": {
    prompt: "Each bundle holds x labels. Divide @a bundles and @b loose labels into @c equal piles, and @d bundles and @e loose labels into @f equal piles. Simplify an expression for the total labels in two piles from each set.",
    first: "2((@ax + @b)/@c)", second: "2((@dx + @e)/@f)", relation: "sum",
  },
  "library-cart": {
    prompt: "A librarian takes @a books off a cart. There are @b books left. Let x be the starting number of books. Write an equation and find x.",
    first: "x - @a", second: "@b", relation: "equal",
  },
  "library-delivery": {
    prompt: "An empty cart receives all the books from @a boxes of x books each, plus @b loose books. The cart now holds @c books. Write an equation and find x.",
    first: "@ax + @b", second: "@c", relation: "equal",
  },
  "camp-water": {
    prompt: "A camp leader shares x L of water equally among @a jugs. Each jug receives @b L. Write an equation and find x.",
    first: "x/@a", second: "@b", relation: "equal",
  },
  "camp-water-split": {
    prompt: "A water station pours x L and @b extra L into each of @a jugs. The total is half the combined volume of @c jugs of x L each and @d extra L. Write an equation and find x.",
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
    prompt: "A hall offers two booking plans for x hours. Plan A costs $@a per hour plus $@b. Plan B costs $@c per hour plus $@d. The plans cost the same. Write an equation and find x.",
    first: "@ax + @b", second: "@cx + @d", relation: "equal",
  },
  "booking-time": {
    prompt: "One bike rental charges $@a per hour for x hours plus @b extra hours. Another charges $@c per hour for x hours plus @d extra hours. The costs are equal. Write an equation and find x.",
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
const moneyForPrint = (prompt: string) => prompt.replace(/(\$\d+\.\d)(?!\d)/g, amount => amount + "0");
const moneyForReadback = (prompt: string) => prompt.replace(/(\$\d+\.\d)0(?!\d)/g, "$1");

export function ruleStoryPrompt(story: RuleStory): string | null {
  if (!hasRuleStoryCopy(story.setup)) return null;
  const spec = copy[story.setup];
  const values: Record<string, string> = {};
  return story.relation === spec.relation && fields(spec.first, story.first, values) && fields(spec.second, story.second, values) &&
    (!spec.gap || fields(spec.gap, String(story.gap), values)) ? moneyForPrint(fill(spec.prompt, values)) : null;
}

export function readRuleStoryPrompt(prompt: string): RuleStory | null {
  for (const [setup, spec] of Object.entries(copy)) {
    const values: Record<string, string> = {};
    if (fields(spec.prompt, moneyForReadback(prompt), values)) return {
      setup, first: fill(spec.first, values), second: fill(spec.second, values), relation: spec.relation,
      ...(spec.gap && { gap: Number(fill(spec.gap, values)) }),
    };
  }
  return null;
}
