import { pageMetadata } from "@/lib/metadata";
import { JsonLd } from "@/components/json-ld";
import { pageJsonLd } from "@/lib/structured-data";
import { SupportPage } from "@/components/support-page";
import { ASSESSMENT_ELIGIBILITY, DELIVERY_AREA } from "@/lib/site";
import { ContactForm } from "@/components/contact-form";

const PAGE = {
  path: "/contact",
  title: "Contact us",
  description: "Questions about the free math assessment, plans or your account? Send us a message and we will reply by email.",
};
export const metadata = pageMetadata(PAGE);

export default function Contact() {
  return (
    <SupportPage label="Contact" title="Get in touch.">
      <JsonLd data={pageJsonLd(PAGE, "ContactPage")} />
      <p className="lead">{ASSESSMENT_ELIGIBILITY} The paid program follows the BC curriculum. We deliver workbooks across {DELIVERY_AREA}.</p>
      <p>Have a question about your child’s assessment, a plan or your account? Send us a message and we’ll reply by email.</p>
      <ContactForm />
    </SupportPage>
  );
}
