/** Apply a key's repository scope before any method reads the library or Git. */
import {
  AppMethodRefusal,
  defineAppBackend,
  presentMethodName,
  type AppBackendMethod,
} from "@fungi.computer/agar/backend-definition";
import { appBackend, type WorkflowMethodContext } from "./methods.js";
import { reachesLibrary } from "./repository-scope.js";

/**
 * The methods a key scoped elsewhere keeps: running a published Workflow and
 * following its own runs, which hand back nothing from the library (each node
 * is admitted again under the key's scope), and the list that filters itself.
 * Every other method reads or changes the library, so a new one is refused
 * until it is added here.
 */
const openWithoutLibrary = new Set([
  "runWorkflow",
  "runStatus",
  "cancel",
  "repos.list",
]);

export const scopedAppBackend = defineAppBackend<WorkflowMethodContext>({
  ...appBackend,
  methods: Object.fromEntries(
    Object.entries(appBackend.methods)
      // Agar regenerates this pure result projection from the wrapped methods.
      .filter(([name]) => name !== presentMethodName)
      .map(([name, method]) => [
        name,
        {
          ...method,
          call: async (
            ...args: Parameters<AppBackendMethod<WorkflowMethodContext>["call"]>
          ) => {
            const [input, context, caller] = args;
            if (!openWithoutLibrary.has(name) && !reachesLibrary(caller))
              throw new AppMethodRefusal(
                "forbidden",
                "This key can't use that repository",
              );
            return method.call(input, context, caller);
          },
        },
      ]),
  ),
});
