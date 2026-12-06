import type { ComponentProps } from "react";
import { Toaster } from "@fungi.computer/caps/components/toaster";
import { RunNoticeContext, toastRunFailure } from "../src/runs/run-notice.js";
import { ChromeFrame } from "./chrome-frame.js";

/** A standalone editor owns its cause toast beside the simulated host header. */
export function EditorFrame(props: ComponentProps<typeof ChromeFrame>) {
  return (
    <RunNoticeContext.Provider value={toastRunFailure}>
      <Toaster />
      <ChromeFrame {...props} />
    </RunNoticeContext.Provider>
  );
}
