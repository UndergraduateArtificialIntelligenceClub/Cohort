import { Component, Suspense, type ReactNode } from "react";
import { PageLoadError } from "../lib/lazyPage";
import { SkeletonPage } from "./Skeleton";

// Pages download when they're opened (#24), so a page can be waiting for its code, or fail to get it (offline, or
// a deploy replaced its file). This shows "Loading…" for the first and a way to try again for the second, instead
// of a blank screen. A new `resetKey` (the address) clears the error, so the other tabs still open. A page that
// crashed is passed on to components/ErrorBoundary.tsx, which says so instead of blaming the connection.
export default function PageLoader({ children, resetKey }: { children: ReactNode; resetKey?: string }) {
  return (
    <LoadBoundary resetKey={resetKey}>
      <Suspense fallback={<SkeletonPage label="Loading…" />}>{children}</Suspense>
    </LoadBoundary>
  );
}

type Props = { children: ReactNode; resetKey?: string };
type State = { error: unknown; resetKey?: string };

class LoadBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Not a download problem: let the error boundary around this one show it
    if (!(error instanceof PageLoadError)) throw error;
    return (
      <div className="p-8 text-center">
        {/* Online, it's almost always a deploy that replaced the page's file (lib/lazyPage.ts already reloaded once) */}
        <p role="alert" className="error-text">
          {navigator.onLine
            ? "This page couldn't load. Cohort may have just been updated: reload to get the new version."
            : "This page couldn't load. Check your connection and try again."}
        </p>
        {/* A reload, because React keeps a failed page download and won't ask for it again */}
        <button type="button" className="btn mt-2" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    );
  }
}
