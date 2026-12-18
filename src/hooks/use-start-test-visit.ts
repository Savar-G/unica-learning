"use client";

import { useEffect } from "react";
import { keepThisVisit, startOpened } from "@/lib/start-visit";

export function useStartTestVisit(): void {
  useEffect(() => {
    keepThisVisit();
    startOpened();
  }, []);
}
