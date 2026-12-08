import { isUuid } from "@/lib/assessment-store";
import { workbookPreviewPage } from "@/lib/assessment-v2-report/preview-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

export async function GET(_request: Request, { params }: RouteContext<"/api/account/report-preview/[id]/[page]">) {
  const { id, page } = await params;
  if (!isUuid(id) || !/^(0|[1-9]\d?)$/.test(page)) return new Response(null, { status: 404 });
  const parent = await parentId(await sessionClient());
  if (!parent) return new Response(null, { status: 401 });
  const db = adminClient();
  if (!db) return new Response(null, { status: 503 });
  const data = await workbookPreviewPage(db, parent, id, Number(page));
  if (!data) return new Response(null, { status: 404 });
  return new Response(Buffer.from(data, "base64"), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
