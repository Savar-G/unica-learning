import { useCallback, type ReactNode } from "react";

/** A bottom sheet on a phone, a centred dialog on a wider screen. A Close button, Esc and the backdrop close it. */
export function Sheet({ label, opener, onClose, children }: {
  label: string;
  opener?: HTMLButtonElement;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useCallback((d: HTMLDialogElement | null) => {
    if (!d) return;
    if (typeof d.showModal === "function" && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } } else d.setAttribute("open", "");
    // Focus never lands on Delete by itself.
    d.querySelector<HTMLElement>("[data-first-focus]")?.focus();
    return () => {
      if (d.open && typeof d.close === "function") d.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);
  return <dialog ref={ref} className="scan-sheet" aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="scan-sheet-bar"><button type="button" className="scan-sheet-x" aria-label="Close" onClick={onClose}><span aria-hidden="true">×</span></button></div>
    <div className="scan-sheet-body">{children}</div>
  </dialog>;
}
