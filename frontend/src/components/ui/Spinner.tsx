import { cx } from "./cx";

// A small spinning ring for "working on it". Button's `loading` already shows one; use this on its own only for a
// busy area that isn't a button.
function Spinner({ className }: { className?: string }) {
  return <span className={cx("spinner", className)} />;
}

export default Spinner;
