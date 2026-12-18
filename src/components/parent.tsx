import { Section, SectionHeader } from "@/ds";
import { PARENT_LEAD, PARENT_NOT_YOURS, PARENT_NOTE, PARENT_TITLE, PARENT_YOURS } from "@/lib/parent";
import { Knot, Rise } from "./drawn";
import "@/ds/styles/parent.css";

export function Parent() {
  return (
    <Section id="parent" aria-labelledby="parentT">
      <Knot />
      <Rise>
        <SectionHeader eyebrow="For parents" title={PARENT_TITLE} titleId="parentT" lead={PARENT_LEAD} />
      </Rise>
      <div className="duty">
        <ul className="duty-off" aria-label="What we do for you">
          {PARENT_NOT_YOURS.map(([job, how], i) => (
            <Rise as="li" key={job} d={i * 0.05}>
              <s>{job}</s>
              <span>{how}</span>
            </Rise>
          ))}
        </ul>
        <Rise className="duty-yours">
          <h3>Your part takes about two minutes.</h3>
          <ul>
            {PARENT_YOURS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p>{PARENT_NOTE}</p>
        </Rise>
      </div>
    </Section>
  );
}
