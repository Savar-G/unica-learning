import { useCallback, useRef } from "react";

function paint(meter: HTMLDivElement, level: number) {
  meter.setAttribute("aria-valuenow", String(Math.round(level * 100)));
  const bar = meter.firstElementChild;
  if (bar instanceof HTMLElement) bar.style.transform = `scaleX(${level})`;
}

export function useMicMeter() {
  const level = useRef(0);
  const meter = useRef<HTMLDivElement | null>(null);

  const attach = useCallback((node: HTMLDivElement | null) => {
    meter.current = node;
    if (node) paint(node, level.current);
  }, []);

  const setLevel = useCallback((next: number) => {
    if (next === level.current) return;
    level.current = next;
    if (meter.current) paint(meter.current, next);
  }, []);

  return { attach, setLevel };
}

export function MicMeter({ className, attach }: { className: string; attach(node: HTMLDivElement | null): void }) {
  return (
    <div ref={attach} className={className} role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
      <span />
    </div>
  );
}
