import { useState } from "react";
import { Field } from "@fungi.computer/caps/components/field";
import { Input } from "@fungi.computer/caps/components/input";
import { Status } from "@fungi.computer/caps/components/status";
import type { Node, WorkflowDefinition } from "@fungi.computer/braid";
import { gitAccessSchema } from "@fungi.computer/braid/git-access";

type GitStep = Extract<Node, { kind: "app" }> &
  Required<Pick<Extract<Node, { kind: "app" }>, "gitAccess">>;

const usesGit = (node: Node): node is GitStep =>
  node.kind === "app" && node.gitAccess !== undefined;

/** What one step may do to one repository, in a plain sentence. */
function words({ gitAccess }: GitStep) {
  const repository =
    gitAccess.repository === "$trigger.repository"
      ? "the repository that started the run"
      : gitAccess.repository;
  if (!("branches" in gitAccess)) return `can read ${repository}`;
  const branches = gitAccess.branches
    .map((ref) => ref.replace(/^refs\/heads\//u, ""))
    .join(", ");
  return `can read ${repository} and push to ${branches}`;
}

/** Each step's Git access; a step that can push is marked. */
export function GitAccessLines({ nodes }: { nodes: readonly Node[] }) {
  const steps = nodes.filter(usesGit);
  if (steps.length === 0) return null;
  return (
    <ul aria-label="Git access" className="m-0 grid list-none gap-0 p-0">
      {steps.map((step, index) => (
        <li key={`${step.id}/${String(index)}`}>
          <Status
            size="compact"
            tone={"branches" in step.gitAccess ? "warning" : "info"}
            label={`${step.title ?? step.id} ${words(step)}`}
          />
        </li>
      ))}
    </ul>
  );
}

const branchName = (ref: string) => ref.replace(/^refs\/heads\//u, "");

/**
 * A step's Git access as the person edits it: the branches it may push to. The
 * value lives on the step, never among the values its method is called with.
 */
export function GitAccessField({
  node,
  onChange,
}: {
  node: Extract<Node, { kind: "app" }>;
  onChange: (node: Extract<Node, { kind: "app" }>) => void;
}) {
  const access = node.gitAccess;
  const [typed, setTyped] = useState(() =>
    access !== undefined && "branches" in access
      ? access.branches.map(branchName).join(", ")
      : "",
  );
  const [problem, setProblem] = useState<string>();
  if (access === undefined)
    return (
      <p className="wf-muted">
        This step has no Git access. Ask an Agent to add it.
      </p>
    );
  if (!("branches" in access))
    return (
      <p className="wf-muted">
        This step only reads, so it has no branches to push to.
      </p>
    );
  const change = (text: string) => {
    setTyped(text);
    const names = [
      ...new Set(
        text
          .split(",")
          .map((name) => branchName(name.trim()))
          .filter(Boolean),
      ),
    ];
    if (names.length === 0) {
      setProblem("Name at least one branch.");
      return;
    }
    const scope = (name: string) =>
      gitAccessSchema.safeParse({
        ...access,
        branches: [`refs/heads/${name}`],
      });
    const bad = names.find((name) => !scope(name).success);
    if (bad !== undefined) {
      setProblem(
        `“${bad}” isn't a branch name. Use names like main or release/2.0, with commas between them.`,
      );
      return;
    }
    const next = gitAccessSchema.safeParse({
      ...access,
      branches: names.map((name) => `refs/heads/${name}`),
    });
    if (!next.success) {
      setProblem("A step may name at most 256 branches.");
      return;
    }
    setProblem(undefined);
    const values = { ...node.values };
    delete values.gitAccess;
    onChange({ ...node, values, gitAccess: next.data });
  };
  return (
    <Field
      label="Branches this step may push to"
      description={`In ${access.repository}. Separate branches with commas.`}
      error={problem}
    >
      <Input
        value={typed}
        onChange={(event) => {
          change(event.currentTarget.value);
        }}
      />
    </Field>
  );
}

/** Every step of a Workflow, the ones inside its loops included. */
export const allSteps = (definition: WorkflowDefinition): readonly Node[] => [
  ...definition.nodes,
  ...Object.values(definition.subgraphs ?? {}).flatMap((graph) => graph.nodes),
];
