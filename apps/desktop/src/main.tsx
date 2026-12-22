import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppErrorBoundary } from "./components/shell/ErrorBoundaries";
import "./index.css";

async function bootstrap() {
  if (
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("tutorial_demo") === "1"
  ) {
    const { installTutorialDemoBridge } = await import("./demo/tutorialDemoBridge");
    installTutorialDemoBridge();
  }

  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <AppErrorBoundary scopeLabel="歌匣主控台">
        <App />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}

void bootstrap();
