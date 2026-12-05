import type { ComponentPropsWithRef, ReactNode } from "react";
import { IconX } from "../Icons";
import { cx } from "./cx";
import IconButton from "./IconButton";

// A message in a tinted box: something went wrong, or something worth knowing. Keep it to a sentence or two.
//
//   <Notice tone="error" role="alert">Couldn't save. Try again.</Notice>
//   <Notice tone="info" action={<Button size="sm" to="/wrapped">See it</Button>} onClose={dismiss}>
//     Your wrapped is ready.
//   </Notice>
//
// tone: "error" (red), "info" (blue), "warn" (amber), or none for a plain grey box.
// floating: pinned to the bottom of the screen, for an error about something that may be scrolled away.
// onClose adds an × to dismiss it. With an action, an icon or onClose, the text takes the free space.
type Props = Omit<ComponentPropsWithRef<"div">, "children"> & {
  tone?: "error" | "info" | "warn";
  floating?: boolean;
  icon?: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  children: ReactNode;
};

function Notice({ tone, floating, icon, action, onClose, closeLabel = "Dismiss", className, children, ...rest }: Props) {
  const parts = !!(icon || action || onClose);
  return (
    <div {...rest} className={cx("notice", tone && `notice-${tone}`, floating && "notice-float", parts && "items-center", className)}>
      {icon}
      {parts ? <span className="flex-1">{children}</span> : children}
      {action}
      {onClose && (
        <IconButton label={closeLabel} onClick={onClose}>
          <IconX size={16} />
        </IconButton>
      )}
    </div>
  );
}

export default Notice;
