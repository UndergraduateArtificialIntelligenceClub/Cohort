import type { ComponentPropsWithRef, ReactNode } from "react";
import { iconButtonClass } from "./buttonClass";

// A button that's only an icon: close, delete, more options. `label` is required, because it's the only thing a
// screen reader can say about it.
//
//   <IconButton label="Close" onClick={close}><IconX size={16} /></IconButton>
//   <IconButton label="Change the card's look" variant="raised"><IconShuffle /></IconButton>
//
// variant:
//   plain   just the icon, a soft circle on hover (the default)
//   raised  a round glass button, for an icon that sits next to other buttons
type Props = Omit<ComponentPropsWithRef<"button">, "children"> & {
  label: string;
  variant?: "plain" | "raised";
  children: ReactNode;
};

function IconButton({ label, variant = "plain", className, type = "button", children, ...rest }: Props) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      className={iconButtonClass({ variant, className })}
    >
      {children}
    </button>
  );
}

export default IconButton;
