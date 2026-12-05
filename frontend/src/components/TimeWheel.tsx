import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

// The When picker's time (components/DateField.tsx), the way an iPhone sets one: three wheels, hour, minute and AM
// or PM, that you scroll (wheel, trackpad, touch or dragging with the mouse) or tap, and the time in the band across
// the middle is the time. Hour and minute go round forever. Each wheel is a spinbutton, so Up and Down step it
// from the keyboard. Times are "HH:MM", 24-hour, like everywhere else.

// Only drawn while there is a time: with none, the When picker shows "Add a time" in its place instead
type Props = {
  value: string;
  onChange: (time: string) => void;
};

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));
const HALVES = ["AM", "PM"];

function TimeWheel({ value, onChange }: Props) {
  const [hour, minute] = value.split(":").map(Number);
  const pm = hour >= 12;
  const set = (h: number, m: number) => onChange(`${pad(h)}:${pad(m)}`);
  return (
    <div className="tw" role="group" aria-label="Time">
      <span className="tw-band" aria-hidden="true" />
      <Wheel
        label="Hour"
        items={HOURS}
        first={1}
        loop
        index={(hour % 12 || 12) - 1}
        onIndex={(i) => set(((i + 1) % 12) + (pm ? 12 : 0), minute)}
      />
      <Wheel label="Minute" items={MINUTES} loop index={minute} onIndex={(i) => set(hour, i)} />
      <Wheel
        label="AM or PM"
        items={HALVES}
        index={pm ? 1 : 0}
        onIndex={(i) => set((hour % 12) + (i ? 12 : 0), minute)}
      />
    </div>
  );
}

// ---------- One wheel ----------
// A scroll-snapping column of items. A looping one draws its items COPIES times and, once a scroll settles near
// either end, quietly jumps back to the same item in the middle copy, so it never runs out. The CSS (.tw-col in
// index.css) pads it so the first and last item can reach the middle, which makes item k centred at scrollTop
// k × item height.

type WheelProps = {
  label: string;
  items: string[];
  loop?: boolean;
  index: number;
  onIndex: (i: number) => void;
  // What the first item counts as for screen readers: hours start at 1
  first?: number;
};

const COPIES = 7;
const mod = (n: number, m: number) => ((n % m) + m) % m;
const rowOf = (el: HTMLElement) => el.querySelector<HTMLElement>(".tw-item")?.offsetHeight || 36;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Where the band is, in items from the top (any copy)
const at = (el: HTMLElement) => Math.round(el.scrollTop / rowOf(el));

function Wheel({ label, items, loop = false, index, onIndex, first = 0 }: WheelProps) {
  const n = items.length;
  const copies = loop ? COPIES : 1;
  const middle = Math.floor(copies / 2) * n;
  const col = useRef<HTMLDivElement>(null);
  // The item in the band, as last told to the parent (or set from outside)
  const shown = useRef(index);
  const report = useRef(onIndex);
  const settle = useRef(0);
  const drag = useRef<{ y: number; top: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  useLayoutEffect(() => {
    report.current = onIndex;
  });

  const clamp = (k: number) => (loop ? k : Math.max(0, Math.min(n - 1, k)));

  // First draw: the value in the middle copy. Later, a value changed from outside moves the wheel the short way
  // round, at once.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = col.current;
    if (!el) return;
    if (!placed.current) {
      placed.current = true;
      el.scrollTop = (middle + index) * rowOf(el);
      return;
    }
    if (index === shown.current) return;
    shown.current = index;
    const k = at(el);
    const d = loop ? mod(index - mod(k, n) + n / 2, n) - n / 2 : index - k;
    el.scrollTop = (k + Math.round(d)) * rowOf(el);
  }, [index, loop, middle, n]);

  function onScroll() {
    const el = col.current;
    if (!el) return;
    const i = mod(clamp(at(el)), n);
    if (i !== shown.current) {
      shown.current = i;
      report.current(i);
    }
    if (!loop) return;
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      if (drag.current) return;
      const k = at(el);
      // Shift by whole copies, so the same item stays in the band and nothing moves on screen
      if (k < n || k >= (copies - 1) * n) el.scrollTop += (middle + mod(k, n) - k) * rowOf(el);
    }, 160);
  }

  function go(k: number, smooth: boolean) {
    const el = col.current;
    if (!el) return;
    el.scrollTo({ top: clamp(k) * rowOf(el), behavior: smooth && !calm() ? "smooth" : "instant" });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const k = at(el);
    const i = mod(k, n);
    const moves: Record<string, number> = {
      ArrowUp: 1,
      ArrowDown: -1,
      PageUp: 5,
      PageDown: -5,
      Home: -i,
      End: n - 1 - i,
    };
    if (!(e.key in moves)) return;
    e.preventDefault();
    go(k + moves[e.key], false);
  }

  // Dragging with a mouse scrolls it like a finger would; snapping waits until it's let go
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    drag.current = { y: e.clientY, top: e.currentTarget.scrollTop, moved: false };
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.abs(dy) < 4) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.dataset.dragging = "";
    }
    e.currentTarget.scrollTop = d.top - dy;
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    delete e.currentTarget.dataset.dragging;
    // The click that ends a drag isn't a tap on an item
    dragged.current = true;
    go(at(e.currentTarget), true);
  }

  return (
    <div
      ref={col}
      className="tw-col"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={index + first}
      aria-valuemin={first}
      aria-valuemax={n - 1 + first}
      aria-valuetext={items[index]}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={(e) => {
        if (!dragged.current) return;
        dragged.current = false;
        e.stopPropagation();
      }}
    >
      {Array.from({ length: copies * n }, (_, k) => (
        // Tapping one rolls it into the band
        <div key={k} className="tw-item" aria-hidden="true" onClick={() => go(k, true)}>
          {items[k % n]}
        </div>
      ))}
    </div>
  );
}

export default TimeWheel;
