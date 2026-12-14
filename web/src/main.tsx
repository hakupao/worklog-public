// Deployed by Cloudflare Workers Builds on push to main (see docs/projects/web-service/evidence/checklists/workers-builds.md).
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installClientDiag } from "./diag/report";
import "./styles.css";

installClientDiag();
createRoot(document.getElementById("root")!).render(<App />);
