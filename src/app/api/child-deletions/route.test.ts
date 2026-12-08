import { afterEach, beforeEach, expect, it, vi } from "vitest";
const f=vi.hoisted(()=>({db:vi.fn(),retry:vi.fn(),unclaimed:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase-auth",()=>({adminClient:f.db}));
vi.mock("@/lib/child-delete-server",()=>({retryChildDeletions:f.retry}));
vi.mock("@/lib/assessment-v2-attempt/cleanup",()=>({deleteExpiredUnclaimedV2Attempts:f.unclaimed,supabaseUnclaimedCleanupStore:()=>({})}));
import { GET } from "./route";
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv("CRON_SECRET","test-secret");f.db.mockReturnValue({});f.retry.mockResolvedValue({deleted:1,pending:0,failed:0});f.unclaimed.mockResolvedValue({ok:true,dry:false,deleted:4});});
afterEach(()=>{vi.unstubAllEnvs();});
const authed=()=>GET(new Request("https://unica.test/api/child-deletions",{headers:{authorization:"Bearer test-secret"}}));
it("requires the cron secret before reading or changing a family",async()=>{
 expect((await GET(new Request("https://unica.test/api/child-deletions"))).status).toBe(401);
 expect(f.retry).not.toHaveBeenCalled();
 expect(f.unclaimed).not.toHaveBeenCalled();
});
it("retries only durable child requests, deletes unclaimed v2 tests, and reports failures",async()=>{
 expect(await (await authed()).json()).toEqual({ok:true,deleted:1,pending:0,failed:0,unclaimedV2Deleted:4});
});
it("keeps the child deletion counts and fails the run (500 for the Sentry check-in) when the unclaimed v2 cleanup fails",async()=>{
 f.unclaimed.mockRejectedValue(new Error("down"));
 const response=await authed();
 expect(response.status).toBe(500);
 expect(await response.json()).toEqual({ok:false,deleted:1,pending:0,failed:0,unclaimedV2Deleted:null});
});
