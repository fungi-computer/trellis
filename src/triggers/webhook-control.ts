import type {
  WebhookControlReply,
  WorkflowTriggerTarget,
} from "@fungi.computer/workflows-wire";
import type { WorkflowClient } from "../workflow-client.js";

/** One webhook as the host lists it. */
export type WebhookBinding = Extract<
  WebhookControlReply,
  { bindings: unknown }
>["bindings"][number];

/** Who signs the requests; each sender has its own header names. */
export type WebhookSender = WebhookBinding["verifier"];

/** What the Start step shows of one webhook that is on. */
export type WebhookState = Pick<
  WebhookBinding,
  "url" | "verifier" | "lastDelivery" | "previousExpiresAt"
> & {
  /** The new signing key; only the reply that made it ever carries it. */
  secret?: string;
};

const refusals = new Map([
  ["not_granted", "Trellis no longer has permission to manage webhooks."],
  ["revoked", "Trellis no longer has permission to manage webhooks."],
  ["unavailable", "The webhook service is unavailable. Try again in a minute."],
  ["too_large", "The webhook settings are too large for the host."],
]);

/** What the host's error code means, or the reason it wrote for a person. */
function webhookFailure(reply: WebhookControlReply): string {
  if ("error" in reply)
    return (
      refusals.get(reply.error) ??
      "The host refused this. Only a Team owner or admin can manage webhooks."
    );
  return "reason" in reply && reply.reason
    ? reply.reason
    : "The host did not complete the webhook change.";
}

/** Every webhook of this installation, page by page. */
export async function listWebhooks(
  client: Pick<WorkflowClient, "webhookControl">,
): Promise<readonly WebhookBinding[]> {
  const bindings: WebhookBinding[] = [];
  let after: string | null = null;
  do {
    const reply: WebhookControlReply = await client.webhookControl(
      after === null ? { operation: "list" } : { operation: "list", after },
    );
    if (!("bindings" in reply)) throw new Error(webhookFailure(reply));
    bindings.push(...reply.bindings);
    after = reply.next;
  } while (after !== null);
  return bindings;
}

/** Create, renew and revoke webhooks, keeping each new key for one reading. */
export function createWebhookControl(
  client: Pick<WorkflowClient, "webhookControl">,
) {
  const secrets = new Map<string, string>();
  return {
    async list() {
      const bindings = await listWebhooks(client);
      return bindings.map((binding) => {
        const webhook: WebhookState = {
          url: binding.url,
          verifier: binding.verifier,
          lastDelivery: binding.lastDelivery,
          previousExpiresAt: binding.previousExpiresAt,
        };
        const secret = secrets.get(binding.bindingId);
        secrets.delete(binding.bindingId);
        if (secret !== undefined) webhook.secret = secret;
        return { binding, webhook };
      });
    },
    /** Moves an existing webhook to this version; its address and key stay. */
    async arm(target: WorkflowTriggerTarget, verifier: WebhookSender) {
      const reply = await client.webhookControl({
        operation: "create",
        target,
        verifier,
      });
      if (!("kind" in reply) || !("bindingId" in reply))
        return { kind: "refused" as const, reason: webhookFailure(reply) };
      if (reply.kind === "created") secrets.set(reply.bindingId, reply.secret);
      return { kind: "armed" as const, registrationId: reply.bindingId };
    },
    async rotate(bindingId: string) {
      const reply = await client.webhookControl({
        operation: "rotate",
        bindingId,
      });
      if (!("kind" in reply) || reply.kind !== "rotated")
        return { kind: "refused" as const, reason: webhookFailure(reply) };
      if (reply.secret !== null) secrets.set(bindingId, reply.secret);
      return { kind: "rotated" as const };
    },
    async revoke(bindingId: string) {
      secrets.delete(bindingId);
      const reply = await client.webhookControl({
        operation: "revoke",
        bindingId,
      });
      return "kind" in reply && reply.kind === "revoked"
        ? { kind: "disarmed" as const }
        : { kind: "refused" as const, reason: webhookFailure(reply) };
    },
  };
}
