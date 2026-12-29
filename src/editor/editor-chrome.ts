import type { ChromeCommand, ChromeParts } from "@fungi.computer/agar/react";

/*
 * What the editor puts in the window header: the commands, and the status in
 * words. A saved draft says "Saved"; a draft with something wrong says how many
 * problems, in words, never a bare bead.
 */

export type EditorChromeState = Readonly<{
  /** A published version is open, read only. */
  version: number | undefined;
  /** The commit of the open version, when known. */
  commit: string | undefined;
  /** The newest published version, when there is one: the next publish is the one after it. */
  latestVersion: number | undefined;
  /** This draft is identical to a published version. */
  unchangedPublished: boolean;
  /** The published version this draft is identical to, when there is one. */
  matchingVersion?: number | undefined;
  durability: "memory" | "persistent";
  /** The draft differs from what is saved. */
  unsaved: boolean;
  saving: boolean;
  conflict: boolean;
  saveFailed: boolean;
  /** The host refused this draft for its size; nothing retries it. */
  tooLarge: Readonly<{ bytes?: number; limit?: number }> | null;
  /** Schedules or App events are on, but still start an older version. */
  olderTriggers?: Readonly<{ running: string; latest: string }> | null;
  movingTriggers?: boolean;
  catalogLoading: boolean;
  catalogFailed: boolean;
  problems: number;
  publishing: boolean;
  publicationPaused: boolean;
  publishFailed: boolean;
  restoring: boolean;
  /** The workflow can run: something has been published. */
  runnable: boolean;
  hasRunPanel: boolean;
  canPublish: boolean;
  canRestore: boolean;
  /** This host can test a draft; where it cannot, there is no Test command. */
  testable: boolean;
  /** A test is starting. */
  testStarting: boolean;
  /** The Apps cannot be read for lack of access, and the host can ask for it. */
  canApproveAccess: boolean;
  /** The host's permission prompt is open. */
  approvingAccess: boolean;
}>;

export type EditorChromeActions = Readonly<{
  run: () => void;
  restore: () => void;
  versionHistory: () => void;
  testWorkflow: () => void;
  publish: (runAfter: boolean) => void;
  approveAccess: () => void;
  saveNow: () => void;
  resolveConflict: () => void;
  moveTriggers: () => void;
}>;

const kilobytes = (value: number) => `${value.toLocaleString("en-US")} KB`;

/** The size rounds up and the limit down, so one byte over never reads equal. */
function tooLargeWords({
  bytes,
  limit,
}: NonNullable<EditorChromeState["tooLarge"]>) {
  if (bytes === undefined) return "Too large to save";
  const size = `Too large to save · ${kilobytes(Math.ceil(bytes / 1024))}`;
  return limit === undefined
    ? size
    : `${size}, most is ${kilobytes(Math.floor(limit / 1024))}`;
}

/** Words for how the draft stands against what is saved. */
function savedWords(state: EditorChromeState) {
  if (state.version !== undefined)
    return `Version ${String(state.version)} · read only${state.commit ? ` · ${state.commit.slice(0, 7)}` : ""}`;
  if (state.durability === "memory") return "Unsaved · this window only";
  if (state.conflict) return "Not saved · changed elsewhere";
  if (state.tooLarge !== null) return tooLargeWords(state.tooLarge);
  if (state.saveFailed) return "Not saved · trying again";
  if (state.saving) return "Saving…";
  if (state.unsaved) return "Not saved";
  return "Saved";
}

/** Words for what is wrong with the draft, or nothing when nothing is. */
function problemWords(state: EditorChromeState) {
  if (state.catalogLoading) return "Loading Apps…";
  if (state.catalogFailed) return "Apps unavailable";
  if (state.problems === 0) return null;
  return `${String(state.problems)} ${state.problems === 1 ? "problem" : "problems"}`;
}

function publishBlocked(state: EditorChromeState) {
  return (
    state.publishing ||
    (!state.publicationPaused &&
      (state.saving ||
        state.conflict ||
        state.saveFailed ||
        state.catalogLoading ||
        state.catalogFailed ||
        state.problems > 0 ||
        state.unsaved))
  );
}

/** The header's commands, with the one a person most likely wants first. */
export function editorChrome(
  state: EditorChromeState,
  actions: EditorChromeActions,
): Pick<ChromeParts, "primary" | "menu" | "status"> {
  const readOnly = state.version !== undefined;
  const blocked = publishBlocked(state);
  const commands: ChromeCommand[] = [
    // Beside the "Apps unavailable" status: a fixed header row, so granting
    // access moves nothing on the page.
    ...(state.canApproveAccess
      ? [
          {
            id: "approve-access",
            label: "Approve access",
            disabled: state.approvingAccess,
            run: actions.approveAccess,
          },
        ]
      : []),
    // These stay when the notice about the save is closed.
    ...(state.conflict && !readOnly
      ? [
          {
            id: "resolve-conflict",
            label: "Choose version",
            run: actions.resolveConflict,
          },
        ]
      : state.saveFailed && !readOnly
        ? [
            {
              id: "save-now",
              label: "Save now",
              disabled: state.saving,
              run: actions.saveNow,
            },
          ]
        : []),
    ...(state.olderTriggers
      ? [
          {
            id: "move-triggers",
            label: `Switch triggers to ${state.olderTriggers.latest}`,
            disabled: state.movingTriggers === true,
            run: actions.moveTriggers,
          },
        ]
      : []),
    ...(state.hasRunPanel
      ? [
          {
            id: "run",
            label: "Run",
            disabled: !state.runnable,
            hint: !state.runnable
              ? "Publish a version to run this workflow."
              : undefined,
            run: actions.run,
          },
        ]
      : []),
    ...(state.testable && !readOnly
      ? [
          {
            id: "test",
            label: state.testStarting ? "Testing…" : "Test workflow",
            // A test runs the saved draft: wait for what is on screen to be saved.
            disabled:
              state.testStarting ||
              state.unsaved ||
              state.saving ||
              state.conflict ||
              state.saveFailed ||
              state.catalogLoading ||
              state.catalogFailed ||
              state.problems > 0,
            run: actions.testWorkflow,
          },
        ]
      : []),
    ...(state.latestVersion !== undefined
      ? [
          {
            id: "version-history",
            label: "Version history…",
            run: actions.versionHistory,
          },
        ]
      : []),
    ...(readOnly && state.canRestore
      ? [
          {
            id: "restore",
            label: "Restore as draft",
            disabled: state.saving || state.restoring || state.conflict,
            run: actions.restore,
          },
        ]
      : state.canPublish && !readOnly
        ? [
            {
              id: "publish",
              label: state.publishing
                ? "Publishing…"
                : state.publicationPaused
                  ? "Check status"
                  : state.publishFailed
                    ? "Try again"
                    : state.latestVersion === undefined
                      ? "Publish"
                      : `Publish as v${String(state.latestVersion + 1)}`,
              hint: !state.runnable
                ? "Publish a version to run this workflow."
                : undefined,
              disabled: blocked,
              run: () => {
                actions.publish(false);
              },
            },
            ...(state.hasRunPanel && !state.unchangedPublished
              ? [
                  {
                    id: "publish-run",
                    label: state.publishing
                      ? "Publishing & running…"
                      : "Publish & run",
                    hint: !state.runnable
                      ? "Publish a version to run this workflow."
                      : undefined,
                    disabled: blocked,
                    run: () => {
                      actions.publish(true);
                    },
                  },
                ]
              : []),
          ]
        : []),
  ];
  const primaryId = readOnly
    ? state.hasRunPanel
      ? "run"
      : "restore"
    : state.hasRunPanel
      ? state.unchangedPublished || !state.canPublish
        ? "run"
        : "publish-run"
      : "publish";
  const beside = new Set([
    primaryId,
    "approve-access",
    "resolve-conflict",
    "save-now",
    "move-triggers",
  ]);
  // The one command the title bar draws heavier: none while it would do nothing.
  const idle =
    primaryId === "run"
      ? !state.runnable
      : primaryId === "publish" && state.unchangedPublished;
  const saved = savedWords(state);
  const problems = problemWords(state);
  return {
    primary: commands
      .filter((command) => beside.has(command.id))
      .map((command) =>
        !idle && command.id === primaryId
          ? { ...command, variant: "primary" as const }
          : command,
      ),
    menu: commands.filter((command) => !beside.has(command.id)),
    status: [
      {
        id: "saved",
        label: saved,
        tone:
          saved === "Saved"
            ? ("success" as const)
            : state.saveFailed || state.conflict || state.tooLarge !== null
              ? ("error" as const)
              : ("neutral" as const),
      },
      // Which version this is: the draft, or the published version it matches.
      ...(readOnly
        ? []
        : [
            {
              id: "version",
              label:
                state.unchangedPublished && state.matchingVersion !== undefined
                  ? `v${String(state.matchingVersion)}`
                  : "Draft",
              tone: "neutral" as const,
            },
          ]),
      ...(state.olderTriggers
        ? [
            {
              id: "older-triggers",
              label: `Triggers run ${state.olderTriggers.running}`,
              tone: "neutral" as const,
            },
          ]
        : []),
      ...(problems === null
        ? []
        : [
            {
              id: "problems",
              label: problems,
              tone:
                state.catalogLoading || state.catalogFailed
                  ? ("neutral" as const)
                  : ("error" as const),
            },
          ]),
    ],
  };
}
