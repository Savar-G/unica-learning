"use client";

import type { ReactNode } from "react";

export function CheckList({ children }: { children: ReactNode }) {
  return (
    <div className="gap-list" onFocus={({ target }) => {
      if (!target.matches(":focus-visible")) return;
      const header = target.closest(".look-root")?.querySelector(".nav");
      if (header && target.getBoundingClientRect().top < header.getBoundingClientRect().bottom) {
        target.scrollIntoView({ block: "center", behavior: "instant" });
      }
    }}>
      {children}
    </div>
  );
}
