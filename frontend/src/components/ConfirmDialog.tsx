import type { ReactNode } from "react";
import { Button, Sheet } from "./ui";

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
        <Button variant="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={onConfirm} autoFocus>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}

export default ConfirmDialog;
