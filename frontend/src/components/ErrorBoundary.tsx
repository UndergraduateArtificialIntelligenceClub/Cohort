import { Component, type ReactNode } from "react";
import { useLocation } from "react-router";

// A crash while drawing a screen unmounts everything React drew, which leaves a blank white page.
// This catches it and shows a message with a way back instead. React still logs the error to the console.
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="p-8 text-center">
        <p className="error-text">Something went wrong.</p>
        <button type="button" className="btn mt-4" onClick={() => this.setState({ failed: false })}>
          Try again
        </button>
      </div>
    );
  }
}

// Around the pages, inside the router: one page crashing keeps the nav, and going to another page starts fresh
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>;
}
