import type { ReactNode } from "react";
import { cx } from "./cx";

// A pill of two to four choices where exactly one is picked, like List / Month. For more choices, or ones that
// need explaining, use a list instead.
//
//   <Segmented label="Calendar view" value={view} onChange={setView}
//     options={[{ value: "list", label: "List" }, { value: "month", label: "Month" }]} />
type Option<T extends string> = { value: T; label: ReactNode };
type Props<T extends string> = {
  // Read out to screen readers for the whole group
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  className?: string;
};

function Segmented<T extends string>({ label, value, options, onChange, className }: Props<T>) {
  return (
    <div className={cx("seg", className)} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default Segmented;
