import { Component, type ReactNode } from 'react';

/** Catches errors in one part of the page so the lights and music keep going. */
export class ErrorBoundary extends Component<{ label: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="m-3 rounded-lg border border-rose-800 bg-rose-950/60 p-3 text-xs text-rose-100">
        <div className="mb-1 text-sm font-semibold">The {this.props.label} hit an error</div>
        <p className="mb-2 font-mono text-[11px]">{this.state.error.message}</p>
        <button type="button" className="rounded bg-rose-800 px-2 py-1" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
