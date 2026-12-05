// Small messages that float in at the top for a few seconds, like "Marked done · Undo". No UI here;
// components/Toaster.tsx draws them. Any page can call toast() without passing anything around.

export type Toast = {
  id: number;
  text: string;
  // One optional button, e.g. Undo. Running it closes the toast.
  action?: { label: string; run: () => void };
  // Names what the toast is about (e.g. "done:<deadline id>"), so dismissToast() can take back just this one
  key?: string;
};

// Either a toast to show, or the key of one to take away
export type ToastEvent = { show: Toast } | { dismiss: string };
type Listener = (event: ToastEvent) => void;

const listeners = new Set<Listener>();
let nextId = 1;

// Shows one toast at a time: a new one replaces whatever is showing
export function toast(text: string, action?: Toast["action"], key?: string) {
  const t: Toast = { id: nextId++, text, action, key };
  listeners.forEach((listen) => listen({ show: t }));
}

// Takes away the toast with this key, if it's still up (it slides out like any toast leaving). For when what it
// announced is no longer true: "Assignment 8 done", then the tick is taken off again.
export function dismissToast(key: string) {
  listeners.forEach((listen) => listen({ dismiss: key }));
}

export function subscribeToasts(listen: Listener): () => void {
  listeners.add(listen);
  return () => listeners.delete(listen);
}
