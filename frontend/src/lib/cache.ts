import { useEffect, useState } from "react";

// What each tab last loaded, kept in memory while Cohort is open, so coming back to a tab shows it straight away
// instead of "Loading" while the same data downloads again. The page still loads everything on opening, as
// before, and swaps the new data in when it arrives (stale-while-revalidate). Nothing is written to the device:
// it's gone on a reload, and cleared when someone logs out or another account logs in (App.tsx), so one person's
// calendar never shows for the next.
const store = new Map<string, unknown>();

// useState, except the value is kept under `key` when the page closes and is the starting value when it opens
// again. Every change goes into the cache, including ones the page makes itself (ticking something done), so the
// next visit starts from what was last on screen. The third value says whether this visit started from a copy
// from an earlier visit: a load that fails then says nothing, since what's on screen is still the last good copy,
// the same as a refresh in the background.
export function useCachedState<T>(key: string, initial: T) {
  const [fromCache] = useState(() => store.has(key));
  // The starting value itself isn't kept: a visit that left before anything loaded has nothing worth showing
  const [start] = useState<T>(() => (store.has(key) ? (store.get(key) as T) : initial));
  const [value, setValue] = useState<T>(start);
  useEffect(() => {
    if (value !== start || fromCache) store.set(key, value);
  }, [key, value, start, fromCache]);
  return [value, setValue, fromCache] as const;
}

// Something changed somewhere else (an upload added deadlines), so the next visit waits for the real list.
// Without this, the calendar would show the old list and play the new dates' arrival before they're there.
export function forget(key: string): void {
  store.delete(key);
}

export function clearCache(): void {
  store.clear();
}
