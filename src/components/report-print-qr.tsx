import { WEBSITE } from "@/lib/contact";
import { fillWording } from "@/lib/report-wording";
import { qrSquares } from "@/lib/workbook-v2/layout/qr";

export function ReportPrintQr({ href }: { href: string }) {
  const origin = `https://${WEBSITE}`;
  const url = new URL(href, origin);
  if (url.origin !== origin || !url.pathname.startsWith("/account/report/")) return null;
  const words = fillWording("next.paperScan", { planLink: url.href.slice("https://".length) });
  if (!words) return null;
  const ink = qrSquares({ x: 0, y: 0, w: 100, h: 100 }, url.href);
  if (typeof ink === "string") return null;
  return <div className="report-v2-print-only report-v2-print-qr">
    <svg width="100" height="100" viewBox="0 0 100 100" shapeRendering="crispEdges" aria-hidden="true">
      <rect width="100" height="100" fill="white" />
      {ink.map((mark, index) => {
        if (mark.kind !== "fill") return null;
        const { x, y, w, h } = mark.rect;
        return <rect key={index} x={x} y={y} width={w} height={h} fill={mark.color} />;
      })}
    </svg>
    <a href={url.href}>{words}</a>
  </div>;
}
