import "./ask-agent.css";
import { useEffect, useRef, useState } from "react";
import * as z from "zod";
import type { AppWindow, HostUi } from "@fungi.computer/agar";
import { X } from "lucide-react";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import { Button } from "@fungi.computer/caps/components/button";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Field } from "@fungi.computer/caps/components/field";
import { Select } from "@fungi.computer/caps/components/select";
import { Surface } from "@fungi.computer/caps/components/surface";
import { Textarea } from "@fungi.computer/caps/components/textarea";
import { Sigil } from "@fungi.computer/sigils";
import type { WorkflowClient } from "../workflow-client.js";
import { BuildingBar } from "./building-bar.js";
import { newAskRequestId } from "./ask-request-id.js";
import type { EditorGuard } from "../editor/unsaved-changes.js";

const capabilityDenied = z.object({ code: z.literal("CAPABILITY_DENIED") });
/** How often the count of the Agent's saves is read while it builds. */
const POLL_MS = 2000;
/** With no save for this long the Agent is done, or waits in its chat. */
const QUIET_MS = 45_000;

/** The one action a toast offers. */
export type ToastAction = Readonly<{
  label: string;
  onSelect: () => void;
  /** Stays up until the action is taken or the toast is dismissed. */
  persistent?: boolean;
}>;

/** The chat an Agent is asked in. */
export type AskTarget = Readonly<{
  agentId: string;
  sessionId: string;
  /** The draft's revision when it was asked: only later saves are this build's. */
  since?: number;
}>;

type Chat = Awaited<ReturnType<WorkflowClient["listChats"]>>[number];

/** The Agent's name where the directory has it; the chat's own title otherwise. */
function nameOf(
  chat: Chat,
  agents: readonly Readonly<{ agentId: string; name: string }>[],
) {
  return agents.find((agent) => agent.agentId === chat.agentId)?.name;
}

function openChats(
  openGrove: () => Promise<void>,
  notify: (message: string) => void,
) {
  void openGrove().then(undefined, (cause: unknown) => {
    console.error("Grove could not be opened", cause);
    notify("Grove could not be opened. Try again in a moment.");
  });
}

/** Chats start with an Agent in Grove, so that is where this points. */
function NoChats({
  openGrove,
  notify,
}: {
  openGrove: (() => Promise<void>) | undefined;
  notify: (message: string) => void;
}) {
  return (
    <EmptyState
      variant="quiet"
      headingLevel={3}
      title="No chats yet"
      description="An Agent builds from a chat, so start one in Grove."
      actions={
        openGrove ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              openChats(openGrove, notify);
            }}
          >
            Open Grove
          </Button>
        ) : undefined
      }
    />
  );
}

/**
 * Describe what to build and send it into one of the person's chats. The Agent
 * edits the same draft with the same methods the canvas uses; this panel only
 * asks, counts the Agent's saves while it builds, and stops it on request.
 * `prepare` makes the draft first when there is none yet (the first run).
 */
export function AskAgent({
  client,
  workflowId,
  prepare,
  building,
  onBuilding,
  permissions,
  notify,
  offer,
  onClose,
  inline = false,
  initialText = "",
  openGrove,
  appWindow,
  onGuard,
}: {
  appWindow?: Pick<AppWindow, "onRecoverUnsavedText"> | undefined;
  /** Contribute to the workspace's one window consultation. */
  onGuard?: ((guard: EditorGuard | null) => void) | undefined;
  client: Pick<
    WorkflowClient,
    "listChats" | "listScheduleAgents" | "askAgent" | "draftHead"
  >;
  workflowId: string | null;
  prepare?: (() => Promise<string>) | undefined;
  /** The chat being asked, while its Agent builds. */
  building: AskTarget | null;
  /** The request went out (with the draft it names), or building ended. */
  onBuilding: (building: AskTarget | null, workflowId: string) => void;
  permissions?: Pick<HostUi, "requestAppPermissions"> | undefined;
  notify: (message: string) => void;
  /** Tell the person something with one action beside it (a toast with a button). */
  offer?: (message: string, action: ToastAction) => () => void;
  /** Close the idle panel; absent while an Agent builds. */
  onClose?: () => void;
  /** Sit inside a card of its own host (the first run) instead of as a panel. */
  inline?: boolean;
  /** Description entered on the New workflow page. */
  initialText?: string;
  /** Open Grove, where a person starts a chat with an Agent. */
  openGrove?: (() => Promise<void>) | undefined;
}) {
  const [chats, setChats] = useState<readonly Chat[] | null>(null);
  const [agents, setAgents] = useState<
    readonly Readonly<{ agentId: string; name: string }>[]
  >([]);
  const [chosen, setChosen] = useState("");
  const [text, setText] = useState(initialText);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const acceptedText = useRef<string | null>(null);
  const unsent = useRef("");
  unsent.current = text === acceptedText.current ? "" : text;
  useEffect(
    () =>
      appWindow?.onRecoverUnsavedText(() =>
        unsent.current === ""
          ? []
          : [{ title: "Ask an Agent", text: unsent.current }],
      ),
    [appWindow],
  );
  useEffect(() => {
    onGuard?.({
      unsaved: () => inFlight.current || unsent.current !== "",
      // Text is confirmed by the host; an unfinished send must finish first.
      leave: () => Promise.resolve(!inFlight.current),
    });
    return () => {
      onGuard?.(null);
    };
  }, [onGuard]);
  const offers = useRef(new Set<() => void>());
  const [saves, setSaves] = useState(0);
  // No save for a while: done when it saved before, else it may need an answer.
  const [quiet, setQuiet] = useState(false);
  const lastSave = useRef({ saves: 0, at: 0 });
  // First-run retries reuse the draft saved before messaging was refused.
  const preparedDraftId = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    void client.listChats().then(
      (found) => {
        if (!active) return;
        setChats(found);
        setChosen((current) =>
          current === "" && found[0]
            ? `${found[0].agentId}/${found[0].sessionId}`
            : current,
        );
      },
      (cause: unknown) => {
        console.error("Chats could not be listed", cause);
        if (active) {
          setChats([]);
          notify("Your chats could not be read. Try again in a moment.");
        }
      },
    );
    void client.listScheduleAgents().then(
      (listed) => {
        if (active) setAgents(listed);
      },
      (cause: unknown) => {
        // Names are a courtesy: the chat's title stands in for one.
        console.error("Agent names could not be read", cause);
      },
    );
    return () => {
      active = false;
    };
  }, [client, notify]);
  const chat = chats?.find(
    (item) => `${item.agentId}/${item.sessionId}` === chosen,
  );
  const who =
    building === null
      ? undefined
      : (agents.find((agent) => agent.agentId === building.agentId)?.name ??
        chats?.find((item) => item.agentId === building.agentId)?.title ??
        "The Agent");
  // While the Agent builds, read how many times it has saved; Stop ends this.
  useEffect(() => {
    if (building === null || workflowId === null) return;
    let active = true;
    let timer: number | undefined;
    lastSave.current = { saves: 0, at: Date.now() };
    setQuiet(false);
    const tick = () => {
      void client
        .draftHead(workflowId)
        .then(
          (head) => {
            if (!active || head === null) return;
            const made = head.changedSince.filter(
              (change) =>
                change.revision > (building.since ?? 0) &&
                change.actor.kind === "agent" &&
                change.actor.agentId === building.agentId,
            ).length;
            setSaves(made);
            if (made !== lastSave.current.saves)
              lastSave.current = { saves: made, at: Date.now() };
            setQuiet(Date.now() - lastSave.current.at >= QUIET_MS);
          },
          (cause: unknown) => {
            console.error("The draft's saves could not be read", cause);
          },
        )
        .finally(() => {
          if (active) timer = window.setTimeout(tick, POLL_MS);
        });
    };
    tick();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [client, workflowId, building]);
  async function send(
    target: AskTarget,
    draftId: string,
    intent: "build" | "stop",
    requestId: string,
  ) {
    const request =
      intent === "build"
        ? ({ intent, text: text.trim() } as const)
        : ({ intent } as const);
    const ask = () =>
      client.askAgent({
        ...request,
        agentId: target.agentId,
        sessionId: target.sessionId,
        workflowId: draftId,
        requestId,
      });
    try {
      return await ask();
    } catch (cause) {
      if (!capabilityDenied.safeParse(cause).success || !permissions)
        throw cause;
      const outcome = await permissions.requestAppPermissions({
        agents: ["agent.read", "agent.send"],
      });
      if (outcome === "declined")
        throw new Error(
          "Trellis needs your approval to send messages into your chats.",
          { cause },
        );
      return await ask();
    }
  }
  function refusal(
    reply: Awaited<ReturnType<WorkflowClient["askAgent"]>>,
  ): { message: string; allow: boolean } | null {
    if ("status" in reply) return null;
    if ("retryAfterMs" in reply)
      return {
        message: `Too many messages just now. Try again in ${String(Math.ceil(reply.retryAfterMs / 1000))} seconds.`,
        allow: false,
      };
    if (reply.error === "no_chat")
      return {
        message: "That chat is no longer there. Pick another.",
        allow: false,
      };
    return {
      message: "Trellis isn't allowed to message your chats.",
      allow: true,
    };
  }
  /** Invalidate saved toast callbacks as well as removing their visible offers. */
  function dismissOffers() {
    for (const dismiss of offers.current) dismiss();
    offers.current.clear();
  }
  async function grantMessaging() {
    if (!permissions)
      throw new Error("This host can't ask for that permission from here.");
    const outcome = await permissions.requestAppPermissions({
      agents: ["agent.read", "agent.send"],
    });
    if (outcome === "declined")
      throw new Error(
        "Trellis needs your approval to send messages into your chats.",
      );
  }
  /** A saved toast delegates to the current render's text and selected chat. */
  async function allow(requestId: string) {
    if (inFlight.current) return;
    await latestBuild.current(true, requestId);
  }
  async function build(grant = false, retryRequestId?: string) {
    if (inFlight.current) return;
    dismissOffers();
    const blocked =
      building !== null
        ? "A build is already running."
        : !chat
          ? "Pick a chat first."
          : text.trim() === ""
            ? "Type what it should build first."
            : null;
    if (blocked !== null || !chat) {
      // Allow dismissed its offer; say why nothing was sent.
      if (grant && blocked !== null) notify(blocked);
      return;
    }
    inFlight.current = true;
    setSending(true);
    try {
      if (grant) await grantMessaging();
      const draftId =
        workflowId ?? preparedDraftId.current ?? (await prepare?.());
      if (draftId === undefined)
        throw new Error("There is no draft to build into.");
      if (workflowId === null) preparedDraftId.current = draftId;
      const head = await client.draftHead(draftId);
      const target = {
        agentId: chat.agentId,
        sessionId: chat.sessionId,
        since: head?.revision ?? 0,
      };
      const requestId = retryRequestId ?? newAskRequestId();
      const reason = refusal(await send(target, draftId, "build", requestId));
      if (reason !== null) {
        if (reason.allow && offer) {
          let active = true;
          const dismiss = offer(reason.message, {
            label: "Allow",
            onSelect: () => {
              if (active) void allow(requestId);
            },
          });
          offers.current.add(() => {
            active = false;
            dismiss();
          });
        } else notify(reason.message);
        return;
      }
      acceptedText.current = text;
      setSaves(0);
      onBuilding(target, draftId);
    } catch (cause) {
      console.error("The build request could not be sent", cause);
      notify(
        cause instanceof Error
          ? cause.message
          : "The request could not be sent.",
      );
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  const latestBuild = useRef(build);
  latestBuild.current = build;
  async function stop() {
    if (building === null || workflowId === null) return;
    const target = building;
    // Polling ends first; then the Agent is told to stop.
    onBuilding(null, workflowId);
    try {
      const reason = refusal(
        await send(target, workflowId, "stop", newAskRequestId()),
      );
      if (reason !== null)
        notify(`Couldn't tell the Agent to stop. ${reason.message}`);
    } catch (cause) {
      console.error("The stop request could not be sent", cause);
      notify(
        `Couldn't tell the Agent to stop: ${cause instanceof Error ? cause.message : "it could not be sent."}`,
      );
    }
  }
  const content = (
    <>
      {building === null ? (
        <div className="wf-ask-head">
          {inline ? (
            <p className="wf-muted">Describe what it should build</p>
          ) : (
            <h2>
              <Sigil name="trellis" size={16} />
              Ask an Agent to build it
            </h2>
          )}
          {onClose ? (
            <IconButton
              aria-label="Close"
              icon={<X aria-hidden="true" />}
              onClick={onClose}
            />
          ) : null}
        </div>
      ) : null}
      {building !== null ? (
        <BuildingBar
          who={who ?? "The Agent"}
          saves={saves}
          quiet={quiet}
          onOpenChat={
            openGrove
              ? () => {
                  openChats(openGrove, notify);
                }
              : undefined
          }
          onEnd={() => {
            if (quiet && saves > 0 && workflowId !== null)
              onBuilding(null, workflowId);
            else void stop();
          }}
        />
      ) : chats === null ? (
        <p className="wf-muted">Finding your chats…</p>
      ) : chats.length === 0 ? (
        <NoChats openGrove={openGrove} notify={notify} />
      ) : (
        <>
          <Field label="Chat">
            <Select
              value={chosen}
              onChange={(event) => {
                setChosen(event.currentTarget.value);
              }}
            >
              {chats.map((item) => {
                const name = nameOf(item, agents);
                return (
                  <option
                    key={`${item.agentId}/${item.sessionId}`}
                    value={`${item.agentId}/${item.sessionId}`}
                  >
                    {name === undefined
                      ? item.title
                      : `${item.title} · ${name}`}
                  </option>
                );
              })}
            </Select>
          </Field>
          <Field label="What should it build?">
            <Textarea
              rows={3}
              value={text}
              placeholder="Every morning, water the ferns and tell me if it rained"
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void build();
                }
              }}
            />
          </Field>
          <span className="wf-ask-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={text.trim() === "" || sending}
              onClick={() => {
                void build();
              }}
              loading={sending}
              loadingLabel="Sending…"
            >
              Send
            </Button>
          </span>
        </>
      )}
    </>
  );
  return inline ? (
    <section aria-label="Ask an Agent" className="wf-ask wf-ask-inline">
      {content}
    </section>
  ) : (
    <Surface
      role="region"
      aria-label="Ask an Agent"
      placement="embedded"
      size="sm"
      className={building === null ? "wf-ask" : "wf-ask wf-ask-bar"}
    >
      {content}
    </Surface>
  );
}
