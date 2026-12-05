import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { claimLinkUseRoute } from "@/lib/assessment-v2-attempt/claim-link";
import { claimLinkServerDeps } from "@/lib/assessment-v2-attempt/claim-link-server";

/** At most 300 s: the finish claim it takes lives 5 minutes, so it always outlives the route. */
export const maxDuration = 300;

// The button on /start/save posts here (UNI-345), with the token in the JSON body (the link keeps it in its fragment, so
// no address or log line holds it). Opening the link only shows that page, so a mail scanner cannot use it. This saves
// the report to the account of the link's email (made for a new email), signs the parent in on this device and answers
// the report's address. A refused click answers its reason, which the page shows in place; it writes no family.
export async function POST(request: Request) {
  return claimLinkUseRoute(request, () => assessmentV2Access(), claimLinkServerDeps);
}
