"use client";

// External (Email security scanners): trigger unsubscribe via client POST instead of GET so prefetching link scanners do not auto-unsubscribe.
import { useEffect, useState, type ReactNode } from "react";
import { track } from "@/lib/track";

type Status = "idle" | "working" | "done" | "failed";

export function Unsubscribe({ token, done, failed, working = "Turning off reminders…" }: { token: string; done: ReactNode; failed: ReactNode; working?: string }) {
  const [status, setStatus] = useState<Status>("idle");
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      setStatus("working");
      fetch(`/api/unsubscribe?t=${encodeURIComponent(token)}`, { method: "POST" })
        .then((res) => (res.ok ? "done" : "failed"))
        .catch(() => "failed" as const)
        .then((s) => {
          if (!live) return;
          setStatus(s);
          track("unsubscribe", { status: s });
        });
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [token, round]);

  if (status === "idle") return null;
  if (status === "working") return <h1 role="status">{working}</h1>;
  if (status === "done") return <div role="status">{done}</div>;
  return (
    <div role="alert">
      {failed}
      <p><button className="btn" type="button" onClick={() => setRound((n) => n + 1)}>Try again <span className="arr">→</span></button></p>
    </div>
  );
}
