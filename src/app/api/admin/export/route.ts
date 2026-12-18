import { EXPORT_TYPES, exportFileName, exportStream, parseExportRequest } from "@/lib/admin-export";
import { demoExportReader } from "@/lib/admin-export-demo";
import { adminSession, exportReader } from "@/lib/admin-store";

export const maxDuration = 60;

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const demo = query.get("demo") === "1" && process.env.NODE_ENV === "development";
  const admin = demo ? null : await adminSession();
  if (!demo && !admin) return new Response("Not found", { status: 404 });
  const req = parseExportRequest(query);
  if (!req) return new Response("Bad request", { status: 400 });
  const failed = (e: unknown) => console.error("[admin] export failed", req.dataset, e instanceof Error ? e.message : e);
  let body: ReadableStream<Uint8Array>;
  try {
    body = await exportStream(admin ? exportReader(admin) : demoExportReader(), req, failed);
  } catch (e) {
    failed(e);
    return new Response("The export could not read the database. Try again.", { status: 503, headers: { "cache-control": "no-store" } });
  }
  return new Response(body, {
    headers: {
      "content-type": EXPORT_TYPES[req.format],
      "content-disposition": `attachment; filename="${exportFileName(req, new Date())}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
