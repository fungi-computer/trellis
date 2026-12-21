import { useState } from "react";
import { ChromeProvider } from "@fungi.computer/agar/react";
import { Toaster } from "@fungi.computer/caps/components/toaster";
import {
  type WorkflowTransport,
  workflowClient,
} from "../src/workflow-client.js";
import { emptyDraft } from "../src/editor/draft-store.js";
import { Runs } from "../src/runs/runs.js";
import { toastRunFailure } from "../src/runs/run-notice.js";
import { createProofHost } from "./proof-host.js";
import "../src/trellis.css";
import "../src/editor/editor.css";
import "@xyflow/react/dist/style.css";

export default { title: "Trellis loading" };
/** A run-only link normalizes to its real workflow using list metadata. */
export function RunLink() {
  const [scope, setScope] = useState<string | undefined>();
  const [host] = useState(createProofHost);
  const [client] = useState(() => {
    const draft = emptyDraft();
    const startedAt = Date.now() - 18 * 86_400_000;
    const definition = {
      ...draft.definition,
      title: "Prepare a release",
      nodes: [
        {
          id: "notes",
          kind: "transform",
          title: "Release notes",
          fields: { text: { literal: "Ready for review" } },
        },
      ],
    };
    return workflowClient({
      call: async (method): ReturnType<WorkflowTransport["call"]> => {
        if (method === "listRuns") {
          await new Promise((resolve) => setTimeout(resolve, 600));
          return [
            {
              runId: "release-run",
              workflowId: "release-notes",
              title: "Prepare a release",
              commit: "a".repeat(40),
              version: 2,
              startedAt,
              source: "manual",
              initiatedBy: { kind: "member", memberId: "me" },
            },
          ];
        }
        if (method === "viewerId") return { memberId: "me" };
        if (method === "loadWorkflow")
          return { ...draft, definition, commit: "a".repeat(40) };
        if (method === "catalog") return { apps: [] };
        if (method === "runStatus")
          return {
            runId: "release-run",
            planDigest: "fixture",
            input: {},
            title: "Prepare a release",
            outcome: "terminal",
            status: "complete",
            reviews: [],
            events: [
              {
                nodeId: "notes",
                iteration: "0",
                attempt: 0,
                state: "complete",
                durationMs: 120,
                output: { text: "Ready for review" },
              },
            ],
            output: { text: "Ready for review" },
            error: null,
          };
        throw new Error(`Unexpected loading fixture method: ${method}`);
      },
    });
  });
  return (
    <div className="trellis" style={{ position: "fixed", inset: 0 }}>
      <ChromeProvider root="workspace" navigation={host.navigation}>
        <host.ProofHeader />
        <Toaster />
        <div className="wf-workspace" data-loading-scope={scope ?? "all"}>
          <Runs
            client={client}
            notify={toastRunFailure}
            workflowId={scope}
            selectedRun="release-run"
            onSelect={(_run, workflow) => {
              setScope(workflow);
            }}
          />
        </div>
      </ChromeProvider>
    </div>
  );
}
