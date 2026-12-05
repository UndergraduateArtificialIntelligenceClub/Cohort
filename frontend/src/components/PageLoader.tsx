import { Component, Suspense, type ReactNode } from "react";

// Pages download when they're opened (#24), so a page can be waiting for its code, or fail to get it (offline, or
// a deploy replaced its file). This shows "Loading…" for the first and a way to try again for the second, instead
// of a blank screen. A new `resetKey` (the address) clears the error, so the other tabs still open.
export default function PageLoader({ children, resetKey }: { children: ReactNode; resetKey?: string }) {
  return (
    <LoadBoundary resetKey={resetKey}>
      <Suspense fallback={<p className="muted p-8 text-center">Loading…</p>}>{children}</Suspense>
    </LoadBoundary>
  );
}

type Props = { children: ReactNode; resetKey?: string };
type State = { failed: boolean; resetKey?: string };

class LoadBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="p-8 text-center">
        <p role="alert" className="error-text">This page couldn't load. Check your connection and try again.</p>
        {/* A reload, because React keeps a failed page download and won't ask for it again */}
        <button type="button" className="btn mt-2" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    );
  }
}
