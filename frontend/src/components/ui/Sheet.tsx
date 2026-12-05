import { useEffect, useId, useRef, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx } from "./cx";
import { createPortal } from "react-dom";

// A small popup for menus and short questions. On phones every popup (this one included)
// slides up from the bottom as a sheet; that's all CSS (.overlay and .modal in index.css).
type Props = {
  title: string;
  // Shown as a heading, or only read out by screen readers when the sheet is a plain menu
  showTitle?: boolean;
  onClose: () => void;
  children: ReactNode;
};

function Sheet({ title, showTitle = true, onClose, children }: Props) {
  const id = useId();
  const pressedOutside = useRef(false);

  // Escape closes it, like tapping outside
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Rendered at the end of <body>: inside the frosted top bar (backdrop-filter), "position: fixed" would be
  // measured from the bar instead of the screen, and the sheet would be squashed into it
  return createPortal(
    <div
      className="overlay"
      // Close only when the press both started and ended outside the sheet. Selecting text in a box and letting go
      // outside it also counts as a "click" there, and would throw away what was typed (#134).
      onMouseDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby={id} className="modal sheet">
        <h2 id={id} className={showTitle ? "modal-title mb-3" : "sr-only"}>
          {title}
        </h2>
        {children}
      </div>
    </div>,
    document.body
  );
}

export default Sheet;

// A list of choices in a sheet or a dropdown: Manage account / Log out, Block / Report.
//
//   <MenuList>
//     <MenuItem icon={<IconUser size={20} />} onClick={openAccount}>Manage account</MenuItem>
//     <MenuItem icon={<IconFlag size={20} />} danger onClick={report}>Report</MenuItem>
//   </MenuList>
export function MenuList({ children }: { children: ReactNode }) {
  return <ul className="sheet-list">{children}</ul>;
}

type MenuItemProps = Omit<ComponentPropsWithRef<"button">, "children"> & { icon?: ReactNode; danger?: boolean; children: ReactNode };

export function MenuItem({ icon, danger, className, type = "button", children, ...rest }: MenuItemProps) {
  return (
    <li>
      <button {...rest} type={type} className={cx("sheet-item", danger && "text-danger", className)}>
        {icon}
        {children}
      </button>
    </li>
  );
}
