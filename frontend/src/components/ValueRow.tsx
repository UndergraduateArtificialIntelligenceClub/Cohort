import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { reveal } from "../lib/reveal";
import { IconChevronRight } from "./Icons";

// One line of the deadline editor (components/DeadlineEditor.tsx): an icon, "When", then "Fri, Dec 5 · 11:59 PM ›". Tapping it
// opens its picker right under it, in the page, never in a popup; tapping it again closes it. The editor wraps the
// toggle in a morph (lib/morph.ts), so the picker opens in its final place at once and only its look animates:
// nothing moves under the pointer while someone aims at a day or a time.

type Props = {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  // The value is a stand-in ("Choose"), so it's drawn quieter
  empty?: boolean;
  open: boolean;
  onToggle: () => void;
  // Shown under the row, e.g. "Pick a course."
  error?: string;
  children: ReactNode;
};

function ValueRow({ icon, label, value, empty = false, open, onToggle, error, children }: Props) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);

  // Opening near the bottom of the screen: bring the whole picker into view, in the same update
  useLayoutEffect(() => {
    if (open && row.current) reveal(row.current);
  }, [open]);

  return (
    <div ref={row} className={`vr${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="vr-head"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-invalid={error ? true : undefined}
        onClick={onToggle}
      >
        <span className="vr-label">
          {icon}
          {label}
        </span>
        <span className={`vr-value${empty ? " is-empty" : ""}`}>{value}</span>
        <IconChevronRight size={16} className="vr-chev" />
      </button>
      {error && (
        <p className="ed-error" role="alert">
          {error}
        </p>
      )}
      {open && (
        <div id={id} className="vr-panel">
          {children}
        </div>
      )}
    </div>
  );
}

export default ValueRow;
