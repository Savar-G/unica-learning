import type { ReactNode } from "react";

export type ParentIconName =
  | "overview" | "workbooks" | "scan_pages" | "progress" | "maya" | "assessment" | "plan" | "settings"
  | "help" | "feedback" | "desk" | "updown" | "chevron" | "back" | "check" | "more" | "plus";

const PATHS: Record<ParentIconName, ReactNode> = {
  overview: <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z" />,
  workbooks: <><path d="M3 5.5c3-1 6-1 9 1 3-2 6-2 9-1V19c-3-1-6-1-9 1-3-2-6-2-9-1z" /><path d="M12 6.5V20" /></>,
  progress: <><rect x="4" y="12" width="4" height="8" rx="1" /><rect x="10" y="8" width="4" height="12" rx="1" /><rect x="16" y="4" width="4" height="16" rx="1" /></>,
  scan_pages: <><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" /></>,
  maya: <><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /><path d="M8 10h8M8 13h5" /></>,
  assessment: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="m9 12.5 2 2 4-4" /></>,
  plan: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  settings: <><path d="M4 7h9M19 7h1M4 17h3M13 17h7" /><circle cx="16" cy="7" r="2.5" /><circle cx="10" cy="17" r="2.5" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.3M12 17h.01" /></>,
  feedback: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  desk: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  updown: <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  back: <path d="m15 6-6 6 6 6" />,
  check: <path d="m7 12.5 3.2 3.2L17 9" />,
  more: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" />,
  plus: <path d="M12 5v14M5 12h14" />,
};

export function ParentIcon({ name, size = 20, className }: { name: ParentIconName; size?: number; className?: string }) {
  return (
    <svg className={className ?? "pd-icon"} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 2.6 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
