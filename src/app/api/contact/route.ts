import { SUPPORT_EMAIL } from "@/lib/contact";
import { checkContact, contactEmail, type ContactResult } from "@/lib/contact-form";
import { contactLimit } from "@/lib/contact-limit";
import { sendEmail } from "@/lib/email-delivery";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad_json" } satisfies ContactResult, { status: 400 });
  }

  const check = checkContact(body);
  if (check.kind === "bot") return Response.json({ ok: true } satisfies ContactResult);
  if (check.kind === "invalid") return Response.json({ ok: false, error: "invalid", fields: check.fields } satisfies ContactResult, { status: 400 });

  try {
    if (!(await contactLimit(adminClient()).claim())) {
      console.error("[contact] site limit reached");
      return Response.json({ ok: false, error: "failed" } satisfies ContactResult, { status: 429 });
    }
  } catch (e) {
    console.error("[contact] limit", e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "failed" } satisfies ContactResult, { status: 503 });
  }

  const result = await sendEmail({ sender: { to: "savar" }, ...contactEmail(check.message, SUPPORT_EMAIL), log: { kind: "contact_message" } });
  if (result.status === "sent") {
    monitorProduct("contact.received");
    return Response.json({ ok: true } satisfies ContactResult);
  }
  console.error("[contact] email", result.status, result.error);
  return Response.json({ ok: false, error: result.status === "refused" ? "failed" : "unknown" } satisfies ContactResult, { status: 502 });
}
