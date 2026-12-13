import { PUBLIC_ASSESSMENT_GRADES } from "@/lib/public-assessment-grades";
import { JsonLd } from "@/components/json-ld";
import { pageJsonLd } from "@/lib/structured-data";
import { pageMetadata } from "@/lib/metadata";
import { BRAND } from "@/lib/site";
import { CurriculumPage } from "@/components/curriculum-page";

const PAGE = {
  path: "/curriculum",
  title: `The ${BRAND} curriculum`,
  description: `How ${BRAND} is built: a program for ${PUBLIC_ASSESSMENT_GRADES.label} that follows the BC math curriculum, with a guide to Kindergarten through Grade 9 skills.`,
};
export const metadata = pageMetadata(PAGE);

export default function Curriculum() {
  return (
    <>
      <JsonLd data={pageJsonLd(PAGE)} />
      <CurriculumPage />
    </>
  );
}
