import { useSyncExternalStore } from "react";

// Whether the Coins sheet (components/CoinsSheet.tsx) is open, and on what: your balance and quests, or your coin
// history. It opens from the coin pill in the top bar, and from any address with ?coins= (?coins=quests or
// ?coins=history), which App.tsx reads, so search, old Locker links and pushes can open it. No UI here.

export type CoinsView = "quests" | "history";

let open: CoinsView | null = null;
const listeners = new Set<() => void>();

function set(next: CoinsView | null) {
  open = next;
  listeners.forEach((l) => l());
}

export const openCoins = (view: CoinsView = "quests") => set(view);
export const closeCoins = () => set(null);

export function useCoinsSheet(): CoinsView | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}
