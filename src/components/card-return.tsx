"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { track } from "@/lib/track";

export function CardReturn() {
  const router = useRouter();
  useEffect(() => {
    const card = new URLSearchParams(window.location.search).get("card");
    if (card === "saved") router.replace("/thank-you?card=unconfirmed");
    if (card === "cancelled") {
      track("card_cancelled");
      router.replace("/thank-you?card=cancelled");
    }
  }, [router]);
  return null;
}
