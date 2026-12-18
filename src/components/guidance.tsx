import { Section } from "@/ds";
import { Knot, Rise } from "./drawn";
import { GuidanceDemo } from "./guidance-demo";
import "@/ds/styles/guidance.css";

export function Guidance() {
  return (
    <Section id="guidance" aria-labelledby="guidanceT" className="gd">
      <Knot />
      <Rise className="gd-head">
        <p className="eyebrow">Help when they&apos;re stuck</p>
        <h2 id="guidanceT">Meet Maya, our AI Teaching Assistant.</h2>
        <p className="gd-lead">When your child is stuck on a workbook question, they call Maya and talk it through, one step at a time.</p>
      </Rise>
      <Rise>
        <GuidanceDemo />
      </Rise>
    </Section>
  );
}
