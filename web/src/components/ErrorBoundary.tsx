import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { Illustration } from "./brand.tsx";

/** Keeps one broken screen from blanking the app; the navigation stays usable. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Screen error", error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card empty" role="alert" style={{ marginTop: 24 }}>
        <Illustration name="sprout" />
        <strong>Something went wrong on this screen</strong>
        <p className="small">Your data is safe. Try again, or go back to Today.</p>
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn primary" type="button" onClick={() => this.setState({ error: null })}>Try again</button>
          <a className="btn secondary" href={import.meta.env.BASE_URL}>Go to Today</a>
        </div>
      </div>
    );
  }
}
