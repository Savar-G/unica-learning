import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { scanSession } from "@/lib/scan-photo-server";
import { markingAccess, readScanMarking } from "@/lib/scan-marking-server";
import { isUuid } from "@/lib/workbook-content";
import { ParentPage } from "@/components/parent-ui";
import { ScanPageResults } from "@/components/scan-page-results";
import { SupportPage } from "@/components/support-page";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { readScanResultsPage } from "@/lib/scan-page-results-server";
import { resultsTitle } from "@/lib/scan-page-results";
import { marksReadyEmailOn, marksSeen } from "@/lib/marks-ready-server";

export default async function ScanResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await scanSession(), { id } = await params;
  if (!isUuid(id) || !await markingAccess(session.admin, session.parent, process.env, { photo: id })) notFound();
  const result = await readScanMarking(session.admin, session.parent, id);
  if (!result || !await session.active()) notFound();
  const data = await readScanResultsPage(session.admin, session.parent, id, result);
  if (!data) notFound();
  if (!await session.active()) notFound();
  if (marksReadyEmailOn()) after(() => marksSeen(session.admin, session.parent, { photo: id }));
  const key = `${session.parent}:${id}:${JSON.stringify(data.questions)}`;
  const refresh = (size: string) => <form action={`/account/scan/results/${id}`}><button type="submit" className={`btn ghost${size} scan-result-refresh`}>Refresh results</button></form>;
  if (await parentDashboard()) {
    return <ParentPage title={resultsTitle(data)} parent={{ label: "Scan pages", href: "/account/scan" }}>
      <div id="page-results"><ScanPageResults key={key} photo={id} parent={session.parent} data={data} photoAction={{ label: "Take another photo", href: "/account/scan" }} /></div>
      <div className="spr-foot">{refresh(" sm")}</div>
    </ParentPage>;
  }
  return <SupportPage label="" title=""><div>
    <Link href="/account/scan">Back to Scan pages</Link>
    <div id="page-results"><ScanPageResults key={key} photo={id} parent={session.parent} data={data} /></div>
    <p><Link className="scan-link" href="/account/scan">Take another photo</Link></p>
    {refresh("")}
  </div></SupportPage>;
}
