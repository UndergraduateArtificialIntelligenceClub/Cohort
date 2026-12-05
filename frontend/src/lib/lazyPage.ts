import { lazy, type ComponentType } from "react";

// A page's code that couldn't download (offline, or a deploy replaced its file). Its own type so PageLoader can
// tell it from a page that crashed while drawing, which App.tsx's PageErrorBoundary handles instead.
export class PageLoadError extends Error {}

// React's lazy(), with a failed download marked as a PageLoadError (#24)
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound React's lazy() uses
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      throw new PageLoadError("Couldn't download this page", { cause: error });
    }),
  );
}
