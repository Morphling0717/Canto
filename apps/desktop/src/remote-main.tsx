import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { MobileRemoteApp } from "./pages/MobileRemoteApp";

class RemoteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  state = { error: null as string | null };

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }

  componentDidCatch(err: unknown, info: React.ErrorInfo) {
    console.error("[Canto RemoteErrorBoundary]", err, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#0d1018] p-6 text-center text-[#f4efe7]">
          <div className="text-sm font-semibold text-rose-400">遥控端页面出现异常</div>
          <div className="mt-2 max-w-xs break-words text-xs text-white/60">{this.state.error}</div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-full bg-amber-400 px-5 py-2 text-xs font-semibold text-black"
          >
            重新加载遥控器
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

document.documentElement.style.overscrollBehavior = "none";
document.body.style.overscrollBehavior = "none";
document.body.style.touchAction = "manipulation";

ReactDOM.createRoot(document.getElementById("remote-root") as HTMLElement).render(
  <React.StrictMode>
    <RemoteErrorBoundary>
      <MobileRemoteApp />
    </RemoteErrorBoundary>
  </React.StrictMode>,
);
