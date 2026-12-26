import Image from "next/image";
import { Section, SectionHeader } from "@/ds";
import { SAMPLE_CHILDREN, type SampleChild } from "@/lib/sample-children";
import { Knot, Rise } from "./drawn";
import { PageDeck } from "./page-deck";
import "@/ds/styles/personalization.css";

const TITLE = "Same grade. Different program.";

export function Personalization() {
  return (
    <Section id="personal" aria-labelledby="personalT" className="pz">
      <Knot />
      <Rise>
        <SectionHeader eyebrow="Personalized for your child" title={TITLE} titleId="personalT" />
      </Rise>
      <Fork />
    </Section>
  );
}

function Lines({ child }: { child: SampleChild }) {
  const her = child.she === "she" ? "Her" : "His";
  const lines: [string, string][] = [
    [`Where ${child.she} is`, child.level],
    ["Likes to learn with", child.learnsWith],
    [`${her} next book`, child.nextBook],
  ];
  return (
    <dl className="pz-lines">
      {lines.map(([label, text]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

function Who({ child }: { child: SampleChild }) {
  return (
    <div className="pz-who">
      <span className={`pz-dot pz-dot-${child.id}`} aria-hidden="true" />
      <h3>{child.name}</h3>
    </div>
  );
}

function Fork() {
  return (
    <div className="pz-fork">
      <Rise className="pz-start">
        <span className="eyebrow">Meet Leah and Kai</span>
        <p>Leah and Kai are in the same Grade 3 class. Leah needs to catch up. Kai is ready to move ahead.</p>
      </Rise>
      <svg className="pz-branch" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
        <path d="M200 0 C200 30 100 30 100 60 M200 0 C200 30 300 30 300 60" />
      </svg>
      <div className="pz-forks">
        {(["a", "b"] as const).map((id, i) => (
          <Rise key={id} d={i * 0.08} className="pz-row">
            <div className="pz-thumb"><PageDeck id={id} name={SAMPLE_CHILDREN[id].name} pages={PAGES[id].map((alt, n) => <SheetImage key={n} src={`/samples/${FILES[id][n]}.webp`} alt={alt} />)} /></div>
            <div>
              <Who child={SAMPLE_CHILDREN[id]} />
              <Lines child={SAMPLE_CHILDREN[id]} />
            </div>
          </Rise>
        ))}
      </div>
    </div>
  );
}

const FILES = {
  a: ["leah-borrowing", "leah-across-zero", "leah-across-zero-practice", "leah-add-subtract"],
  b: ["kai-multiplying", "kai-multiplying-practice", "kai-division", "kai-long-division"],
} as const;

const PAGES: Record<"a" | "b", string[]> = {
  a: [
    "A page from Leah's workbook on subtracting two-digit numbers with borrowing: a worked example, 63 − 45 = 18, then six questions.",
    "A page from Leah's workbook on borrowing across a zero: a worked example, 403 − 168 = 235, then six questions.",
    "A practice page from Leah's workbook: eight questions on borrowing across a zero, like 503 − 174 and 700 − 278.",
    "A mixed page from Leah's workbook: eight two-digit questions, where she looks at the sign and adds or subtracts.",
  ],
  b: [
    "A page from Kai's workbook on two-digit multiplication: a worked example, 45 × 5 = 225, with the carrying shown, then six questions.",
    "A practice page from Kai's workbook: eight two-digit multiplications, like 65 × 3 and 94 × 8.",
    "A page from Kai's workbook that introduces division: a worked example, then seven missing numbers, like 3 times what makes 15.",
    "A long division page from Kai's workbook: six questions, like 32 ÷ 2 and 68 ÷ 4, with space to work below each one.",
  ],
};

function SheetImage({ src, alt }: { src: string; alt: string }) {
  return <Image className="pz-sheet" src={src} alt={alt} width={900} height={1165} sizes="(max-width: 699px) 92vw, 644px" />;
}
