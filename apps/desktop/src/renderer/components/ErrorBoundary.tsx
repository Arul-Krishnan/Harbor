import { Component, type ReactNode } from "react";
import { desktopAvailable, getDesktop } from "../desktop/bridge";

interface Props {
  children: ReactNode;
  /** Label shown in the error view, e.g. "Chat panel" */
  label?: string;
  /** Called when the user clicks "Reset this panel's settings" */
  onReset?: () => void;
}

interface State {
  error: Error | null;
  errorInfo: string;
}

/** Per-panel error boundary. Catches render errors and shows a recovery UI. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, errorInfo: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack: string }): void {
    const stack = `${error.message}\n${error.stack ?? ""}\n\nComponent stack:${info.componentStack}`;
    this.setState({ errorInfo: stack });
    // Log to backend if available
    if (desktopAvailable()) {
      void getDesktop()
        .backendRequest({
          method: "POST",
          path: "/api/v1/log/renderer-error",
          body: { message: error.message, stack },
        })
        .catch(() => undefined);
    }
  }

  private handleTryAgain = (): void => {
    this.setState({ error: null, errorInfo: "" });
  };

  private handleReset = (): void => {
    this.props.onReset?.();
    this.setState({ error: null, errorInfo: "" });
  };

  private handleCopy = (): void => {
    const { error, errorInfo } = this.state;
    const text = [
      `Harbor renderer error — ${new Date().toISOString()}`,
      `Panel: ${this.props.label ?? "unknown"}`,
      `Message: ${error?.message ?? ""}`,
      "",
      errorInfo,
    ].join("\n");
    void navigator.clipboard.writeText(text).catch(() => undefined);
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;

    const label = this.props.label ?? "panel";
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 bg-canvas p-6 text-ink"
      >
        <p className="text-xs uppercase tracking-[0.16em] text-muted">
          {label} error
        </p>
        <h2 className="text-lg font-semibold">This panel hit a problem</h2>
        <p className="max-w-xs text-center text-sm text-muted">
          {this.state.error.message}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink"
            onClick={this.handleTryAgain}
          >
            Try again
          </button>
          {this.props.onReset && (
            <button
              type="button"
              className="rounded-md border border-line px-3 py-1.5 text-sm hover:text-ink"
              onClick={this.handleReset}
            >
              Reset this panel's settings
            </button>
          )}
          <button
            type="button"
            className="rounded-md border border-line px-3 py-1.5 text-sm hover:text-ink"
            onClick={this.handleCopy}
          >
            Copy error details
          </button>
        </div>
      </div>
    );
  }
}

/** Top-level boundary — wraps the whole window. */
export class RootErrorBoundary extends Component<
  { children: ReactNode },
  State
> {
  state: State = { error: null, errorInfo: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack: string }): void {
    const stack = `${error.message}\n${error.stack ?? ""}\n\nComponent stack:${info.componentStack}`;
    this.setState({ errorInfo: stack });
    if (desktopAvailable()) {
      void getDesktop()
        .backendRequest({
          method: "POST",
          path: "/api/v1/log/renderer-error",
          body: { message: error.message, stack },
        })
        .catch(() => undefined);
    }
  }

  private handleCopy = (): void => {
    const { error, errorInfo } = this.state;
    const text = [
      `Harbor renderer error — ${new Date().toISOString()}`,
      `Message: ${error?.message ?? ""}`,
      "",
      errorInfo,
    ].join("\n");
    void navigator.clipboard.writeText(text).catch(() => undefined);
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="grid h-full place-items-center bg-canvas p-8 text-ink"
      >
        <div className="max-w-md">
          <p className="text-xs uppercase tracking-[0.16em] text-muted">
            Harbor
          </p>
          <h1 className="mt-2 text-2xl font-semibold">
            The window hit a problem
          </h1>
          <p className="mt-3 text-sm text-muted">
            {this.state.error.message}
          </p>
          <div className="mt-6 flex gap-2">
            <button
              type="button"
              className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-ink"
              onClick={() => this.setState({ error: null, errorInfo: "" })}
            >
              Try again
            </button>
            <button
              type="button"
              className="rounded-md border border-line px-3 py-2 text-sm hover:text-ink"
              onClick={this.handleCopy}
            >
              Copy error details
            </button>
          </div>
        </div>
      </div>
    );
  }
}
