import { applyTheme, getTheme } from "@fungi.computer/stipe/theme";
import { AppError, type AppRoot } from "@fungi.computer/agar";
import { connectApp } from "@fungi.computer/agar-browser";
import { OpenFromTeam } from "@fungi.computer/caps/blocks/open-from-team";
import { Sigil } from "@fungi.computer/sigils";
import { useAppContext } from "@fungi.computer/agar/react";
import { type AppMountState } from "@fungi.computer/agar-browser/react";
import { WorkflowsHomeLoading } from "./workflows/home-loading.js";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ChromeProvider } from "@fungi.computer/agar/react";
import { WorkflowWorkspace } from "./workspace.js";
import { openWorkflows } from "./workflow-client.js";
import { appMethods } from "@fungi.computer/agar/backend";
import { readComputerFile } from "@fungi.computer/agar/computer";
import { openApp } from "@fungi.computer/agar/apps";
import type { ReadMedia } from "./runs/output-preview.js";
import type { OpenInApp } from "./runs/run-timeline.js";

const ENDED: ReadonlySet<string> = new Set([
  "disposing",
  "disconnected",
  "disposed",
]);

/** Connect to the parent host; outside a Team the App says where to open it. */
export function WorkflowApp({
  connect = connectApp,
}: {
  connect?: typeof connectApp;
}) {
  const [connection, setConnection] = useState<AppMountState>(() => ({
    app: null,
    status: window.parent === window ? "standalone" : "connecting",
  }));
  useEffect(() => {
    if (window.parent === window) return;
    const controller = new AbortController();
    const standaloneTheme = getTheme();
    const restoreTheme = () => {
      if (standaloneTheme) applyTheme(standaloneTheme);
    };
    let mounted: AppRoot | undefined;
    let releaseTheme: (() => void) | undefined;
    let releaseLifecycle: (() => void) | undefined;
    const releaseSubscriptions = () => {
      releaseTheme?.();
      releaseLifecycle?.();
      releaseTheme = undefined;
      releaseLifecycle = undefined;
    };
    connect({
      host: "parent",
      signal: controller.signal,
    }).then(
      (connected) => {
        if (controller.signal.aborted) {
          connected.dispose();
          return;
        }
        mounted = connected;
        applyTheme(connected.theme.get());
        releaseTheme = connected.theme.subscribe(applyTheme);
        releaseLifecycle = connected.lifecycle.subscribe((state) => {
          if (!ENDED.has(state)) return;
          releaseSubscriptions();
          restoreTheme();
          setConnection({ app: null, status: "ended" });
        });
        setConnection({ app: connected, status: "live" });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Workflow App host connection failed", cause);
        setConnection({
          app: null,
          status: "not-hosted",
          error:
            cause instanceof AppError
              ? cause
              : new AppError("The Workflow App host is unavailable", {
                  cause,
                  code: "HOST_FAILURE",
                  retryable: true,
                }),
        });
      },
    );
    return () => {
      controller.abort();
      releaseSubscriptions();
      mounted?.dispose();
      restoreTheme();
    };
  }, [connect]);
  if (connection.status === "standalone")
    return (
      <OpenFromTeam
        icon={<Sigil name="trellis" />}
        title="Trellis can't show workflows here"
      />
    );
  return (
    <>
      {connection.status === "not-hosted" && (
        <p role="alert">
          Trellis didn't connect. Open it from your Team's desktop.
        </p>
      )}
      <WorkflowView app={connection.app} />
    </>
  );
}

/** The connected App surface, also used by the local method-transport proof. */
export function WorkflowView({ app }: { app: AppRoot | null }) {
  const openRequest = useAppContext(app)?.openRequest;
  // Approving permissions replaces the App's capabilities; read the library
  // again through the new grant instead of the one that is gone.
  const grants = useSyncExternalStore(
    (listener) => app?.capabilities.subscribe(listener) ?? (() => undefined),
    () => app?.capabilities.version ?? 0,
  );
  const client = useMemo(
    () =>
      app?.capabilities.has(appMethods)
        ? openWorkflows(app.capabilities)
        : null,
    [app, grants],
  );
  const readMedia = useMemo<ReadMedia | undefined>(
    () =>
      app
        ? (path, signal) =>
            readComputerFile(app.capabilities, { path }, { signal })
        : undefined,
    [app],
  );
  const openIn = useMemo<OpenInApp | undefined>(
    () =>
      app
        ? (target, params) =>
            openApp(app.capabilities, {
              ...target,
              intent: { kind: "navigate", params },
            })
        : undefined,
    [app],
  );
  return (
    <div className="trellis">
      <ChromeProvider root="workspace" navigation={app?.window.navigation}>
        <div className="wf-workspace">
          {client && app ? (
            <WorkflowWorkspace
              client={client}
              readMedia={readMedia}
              openIn={openIn}
              browserActions={app.ui}
              permissions={app.ui}
              openRequest={openRequest}
              statusApp={app}
              appWindow={app.window}
            />
          ) : (
            <WorkflowsHomeLoading message="Opening Trellis…" />
          )}
        </div>
      </ChromeProvider>
    </div>
  );
}
