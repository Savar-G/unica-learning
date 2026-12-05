import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { claimLinkReadRoute } from "@/lib/assessment-v2-attempt/claim-link";
import { claimLinkServerDeps } from "@/lib/assessment-v2-attempt/claim-link-server";

// /start/save posts the token from its fragment here (UNI-345) to show what the link will save. It changes nothing, so a
// mail scanner that opens the link cannot use it. The token rides in the JSON body, never in the address.
export async function POST(request: Request) {
  return claimLinkReadRoute(request, () => assessmentV2Access(), claimLinkServerDeps);
}
