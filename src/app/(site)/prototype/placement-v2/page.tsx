import type { Metadata } from "next";
import { Suspense } from "react";
import { UnicaRoot } from "@/ds";
import { PrototypeShell } from "./prototype-shell";

export const metadata: Metadata = {
  title: "Placement Test v2 — Design Prototype (UNI-320)",
  robots: { index: false, follow: false },
};

export default function PlacementV2PrototypePage() {
  return (
    <UnicaRoot>
      <Suspense fallback={null}>
        <PrototypeShell />
      </Suspense>
    </UnicaRoot>
  );
}
