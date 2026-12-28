"use client";
import { Component, type ReactNode } from "react";
import { cn } from "@/lib/cn";

interface Props {
  /** Panel name shown in the fallback header. */
  label: string;
  children: ReactNode;
  className?: string;
}

interface State {
  error: Error | null;
}

/**
 * Panel-scoped crash guard. A crashed panel shows an explainer and a
 * "Reset panel" button that remounts it inline instead of taking the whole
 * workspace down.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    console.error(`[${this.props.label}]`, error);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <div className={cn("flex flex-col items-start gap-2 rounded-2xl bg-white p-4 text-[12.5px] ring-1 ring-rose-100", this.props.className)}>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            <span className="font-semibold text-zinc-900">{this.props.label} hit an error</span>
          </div>
          <p className="text-[11.5px] text-zinc-500">{this.state.error.message}</p>
          <button onClick={this.reset} className="rounded-full bg-[#18181B] px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-black">
            Reset panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
