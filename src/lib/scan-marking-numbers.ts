// The pinned Book 1 planners (workbook-book1-pinned.ts) read old commits that import this path, and resolve it in today's
// tree. No code uses it now: exactNumber lives in the workbook contract. It goes with the v1 delete (UNI-277).
export { exactNumber } from "@/lib/workbook-v2/contract";
