import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "../lib/useDialog";

// A small popup for menus and short questions. On phones every popup (this one, DeadlineModal, ReviewPopup)
// slides up from the bottom as a sheet; that's all CSS (.overlay and .modal in index.css).
type Props = {
  title: string;
  // Shown as a heading, or only read out by screen readers when the sheet is a plain menu
  showTitle?: boolean;
  // Room for more, like the sticker maker (index.css: .modal-wide)
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
};

function Sheet({ title, showTitle = true, wide = false, onClose, children }: Props) {
  const id = useId();
  // Escape closes it, like tapping outside
  const { ref, backdrop } = useDialog({ onEscape: onClose, onBackdrop: onClose });

  // Rendered at the end of <body>: inside the frosted top bar (backdrop-filter), "position: fixed" would be
  // measured from the bar instead of the screen, and the sheet would be squashed into it
  return createPortal(
    <div className="overlay" {...backdrop}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={`modal sheet${wide ? " modal-wide" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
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
