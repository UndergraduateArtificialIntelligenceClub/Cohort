import type { ReactNode } from "react";
import Sheet from "./Sheet";

type Props = {
  title: string;
  children: ReactNode;
  // The button that goes ahead, e.g. "Block"
  confirmLabel: string;
  // Red, for things that can't be undone
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

// "Are you sure?" in Cohort's own popup (a bottom sheet on phones), instead of the browser's confirm box,
// which looks out of place and can't be styled.
function ConfirmDialog({ title, children, confirmLabel, danger = false, busy = false, onConfirm, onCancel }: Props) {
  return (
    <Sheet title={title} onClose={busy ? () => {} : onCancel}>
      <div className="text-ink-2">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
          disabled={busy}
          onClick={onConfirm}
          autoFocus
        >
          {busy && <span className="spinner" />}
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

export default ConfirmDialog;
