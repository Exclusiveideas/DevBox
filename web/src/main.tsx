import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-semi-condensed/400.css";
import "@fontsource/commit-mono/400.css";
import "@fontsource/commit-mono/400-italic.css";
import "@fontsource/commit-mono/600.css";
import "./style/base.css";
import "./style/parts.css";
import "./style/themes.css";
import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { Keep } from "./keep.ts";
import { readLook, useIt } from "./look.ts";
import { Runner } from "./run.ts";
import { Workspace } from "./workspace.ts";

useIt(readLook());
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => useIt(readLook()));

/** If a part of the screen breaks, the files are still safe, and this says so. */
class Net extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="sorry">
        <h1>Something in DevBox broke</h1>
        <p>Your files are saved. Reload the page to carry on where you were.</p>
        <button className="run" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}

const root = createRoot(document.getElementById("root")!);
const work = new Workspace(new Keep());
try {
  await work.start(location.hash.slice(1) || null);
  root.render(<Net><App work={work} runner={new Runner(work)} /></Net>);
} catch {
  root.render(
    <main className="sorry">
      <h1>DevBox can't open your projects</h1>
      <p>This browser won't let DevBox keep files. That happens in some private windows. Open this page in a normal window, then try again.</p>
      <button className="run" onClick={() => location.reload()}>Try again</button>
    </main>,
  );
}
