"use client";

// /start/test counts as /start opening once its page renders (UNI-333): once ASSESSMENT_V2_ENABLED is `on`, /start sends
// a signed-out visitor on to it with the visit's query. It keeps the visit itself first, whichever of this effect and the
// root layout's VisitTags effect runs first: the ad step needs the visit's ID. A closed switch answers /start/test with a
// 404 and never mounts it, so that counts nothing.
import { useEffect } from "react";
import { keepThisVisit, startOpened } from "@/lib/start-visit";

export function useStartTestVisit(): void {
  useEffect(() => {
    keepThisVisit();
    startOpened();
  }, []);
}
