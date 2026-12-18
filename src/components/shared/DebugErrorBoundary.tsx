'use client';

// src/components/shared/DebugErrorBoundary.tsx
//
// Catches render crashes in its children and shows WHAT broke instead of
// the blank "Application error" page — the message, the part of the screen it
// happened in, and which version of the app was running are right there to copy.
// "Reload the app" fetches the newest version (a page left open keeps the code it
// opened with).

import React from 'react';

type State = { error: Error | null; where: string | null };

/** The first few parts of the screen named in React's component stack ("VisitEconomics, TidyRow"), or null. */
function whereOf(stack?: string | null): string | null {
  const out: string[] = [];
  for (const l of String(stack || '').split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = l.match(/^(?:at|in)\s+([A-Z][\w$.]*)/);
    // A released build shortens names to a letter or two, which would only confuse: those aren't shown.
    if (m && m[1].length >= 4 && !/^(DebugErrorBoundary|Suspense|ErrorBoundary)$/.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
    if (out.length === 3) break;
  }
  return out.length ? out.join(', ') : null;
}
const VERSION = String(process.env.NEXT_PUBLIC_APP_VERSION || '').slice(0, 7);

export class DebugErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null, where: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[DebugErrorBoundary]', error, info?.componentStack);
    this.setState({ where: whereOf(info?.componentStack) });
  }

  render() {
    if (this.state.error) {
      return (
        <div className="m-4 p-4 rounded-xl border-2 border-red-200 bg-red-50 text-left">
          <p className="text-sm font-semibold text-red-700">Something crashed here</p>
          <p className="text-xs text-red-600 mt-1 font-mono break-all">{String(this.state.error?.message || this.state.error)}</p>
          {(this.state.where || VERSION) && (
            <p className="text-xs text-red-600 mt-1 font-mono break-all">
              {this.state.where ? `In ${this.state.where}` : ''}{this.state.where && VERSION ? ', ' : ''}{VERSION ? `version ${VERSION}` : ''}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => this.setState({ error: null, where: null })}
              className="h-11 px-4 rounded-lg bg-red-600 text-white text-xs font-semibold"
            >
              Try again
            </button>
            <button
              onClick={() => { try { window.location.reload(); } catch { /* nothing to do */ } }}
              className="h-11 px-4 rounded-lg border border-neutral-300 bg-white text-neutral-800 text-xs font-semibold"
            >
              Reload the app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default DebugErrorBoundary;
