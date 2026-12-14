import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { MobileRemoteApp } from "./pages/MobileRemoteApp";

document.documentElement.style.overscrollBehavior = "none";
document.body.style.overscrollBehavior = "none";
document.body.style.touchAction = "manipulation";

ReactDOM.createRoot(document.getElementById("remote-root") as HTMLElement).render(
  <React.StrictMode>
    <MobileRemoteApp />
  </React.StrictMode>,
);
