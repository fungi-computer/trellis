/** Trellis keeps one repository per installation: its Workflow library. */
import * as z from "zod";
import { defineAppMethod } from "@fungi.computer/agar/backend-definition";
import {
  callerRepositoryScope,
  type AppMethodCallContext,
} from "@fungi.computer/puffball/app-method-runtime";
import { workflowLibraryRepository } from "@fungi.computer/workflows-wire";
import type { WorkflowMethodContext } from "./methods.js";

/** False only for a key whose repository scope leaves this library out. */
export function reachesLibrary(caller: AppMethodCallContext): boolean {
  const scope = callerRepositoryScope(caller);
  return (
    scope === undefined ||
    scope.repositories === "all" ||
    scope.repositories.includes(workflowLibraryRepository)
  );
}

export const repositoryMethods = {
  "repos.list": defineAppMethod({
    description: "Name the repositories a key can be limited to.",
    hidden: true,
    effect: "read",
    requires: [],
    input: z.strictObject({}),
    output: z.strictObject({
      repos: z.array(z.strictObject({ name: z.string() })),
    }),
    handler: (_input, _context: WorkflowMethodContext, caller) => ({
      repos: reachesLibrary(caller)
        ? [{ name: workflowLibraryRepository }]
        : [],
    }),
  }),
};
