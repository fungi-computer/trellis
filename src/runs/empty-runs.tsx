import { useState } from "react";
import type * as z from "zod";
import type { listings } from "@fungi.computer/workflows-wire";
import { Sigil } from "@fungi.computer/sigils";
import {
  EmptyState,
  type EmptyStateAction,
} from "@fungi.computer/caps/blocks/empty-state";
import { ActionRow } from "@fungi.computer/caps/components/action-row";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@fungi.computer/caps/components/dialog";
import { LayoutTemplate, Pencil, Play, Plus } from "lucide-react";
import type { WorkflowClient } from "../workflow-client.js";
import type { RunNotify } from "./run-notice.js";
import { RunWorkflow } from "./run-workflow.js";

export type RunActions = {
  workflows?: Readonly<z.output<typeof listings>>;
  onOpenEditor?: (id: string) => void;
  onCreate?: () => void;
  onTemplates?: () => void;
};

function choice(row: z.output<typeof listings>[number]) {
  const { workflowId, title, draftRevision } = row;
  const version = row.published?.version;
  if (version != null)
    return { workflowId, title, label: `Run ${title}`, version };
  if (draftRevision !== null)
    return {
      workflowId,
      title,
      label: `Run ${title} (draft test)`,
      testRevision: draftRevision,
    };
  return { workflowId, title, label: `Edit ${title}` };
}

export function EmptyRuns({
  client,
  notify,
  workflowId,
  workflows = [],
  onSelect,
  onOpenEditor,
  onCreate,
  onTemplates,
}: RunActions & {
  client: WorkflowClient;
  notify: RunNotify;
  workflowId: string | undefined;
  onSelect: (id: string, owner: string) => void;
}) {
  type Choice = ReturnType<typeof choice>;
  const [dialog, setDialog] = useState<"pick" | Choice | null>(null);
  const choices = (
    workflowId
      ? workflows.filter((row) => row.workflowId === workflowId)
      : workflows
  ).map(choice);
  const start = (row: Choice) => {
    if (row.version === undefined && row.testRevision === undefined)
      onOpenEditor?.(row.workflowId);
    else setDialog(row);
  };
  const actions: EmptyStateAction[] = [];
  if (choices.length > 0) {
    const only = choices.length === 1 ? choices[0] : undefined;
    actions.push({
      label: only?.label ?? "Choose a workflow",
      icon: <Play />,
      onSelect: () => {
        if (only) start(only);
        else setDialog("pick");
      },
    });
  } else if (workflowId) {
    if (onOpenEditor)
      actions.push({
        label: "Open editor",
        icon: <Pencil />,
        onSelect: () => {
          onOpenEditor(workflowId);
        },
      });
  } else {
    if (onCreate)
      actions.push({
        label: "Create a workflow",
        icon: <Plus />,
        onSelect: onCreate,
      });
    if (onTemplates)
      actions.push({
        label: "Browse templates",
        icon: <LayoutTemplate />,
        onSelect: onTemplates,
      });
  }
  return (
    <main className="wf-page wf-pane-empty">
      <EmptyState
        variant="list"
        visual={<Sigil name="trellis" size={20} />}
        title="No runs yet"
        description={
          workflowId
            ? "Run this workflow to see each step and its result here."
            : choices.length > 0
              ? "Run a workflow to follow its steps and see the results here."
              : "Create a workflow, then run it to see each step and its result here."
        }
        actionList={actions}
      />
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog === "pick" ? "Choose a workflow" : dialog?.title}
            </DialogTitle>
            <DialogDescription>
              {dialog === "pick"
                ? "Run a published version or test a saved draft."
                : dialog?.version !== undefined
                  ? `Run v${String(dialog.version)}`
                  : "Test the saved draft"}
            </DialogDescription>
          </DialogHeader>
          {dialog === "pick" ? (
            <div className="max-h-64 overflow-auto">
              {choices.map((row) => (
                <ActionRow
                  key={row.workflowId}
                  density="compact"
                  variant="ghost"
                  size="sm"
                  className="h-8 min-h-0"
                  label={row.label}
                  onClick={() => {
                    start(row);
                  }}
                />
              ))}
            </div>
          ) : dialog ? (
            <RunWorkflow
              client={client}
              notify={notify}
              workflowId={dialog.workflowId}
              version={dialog.version}
              testRevision={dialog.testRevision}
              autoRun={dialog.version !== undefined}
              onRun={(id) => {
                setDialog(null);
                onSelect(id, dialog.workflowId);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </main>
  );
}
