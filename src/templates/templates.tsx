import { useEffect, useId, useState } from "react";
import * as S from "effect/Schema";
import * as z from "zod";
import { workflowDefinitionSchema } from "@fungi.computer/braid";
import { Button } from "@fungi.computer/caps/components/button";
import { Status } from "@fungi.computer/caps/components/status";
import { Card, CardContent } from "@fungi.computer/caps/components/card";
import { Monogram } from "@fungi.computer/caps/components/monogram";
import { Sigil } from "@fungi.computer/sigils";
import { appMarks } from "./app-marks.js";
import review from "../../templates/review.json";
import storyboard from "../../templates/storyboard.json";
import storyboardSave from "../../templates/storyboard-save.json";
import bonsaiChecks from "../../templates/bonsai-checks.json";
import bonsaiBuildOnMerge from "../../templates/bonsai-build-on-merge.json";
import { templateDefinition } from "./template-draft.js";
import { MiniCanvas } from "./mini-canvas.js";
import { definitionAppIds } from "../../backend/catalog.js";
import { workflowFailureMessage } from "../editor/load-cause.js";
import type { OpenInApp } from "../runs/run-timeline.js";
import type { WorkflowClient } from "../workflow-client.js";
const templates = [
  review,
  storyboard,
  storyboardSave,
  bonsaiChecks,
  bonsaiBuildOnMerge,
].map((item) => ({
  ...item,
  definition: S.decodeUnknownSync(workflowDefinitionSchema)(item.definition),
}));
type BundledTemplate = (typeof templates)[number];

// Display summaries only; creating a draft retains the complete workflow definition.
const templateSummaries = new Map([
  ["review", "Prepare a message, then choose whether to keep it."],
  [
    "storyboard",
    "Review up to 12 character beats. Keep uses Team credit for speech in saved AI voices. Keep and animate puts the exact speech under a silent clip, without lip sync. Prints keeps panels, speech, clips and a Markdown contact sheet.",
  ],
  [
    "storyboard-save",
    "Review up to 12 character beats. Keep uses Team credit for speech in saved AI voices. Keep and animate adds silent clips, without lip sync. Prints keeps panels, exact speech, clips and a Markdown contact sheet; save the sheet to git after review.",
  ],
  [
    "bonsai-checks",
    "Run npm test on a read-only copy of the proposed change on your Computer, then report pass or fail on the change. Set the test command for your repository.",
  ],
  [
    "bonsai-build-on-merge",
    "Build the exact App change accepted into main, check its result and origin, then install it. Every step is recorded. Failed builds or checks install nothing; extra permissions wait for the owner while the current version keeps running.",
  ],
]);

const capabilityDenied = z.object({ code: z.literal("CAPABILITY_DENIED") });

/** Why a template could not become a draft, in the words of its real cause. */
function templateFailure(cause: unknown): string {
  if (capabilityDenied.safeParse(cause).success)
    return "Trellis needs Git access to save this workflow. Approve it first.";
  // template-draft names the missing App in its own sentence.
  if (cause instanceof Error && cause.message.startsWith("Install the App"))
    return cause.message;
  return workflowFailureMessage("Couldn’t create this workflow", cause);
}

/** Turn one bundled template into a draft against the Apps installed now. */
async function createFromTemplate(
  client: WorkflowClient,
  template: BundledTemplate,
): Promise<string> {
  const definition = Object.keys(template.definition.apps).length
    ? templateDefinition(
        template.definition,
        (await client.catalog(definitionAppIds(template.definition))).catalog,
      )
    : template.definition;
  return client.createDraft(template.id, {
    definition,
    layout: template.layout,
  });
}

export function Templates({
  client,
  onUse,
  onFail,
  requestAccess,
  unavailable,
  openIn,
}: {
  client: WorkflowClient;
  onUse: (id: string) => void;
  openIn?: OpenInApp | undefined;
  /** Tell the person why a template could not be used: one toast. */
  onFail: (message: string) => void;
  /**
   * Ask for Git access when saving the template is refused for want of it;
   * a declined or failed ask is told once through `onFail`.
   */
  requestAccess?: (() => Promise<boolean>) | undefined;
  /**
   * Why the workflow library cannot be read right now. A template needs the
   * library to save into, so Use is not offered and the cause is said once.
   */
  unavailable?: Readonly<{ message: string; onRetry: () => void }> | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const missingId = useId();
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // The installed Apps decide which templates are offered; until the answer
  // arrives, or if it cannot be read, every template shows and Use says why not.
  const [installed, setInstalled] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    let active = true;
    client.catalog().then(
      ({ apps }) => {
        if (active) {
          setInstalled(new Set(apps.map((app) => app.appId)));
          setRefreshing(false);
        }
      },
      (cause: unknown) => {
        console.error("The installed Apps could not be read", cause);
        if (active) {
          setRefreshing(false);
          if (attempt > 0)
            onFail(
              workflowFailureMessage("Couldn’t refresh installed Apps", cause),
            );
        }
      },
    );
    return () => {
      active = false;
    };
  }, [client, attempt, onFail]);
  const offered = templates.filter(
    (template) =>
      installed === null ||
      Object.values(template.definition.apps).every((app) =>
        installed.has(app.appId),
      ),
  );
  const missing = templates.filter((template) => !offered.includes(template));
  const hidden = missing.length;
  async function installApps() {
    if (!openIn) return;
    setBusy(true);
    try {
      await openIn("app_marketplace", []);
    } catch (cause) {
      console.error("Bazaar could not be opened", cause);
      onFail(workflowFailureMessage("Couldn’t open Bazaar", cause));
    } finally {
      setBusy(false);
    }
  }
  async function useTemplate(template: BundledTemplate) {
    setBusy(true);
    await createFromTemplate(client, template)
      .catch(async (cause: unknown) => {
        if (!requestAccess || !capabilityDenied.safeParse(cause).success)
          throw cause;
        if (!(await requestAccess())) throw cause;
        return createFromTemplate(client, template);
      })
      .then(onUse, (cause: unknown) => {
        onFail(templateFailure(cause));
      })
      .finally(() => {
        setBusy(false);
      });
  }
  return (
    <section aria-label="Workflow templates">
      {unavailable ? (
        <div className="wf-notice-row" role="status">
          <Status glyph="dot" tone="warning" />
          <span className="wf-notice-copy" title={unavailable.message}>
            {unavailable.message}
          </span>
          <Button size="sm" variant="outline" onClick={unavailable.onRetry}>
            Retry
          </Button>
        </div>
      ) : null}
      <div className="wf-templates">
        {offered.map((template) => (
          <Card key={template.id} variant="interactive">
            <button
              type="button"
              className="wf-template-open"
              aria-label={template.definition.title}
              disabled={busy || unavailable !== undefined}
              onClick={() => {
                void useTemplate(template);
              }}
            >
              <CardContent className="wf-template-card">
                <TemplateDetails template={template} />
              </CardContent>
            </button>
          </Card>
        ))}
      </div>
      {hidden > 0 ? (
        <>
          <Button
            variant="link"
            size="sm"
            className="wf-muted h-auto whitespace-normal text-left justify-start px-0"
            aria-expanded={expanded}
            aria-controls={missingId}
            onClick={() => {
              setExpanded((value) => !value);
            }}
          >
            {hidden === 1
              ? "1 more template needs an App this Team has not installed."
              : `${String(hidden)} more templates need Apps this Team has not installed.`}
          </Button>
          {expanded ? (
            <section id={missingId} aria-label="Templates needing Apps">
              <div className="wf-actions">
                <p className="wf-muted">
                  After installing, refresh Apps to use these templates.
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={refreshing || busy}
                  onClick={() => {
                    setRefreshing(true);
                    setAttempt((value) => value + 1);
                  }}
                  loading={refreshing}
                  loadingLabel="Refreshing Apps…"
                >
                  Refresh Apps
                </Button>
              </div>
              <div className="wf-templates">
                {missing.map((template) => (
                  <Card key={template.id}>
                    <CardContent className="wf-template-card">
                      <TemplateDetails template={template} />
                      <p className="wf-muted">
                        Needs{" "}
                        {Object.entries(template.definition.apps)
                          .filter(([, app]) => !installed?.has(app.appId))
                          .map(
                            ([alias, app]) =>
                              appMarks.get(app.appId)?.name ?? alias,
                          )
                          .join(", ")}
                        .
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || !openIn}
                        title={
                          openIn
                            ? undefined
                            : "Open Trellis through your Team to install Apps."
                        }
                        onClick={() => {
                          void installApps();
                        }}
                      >
                        Install Apps in Bazaar
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function TemplateDetails({ template }: { template: BundledTemplate }) {
  return (
    <>
      <div className="wf-template-heading">
        <MiniCanvas
          graph={template.definition}
          layout={template.layout}
          label={`${template.definition.title} as a canvas`}
        />
        <h2>{template.definition.title}</h2>
      </div>
      <p
        className="wf-template-description"
        title={template.definition.description}
      >
        {templateSummaries.get(template.id) ?? template.definition.description}
      </p>
      <div className="wf-actions">
        {Object.entries(template.definition.apps).map(([alias, app]) => {
          const details = appMarks.get(app.appId);
          return (
            <span key={app.appId} className="inline-flex items-center gap-sm">
              {details ? (
                <Sigil name={details.icon} size={32} />
              ) : (
                <Monogram name={alias} subject="app" />
              )}
              {details?.name ?? alias}
            </span>
          );
        })}
      </div>
      {!Object.keys(template.definition.apps).length ? (
        <p className="wf-muted">No Apps required.</p>
      ) : null}
    </>
  );
}
