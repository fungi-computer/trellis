import {
  createAppHistory,
  type AppRoot,
  type AppWindow,
  type HostUi,
} from "@fungi.computer/agar";
import { useStore, useWindowStatus } from "@fungi.computer/agar/react";
import * as z from "zod";
import { PortableShare, type ShareDialog } from "./sharing/portable-share.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import { SetupNotice } from "@fungi.computer/caps/blocks/setup-notice";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import { typedFailureMessage } from "@fungi.computer/agar/errors";
import { Toaster, toast } from "@fungi.computer/caps/components/toaster";
import { RotateCw } from "lucide-react";
import {
  useChrome,
  type ChromeCrumb,
  type ChromeCommand,
  type ChromeParts,
} from "@fungi.computer/agar/react";
import { Button } from "@fungi.computer/caps/components/button";
import { useNarrowEditor } from "./editor/editor-layout.js";
import { WorkflowEditor } from "./editor/editor.js";
import type { EditorGuard } from "./editor/unsaved-changes.js";
import { whileDeliveryPending } from "./editor/delivery-wait.js";
import { workflowFailureMessage } from "./editor/load-cause.js";
import {
  AskAgent,
  type AskTarget,
  type ToastAction,
} from "./agent/ask-agent.js";
import { rowDraftStore } from "./editor/row-draft-store.js";
import { RunNoticeContext } from "./runs/run-notice.js";
import { Runs } from "./runs/runs.js";
import { RunWorkflow } from "./runs/run-workflow.js";
import type { ReadMedia } from "./runs/output-preview.js";
import type { OpenInApp } from "./runs/run-timeline.js";
import { NewWorkflow } from "./new-workflow.js";
import type { WorkflowFilter } from "./workflows/workflow-rows.js";
import { Schedules } from "./schedules/schedules.js";
import { FirstRun, type StartKind } from "./first-run.js";
import { WorkflowsHome } from "./workflows/workflows-home.js";
import { WorkflowsHomeLoading } from "./workflows/home-loading.js";
import { useWorkflowRows } from "./workflows/use-workflow-rows.js";
import type { WorkflowClient } from "./workflow-client.js";
import type { AppOpenRequest } from "@fungi.computer/agar";
import { workflowIdSchema } from "@fungi.computer/braid";
/** The Toaster that shows toasts with an action beside them. */
const actionToaster = "trellis-actions";
/**
 * A host refusal for an ungranted capability. It crosses the App's RPC as a
 * plain Error carrying the host AppError's own `code`, never as an AppError.
 */
const capabilityDenied = z.object({ code: z.literal("CAPABILITY_DENIED") });
export type WorkflowScope =
  | {
      kind: "new" | "blank";
    }
  | { kind: "all-workflows"; filter?: WorkflowFilter }
  | { kind: "workflow"; workflowId: string }
  | { kind: "all-runs"; workflowId?: string };
/** One place in Trellis: what Back and Forward move between. */
type Place = Readonly<{
  scope: WorkflowScope;
  selectedRun: string | null;
}>;

export function WorkflowWorkspace({
  client,
  initialScope = { kind: "all-workflows" },
  readMedia,
  openIn,
  browserActions,
  permissions,
  openRequest,
  statusApp = null,
  appWindow,
}: {
  client: WorkflowClient;
  initialScope?: WorkflowScope;
  readMedia?: ReadMedia;
  openIn?: OpenInApp;
  browserActions?: Pick<HostUi, "requestBrowserAction">;
  /** The host's permission consent; the library needs approved Git access. */
  permissions?: Pick<HostUi, "requestAppPermissions">;
  openRequest?: AppOpenRequest | null;
  /** The App whose window status bar reports the library. */
  statusApp?: Pick<AppRoot, "ui"> | null;
  /** Asks before the App's window closes while edits are not saved. */
  appWindow?: Pick<AppWindow, "onBeforeClose" | "onRecoverUnsavedText">;
}) {
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const narrow = useNarrowEditor(content);
  const [library, setLibrary] = useState<Awaited<
    ReturnType<WorkflowClient["listWorkflows"]>
  > | null>(null);
  // Back and Forward walk the places the person actually visited, in order.
  const [history] = useState(() =>
    createAppHistory<Place>({
      scope: initialScope,
      selectedRun: null,
    }),
  );
  const {
    current: { scope, selectedRun },
    canGoBack,
    canGoForward,
  } = useStore(history) ?? history.get();
  /** Go somewhere new: a step Back can return from. */
  const go = useCallback(
    (next: Partial<Place>) => {
      history.push({ ...history.get().current, ...next });
    },
    [history],
  );
  const filter =
    scope.kind === "all-workflows" ? (scope.filter ?? "all") : "all";
  const viewingSchedules =
    scope.kind === "all-workflows" && filter === "agent-schedules";
  const workflowId = scope.kind === "workflow" ? scope.workflowId : null;
  // Keep the draft's autosave lifetime when navigating to another scope.
  const [editorWorkflowId, setEditorWorkflowId] = useState(workflowId);
  const [templateToEdit, setTemplateToEdit] = useState<string | null>(null);
  const [shareDialog, setShareDialog] = useState<ShareDialog | null>(null);
  // The Ask an Agent panel, and the chat an Agent is building in right now.
  const [askOpen, setAskOpen] = useState(false);
  const [building, setBuilding] = useState<{
    workflowId: string;
    target: AskTarget;
  } | null>(null);
  // Agent names by id, so the canvas can say who added a step.
  const [agentNames, setAgentNames] = useState<
    Readonly<Record<string, string>>
  >({});
  useEffect(() => {
    let active = true;
    void client.listScheduleAgents().then(
      (agents) => {
        if (active)
          setAgentNames(
            Object.fromEntries(
              agents.map(({ agentId, name }) => [agentId, name]),
            ),
          );
      },
      (cause: unknown) => {
        // Names are a courtesy: marks and summaries fall back to "an Agent".
        console.error("Agent names could not be read", cause);
      },
    );
    return () => {
      active = false;
    };
  }, [client]);
  const [libraryError, setLibraryError] = useState<Error | null>(null);
  // Git access is asked for in use, never at install: until the owner
  // approves it the library cannot be read, which is not a failure.
  const [needsGit, setNeedsGit] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const handledRequest = useRef<{
    client: WorkflowClient;
    requestId: string;
  } | null>(null);
  const choose = useCallback(
    (id: string) => {
      history.push({
        scope: { kind: "workflow", workflowId: id },
        selectedRun: null,
      });
      setAttempt((value) => value + 1);
    },
    [history],
  );
  const editorGuard = useRef<EditorGuard | null>(null);
  const receiveGuard = useCallback((guard: EditorGuard | null) => {
    editorGuard.current = guard;
  }, []);
  const askGuard = useRef<EditorGuard | null>(null);
  const receiveAskGuard = useCallback((guard: EditorGuard | null) => {
    askGuard.current = guard;
  }, []);
  // A first workflow stays open the same way until it is a saved draft.
  const firstRunGuard = useRef<EditorGuard | null>(null);
  const receiveFirstRunGuard = useCallback((guard: EditorGuard | null) => {
    firstRunGuard.current = guard;
  }, []);
  const [firstRunOpen, setFirstRunOpen] = useState(scope.kind === "blank");
  if (scope.kind === "blank" && !firstRunOpen) setFirstRunOpen(true);
  useEffect(
    () =>
      appWindow?.onBeforeClose(async (mode) => {
        const guards = [
          editorGuard.current,
          firstRunGuard.current,
          askGuard.current,
        ];
        if (mode === "automatic")
          return !guards.some((guard) => guard?.unsaved());
        for (const guard of guards)
          if (guard && !(await guard.leave())) return false;
        return true;
      }),
    [appWindow],
  );
  // The editor follows the workflow being viewed, and outlives a visit elsewhere.
  // Edits of the one it leaves are saved first, or the person decides.
  useLayoutEffect(() => {
    if (workflowId === null || workflowId === editorWorkflowId) return;
    const guard = editorWorkflowId === null ? null : editorGuard.current;
    if (!guard?.unsaved()) {
      setEditorWorkflowId(workflowId);
      return;
    }
    let active = true;
    void guard.leave().then((left) => {
      if (!active) return;
      if (left || editorWorkflowId === null) setEditorWorkflowId(workflowId);
      else
        history.replace({
          scope: { kind: "workflow", workflowId: editorWorkflowId },
          selectedRun: null,
        });
    });
    return () => {
      active = false;
    };
  }, [workflowId, editorWorkflowId, history]);
  useEffect(() => {
    if (openRequest?.kind !== "navigate") return;
    if (
      handledRequest.current?.client === client &&
      handledRequest.current.requestId === openRequest.requestId
    )
      return;
    const run = openRequest.params.find((param) => param.key === "run")?.value;
    if (run !== undefined && run !== "") {
      handledRequest.current = { client, requestId: openRequest.requestId };
      go({ scope: { kind: "all-runs" }, selectedRun: run });
      return;
    }
    const target = workflowIdSchema.safeParse(
      openRequest.params.find((param) => param.key === "workflow")?.value,
    );
    if (!target.success) return;
    handledRequest.current = { client, requestId: openRequest.requestId };
    choose(target.data);
  }, [client, openRequest, choose, go]);
  useEffect(() => {
    setLibraryError(null);
    if (viewingSchedules) return;
    let active = true;
    setNeedsGit(false);
    setSlow(false);
    const timer = window.setTimeout(() => {
      if (active) setSlow(true);
    }, 5000);
    const show = (
      items: Awaited<ReturnType<WorkflowClient["listWorkflows"]>>,
    ) => {
      window.clearTimeout(timer);
      if (!active) return;
      setSlow(false);
      setNeedsGit(false);
      setLibrary(items);
    };
    const isActive = () => active;
    void whileDeliveryPending(() => client.listWorkflows(), isActive)
      .then(async (items) => {
        show(items);
        if (Array.isArray(items) || !active) return;
        const refreshed = await whileDeliveryPending(
          () => client.rebuildCopies(),
          isActive,
        );
        show(refreshed);
      })
      .catch((cause: unknown) => {
        window.clearTimeout(timer);
        if (!active) return;
        if (capabilityDenied.safeParse(cause).success) setNeedsGit(true);
        else
          setLibraryError(
            new Error(
              workflowFailureMessage(
                "The workflow library could not be loaded",
                cause,
              ),
              { cause },
            ),
          );
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [client, attempt, viewingSchedules]);
  const refreshLibrary = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  // Coming back to the library reads it again: a run or publish made in the
  // editor happened after the list was last drawn.
  const libraryScope = scope.kind === "all-workflows";
  const wasLibraryScope = useRef(libraryScope);
  useEffect(() => {
    if (libraryScope && !wasLibraryScope.current) refreshLibrary();
    wasLibraryScope.current = libraryScope;
  }, [libraryScope, refreshLibrary]);
  const store = useMemo(
    () =>
      editorWorkflowId
        ? rowDraftStore(client, editorWorkflowId, refreshLibrary)
        : null,
    [client, editorWorkflowId, refreshLibrary],
  );
  // One consent covers everything Trellis does with the library: save, publish and arm.
  const [approving, setApproving] = useState(false);
  const approveGit = (): Promise<boolean> => {
    if (!permissions) return Promise.resolve(false);
    setApproving(true);
    return permissions
      .requestAppPermissions({
        git: ["git.repository"],
        workflows: ["workflow.publish", "workflow.arm"],
      })
      .then((outcome) => {
        setApproving(false);
        if (outcome !== "declined") refreshLibrary();
        return outcome !== "declined";
      })
      .catch((cause: unknown) => {
        setApproving(false);
        fail(typedFailureMessage("App permissions could not be opened", cause));
        return false;
      });
  };
  /** Action failures never replace the library or discard the current canvas. */
  const fail = useCallback((message: string) => {
    toast.error(message, { toasterId: actionToaster, closeButton: true });
  }, []);
  /** One local toast can offer an action, such as Retry or Allow. */
  const offer = useCallback((message: string, action: ToastAction) => {
    const id = toast.error(message, {
      toasterId: actionToaster,
      closeButton: true,
      duration: action.persistent ? Infinity : undefined,
      action: { label: action.label, onClick: action.onSelect },
    });
    return () => {
      toast.dismiss(id);
    };
  }, []);
  const openGrove = useMemo(
    () => (openIn ? () => openIn({ appId: "grove" }, []) : undefined),
    [openIn],
  );
  const notifyRunFailure = useCallback(
    (message: string, retry?: () => void) => {
      if (retry)
        return offer(message, {
          label: "Retry",
          onSelect: retry,
          persistent: true,
        });
      fail(message);
      return undefined;
    },
    [offer, fail],
  );
  // The inline panel names the cause on the library pages; elsewhere a toast
  // does, so a failure is shown once and never both.
  const libraryPanelShown =
    scope.kind === "all-workflows" || scope.kind === "all-runs";
  // The Templates page says it beside Use, where it matters.
  const libraryCauseShown = libraryPanelShown || scope.kind === "new";
  useEffect(() => {
    if (!libraryError || viewingSchedules || libraryCauseShown) return;
    return offer(libraryError.message, {
      label: "Retry",
      onSelect: refreshLibrary,
      persistent: true,
    });
  }, [
    libraryError,
    viewingSchedules,
    libraryCauseShown,
    offer,
    refreshLibrary,
  ]);
  const create = useCallback(() => {
    go({ scope: { kind: "new" }, selectedRun: null });
  }, [go]);
  const workflows = useMemo(
    () => (Array.isArray(library) ? library : []),
    [library],
  );
  const {
    rows,
    failure: rowsFailure,
    readingFacts,
    incompleteFacts,
    setOn,
  } = useWorkflowRows(client, viewingSchedules ? [] : workflows, attempt);
  useEffect(() => {
    if (rowsFailure !== null) fail(rowsFailure);
  }, [rowsFailure, fail]);
  useWindowStatus(
    statusApp,
    needsGit
      ? [
          {
            id: "library",
            kind: "text",
            text: "Needs Git access",
            tone: "neutral",
          },
        ]
      : Array.isArray(library)
        ? [
            {
              id: "library",
              kind: "text",
              text:
                workflows.length === 0
                  ? "No workflows yet"
                  : `${String(workflows.length)} ${workflows.length === 1 ? "workflow" : "workflows"}`,
            },
          ]
        : [],
  );
  const title = workflows.find((item) => item.workflowId === workflowId)?.title;
  const home = () => {
    go({ scope: { kind: "all-workflows" }, selectedRun: null });
  };
  const firstRun = scope.kind === "blank";
  const newWorkflow =
    scope.kind === "new" ||
    (scope.kind === "all-workflows" &&
      filter === "all" &&
      (needsGit || (Array.isArray(library) && workflows.length === 0)));
  const sections = [
    { id: "all-workflows", label: "Workflows" },
    { id: "all-runs", label: "Runs" },
  ] as const;
  const showingSections =
    (scope.kind === "all-runs" && selectedRun === null) ||
    (scope.kind === "all-workflows" &&
      !newWorkflow &&
      (viewingSchedules || (!needsGit && Array.isArray(library))));
  const trellis: ChromeCrumb = { id: "home", label: "Trellis", select: home };
  // The path is plain text: each crumb is a place Back could have come from,
  // never a menu of other destinations (the header views own those).
  const scopeLabel =
    scope.kind === "workflow"
      ? (title ?? workflowId ?? "Workflow")
      : scope.kind === "new" || scope.kind === "blank"
        ? "New workflow"
        : scope.kind === "all-workflows"
          ? "Workflows"
          : "Runs";
  const runsWorkflowId =
    scope.kind === "all-runs" ? scope.workflowId : undefined;
  const runsWorkflow = workflows.find(
    (item) => item.workflowId === runsWorkflowId,
  );
  const scopeCrumb: ChromeCrumb = { id: "scope", label: scopeLabel };
  // The host title names root lists. Detail paths keep the Home crumb and
  // their workflow/run trail without a second App name in the root header.
  const crumbs: readonly ChromeCrumb[] =
    showingSections && runsWorkflowId === undefined
      ? []
      : [
          trellis,
          ...(scope.kind === "all-workflows" ? [] : [scopeCrumb]),
          ...(runsWorkflowId
            ? [
                {
                  id: "workflow",
                  label: runsWorkflow?.title ?? runsWorkflowId,
                  select: () => {
                    choose(runsWorkflowId);
                  },
                },
              ]
            : []),
        ];
  const editing = scope.kind === "workflow";
  /** Off screen while the workflow opened before it is still being saved. */
  const editorShown = editing && editorWorkflowId === workflowId;
  const share = browserActions
    ? [
        {
          id: "fork",
          label: "Fork",
          disabled: !workflowId,
          run: () => {
            setShareDialog("fork");
          },
        },
        {
          id: "export",
          label: "Export",
          disabled: !workflowId,
          run: () => {
            setShareDialog("export");
          },
        },
        {
          id: "import",
          label: "Import",
          run: () => {
            setShareDialog("import");
          },
        },
      ]
    : [];
  const workflowActions: readonly ChromeCommand[] =
    editing && workflowId
      ? [
          {
            id: "workflow-runs",
            label: "Runs",
            run: () => {
              go({
                scope: { kind: "all-runs", workflowId },
                selectedRun: null,
              });
            },
          },
          {
            id: "ask-agent",
            label: "Ask an Agent",
            disabled: building !== null,
            run: () => {
              setAskOpen((open) => !open);
            },
          },
        ]
      : [];
  const newCommand: ChromeCommand = {
    id: "new",
    label: "New workflow",
    variant: "primary",
    run: create,
  };
  const chrome: ChromeParts = {
    crumbs,
    primary: showingSections ? [newCommand] : narrow ? [] : workflowActions,
    menu: [
      ...(showingSections ? [] : [newCommand]),
      {
        id: "agent-schedules",
        label: "Agent schedules",
        run: () => {
          go({
            scope: { kind: "all-workflows", filter: "agent-schedules" },
            selectedRun: null,
          });
        },
      },
      ...share,
    ],
    history: {
      canGoBack,
      canGoForward,
      back: () => history.back(),
      forward: () => history.forward(),
    },
  };
  useChrome(
    "workspace",
    showingSections
      ? {
          ...chrome,
          views: {
            items: sections,
            value: scope.kind,
            select: (id) => {
              const next = sections.find((item) => item.id === id);
              if (next) go({ scope: { kind: next.id }, selectedRun: null });
            },
          },
        }
      : chrome,
  );
  const libraryWait = library
    ? "Finding your workflows…"
    : "Opening your workflows…";
  return (
    <RunNoticeContext.Provider value={notifyRunFailure}>
      <Toaster id={actionToaster} />
      {browserActions ? (
        <PortableShare
          key={workflowId ?? "import"}
          client={client}
          browserActions={browserActions}
          workflowId={workflowId}
          onImported={choose}
          dialog={shareDialog}
          onDialog={setShareDialog}
          onFail={fail}
        />
      ) : null}
      {needsGit && scope.kind === "all-runs" ? (
        <main className="wf-page wf-pane-empty">
          <SetupNotice
            variant="panel"
            need="Run a sequence of App steps"
            cause="Approve Git access to save and version your workflows."
            waitingFor="your approval"
            fix={{
              label: "Approve Git access",
              onSelect: () => {
                void approveGit();
              },
              pending: approving,
            }}
          />
        </main>
      ) : null}
      {libraryPanelShown &&
      !newWorkflow &&
      !viewingSchedules &&
      libraryError &&
      !Array.isArray(library) ? (
        <main className="wf-page wf-pane-empty">
          <EmptyState
            variant="list"
            title="Workflows unavailable"
            description={libraryError.message}
            actionList={[
              {
                label: "Retry",
                icon: <RotateCw />,
                onSelect: refreshLibrary,
              },
            ]}
          />
        </main>
      ) : null}
      {scope.kind === "all-workflows" &&
      !viewingSchedules &&
      !needsGit &&
      !libraryError &&
      !Array.isArray(library) ? (
        <WorkflowsHomeLoading
          message={libraryWait}
          slow={slow && !library}
          onRetry={refreshLibrary}
        />
      ) : null}
      {scope.kind === "all-workflows" &&
      !newWorkflow &&
      (viewingSchedules || (!needsGit && Array.isArray(library))) ? (
        <WorkflowsHome
          rows={rows}
          scheduleState={
            readingFacts ? "loading" : incompleteFacts ? "incomplete" : "ready"
          }
          onRetry={refreshLibrary}
          filter={filter}
          onFilterChange={(next) => {
            history.replace({
              ...history.get().current,
              scope: { kind: "all-workflows", filter: next },
            });
          }}
          agentSchedules={
            <Schedules
              client={client}
              onFailure={fail}
              onOpenWorkflows={home}
            />
          }
          actions={{
            open: (id) => {
              choose(id);
            },
            openRun: (owner, run) => {
              history.push({
                scope: { kind: "all-runs", workflowId: owner },
                selectedRun: run,
              });
              setAttempt((value) => value + 1);
            },
            setOn,
            fail,
          }}
        />
      ) : null}
      <div className="wf-editor-host" hidden={!editing} ref={setContent}>
        {editing && workflowId !== null && (askOpen || building !== null) ? (
          <AskAgent
            appWindow={appWindow}
            onGuard={receiveAskGuard}
            client={client}
            workflowId={workflowId}
            building={
              building?.workflowId === workflowId ? building.target : null
            }
            onBuilding={(target, id) => {
              setBuilding(target === null ? null : { workflowId: id, target });
            }}
            permissions={permissions}
            notify={notifyRunFailure}
            offer={offer}
            openGrove={openGrove}
            onClose={
              building === null
                ? () => {
                    setAskOpen(false);
                  }
                : undefined
            }
          />
        ) : null}
        {editing && !editorShown ? (
          <LoadingState message="Saving your changes…" />
        ) : null}
        {store && editorWorkflowId ? (
          <WorkflowEditor
            key={editorWorkflowId}
            focusFirstStep={templateToEdit === editorWorkflowId}
            store={store}
            active={editorShown}
            test={{ client, workflowId: editorWorkflowId }}
            notify={notifyRunFailure}
            offer={offer}
            {...(permissions ? { permissions } : {})}
            agentNames={agentNames}
            onGuard={receiveGuard}
            narrowActions={
              <>
                {workflowActions.map((command) => (
                  <Button
                    key={command.id}
                    size="xs"
                    variant="outline"
                    disabled={command.disabled}
                    onClick={command.run}
                  >
                    {command.label}
                  </Button>
                ))}
              </>
            }
            {...(readMedia ? { readMedia } : {})}
            runPanel={(version, autoRun = false) => (
              <RunWorkflow
                notify={notifyRunFailure}
                key={version}
                client={client}
                workflowId={editorWorkflowId}
                version={version}
                autoRun={autoRun}
                onRun={(id) => {
                  go({
                    scope: { kind: "all-runs", workflowId: editorWorkflowId },
                    selectedRun: id,
                  });
                }}
              />
            )}
          />
        ) : null}
      </div>
      {firstRunOpen ? (
        <FirstRun
          appWindow={appWindow}
          onAskGuard={receiveAskGuard}
          client={client}
          active={firstRun}
          onGuard={receiveFirstRunGuard}
          permissions={permissions}
          offer={offer}
          openGrove={openGrove}
          onCreated={(id, _kind: StartKind | null, started) => {
            setFirstRunOpen(false);
            // Saved after the person went elsewhere: it is in the list there.
            if (!firstRun) {
              refreshLibrary();
              return;
            }
            choose(id);
            if (started) {
              setBuilding({ workflowId: id, target: started });
              setAskOpen(true);
            }
          }}
          onTemplates={() => {
            go({ scope: { kind: "new" }, selectedRun: null });
          }}
          onFail={fail}
        />
      ) : null}
      {scope.kind === "all-runs" &&
      !needsGit &&
      !libraryError &&
      !Array.isArray(library) ? (
        <WorkflowsHomeLoading message={libraryWait} />
      ) : null}
      {scope.kind === "all-runs" && Array.isArray(library) && !needsGit ? (
        <Runs
          notify={notifyRunFailure}
          client={client}
          workflowId={runsWorkflowId}
          selectedRun={selectedRun}
          onSelect={(id, owner) => {
            const place: Place = {
              scope: { kind: "all-runs", workflowId: owner },
              selectedRun: id,
            };
            const current = history.get().current;
            // Opening the run a deep link already selected only names its
            // workflow; it is not a new place to go back from.
            if (current.scope.kind === "all-runs" && current.selectedRun === id)
              history.replace(place);
            else history.push(place);
            setAttempt((value) => value + 1);
          }}
          readMedia={readMedia}
          openIn={openIn}
          workflows={workflows}
          onCreate={create}
          onTemplates={() => {
            go({ scope: { kind: "new" }, selectedRun: null });
          }}
          onOpenEditor={(owner) => {
            choose(owner);
          }}
          onAsk={(owner) => {
            choose(owner);
            setAskOpen(true);
          }}
        />
      ) : null}
      {newWorkflow ? (
        <NewWorkflow
          appWindow={appWindow}
          onGuard={receiveAskGuard}
          openIn={openIn}
          client={client}
          onBlank={() => {
            go({ scope: { kind: "blank" }, selectedRun: null });
          }}
          onUse={(id) => {
            setTemplateToEdit(id);
            choose(id);
          }}
          onBuilding={(target, id) => {
            choose(id);
            setBuilding({ workflowId: id, target });
            setAskOpen(true);
          }}
          onFail={fail}
          permissions={permissions}
          requestAccess={permissions ? approveGit : undefined}
          offer={offer}
          openGrove={openGrove}
          unavailable={
            libraryError && !Array.isArray(library)
              ? { message: libraryError.message, onRetry: refreshLibrary }
              : undefined
          }
        />
      ) : null}
    </RunNoticeContext.Provider>
  );
}
