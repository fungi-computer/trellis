# Trellis

**Automate your Apps with workflows you can see.** Trellis charts steps that
call your Apps' methods, then runs them by hand, on a schedule or when something
happens.

![Trellis workflows: Check each change, Weekly cover image, Nightly test report and more, each with its trigger, last run and next run](docs/media/editor-light.png)

## Why you'd want it

- **Draw it, don't script it.** Add steps with **Tab**, wire typed pins, and
  Trellis checks the graph as you edit.
- **Start it your way.** By hand, on a schedule, or from an App event such as a
  Bonsai push or merge.
- **Watch every run.** **Runs** shows each step's state, outputs, duration and
  cost, with image and video previews.
- **You stay in the loop.** Add review steps; only a person can answer them.
- **Start from a template.** Check each change with `npm test`, build on merge,
  review a result, or storyboard with Prints.

![A Check each change workflow read left to right: the Workflow input, Read the change, Mark as running in Bonsai, Run npm test in Shed, Summarise result and Report result back to Bonsai](docs/media/editor.png)

## Quick start

Trellis is one of the starter Apps of
[Oyster](https://github.com/fungi-computer/oyster), the open-source App host you
run yourself. To try it on your own machine you need Node 24.2 or newer and Git:

```sh
npx @fungi.computer/oyster try
```

Open the sign-in link it prints. The desktop opens first; Trellis appears in the
launcher once it has built.

On an Oyster deployed to your Cloudflare account (see
[Deploy to Cloudflare](https://github.com/fungi-computer/oyster#deploy-to-cloudflare)):

```sh
export OYSTER_URL=https://oyster.<your-subdomain>.workers.dev
export OYSTER_OWNER_KEY=<your owner key>
npx @fungi.computer/oyster install-apps
```

It builds the starter Apps (Tourtois, Bonsai, Shed, Inkcap, Trellis, Prints,
Grove and Settings), shows the permissions they ask for and installs them when
you confirm. Sign in at `$OYSTER_URL/login` with the owner key and open Trellis
from the launcher.

## Common tasks

- Press **Tab** on the **Canvas** to search for a step and add it where the
  pointer is, or drag a wire off a pin and let go to see the steps that take it.
  Wire their typed pins and set inputs in the panel beside the canvas. Trellis
  checks the graph as you edit and says "Saved" in the header, or how many
  problems are left.
- Add review steps, waits, conditions, repeats and maps, or a **Code** node that
  runs your own JavaScript in a sandbox with a time limit.
- **Publish** an immutable version, then **Run** it with inputs. A saved draft
  can be tried first as a **Test** run (see `testDraft` below): it is marked
  Test, never starts on its own, and stops at every review step.
- Follow a run in **Runs**: each step's state, outputs, duration and cost, with
  image and video previews. Approve or reject review steps there; only a person
  can answer a review.
- Select the **Start** step to start a published version on a schedule or on an
  App event such as a Bonsai push or merge, and have it report its ending to one
  of your chats.
- Use the **Scheduled** filter on **Workflows** to see published workflows with
  timer triggers, including paused ones. The row switch pauses or resumes the
  workflow; edit its Start step to change the schedule.
- The **Agent schedules** filter lists the timers your Agents set for
  themselves. Pause, resume or delete one there.
- Choose a template on **New workflow**: Bonsai checks (run `npm test` on each
  Change and report the result), Build on merge, Review a result, Storyboard
  (panels from Prints with a review per beat) and Storyboard + Save to git.
- **Export**, **Import** and **Fork** workflows as JSON.

**New workflow** opens the template gallery. Pick a template, describe a
workflow to an Agent, or choose **Blank**. In a narrow window, a step's fields
open in a sheet at the bottom.

## Where next

Open it from the Tourtois launcher next to your other Apps. The reference below
has the details.

## Reference

### Build on merge

Bonsai starts this template after every push or merge to `main` of a repository
that is an App. It has three steps: build, verify, install. A failed build, or a
Release that does not match the merged commit, stops it. It has no review step.
If the new Release asks for more permissions, the owner must agree first and the
running Release stays.

### Get it

Trellis installs with the other starter Apps. On a deployed Oyster (see the
[Oyster quick start](https://github.com/fungi-computer/oyster#deploy-to-cloudflare)),
run:

```sh
export OYSTER_URL=https://oyster.<your-subdomain>.workers.dev
export OYSTER_OWNER_KEY=<your owner key>
npx @fungi.computer/oyster install-apps
```

The installer clones this repository and the six others, seeds each on your
Oyster with `git push`, builds them on your Computer and installs them. Sign in
at `$OYSTER_URL/login` with the owner key and open Trellis from the Tourtois
desktop. Run `install-apps` again to update; each App keeps its data.

### Change it

Every installed App is also a template you can fork on your own Oyster. Fork
Trellis into a Bonsai repository and clone it with ordinary `git`:

```sh
curl -X POST -H "Authorization: Bearer $OYSTER_OWNER_KEY" -H 'content-type: application/json' \
  -d '{"appId":"app_trellis","name":"my-trellis"}' \
  $OYSTER_URL/apps/bonsai/methods/apps.fork
git -c http.extraHeader="Authorization: Bearer $OYSTER_OWNER_KEY" \
  clone $OYSTER_URL/git/bonsai/my-trellis.git
```

The reply names your fork's App id and repository. Push your edits, open the
repository in Bonsai and choose **Settings**, then **Build & install** with that
App id and your commit as `git:<sha>`. Install the Release at `trellis` to
replace the running Trellis, or at a new id to keep both.

To work from GitHub instead, fork this repository and point the installer at
your forks with `--repositories <base URL>` and `--ref <branch or tag>`. The
installer reads every starter App from that base, so fork them all under one
account. The Settings App's repository is called `terrarium`.

### How workflows are stored

Drafts live in Trellis's own SQLite database and save as you edit. Publishing
writes `workflows/<id>.json` to the installation's `trellis` git repository and
tags it `<id>@v<n>`, so every version that ever ran stays readable. Pick an old
version in the version menu and choose **Restore as draft** to edit it again. A
run records the exact version it started from, and Oyster checks the caller's
permissions again before each step. A step can carry its own `title` and `note`
in the definition, so renaming one makes a new version; comment `frames` and
body-graph positions (`<graphId>/<nodeId>`) sit beside `layout` in the file and
never change a version's digest. Every one of these keys is optional, so a
workflow stored without them loads and publishes unchanged.

### Agent tools

Agents call Trellis through Oyster's MCP endpoint, or at
`POST $OYSTER_URL/apps/trellis/methods/<name>` with a key; see
[Git, keys and MCP](https://github.com/fungi-computer/oyster#connect-your-agents).

| Method                                               | What it does                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `catalog`                                            | Lists your installed Apps' methods, or one App's full port types.                   |
| `listWorkflows` / `loadWorkflow`                     | Lists the library, or reads one workflow.                                           |
| `saveDraft`                                          | Saves a draft, with a revision check so concurrent edits never clobber each other.  |
| `draftHead`                                          | Reads a draft's revision, who saved it since the live version, and the live one.    |
| `publishWorkflow` / `listVersions` / `revertDraft`   | Publishes a version, lists versions, or restores one as a draft.                    |
| `runWorkflow`                                        | Runs a published version, optionally reporting the ending to a chat.                |
| `testDraft`                                          | Runs the saved draft as a Test, or one step and its ancestors. Needs `allowWrites`. |
| `listRuns` / `runStatus` / `cancel`                  | Lists runs, reads one run's steps and reviews, or cancels it.                       |
| `arm` / `armEventTrigger` and their `disarm` pairs   | Arms or disarms a schedule or an App-event trigger.                                 |
| `exportWorkflow` / `importWorkflow` / `forkWorkflow` | Moves workflows in and out as JSON, or copies one.                                  |

`answerReview` exists too, but only a person can answer a review.

Every draft save, revert, import and fork records who made it (a member, an
Agent or a Team key), and so does every publication. `draftHead` returns the
saves since the live version, newest first, and that list empties when a version
is published. A draft saved before this was recorded shows no one: nobody was
recorded. The Git author stays the Trellis App identity.

### An Agent's edits on the canvas

The open canvas asks `draftHead` every two seconds while its tab is visible.
When an Agent has saved a newer draft and you have no edit of your own, the
canvas adopts it with no reload. It then compares the draft with the live
version: steps the Agent added, changed (a field or a wire) or removed are
marked, a removed step stays as a faded ghost where it was, and a bar names the
counts with **Keep** (accept the draft as it is) and **Undo** (put the live
version back as the draft). If you have edits of your own, they stay, and the
page says an Agent changed the draft. Nothing is published by this: **Publish as
vN** is still your call.

### Build and check

Trellis is a React App built with Vite. The canvas uses React Flow and the
controls [Caps](https://github.com/fungi-computer/caps).

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

[src/editor/](src/editor/) is the graph editor, [src/runs/](src/runs/) the run
view and reviews, and [src/triggers/](src/triggers/) the trigger page.
[backend/library.ts](backend/library.ts) owns drafts and publication, and
[templates/](templates/) holds the bundled templates as JSON. The agent tools
are in [backend/methods.ts](backend/methods.ts) and
[backend/library-methods.ts](backend/library-methods.ts), and
[package.json](package.json) declares the permissions the App asks for.

### License

MIT. See [LICENSE](LICENSE).

## This repository

This repository is generated from the App's directory in the Fungi monorepo
for each release. Its `@fungi.computer` dependencies are pinned to their
published versions and `pnpm-lock.yaml` resolves them from npm, so
`pnpm install --frozen-lockfile` and `pnpm build` work here, and
`oyster install-apps` builds it. The App's tests share fixtures with the
rest of the monorepo, so they run there and are not part of this repository.
