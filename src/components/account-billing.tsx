import { ParentIcon } from "@/components/parent-icons";
import { ListRow, ParentCard, StatusTag, type StatusTone } from "@/components/parent-ui";
import { planDay } from "@/components/plan-text";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import type { FamilyBilling, FamilyInvoice, InvoiceStatus } from "@/lib/billing";
import type { FamilyZone } from "@/lib/family-time";

const STATUS: Record<InvoiceStatus, string> = { paid: "Paid", no_charge: "No charge", due: "Due", not_paid: "Not paid", cancelled: "Cancelled" };
const TONE: Record<InvoiceStatus, StatusTone> = { paid: "good", no_charge: "neutral", due: "attention", not_paid: "attention", cancelled: "neutral" };
const amount = ({ cents, currency }: FamilyInvoice) => `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;

function Unavailable({ children }: { children: string }) {
  return <p role="alert" className="acct-alert">{children} Try again soon, or email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>;
}

function Invoices({ invoices, zone }: { invoices: FamilyInvoice[]; zone: FamilyZone }) {
  if (invoices.length === 0) return <p>No invoices yet.</p>;
  return (
    <div className="pd-rows pd-invoices">
      {invoices.map((invoice) => {
        const day = planDay(invoice.at, zone);
        const word = invoice.status === "paid" || invoice.status === "no_charge" ? "Receipt" : "Invoice";
        const meta = `${word} for ${invoice.childName}, ${amount(invoice)}`;
        const status = <StatusTag tone={TONE[invoice.status]}>{STATUS[invoice.status]}</StatusTag>;
        return invoice.receiptUrl
          ? (
            <a key={invoice.id} className="pd-row" data-lead="none" href={invoice.receiptUrl} target="_blank" rel="noopener noreferrer" aria-label={`${word} for ${invoice.childName}, ${day}, ${amount(invoice)}, ${STATUS[invoice.status]} (opens in a new tab)`}>
              <span className="pd-row-text"><span className="pd-row-title">{day}</span><span className="pd-row-meta">{meta}</span></span>
              <span className="pd-row-status">{status}</span>
              <ParentIcon name="chevron" size={16} className="pd-row-chev" />
            </a>
          )
          : <ListRow key={invoice.id} title={day} meta={meta} status={status} />;
      })}
    </div>
  );
}

export function AccountBilling({ billing, zone }: { billing: FamilyBilling; zone: FamilyZone }) {
  return (
    <ParentCard title="Invoices" labelledBy="pb-invoices" className="pb-invoices">
      {billing.state === "unavailable"
        ? <Unavailable>We cannot load billing now.</Unavailable>
        : billing.invoices.state === "loaded"
          ? <Invoices invoices={billing.invoices.invoices} zone={zone} />
          : <Unavailable>We cannot load billing now, so your invoices do not show.</Unavailable>}
    </ParentCard>
  );
}
