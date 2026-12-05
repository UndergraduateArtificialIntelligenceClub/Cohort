import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

// An on/off switch for a setting that takes effect at once (no Save button). Put it inside a <label> with the
// setting's name, or give it `label` when the name is written somewhere else.
//
//   <label className="set-row">Due today <Switch checked={on} onChange={setOn} /></label>
type Props = Omit<ComponentPropsWithRef<"input">, "type" | "role" | "checked" | "onChange"> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
};

function Switch({ checked, onChange, label, className, ...rest }: Props) {
  return (
    <input
      {...rest}
      type="checkbox"
      role="switch"
      aria-label={label ?? rest["aria-label"]}
      className={cx("switch", className)}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

export default Switch;
