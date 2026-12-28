import "@vwsq/fonts/fonts.css";
import "@vwsq/vaultsqware.css";
import "@vwsq/components.css";
import "./app.css";

import { createRoot } from "react-dom/client";

import { App } from "./App";
import { startTooltips } from "./tooltip";
import { TrayMenu } from "./TrayMenu";

startTooltips();

// the same page serves the main window and the tray menu window (#/tray-menu)
const root = createRoot(document.getElementById("root")!);
root.render(location.hash.startsWith("#/tray-menu") ? <TrayMenu /> : <App />);
