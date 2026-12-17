"use client";

// Page-level motion: in-view reveals, the swapping word chip, the pencil thread
// that connects every section, and capped parallax drift. Renders nothing.
import { useEffect } from "react";

const NS = "http://www.w3.org/2000/svg";

export function Motion() {
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cleanups: (() => void)[] = [];

    // reveals
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
      }),
      { threshold: 0.18, rootMargin: "0px 0px -6% 0px" },
    );
    document.querySelectorAll(".rise, [data-io], .draw, .report, .mark").forEach((el) => io.observe(el));
    const hero = document.querySelector(".hero");
    requestAnimationFrame(() => hero?.classList.add("is-in"));
    cleanups.push(() => io.disconnect());

    // pencil thread
    const main = document.getElementById("main");
    let len = 0;
    let firstY = 0;
    let lastY = 0;
    let knots: { element: HTMLElement; top: number; x: number; y: number }[] = [];
    const svg = document.createElementNS(NS, "svg");
    const path = document.createElementNS(NS, "path");
    const tip = document.createElementNS(NS, "circle");
    svg.setAttribute("class", "thread");
    svg.setAttribute("aria-hidden", "true");
    tip.setAttribute("class", "tip");
    tip.setAttribute("r", "3.2");
    svg.append(path, tip);
    main?.prepend(svg);
    cleanups.push(() => svg.remove());

    const build = () => {
      len = 0;
      if (!main || getComputedStyle(svg).display === "none") return;
      const mr = main.getBoundingClientRect();
      svg.setAttribute("width", String(mr.width));
      svg.setAttribute("height", String(main.scrollHeight));
      svg.style.height = `${main.scrollHeight}px`;
      knots = Array.from(main.querySelectorAll<HTMLElement>("[data-thread]"), (element) => {
        const r = element.getBoundingClientRect();
        const top = r.top - mr.top;
        return { element, top, x: r.left + r.width / 2 - mr.left, y: top + r.height / 2 };
      });
      if (knots.length < 2) return;
      firstY = knots[0].y;
      lastY = knots[knots.length - 1].y;
      const x0 = knots[0].x;
      let d = `M${x0} ${firstY}`;
      knots.slice(1).forEach((p, i) => {
        const prev = knots[i];
        const dy = p.y - prev.y;
        const amp = Math.min(34, Math.max(6, x0 - 4)) * (i % 2 ? -1 : 1);
        d += ` C${prev.x + amp} ${prev.y + dy * 0.38} ${p.x - amp} ${p.y - dy * 0.42} ${p.x} ${p.y}`;
      });
      path.setAttribute("d", d);
      len = path.getTotalLength();
      path.style.strokeDasharray = String(len);
      onScroll();
    };

    // The thread is nearly vertical. Start at the same fraction of its length and correct by the
    // remaining height. Only tight bends need a binary search to reach subpixel accuracy.
    const pointAtY = (y: number) => {
      if (y >= lastY) return { drawn: len, pt: path.getPointAtLength(len) };
      if (y <= firstY) return { drawn: 0, pt: path.getPointAtLength(0) };
      let lo = 0;
      let hi = len;
      let drawn = len * ((y - firstY) / (lastY - firstY));
      for (let i = 0; ; i++) {
        const pt = path.getPointAtLength(drawn);
        const delta = y - pt.y;
        if (Math.abs(delta) < 0.1 || hi - lo < 0.1) return { drawn, pt };
        if (delta > 0) lo = drawn;
        else hi = drawn;
        drawn = i === 0 ? Math.max(lo, Math.min(hi, drawn + delta)) : (lo + hi) / 2;
      }
    };

    const onScroll = () => {
      if (!main || !len) return;
      const mr = main.getBoundingClientRect();
      const vh = window.innerHeight;
      // The tip follows a line 62% down the viewport. The last knots sit below that line even at the
      // bottom of the page, so the leftover distance is added over the last part of the scroll.
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
      const s = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      const atBottom = vh * 0.62 - (mr.top + window.scrollY) + maxScroll;
      const y = vh * 0.62 - mr.top + Math.max(0, lastY - atBottom) * s ** 4;
      const { drawn, pt } = pointAtY(reduce || s >= 0.999 ? lastY : y);
      path.style.strokeDashoffset = String(len - drawn);
      tip.setAttribute("cx", String(pt.x));
      tip.setAttribute("cy", String(pt.y));
      knots.forEach(({ element, top }) => {
        element.style.background = top <= pt.y + 2 ? "var(--graphite)" : "#fff";
      });
    };

    // drift
    const drifts = Array.from(document.querySelectorAll<HTMLElement>(".drift, .fl[data-speed]"));
    const drift = () => {
      const vh = window.innerHeight;
      drifts.forEach((el) => {
        const r = el.getBoundingClientRect();
        const s = parseFloat(el.dataset.speed || "0");
        const y = reduce ? 0 : Math.max(-70, Math.min(70, (r.top + r.height / 2 - vh / 2) * s));
        const rot = getComputedStyle(el).getPropertyValue("--r").trim() || "0deg";
        el.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0) rotate(${rot})`;
      });
    };

    let ticking = false;
    const scroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { onScroll(); drift(); ticking = false; });
    };
    const resize = () => { build(); drift(); };
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", resize);
    window.addEventListener("load", resize);
    document.fonts?.ready.then(resize);
    const ro = new ResizeObserver(() => build());
    if (main) ro.observe(main);
    cleanups.push(() => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", resize);
      window.removeEventListener("load", resize);
      ro.disconnect();
    });
    resize();

    return () => cleanups.forEach((c) => c());
  }, []);

  return null;
}
