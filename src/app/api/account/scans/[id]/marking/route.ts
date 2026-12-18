import { scanJson } from "@/lib/scan-photo-server";

export async function PATCH() {
  return scanJson({ error: "refused" }, 403);
}
