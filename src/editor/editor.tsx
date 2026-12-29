import {
  RunNoticeContext,
  useRunNotice,
  type RunNotify,
} from "../runs/run-notice.js";
import { useAppHeaderRef } from "@fungi.computer/caps/components/app-header";
import {
  describeAppError,
  typedFailureMessage,
} from "@fungi.computer/agar/errors";
import type { HostUi } from "@fungi.computer/agar";
import { FieldSet } from "@fungi.computer/caps/components/field";
import { Button } from "@fungi.computer/caps/components/button";
import { LoadingState } from "@fungi.computer/caps/blocks/loading-state";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { validate, type Catalog, type PortRef } from "@fungi.computer/braid";
import {
  useEffect,
  useMemo,
  useRef,
  useCallback,
  useState,
  type ReactNode,
} from "react";
import type { ToastAction } from "../agent/ask-agent.js";
import { WorkflowCanvas, type CanvasPoint } from "./canvas.js";
import {
  disconnectStep,
  enteredView,
  issuesOfGraph,
  moveStep,
  useEnteredGraph,
  withFrames,
} from "./entered-graph.js";
import {
  graphDraft,
  replaceGraphDraft,
  type NodeAddress,
} from "./graph-address.js";
import { connect, removeNode } from "./graph.js";
import { Triggers } from "../triggers/triggers.js";
import { useOlderTriggers } from "../triggers/use-older-triggers.js";
import { Inspector } from "./inspector.js";
import { DraftDiffOverlay } from "./draft-diff-overlay.js";
import { nodePresentation } from "./graph-presentation.js";
import { useDraft } from "./use-draft.js";
import type { Draft, DraftStore } from "./draft-store.js";
import {
  PublicationObservationTimeout,
  publicationFailureCopy,
} from "./draft-store.js";
import {
  EditorLayout,
  useNarrowEditor,
  type EditorView,
} from "./editor-layout.js";
import { editorChrome } from "./editor-chrome.js";
import { TestRunPanel } from "./test-run.js";
import { useTestRun, type TestTarget } from "./use-test-run.js";
import type { ReadMedia } from "../runs/output-preview.js";
import { PinMismatch, StepSearch } from "./step-search.js";
import {
  fitsPin,
  mismatchOffers,
  placeStep,
  stepEntries,
  type MismatchOffer,
  type StepEntry,
} from "./step-catalog.js";
import { VersionHistory } from "./version-history.js";
import { CatalogLoadingProvider } from "./catalog-loading.js";
import { useChrome, type ChromeParts } from "@fungi.computer/agar/react";
import { loadCauseWords, workflowFailureMessage } from "./load-cause.js";
import {
  ConflictDialog,
  LeaveDialog,
  useUnsavedGuard,
  type EditorGuard,
} from "./unsaved-changes.js";
import "./editor.css";

export type WorkflowEditorProps = {
  /** A newly chosen template opens at its first step's editable fields. */
  focusFirstStep?: boolean;
  store: DraftStore;
  runPanel?: (version: number | undefined, autoRun?: boolean) => ReactNode;
  /** Only the editor on screen adds its crumbs and commands to the header. */
  active: boolean;
  /** Where "Test workflow" runs the saved draft; without it there is no Test. */
  test?: TestTarget;
  readMedia?: ReadMedia;
  /** Tells the person something went wrong, once, as a toast. */
  notify?: (message: string) => void;
  /** The host's permission prompt; without it a missing access can only be named, not granted. */
  permissions?: Pick<HostUi, "requestAppPermissions">;
  /** A toast that stays with one action beside it; the returned call clears it. */
  offer?: (message: string, action: ToastAction) => () => void;
  /** Agent names by id, so a change reads "Added by Moss", not "Added". */
  agentNames?: Readonly<Record<string, string>>;
  /** Secondary workflow actions share the compact phone footer. */
  narrowActions?: ReactNode;
  /** Receives the check to make before this editor is closed or replaced. */
  onGuard?: (guard: EditorGuard | null) => void;
  /** Everything on screen is stored, including the first edit of a new draft. */
  onStored?: () => void;
};
/** Adds the editor's commands and status to the header. */
function ChromeSlot({
  active,
  parts,
}: {
  active: boolean;
  parts: ChromeParts;
}) {
  useChrome("editor", active ? parts : null);
  return null;
}
/** Where a step is being added, and the pin it was dragged from, if any. */
type SearchRequest = Readonly<{ point: CanvasPoint; from?: PortRef }>;
/** A wire the types refused, with what can be done about it. */
type PinIssue = Readonly<{
  point: CanvasPoint;
  message: string;
  offers: readonly MismatchOffer[];
}>;
function Editor({
  focusFirstStep = false,
  store,
  runPanel,
  active,
  test: testTarget,
  readMedia,
  offer,
  permissions,
  agentNames,
  narrowActions,
  onGuard,
  onStored,
}: WorkflowEditorProps) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const narrow = useNarrowEditor(root);
  const headerRef = useAppHeaderRef();
  const state = useDraft(store);
  const guard = useUnsavedGuard(state, onGuard);
  const older = useOlderTriggers({
    client: testTarget?.client,
    workflowId: testTarget?.workflowId,
    versions: state.versions,
  });
  const [resolving, setResolving] = useState(false);
  const stored = (state.document?.revision ?? 0) > 0 && !state.unsaved;
  useEffect(() => {
    if (stored) onStored?.();
  }, [stored, onStored]);
  const reportFailure = useRunNotice();
  // The host and standalone editor share the same cause-toast owner.
  const { restoreError } = state;
  useEffect(() => {
    if (restoreError) return reportFailure(restoreError);
    return undefined;
  }, [restoreError, reportFailure]);
  // A catalog that will not load stays one toast with Retry until it loads or
  // is dismissed; the header's status keeps saying so after.
  const { catalogError } = state;
  const refreshCatalog = useRef(state.refreshCatalog);
  refreshCatalog.current = state.refreshCatalog;
  const needsAccess = catalogError?.kind === "denied";
  // One approval for the toast and the header command: a request that is
  // already open is never opened twice, and the toast closes once the header
  // asks, so only one surface offers the action at a time.
  const permissionOpen = useRef(false);
  const [approving, setApproving] = useState(false);
  const dismissOffer = useRef<(() => void) | null>(null);
  const hostRef = useRef({ permissions, notify: reportFailure });
  hostRef.current = { permissions, notify: reportFailure };
  const approveAccess = useCallback(() => {
    const { permissions: host, notify: tell } = hostRef.current;
    if (!host || permissionOpen.current) return;
    permissionOpen.current = true;
    setApproving(true);
    dismissOffer.current?.();
    host
      .requestAppPermissions({ workflows: ["workflow.run"] })
      .then((outcome) => {
        if (outcome !== "declined") refreshCatalog.current();
      })
      .catch((cause: unknown) => {
        tell(typedFailureMessage("App permissions could not be opened", cause));
      })
      .finally(() => {
        permissionOpen.current = false;
        setApproving(false);
      });
  }, []);
  const canApproveAccess = needsAccess && permissions !== undefined;
  useEffect(() => {
    if (catalogError === null) return undefined;
    const message = `App catalog could not be loaded: ${loadCauseWords(catalogError)} Your draft is still available.`;
    // Missing access is fixed by granting it; every other cause only retries.
    if (!offer)
      return reportFailure(
        message,
        canApproveAccess
          ? approveAccess
          : () => {
              refreshCatalog.current();
            },
      );
    const clear = canApproveAccess
      ? offer(message, {
          label: "Approve access",
          onSelect: approveAccess,
          persistent: true,
        })
      : offer(message, {
          label: "Retry catalog",
          onSelect: () => {
            refreshCatalog.current();
          },
          persistent: true,
        });
    dismissOffer.current = clear;
    return () => {
      dismissOffer.current = null;
      clear();
    };
  }, [approveAccess, canApproveAccess, catalogError, offer, reportFailure]);
  const test = useTestRun({
    notify: reportFailure,
    target: testTarget,
    definition: state.document?.draft.definition,
    revision: state.document?.revision,
  });
  const [publishing, setPublishing] = useState(false);
  const publication = useRef<AbortController | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publicationPaused, setPublicationPaused] = useState(false);
  const [publishedVersion, setPublishedVersion] = useState<number | null>(null);
  const [autoRunVersion, setAutoRunVersion] = useState<number | null>(null);
  useEffect(() => {
    setPublishing(false);
    setPublishError(null);
    setPublicationPaused(false);
    setPublishedVersion(null);
    setAutoRunVersion(null);
    return () => {
      publication.current?.abort();
    };
  }, [store]);
  const [selected, setSelected] = useState<NodeAddress | null>({
    graphId: "root",
    nodeId: "$input",
  });
  const inside = useEnteredGraph();
  const [view, setView] = useState<EditorView>("canvas");
  const [showRun, setShowRun] = useState(false);
  const [search, setSearch] = useState<SearchRequest | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [pinCatalog, setPinCatalog] = useState<Catalog | null>(null);
  const [pinCatalogFailed, setPinCatalogFailed] = useState(false);
  const [pinIssue, setPinIssue] = useState<PinIssue | null>(null);
  const flow = useReactFlow();
  const runVersion =
    state.version ?? publishedVersion ?? state.versions.at(0)?.version;
  const readOnly = state.version !== undefined;
  const unchangedPublished = state.matchingPublishedVersion !== undefined;
  const viewedVersion = state.versions.find(
    (version) => version.version === state.version,
  );
  const document = readOnly ? state.published : state.document;
  const draft = readOnly ? state.published?.draft : state.draft;
  const choseFirstStep = useRef(false);
  useEffect(() => {
    if (!focusFirstStep || !draft || choseFirstStep.current) return;
    choseFirstStep.current = true;
    const first = draft.definition.nodes.at(0);
    if (!first) return;
    setSelected({ graphId: "root", nodeId: first.id });
    setView("panel");
  }, [draft, focusFirstStep]);
  const loading = !draft || !document;
  const failed = state.error !== null || state.versionError !== null;
  const actions = useRef(state);
  actions.current = state;
  const readCause = loading ? (state.versionError ?? state.error) : null;
  useEffect(() => {
    if (!readCause) return undefined;
    return reportFailure(
      `Workflow could not be loaded: ${loadCauseWords(readCause)}`,
      () => {
        if (actions.current.version !== undefined)
          actions.current.setVersion(undefined);
        else actions.current.reload();
      },
    );
  }, [readCause, reportFailure]);
  const historyCause = state.historyError;
  useEffect(() => {
    if (!historyCause) return undefined;
    return reportFailure(
      workflowFailureMessage(
        "Version history could not be loaded",
        historyCause,
      ),
    );
  }, [historyCause, reportFailure]);
  const conflict = state.conflict || state.remoteChange !== null;
  const reloadCause = !loading ? state.error : null;
  useEffect(() => {
    if (!reloadCause) return undefined;
    return reportFailure(
      `The saved draft could not be opened: ${loadCauseWords(reloadCause)} Your edits are still in this window.`,
      () => {
        actions.current.reload();
      },
    );
  }, [reloadCause, reportFailure]);
  const { saveError } = state;
  useEffect(() => {
    if (restoreError) return undefined;
    if (conflict) {
      const message = `${state.remoteChange?.by === "agent" ? "An Agent changed this draft" : "This draft changed elsewhere"}. Your edits are still in this window: choose which version to keep.`;
      if (offer)
        return offer(message, {
          label: "Choose version",
          persistent: true,
          onSelect: () => {
            setResolving(true);
          },
        });
      return reportFailure(message);
    }
    // Sending the same draft again cannot work, so nothing offers to.
    if (saveError?.kind === "too-large")
      return reportFailure(
        `Draft could not be saved: ${loadCauseWords(saveError)} Shorten a Code step or split the workflow. Your edits are still in this window.`,
      );
    if (saveError)
      return reportFailure(
        `Draft could not be saved: ${loadCauseWords(saveError)} Your edits remain in this window, and Trellis keeps trying.`,
        () => {
          actions.current.retrySave();
        },
      );
    return undefined;
  }, [
    conflict,
    state.remoteChange?.by,
    saveError,
    restoreError,
    reportFailure,
    offer,
  ]);
  const { failure: moveFailure, move: moveTriggers } = older;
  const running = older.older?.running;
  const newest = older.older?.latest;
  useEffect(() => {
    if (moveFailure) return reportFailure(moveFailure);
    if (running === undefined || newest === undefined) return undefined;
    return offer?.(
      `${newest} is published, but this workflow still starts ${running} by itself.`,
      {
        label: `Switch to ${newest}`,
        persistent: true,
        onSelect: () => {
          void moveTriggers();
        },
      },
    );
  }, [moveFailure, moveTriggers, running, newest, offer, reportFailure]);
  useEffect(() => {
    if (publishError) return reportFailure(publishError);
    return undefined;
  }, [publishError, reportFailure]);
  const [slow, setSlow] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    setSlow(false);
    if (!loading || failed) return;
    const timer = window.setTimeout(() => {
      setSlow(true);
    }, 5000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loading, failed, store, state.version, loadAttempt]);
  // A wire dragged off a pin can only be matched against Apps whose ports are
  // known, and the draft loads just the Apps it names: ask for every App's.
  const palette = document?.palette;
  useEffect(() => {
    setPinCatalog(null);
    setPinCatalogFailed(false);
    if (!search?.from || !palette) return;
    let live = true;
    store.readCatalog(Object.keys(palette)).then(
      (loaded) => {
        if (live) setPinCatalog(loaded.catalog);
      },
      () => {
        if (live) setPinCatalogFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [search, store, palette]);
  const entries = useMemo(
    () => (palette && draft ? stepEntries(palette, draft.definition.apps) : []),
    [palette, draft],
  );
  const searchCatalog = useMemo<Catalog>(
    () => ({ ...document?.catalog, ...pinCatalog }),
    [document?.catalog, pinCatalog],
  );
  const fits = useMemo(
    () =>
      search?.from && draft && pinCatalog
        ? fitsPin(
            graphDraft(draft, inside.entered) ?? draft,
            searchCatalog,
            entries,
            search.from,
          )
        : undefined,
    [search, draft, inside.entered, pinCatalog, searchCatalog, entries],
  );
  const chooseVersion = (value: string) => {
    setAutoRunVersion(null);
    setSelected(null);
    setConfirmRestore(false);
    state.setVersion(value === "draft" ? undefined : Number(value));
  };
  const versionHistory = (
    <VersionHistory
      open={historyOpen}
      onOpenChange={setHistoryOpen}
      versions={state.versions}
      viewing={state.version}
      onChoose={(value) => {
        if (!state.restoring) chooseVersion(value);
      }}
    />
  );
  if (!draft || !document)
    return (
      <main className="wf-pane-body">
        {/* The chosen version is named, and a way out of it stays, while it loads. */}
        <ChromeSlot
          active={active}
          parts={{
            menu:
              state.versions.length > 0
                ? [
                    {
                      id: "version-history",
                      label: "Version history…",
                      run: () => {
                        setHistoryOpen(true);
                      },
                    },
                  ]
                : [],
            status: readOnly
              ? [
                  {
                    id: "saved",
                    label: `Version ${String(state.version)} · read only`,
                  },
                ]
              : [],
          }}
        />
        {versionHistory}
        {failed ? null : <LoadingState message="Loading workflow…" />}
        {!failed && slow ? (
          <p role="status">
            Loading this workflow is taking longer than usual. You can keep
            waiting or retry.
            <Button
              variant="ghost"
              onClick={() => {
                setSlow(false);
                setLoadAttempt((attempt) => attempt + 1);
                if (readOnly) state.setVersion(undefined);
                else state.reload();
              }}
            >
              {readOnly ? "Return to draft" : "Retry"}
            </Button>
          </p>
        ) : null}
      </main>
    );
  const catalog = state.document?.catalog ?? document.catalog;
  const catalogUnavailable =
    state.catalogLoading || state.catalogError !== null;
  const issues = catalogUnavailable ? [] : validate(draft.definition, catalog);
  const scope = enteredView(
    draft,
    inside.entered,
    catalog,
    document.appDisplay,
  );
  // The Agent's diff marks the root canvas; inside a loop the loop step itself
  // is marked, and a published version on show is never diffed.
  const shownChange =
    !readOnly && scope.graphId === "root" ? state.agentChange : null;
  const stepTitle = (id: string) => {
    const node = draft.definition.nodes.find((item) => item.id === id);
    return node
      ? nodePresentation(
          draft.definition,
          catalog,
          node,
          document.appDisplay,
          false,
        ).title
      : id;
  };
  const update = (next: Draft) => {
    if (!readOnly) state.setDraft(next);
  };
  const focusCanvas = () => {
    root?.querySelector<HTMLElement>(".wf-canvas")?.focus();
  };
  const closeSearch = () => {
    setSearch(null);
    setSearchNote(null);
    focusCanvas();
  };
  /** The middle of the canvas, for what a person asks for without pointing. */
  const centre = (): CanvasPoint => {
    const box = root?.querySelector(".wf-canvas")?.getBoundingClientRect();
    const client = box
      ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : { x: 0, y: 0 };
    return { client, flow: flow.screenToFlowPosition(client) };
  };
  const refuse = (from: PortRef, to: PortRef, point: CanvasPoint) => {
    const scoped = graphDraft(draft, scope.graphId);
    if (!scoped) return;
    const result = connect(scoped, catalog, from, to);
    if (result.ok) return;
    setSearch(null);
    setPinIssue({
      point,
      message: result.message,
      offers:
        result.reason.kind === "mismatch"
          ? mismatchOffers(scoped, catalog, from, to, point.flow)
          : [],
    });
  };
  const connectPorts = (graphId: string, from: PortRef, to: PortRef) => {
    if (readOnly) return;
    const scoped = graphDraft(draft, graphId);
    if (!scoped) return;
    const result = connect(scoped, catalog, from, to);
    if (result.ok) update(replaceGraphDraft(draft, graphId, result.draft));
    else refuse(from, to, centre());
  };
  const choose = (address: NodeAddress | null) => {
    setAutoRunVersion(null);
    setSelected(address);
    setShowRun(false);
    // Select a step or the canvas to edit its fields in a narrow window.
    setView("panel");
  };
  const remove = ({ graphId, nodeId }: NodeAddress) => {
    if (readOnly) return;
    state.setDraft((current) => {
      if (!current) return current;
      const scoped = graphDraft(current, graphId);
      return scoped
        ? replaceGraphDraft(current, graphId, removeNode(scoped, nodeId))
        : current;
    });
    setSelected(null);
  };
  const openSearch = (request: SearchRequest) => {
    if (readOnly) return;
    setPinIssue(null);
    setSearchNote(null);
    setSearch(request);
  };
  const addStep = (entry: StepEntry) => {
    if (readOnly || !search) return;
    const scoped = graphDraft(draft, scope.graphId);
    if (!scoped) return;
    const placed = placeStep(scoped, entry, search.point.flow);
    if (!placed.ok) {
      setSearchNote(placed.message);
      return;
    }
    let next = placed.draft;
    const port = fits?.find((fit) => fit.entry.key === entry.key)?.port;
    if (search.from && port !== undefined) {
      const wired = connect(next, searchCatalog, search.from, {
        node: placed.node.id,
        port,
      });
      if (wired.ok) next = wired.draft;
    }
    update(replaceGraphDraft(draft, scope.graphId, next));
    closeSearch();
    choose({ graphId: scope.graphId, nodeId: placed.node.id });
  };
  const mend = (offer: MismatchOffer) => {
    update(replaceGraphDraft(draft, scope.graphId, offer.draft));
    setPinIssue(null);
    focusCanvas();
  };
  const publish = (runAfterPublish = false) => {
    if (!store.publish || (publicationPaused && !store.checkPublication))
      return;
    setPublishing(true);
    setPublishError(null);
    const controller = new AbortController();
    publication.current = controller;
    const observation =
      publicationPaused && store.checkPublication
        ? store.checkPublication(controller.signal)
        : store.publish(document.revision, controller.signal);
    setPublicationPaused(false);
    void observation
      .then(
        (version) => {
          if (controller.signal.aborted) return;
          setPublicationPaused(false);
          setPublishedVersion(version);
          state.confirmPublication(version, draft);
          setAutoRunVersion(runAfterPublish ? version : null);
          // The next step after publishing is running it: show that panel.
          setShowRun(true);
          setView("panel");
          state.refreshHistory();
          state.refreshCatalog();
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          setPublicationPaused(cause instanceof PublicationObservationTimeout);
          setPublishError(
            publicationFailureCopy(cause) ??
              describeAppError(cause, {
                CONFLICT: {
                  title: "Draft changed",
                  message:
                    "Couldn't publish: this draft changed in another window. Reload to see it.",
                },
                INVALID_ARGUMENT: {
                  title: "Invalid draft",
                  message:
                    "Couldn't publish: this draft has validation issues. Fix them before publishing.",
                },
                HOST_FAILURE: {
                  title: "Publication failed",
                  message:
                    "Couldn't publish: the service couldn't complete this request.",
                },
              }).message,
          );
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setPublishing(false);
      });
  };
  const chromeParts: ChromeParts = {
    ...editorChrome(
      {
        version: state.version,
        commit: viewedVersion?.commit,
        latestVersion: state.versions.at(0)?.version,
        unchangedPublished,
        matchingVersion: state.matchingPublishedVersion,
        durability: document.durability,
        unsaved: state.draft !== state.document?.draft,
        saving: state.saving,
        conflict,
        saveFailed:
          state.saveError !== null && state.saveError.kind !== "too-large",
        tooLarge: state.tooLarge,
        olderTriggers: older.older,
        movingTriggers: older.moving,
        catalogLoading: state.catalogLoading,
        catalogFailed: state.catalogError !== null,
        problems: issues.length,
        publishing,
        publicationPaused,
        publishFailed: publishError !== null,
        restoring: state.restoring,
        runnable: runVersion !== undefined,
        hasRunPanel: runPanel !== undefined,
        canPublish: store.publish !== undefined,
        canRestore: store.restore !== undefined,
        testable: test.available,
        testStarting: test.phase === "starting",
        canApproveAccess,
        approvingAccess: approving,
      },
      {
        run: () => {
          setAutoRunVersion(null);
          setShowRun(true);
          setView("panel");
        },
        restore: () => {
          setConfirmRestore(true);
        },
        versionHistory: () => {
          setHistoryOpen(true);
        },
        testWorkflow: () => {
          setShowRun(false);
          setView("panel");
          test.testWorkflow();
        },
        publish,
        approveAccess,
        saveNow: () => {
          actions.current.retrySave();
        },
        moveTriggers: () => {
          void older.move();
        },
        resolveConflict: () => {
          setResolving(true);
        },
      },
    ),
  };
  const showPublishedNotice =
    publishedVersion !== null &&
    unchangedPublished &&
    !readOnly &&
    !publishError;
  const notes = [state.restoreNotice, showPublishedNotice, confirmRestore].some(
    Boolean,
  );
  const searchStatus =
    searchNote ??
    (search?.from && !fits
      ? pinCatalogFailed
        ? "These Apps' steps could not be checked against this pin."
        : "Checking which steps fit…"
      : state.catalogError !== null
        ? "Some Apps' steps are not loaded."
        : undefined);
  return (
    <main
      className="wf-editor"
      data-mode="build"
      data-view={view}
      ref={setRoot}
      hidden={!active}
    >
      <CatalogLoadingProvider value={state.catalogLoading}>
        <ChromeSlot active={active} parts={chromeParts} />
        {versionHistory}
        {notes ? (
          <header className="wf-bar" ref={headerRef}>
            {readOnly && store.restore && confirmRestore ? (
              <span className="wf-bar-restore-confirm">
                <p>Replace the current draft with v{state.version}?</p>
                <Button
                  size="sm"
                  disabled={state.saving || state.restoring}
                  onClick={() => {
                    setSelected(null);
                    setConfirmRestore(false);
                    void state.restoreVersion();
                  }}
                >
                  Confirm restore
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={state.restoring}
                  onClick={() => {
                    setConfirmRestore(false);
                  }}
                >
                  Cancel
                </Button>
              </span>
            ) : null}
            {state.restoreNotice ? (
              <p role="status" className="wf-bar-note">
                {state.restoreNotice}
              </p>
            ) : null}
            {showPublishedNotice ? (
              <p role="status" className="wf-muted wf-bar-note">
                Published as v{String(publishedVersion)}.
              </p>
            ) : null}
          </header>
        ) : null}
        <EditorLayout
          focusFirstField={focusFirstStep && !readOnly}
          view={view}
          onView={setView}
          narrowActions={narrowActions}
          panelLabel={
            showRun && runPanel
              ? "Run workflow"
              : selected?.nodeId === "$input" && selected.graphId === "root"
                ? "Start"
                : selected
                  ? "Step"
                  : "Workflow"
          }
          canvas={
            <>
              <WorkflowCanvas
                narrow={narrow}
                visibleFraction={view === "panel" ? 0.35 : 1}
                key={`${String(state.version ?? "draft")}:${scope.graphId}`}
                readOnly={readOnly}
                graphId={scope.graphId}
                draft={scope.scoped}
                frames={draft.frames}
                onFramesChange={(frames) => {
                  if (!readOnly)
                    state.setDraft((current) =>
                      current ? withFrames(current, frames) : current,
                    );
                }}
                onEnter={inside.enter}
                onExit={() => {
                  inside.enter(scope.parent);
                }}
                crumb={scope.crumb}
                catalog={catalog}
                appDisplay={document.appDisplay}
                issues={issuesOfGraph(issues, scope.graphId)}
                nodeResults={readOnly ? [] : test.steps}
                nodeMarks={shownChange?.diff.marks}
                markedBy={
                  shownChange?.agentId == null
                    ? undefined
                    : agentNames?.[shownChange.agentId]
                }
                ghosts={
                  shownChange
                    ? { draft: shownChange.live, ids: shownChange.diff.removed }
                    : undefined
                }
                readMedia={readMedia}
                selected={selected}
                onSelect={choose}
                onMove={(id, position) => {
                  if (readOnly) return;
                  state.setDraft((current) =>
                    current
                      ? moveStep(current, scope.graphId, id, position)
                      : current,
                  );
                }}
                onConnect={(from, to) => {
                  connectPorts(scope.graphId, from, to);
                }}
                onRemove={(nodeId) => {
                  remove({ graphId: scope.graphId, nodeId });
                }}
                onDisconnect={(index) => {
                  if (readOnly) return;
                  state.setDraft((current) =>
                    current
                      ? disconnectStep(current, scope.graphId, index)
                      : current,
                  );
                }}
                onSearch={(point) => {
                  openSearch({ point });
                }}
                onPinRelease={(from, point) => {
                  openSearch({ point, from });
                }}
                onPinMismatch={refuse}
              />
              {readOnly ? null : (
                <div
                  className={
                    scope.graphId === "root"
                      ? "wf-add-step"
                      : "wf-add-step wf-add-step-inside"
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      openSearch({ point: centre() });
                    }}
                  >
                    Add a step
                  </Button>
                  {draft.definition.nodes.length === 0 ? (
                    <p className="wf-empty-hint">Press Tab to add a step</p>
                  ) : null}
                </div>
              )}
              {shownChange ? (
                <DraftDiffOverlay
                  diff={shownChange.diff}
                  title={stepTitle}
                  by={
                    shownChange.agentId == null
                      ? undefined
                      : agentNames?.[shownChange.agentId]
                  }
                  busy={state.restoring}
                  dropsEditsSince={shownChange.undoDropsEditsSince}
                  onKeep={state.keepAgentChanges}
                  onUndo={
                    shownChange.canUndo
                      ? () => {
                          void state.undoAgentChanges();
                        }
                      : undefined
                  }
                />
              ) : null}
            </>
          }
          panel={
            showRun && runPanel ? (
              <div className="wf-pane-body">
                {runPanel(runVersion, runVersion === autoRunVersion)}
              </div>
            ) : (
              <>
                {testTarget && test.phase !== "idle" ? (
                  <TestRunPanel
                    test={test}
                    client={testTarget.client}
                    definition={draft.definition}
                    catalog={catalog}
                    appDisplay={document.appDisplay}
                    selected={selected}
                    {...(readMedia ? { readMedia } : {})}
                  />
                ) : null}
                {active &&
                selected?.graphId === "root" &&
                selected.nodeId === "$input" &&
                testTarget &&
                !readOnly ? (
                  <div className="wf-pane-body">
                    <Triggers
                      client={testTarget.client}
                      workflowId={testTarget.workflowId}
                      draftState={state}
                      older={older}
                    />
                  </div>
                ) : null}
                <FieldSet
                  legend={
                    <span className="sr-only">
                      {selected ? "Node" : "Workflow"}
                    </span>
                  }
                  disabled={readOnly}
                  className="wf-inspector-fields"
                >
                  <Inspector
                    autoFocus={
                      focusFirstStep &&
                      !readOnly &&
                      (!narrow || view === "panel")
                    }
                    key={selected ? JSON.stringify(selected) : "workflow"}
                    draft={draft}
                    catalog={catalog}
                    appDisplay={
                      state.document?.appDisplay ?? document.appDisplay
                    }
                    selected={selected}
                    issues={issues}
                    onChange={update}
                    onRemove={remove}
                    onConnect={connectPorts}
                  />
                </FieldSet>
              </>
            )
          }
        />
        {search ? (
          <StepSearch
            at={search.point.client}
            entries={entries}
            display={document.appDisplay}
            fits={search.from ? (fits ?? []) : undefined}
            status={searchStatus}
            onChoose={addStep}
            onClose={closeSearch}
          />
        ) : null}
        {pinIssue ? (
          <PinMismatch
            at={pinIssue.point.client}
            message={pinIssue.message}
            offers={pinIssue.offers}
            onOffer={mend}
            onClose={() => {
              setPinIssue(null);
              focusCanvas();
            }}
          />
        ) : null}
        <LeaveDialog {...guard} />
        <ConflictDialog
          open={resolving && conflict}
          onOpenChange={setResolving}
          byAgent={state.remoteChange?.by === "agent"}
          onKeep={() => {
            void state.keepLocal();
          }}
          onUseNewer={state.reload}
        />
      </CatalogLoadingProvider>
    </main>
  );
}

export function WorkflowEditor(props: WorkflowEditorProps) {
  const inherited = useRunNotice();
  const { notify, offer } = props;
  const report = useCallback<RunNotify>(
    (message, retry) => {
      if (retry && offer)
        return offer(message, {
          label: "Retry",
          onSelect: retry,
          persistent: true,
        });
      if (notify) {
        notify(message);
        return undefined;
      }
      return inherited(message, retry);
    },
    [notify, offer, inherited],
  );
  return (
    <RunNoticeContext.Provider value={report}>
      <ReactFlowProvider>
        <Editor {...props} />
      </ReactFlowProvider>
    </RunNoticeContext.Provider>
  );
}
