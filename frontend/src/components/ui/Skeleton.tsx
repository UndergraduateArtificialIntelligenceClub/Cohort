import type { CSSProperties, ReactNode } from "react";
import { cx } from "./cx";

// The grey shape of a screen while it loads, so nothing jumps when the real content arrives. Draw roughly what's
// coming with the pieces below inside one Skeleton; it shimmers, and screen readers skip it (say "Loading..."
// with an sr-only line next to it).
//
//   <Skeleton>
//     <SkeletonBar width={72} height={10} />
//     <SkeletonRow><SkeletonCircle size={24} /><SkeletonLines><SkeletonBar width="60%" /></SkeletonLines></SkeletonRow>
//   </Skeleton>
type Size = number | string;

export function Skeleton({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cx("skel", className)} aria-hidden="true">
      {children}
    </div>
  );
}

// A line of text
export function SkeletonBar({ width, height, style }: { width?: Size; height?: Size; style?: CSSProperties }) {
  return <span className="skel-bar" style={{ width, height, ...style }} />;
}

// An avatar, a tick or a day number
export function SkeletonCircle({ size, style }: { size: Size; style?: CSSProperties }) {
  return <span className="skel-dot" style={{ width: size, height: size, ...style }} />;
}

// A card or a button
export function SkeletonBlock({ height, className, style }: { height: Size; className?: string; style?: CSSProperties }) {
  return <span className={cx("skel-block", className)} style={{ height, ...style }} />;
}

// One day of a week strip: a letter over a circle
export function SkeletonDay({ children }: { children: ReactNode }) {
  return <span className="skel-day">{children}</span>;
}

// A list row: a circle, then lines
export function SkeletonRow({ children }: { children: ReactNode }) {
  return <div className="skel-row">{children}</div>;
}

export function SkeletonLines({ children }: { children: ReactNode }) {
  return <span className="skel-lines">{children}</span>;
}
