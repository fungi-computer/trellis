import { useMemo, useRef } from "react";
import { AppError } from "@fungi.computer/agar/errors";
import { WorkflowView } from "../src/app.js";
import { WorkflowWorkspace } from "../src/workspace.js";
import { workflowClient } from "../src/workflow-client.js";
import { createHomeFixture } from "../test/workflows-home.fixture.js";
import { createScheduleFixture } from "../test/schedules.fixture.js";
import { ChromeFrame } from "./chrome-frame.js";
import "@xyflow/react/dist/style.css";
import "@fungi.computer/caps/fonts.css";
import "../src/trellis.css";

export default { title: "Trellis first run" };

/** The window before the host connects: the blob loader, never a dead sentence. */
export const Opening = () => <WorkflowView app={null} />;

/** Nothing is scheduled anywhere: the page teaches the first step. */
export const SchedulesEmpty = () => {
  const source = createScheduleFixture();
  const client: ReturnType<typeof workflowClient> = {
    ...source.client,
    listTriggers: async (...input) => {
      const page = await source.client.listTriggers(...input);
      return "error" in page ? page : { ...page, schedules: [] };
    },
    listScheduleAgents: () => Promise.resolve([]),
  };
  return (
    // `.trellis` fills its parent's height, as `#trellis-root` does in a host.
    <div style={{ height: "100vh" }}>
      <div className="trellis">
        <ChromeFrame>
          <WorkflowWorkspace
            client={client}
            initialScope={{ kind: "all-workflows", filter: "agent-schedules" }}
          />
        </ChromeFrame>
      </div>
    </div>
  );
};

const denied = Object.assign(new Error("not granted"), {
  code: "CAPABILITY_DENIED",
});

/** A Team with no workflows, and Git access that is (or is not yet) approved. */
function EmptyTeam({
  approved,
  scope = "all-workflows",
  unavailable = false,
}: {
  approved: boolean;
  unavailable?: boolean;
  scope?: "all-workflows" | "new";
}) {
  const granted = useRef(approved);
  const client = useMemo(() => {
    const source = createHomeFixture([]).client;
    return {
      ...source,
      listWorkflows: () =>
        unavailable
          ? Promise.reject(
              new AppError("App access unavailable", {
                code: "HOST_FAILURE",
                retryable: true,
                reason: "unavailable",
              }),
            )
          : granted.current
            ? source.listWorkflows()
            : Promise.reject(denied),
      createDraft: (...args: Parameters<typeof source.createDraft>) =>
        granted.current ? source.createDraft(...args) : Promise.reject(denied),
    };
  }, [unavailable]);

  return (
    <div style={{ height: "100vh" }}>
      <div className="trellis">
        <ChromeFrame>
          <WorkflowWorkspace
            client={client}
            initialScope={{ kind: scope }}
            permissions={{
              requestAppPermissions: () => {
                granted.current = true;
                return Promise.resolve("granted" as const);
              },
            }}
          />
        </ChromeFrame>
      </div>
    </div>
  );
}

/** Git access not approved yet: templates first, one row to approve. */
export const NeedsGitAccess = () => <EmptyTeam approved={false} />;
/** A Team with no workflows: an empty canvas with a dashed Start node. */
export const FirstRun = () => <EmptyTeam approved />;
/** Templates before the grant: Use is off, with the reason beside it. */
export const TemplatesBlocked = () => (
  <EmptyTeam approved={false} scope="new" />
);
/** Templates after Approve: choosing one that cannot save toasts its cause. */
export const TemplateCannotSave = () => <EmptyTeam approved scope="new" />;

/** A failed list retains its provider cause instead of becoming an empty home. */
export const UnavailableWorkflows = () => <EmptyTeam approved unavailable />;
