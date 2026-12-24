import * as z from "zod";
import { emptyDraft, type Draft } from "../src/editor/draft-store.js";
import { workflowClient } from "../src/workflow-client.js";
import type { TriggerControl } from "../src/triggers/triggers.js";

/** Local method-boundary fake. No run executes and no trigger is durably armed. */
export function triggerUiFixture(input?: Draft["definition"]["input"]) {
  const base = emptyDraft();
  const draft: Draft = {
    ...base,
    definition: {
      ...base.definition,
      title: "Storyboard",
      apps: { bonsai: { appId: "Bonsai" } },
      input: input ?? {
        type: "object",
        properties: {
          beats: {
            type: "array",
            minItems: 1,
            maxItems: 12,
            items: { type: "string", minLength: 1, maxLength: 512 },
            description: "One panel per beat.",
          },
          aspect: {
            type: "string",
            enum: ["16:9", "9:16", "1:1"],
            default: "16:9",
            description: "The shape of each panel.",
          },
          style: {
            type: "object",
            description: "Optional guidance for the panels.",
            properties: {
              notes: {
                type: "string",
                description: "Describe the look and feel.",
              },
            },
          },
        },
        required: ["beats"],
        additionalProperties: false,
      },
      triggers: input
        ? []
        : [
            {
              id: "daily",
              on: "schedule",
              title: "Morning storyboard",
              cron: { expression: "0 9 * * 1-5", timeZone: "Europe/London" },
              input: {
                beats: { literal: ["A pond at sunrise"] },
                aspect: { literal: "16:9" },
              },
            },
            {
              id: "change",
              on: "event",
              title: "New Change",
              app: "bonsai",
              event: "change.opened",
              eventDigest: "change-v1",
              input: {
                beats: { literal: ["A pond at sunrise"] },
                aspect: { literal: "16:9" },
              },
            },
          ],
    },
  };
  const catalog = {
    Bonsai: {
      methods: {},
      events: {
        "change.opened": {
          digest: "change-v1",
          description: "A Change was opened",
          payload: {
            type: "object",
            properties: { title: { type: "string" } },
            required: ["title"],
          },
        },
      },
    },
  };
  const client = workflowClient({
    call: (method) => {
      if (method === "listChats") return Promise.resolve({ chats: [] });
      if (method === "listVersions")
        return Promise.resolve([
          {
            version: 1,
            commit: "a".repeat(40),
            committedAt: 1,
            message: "Publish v1",
          },
        ]);
      if (method === "loadWorkflow")
        return Promise.resolve({ ...draft, commit: "a".repeat(40) });
      if (method === "catalog")
        return Promise.resolve({
          apps: [
            {
              appId: "Bonsai",
              installationId: "bonsai-local",
              displayName: "Bonsai",
              methods: {},
            },
          ],
        });
      if (method === "runWorkflow")
        return Promise.resolve({
          kind: "started",
          runId: "local-ui-run",
          planDigest: "fixture-plan",
        });
      throw new Error(`Unexpected fixture operation: ${method}`);
    },
  });
  let rows: Awaited<ReturnType<TriggerControl["list"]>> = [
    { triggerId: "daily", state: "active", lastError: null },
    {
      triggerId: "change",
      state: "paused",
      lastError: "The selected App installation is no longer available.",
    },
  ];
  const control: TriggerControl = {
    list: () => Promise.resolve(rows),
    arm: (triggerId) => {
      rows = [
        ...rows.filter((row) => row.triggerId !== triggerId),
        { triggerId, state: "active", lastError: null },
      ];
      return Promise.resolve({ kind: "armed" });
    },
    disarm: (triggerId) => {
      rows = rows.filter((row) => row.triggerId !== triggerId);
      return Promise.resolve({ kind: "disarmed" });
    },
  };
  return { draft, catalog, client, control };
}

/** Version 2 published while everything that is on still starts version 1. */
export function olderVersionFixture() {
  const { draft } = triggerUiFixture();
  const [v1, v2] = ["a".repeat(40), "b".repeat(40)];
  const versions = [v2, v1].map((commit, index) => ({
    version: 2 - index,
    commit,
    title: "Storyboard",
    createdAt: new Date(Date.now() - (index + 0.5) * 86_400_000).toISOString(),
  }));
  let commit = v1;
  const shared = () => ({
    workflowId: "storyboard",
    state: "active",
    lastError: null,
    commit,
    bindings: { bonsai: "bonsai-local" },
  });
  const client = workflowClient({
    call: (method) => {
      switch (method) {
        case "listVersions":
          return Promise.resolve(
            versions.map(({ version, commit }) => ({
              version,
              commit,
              committedAt: 1,
              message: `Publish v${String(version)}`,
            })),
          );
        case "loadWorkflow":
          return Promise.resolve(z.json().parse({ ...draft, commit: v2 }));
        case "catalog":
          return Promise.resolve({
            apps: [
              {
                appId: "Bonsai",
                installationId: "bonsai-local",
                displayName: "Bonsai",
                methods: {},
              },
            ],
          });
        case "listChats":
          return Promise.resolve({ chats: [] });
        case "listTriggers":
          return Promise.resolve({
            schedules: [
              {
                ...shared(),
                scheduleId: "s1",
                triggerId: "daily",
                cron: { expression: "0 9 * * 1-5", timeZone: "Europe/London" },
                installationId: "trellis",
                nextDueAt: Date.now() + 86_400_000,
              },
            ],
            nextCursor: null,
          });
        case "eventTriggers":
          return Promise.resolve({
            eventTriggers: [
              {
                ...shared(),
                eventTriggerId: "e1",
                triggerId: "change",
                emitterInstallationId: "bonsai-local",
                event: "change.opened",
              },
            ],
          });
        case "arm":
          commit = v2;
          return Promise.resolve({ kind: "armed", scheduleId: "s1" });
        case "armEventTrigger":
          return Promise.resolve({ kind: "armed", eventTriggerId: "e1" });
        default:
          throw new Error(`Unexpected fixture operation: ${method}`);
      }
    },
  });
  return { draft, client, versions };
}
