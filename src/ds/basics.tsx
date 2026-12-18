"use client";

import type * as React from "react";
import { useEffect, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";

export type Tone = "sun" | "sky" | "tang" | "leaf";
export type Vars = CSSProperties & Record<`--${string}`, string | number>;

export interface UnicaRootProps {
  children?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function UnicaRoot({ children, className = "", style }: UnicaRootProps) {
  return (
    <div className={`look-root ${className}`.trim()} data-look="warm" style={style}>
      {children}
    </div>
  );
}

export interface LogoProps {
  brand?: string;
  href?: string;
}

export function Logo({ brand = "Unica Learning", href = "#top" }: LogoProps) {
  return (
    <a className="logo" href={href} aria-label={`${brand} home`}>
      {brand}
      <b />
    </a>
  );
}

type ButtonBase = {
  variant?: "primary" | "ghost";
  size?: "md" | "sm";
  arrow?: boolean;
  children?: ReactNode;
};

export type ButtonProps = ButtonBase &
  (({ href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children">) | ({ href?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">));

export function Button(props: ButtonProps) {
  const { variant = "primary", size = "md", arrow, children, className = "", ...rest } = props;
  const showArrow = arrow ?? variant === "primary";
  const cls = `btn${variant === "ghost" ? " ghost" : ""}${size === "sm" ? " sm" : ""} ${className}`.trim();
  const inner = (
    <>
      {children}
      {showArrow && <span className="arr">→</span>}
    </>
  );
  if ("href" in rest && rest.href !== undefined) {
    return <a className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}>{inner}</a>;
  }
  return <button type="button" className={cls} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}>{inner}</button>;
}

export interface EyebrowProps {
  children?: ReactNode;
  className?: string;
}

export function Eyebrow({ children, className = "" }: EyebrowProps) {
  return <p className={`eyebrow ${className}`.trim()}>{children}</p>;
}

export interface ChipProps {
  children?: ReactNode;
  tone?: Tone;
  className?: string;
}

export function Chip({ children, tone = "sun", className = "" }: ChipProps) {
  return <span className={`chip ${tone} ${className}`.trim()}>{children}</span>;
}

export interface HighlightProps {
  children?: ReactNode;
  animate?: boolean;
}

export function Highlight({ children, animate = false }: HighlightProps) {
  return <span className={animate ? "mark" : "mark is-in"}>{children}</span>;
}

export interface SwapWordProps {
  words: string[];
  interval?: number;
}

export function SwapWord({ words, interval = 1600 }: SwapWordProps) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches || words.length < 2) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % words.length), interval);
    return () => window.clearInterval(t);
  }, [words.length, interval]);
  return (
    <>
      <span className="swap" aria-hidden="true">
        {words.map((w, n) => (
          <span key={w} className={n === i ? "on" : undefined}>{w}</span>
        ))}
      </span>
      <span className="sr">{words.join(", ")}</span>
    </>
  );
}

export interface SectionProps {
  id?: string;
  children?: ReactNode;
  className?: string;
  "aria-labelledby"?: string;
}

export function Section({ id, children, className = "", ...rest }: SectionProps) {
  return (
    <section id={id} className={`sec ${className}`.trim()} {...rest}>
      {children}
    </section>
  );
}

export interface SectionHeaderProps {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  titleId?: string;
  className?: string;
}

export function SectionHeader({ eyebrow, title, lead, titleId, className = "" }: SectionHeaderProps) {
  return (
    <div className={`sec-head ${className}`.trim()}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2 id={titleId}>{title}</h2>
      {lead && <p className="lead">{lead}</p>}
    </div>
  );
}

export interface PhotoProps {
  src: string;
  alt: string;
  ratio?: string;
  height?: number | string;
  radius?: number;
  className?: string;
}

export function Photo({ src, alt, ratio = "4/3", height, radius = 4, className = "" }: PhotoProps) {
  return (
    <div className={`ph ${className}`.trim()} style={{ aspectRatio: height ? undefined : ratio, height, borderRadius: radius }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} loading="lazy" />
    </div>
  );
}
