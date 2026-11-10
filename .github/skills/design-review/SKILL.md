---
name: design-review
description: 'Review the design and implementation of the whole xPack C/C++ Managed Build Tools VS Code extension: defects, usability for a new user (tasks done from the README and the contributions alone), structure and layering, naming and consistency, simplicity, modern TypeScript usage, performance, and security. Confirm suspected defects with probe programs. Each review is fresh (the earlier reports are not read); report the problems found in a new numbered report, each with a permanent number, and suggest improvements. Use when the user asks for a "design review", an "architecture review", a "full review" of the extension, to "analyse the design", or for a review before a release.'
argument-hint: 'Optional: file or folder to review (e.g. src/core/data-model.ts); defaults to src/ and the contributions in package.json'
---

# Design Review — xPack VS Code Extension

## When to Use

- The user asks for a review of the design, the architecture, or the
  implementation of the extension as a whole, or of a module.
- Before a release, to collect the changes worth making, in
  particular those that change the contract with the users.
- After a large change to the data model, the tree view, or the
  contributions, to check that the design is still consistent.

This skill judges the extension as a user and a maintainer meet it:
through its behaviour, its contributions, and its code. It reports
problems and suggests improvements; it does not change the code,
unless the user asks for that separately (e.g. "fix #4"; see "Acting
on an Item").

Related skills, with different scopes:

- `code-review`: the conventions, documentation, and correctness of a
  change (a diff, a set of commits, or a path); cheap, and run often;
- `consistency-check`: the consistency between the code, the
  contributions, the sample workspaces, and the other project files.

## A Fresh Review Each Time

**Each review is independent of the previous ones.** Do not read the
earlier reviews (`maintenance/docs/DESIGN-REVIEW-*.md` and
`maintenance/docs/CODE-REVIEW-*.md`), the other reports in
`maintenance/docs/` (for example `CONSISTENCY-CHECK.md`), or the
commit messages and GitHub issues that refer to their items. Judge the
extension as it is now, as if for the first time: the earlier
conclusions must not decide what is examined, what is reported, or how
it is classified. A problem that an earlier review already reported,
and that is still present, is reported again.

The only use of the earlier reports is their file names, to choose
the number of the new report (see "Report"). Never modify an earlier
report as part of a new review.

`maintenance/docs/refresh-performance.md` is an analysis, not a
review report. Its method of measurement may be followed (see section
7 of the checks), but its conclusions must not decide the findings.

## Scope

If the user specifies a file or a folder, review only that (but read
whatever it depends on). Otherwise review:

- all the sources in `src/`;
- the contributions in `package.json` (`activationEvents`,
  `contributes`, `extensionDependencies`, `engines`, and the
  capabilities) and the strings in `package.nls.json`;
- the build configuration that decides what is shipped
  (`esbuild.js`, `.vscodeignore`).

Do not review `dist/`, `node_modules/`, or `xpacks/`. The sample
workspaces in `tests/` are not reviewed, but read them to see which
project layouts are exercised, and which are not.

Do not review, and do not propose changes to, the obsolete
`contributes.configuration.none` block (see `CLAUDE.md`).

State the scope, the branch, and the commit (`git rev-parse --short
HEAD`) at the top of the report.

## Using the Extension as a Newcomer

Before reading the implementation, use the extension as a new user
would, to find what makes it hard to learn and to use. This exercise
comes first: once the implementation has been read, it can no longer
be done without that knowledge.

If the agent can start a sub-agent, give the exercise to a fresh one,
with only this section as its instructions, and use its notes.
Otherwise do it before reading `src/`.

The newcomer reads only what a user sees:

- `README.md`;
- the contributions as VS Code shows them: the command titles, the
  menus and their `when` clauses, the setting descriptions, and the
  task definition, with the strings taken from `package.nls.json`;
- the `package.json` files of the sample workspaces in `tests/`, as
  examples of projects.

The newcomer does not read `src/`, the documents in `maintenance/`,
or the earlier reports. The project website referred to by the README
is maintained in another repository and is out of scope; a task that
can be completed only with the website is still recorded, as a gap in
the README. Every task that cannot be completed from the material
above is a finding.

For each task, write down the steps the newcomer would take, and
write the `package.json` files that the task needs in
`<scratch>/newcomer/`:

1. create a new project from a template (the Quick Start);
2. open an existing xPack project, and find its build configurations
   and actions in the tree view;
3. add a build configuration, duplicate it, and add an action to it;
4. run an action, and find where its output and its errors appear;
5. get IntelliSense for the files of a build configuration, and
   switch between configurations;
6. exclude a folder from the search, and limit the search depth;
7. use the extension in a multi-root workspace, and with a project in
   a sub-folder of the workspace folder;
8. find out why a package does not appear in the tree view.

For each task, record:

- what had to be looked up, and where it was found, or not found;
- the places where several ways are offered for the same thing, with
  nothing to tell which one to choose;
- the places where the README and the contributions disagree (names,
  settings, defaults, menu entries);
- the terms used for one concept (for example action, script, and
  command), and whether the README, the tree view, and the command
  titles use the same ones;
- whether a failure (a malformed `package.json`, an action that
  fails, a missing `xpm`) would tell the user, without the source,
  what went wrong and what to do.

The findings go to section 2 of the checks ("Usability"). A problem
whose only cause is the README goes to the incidental observations,
with the `consistency-check` skill named as the one that covers it.

The step below is the reviewer's, not the newcomer's; it is not part
of the instructions given to a sub-agent. After the code has been
read, check whether the extension accepts the `package.json` files of
the newcomer as the newcomer expected: parse them with a probe that
calls `xpmLib.Package` and `xpmLib.DataModel` as
`DataModel.createTree()` in `src/core/data-model.ts` does (see
"Confirming Findings with Probes"), or open them in an Extension
Development Host. Do not try to run `DataModel` itself with a stub; it
depends on too much of the VS Code API for the result to mean
anything.

## Reading the Code

Read **every** file in scope in full; do not skim and do not rely on
searches alone. A useful order, from the entry points inwards:

1. `src/extension.ts` (what is registered, in which order, and what
   happens on deactivation);
2. `src/core/manager.ts` (the shared state, the refresh, the
   cancellation, and the watchers);
3. `src/core/data-model.ts` (the search, the parsing, the node
   hierarchy, and the creation of the tasks);
4. `src/core/explorer.ts` (the tree view, the `contextValue` of each
   item);
5. `src/core/commands.ts` (the commands, the edits of `package.json`,
   and the project creation);
6. `src/core/tasks.ts` and `src/core/definitions.ts` (the task
   provider and the task definition);
7. `src/core/intellisense.ts` (the writing of
   `c_cpp_properties.json`, and the disabled configuration provider);
8. `src/functions/utils.ts` and `src/index.d.ts` (the helpers and the
   ambient declarations);
9. `src/core/hover.ts` and `src/core/status-bar.ts` (unregistered;
   see "Restrictions").

While reading, note for each class and function: who calls it (the
activation, a command, a watcher, a refresh callback, or nobody),
what it costs (file-system access, parsing, process creation,
refreshes it triggers), and what it does that its name does not say.
Use `grep` over `src/` and `package.json` to find out whether an
entity is used at all.

List every message the user can see (`showErrorMessage`,
`showWarningMessage`, `showInformationMessage`, the labels and
tooltips of the tree items, the task names, and the log lines at the
`info` level and above), and judge them in section 2.

Run the tooling, and report every error and warning:

```sh
npm run compile
npm run lint
npx prettier src --check --config config/.prettierrc.json \
  --ignore-path config/.prettierignore
```

Measure the size of the shipped bundle with `npm run package` and
`ls -l dist/`; then run `npm run compile` again, so that the
development build is restored.

## Confirming Findings with Probes

A suspected defect is reported as a defect only after it has been
reproduced; otherwise say that it is derived from reading the code.
Write small probe programs in `<scratch>/probe/`, never in the
repository.

Code that does not need a running VS Code (the helpers in
`src/functions/utils.ts`, the JSON type guards, the exclusion
patterns, the detection of the indentation and of the line endings,
and the parsing through `@xpack/xpm-lib`) is probed by bundling the
probe with esbuild, with the `vscode` module replaced by a stub that
defines only what the code under test touches:

```sh
P=<scratch>/probe
cat > "$P/vscode-stub.ts" <<'EOF'
export class ShellExecution {
  constructor(public commandLine: string, public options?: unknown) {}
}
export class Task {
  constructor(...args: unknown[]) { void args }
}
export const TaskScope = { Global: 1, Workspace: 2 }
EOF
# p1.ts imports from "$PWD/src/functions/utils.js", etc.
npx esbuild "$P/p1.ts" --bundle --platform=node --format=esm \
  --alias:vscode="$P/vscode-stub.ts" \
  "--banner:js=import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" \
  --outfile="$P/p1.mjs" --log-level=warning
node "$P/p1.mjs"
```

- Use one probe per question, or one probe with several clearly
  separated cases, each printing its input and its result.
- Extend the stub as needed, but a probe whose result depends on the
  behaviour of the stub (rather than of the extension) proves nothing;
  say so in the finding.
- For the behaviour that needs VS Code (the tree view, the watchers,
  the tasks, the activation, the settings changed at run time), name
  the sample workspace in `tests/` and the launch configuration in
  `.vscode/launch.json` that reproduces it, and give the steps. Such a
  finding is tagged **[confirmed]** only if the maintainer reproduced
  it; otherwise it is derived from reading the code.
- Probes stay in the scratchpad; they are evidence for the report,
  not tests. Quote the probe and its output in the finding; the
  GitHub issue states the evidence in a clause, and quotes the probe
  only within the length rules of the `create-github-issue` skill.

## Restrictions

These are deliberate decisions, not defects. Do not report them, and
do not propose to reverse them; a related new feature may be
suggested as an enhancement.

### Disabled features

`src/core/hover.ts`, `src/core/status-bar.ts`, and the registration of
the cpptools configuration provider (`_register()` in
`src/core/intellisense.ts`) are disabled on purpose. Do not report that
they are not registered. Report defects in them only if they would
surface when they are enabled again, and mark those findings as such.

### The obsolete settings

The `contributes.configuration.none` block is an obsolete copy of
earlier settings, kept for reference. None of its settings is read by
the code. Do not review it.

### The generated ESLint configuration

`config/eslint.config.js` is generated from the `npm-packages-helper`
templates. Do not propose edits to it; a change of the rules is
proposed for the template.

### The launch configurations

Several launch configurations in `.vscode/launch.json` refer to
absolute paths on the maintainer's machine. This is known; it is not a
finding of this review.

### The timestamps of the log

The timestamps of the log lines are planned as an opt-in option of
the `@xpack/logger` package, not of the extension. Do not propose to
add them in the extension.

### The `require` banner

The banner of `esbuild.js` defines `require` with `createRequire`,
because the bundled CommonJS dependencies call `require()` for the
Node.js built-ins. Do not propose to remove it.

## Checks

### 1. Defects

Behaviour a user would see as wrong. These come first in the report.

- **Lifetimes and disposal**: every watcher, event subscription,
  `CancellationTokenSource`, terminal, and output channel is disposed,
  on deactivation and when it is replaced; no callback runs after the
  extension was deactivated, or on a `DataModel` that was replaced.
- **Call order and repetition**: a refresh requested while another one
  runs; several watcher events in a burst; a command started twice
  before the first one finishes; a command of the tree view invoked
  from the Command Palette, without its node argument; workspace
  folders added or removed during a refresh.
- **Asynchronous code**: missing `await`, floating promises,
  unhandled rejections, errors swallowed by a `catch` that only logs,
  and races in which a stale result overwrites a newer one.
- **Parsed input**: a malformed `package.json`, an empty file, a byte
  order mark, CRLF line endings, tabs, duplicate keys, an `xpack`
  property of the wrong type, missing or empty `actions` and
  `buildConfigurations`, and inherited configurations whose parent is
  missing or circular.
- **Type guards that accept too much or too little**: probe each guard
  in `utils.ts` with `null`, arrays, nested objects, strings, and
  numbers, and check that what passes the guard is what the code
  afterwards assumes.
- **The search**: nested packages, `node_modules/` and `xpacks/`
  folders, symbolic links (including loops), `xpack.exclude` patterns
  on Windows and POSIX paths, `xpack.maxSearchDepthLevel` at `0`, at a
  negative value, and above the depth of the tree.
- **Names and paths**: empty names, spaces, quotes, `$`, `&`, `;`,
  backslashes, and non-ASCII characters in the names of folders,
  packages, configurations, and actions; Windows drive letters in
  either case, UNC paths, and paths with `..`; no paths built by
  string concatenation.
- **Shell commands**: the command lines of the tasks and of `xpm
  init`, on POSIX shells, `cmd.exe`, and PowerShell; whether a name
  from a `package.json` can inject a command.
- **Edited files**: when `package.json` or `c_cpp_properties.json` is
  edited, the formatting, the indentation, the key order, the line
  endings, the final newline, and the other properties are preserved;
  an edit made while the file is open with unsaved changes, or changed
  on disk since it was read, does not lose either version; the file is
  not rewritten when its content does not change.
- **Settings**: changes at run time are honoured, or the need to
  reload is stated; invalid values (wrong type, out of range) are
  handled. Whether each setting exists in `contributes.configuration`
  with the same type and default is checked by `consistency-check`,
  not here.
- **Environments**: a window with no folder, a single folder, a
  multi-root workspace, a `.code-workspace` file, a workspace that is
  not trusted, a virtual workspace, and a remote workspace (SSH, WSL,
  containers); whether `capabilities` in `package.json` declares the
  support honestly.
- **Activation**: what happens when the activation fails part-way
  (for example when `ms-vscode.cpptools` is missing or disabled), and
  whether the activation events cover every way the extension is
  used.

### 2. Usability

The findings of "Using the Extension as a Newcomer", and of the list
of user-visible messages:

- tasks that cannot be completed from the README and the
  contributions alone;
- several ways to do the same thing, with nothing to choose between
  them;
- commands that appear in the Command Palette but cannot work there,
  and menu entries shown where they do not apply;
- error messages that do not say what went wrong and what to do, or
  that name internals (class names, stack traces);
- failures that are only logged, so that the user sees nothing;
- settings whose descriptions do not state their effect, their unit,
  or their default.

Each finding cites the newcomer task, and the message or the
contribution, as its evidence.

### 3. Structure and layering

- **Responsibilities**: what the `ExtensionManager` owns, and whether
  it has become a container for unrelated state; whether the
  `DataModel` stays independent of the tree view and of the commands.
- **Public and internal**: exported classes, functions, and members
  used only inside their module; mutable state that other modules can
  change.
- **Mirrored hierarchies**: the `DataNode*` and `TreeItem*` classes
  mirror each other; a node type present in one hierarchy but not in
  the other, or a type distinguished by `instanceof` chains where a
  discriminated union would do.
- **Dependencies between modules**: circular imports, and modules
  that reach into the internals of others.
- **Error policy**: where errors are caught, what is shown to the
  user, what is logged, and whether the policy is the same in every
  command.
- **Hidden policies**: the order of the search and of the tree items,
  which `package.json` files count as projects, when a refresh is
  triggered, and anything else that the names do not reveal.
- **Dead or misplaced code**: helpers used by nobody, stateless
  helpers outside `src/functions/utils.ts`, and code for the disabled
  features that has spread into the active modules.
- **File layout**: one feature per file in `src/core/`, helpers in
  `src/functions/`, and file names that match their content.

### 4. Naming and consistency

- **Concepts**: one name per concept, the same in the code, the tree
  view, the command titles, the settings, and the README (package and
  project, action and script, configuration and build configuration).
  When there are several, add a consistency table to the report.
- The case of the identifiers, the file names, and the patterns of the
  contribution identifiers are checked by `code-review` and
  `consistency-check`, not here.
- **Member functions** start with a verb that states their effect;
  getters have no side effects; flag names that do not describe the
  effect (a `get...` that triggers a refresh, an `update...` that
  rewrites a file).
- Boolean and adjacent same-type parameters that are unreadable at the
  call site.
- Deprecated entities without `@deprecated`.
- Deviations from the patterns used elsewhere in the code base,
  without a visible reason.

### 5. Simplicity and duplication

- Favour readability over cleverness and compactness.
- The same logic implemented twice or more (path normalisation, JSON
  editing, task creation, the handlers of similar commands);
  hand-written algorithms where Node.js or the VS Code API has one.
- Families of near-identical classes or functions that one
  parameterised one would replace.
- Unneeded indirection, and state kept in two places that must be
  kept in sync.

### 6. Modern TypeScript

The code base targets Node.js 20 and the TypeScript version in
`package.json`; flag code written in an older style where a modern
equivalent is clearly preferable:

- `readonly` members and parameters, `as const`, and `satisfies`;
- `unknown` and type guards instead of `any` and casts; no non-null
  assertions without a stated reason;
- `??` and `?.` instead of longer conditions;
- `async`/`await` instead of `.then()` chains;
- union literal types instead of `enum`, where they are simpler;
- `node:` imports and `fs/promises` instead of the synchronous and the
  callback forms.

### 7. Performance and resources

The extension runs in the extension host, shared with all the other
extensions; blocking it blocks them all.

- The activation events, and the work done at activation.
- Synchronous file-system calls and long synchronous loops on the
  extension host.
- The cost of one refresh, and the number of refreshes triggered by
  one user action or one `xpm install`; debouncing of the watchers.
- Objects kept alive after use (old models, closures in callbacks).
- The size of the shipped bundle, and the dependencies that dominate
  it.

Claims about time and size are measured, not estimated: the time with
the method described in `maintenance/docs/refresh-performance.md`, the
size with `npm run package`. Quote the figures in the finding.

### 8. Security

- Commands run from the content of a workspace (`package.json`
  actions, `xpm` found on the path) in a workspace that is not
  trusted.
- Shell injection through names and paths (see section 1).
- Files written outside the workspace folder.

### 9. Incidental observations

Problems noticed along the way that are not design: stale comments,
stale `TODO` notes, casts, and fragile platform-specific code.

### 10. Reviewed and found sound

List the parts that were checked and are good, so that the maintainer
knows what was covered, and so that the report is not read as a list
of complaints only.

## Judging Findings

- Report a problem only when it can mislead a user, cause a wrong
  result, cost resources, open a security hole, or make the code
  harder to understand or maintain. Do not report a preference.
- Each finding cites the file and the line, states the problem
  directly, gives the evidence (the probe and its output, the
  reproduction steps, or the code path), and proposes a concrete
  change. When several solutions are reasonable, offer them and leave
  the decision to the maintainer.
- Verify every line number before writing it.
- Tag each finding **[breaking]** when the suggested change alters the
  contract with the users (command IDs, setting names, types, or
  defaults, the task definition, the `contextValue` strings that other
  extensions or user key bindings may refer to, or the files the
  extension writes), or **[internal]** when it does not, and
  **[confirmed]** when a probe or a reproduction confirmed it.
- For each **[breaking]** finding, propose the migration path: keep
  the old identifier or setting as deprecated for one release (with
  `deprecationMessage` or `markdownDeprecationMessage` for settings),
  or, when that is not possible, the reason, and the text that the
  release notes should give to the users.

## Numbering

Every actionable item in the report gets a permanent number, `#1`,
`#2`, and so on, counting through the whole report (not restarting in
each section), so that the user can refer to any of them (e.g. "fix
#12", "apply #40 to #43"). Only the descriptive parts (the header, the
summary) and the "Reviewed and found sound" list are not numbered.
Each new report starts again from `#1`, so an item is identified by
the report and the number (e.g. `DESIGN-REVIEW-3.md #12`).

- Each problem is a separate numbered item; several occurrences of the
  same problem (e.g. the same duplication in five places) are one item.
- Do not group independent problems under one number; a sub-list is
  acceptable only for the details of a single problem.
- The summary and the suggested order of work refer to the items by
  number.
- The numbers never change once assigned, and are never reused. When
  an item is fixed later, it is marked `(fixed)` as described under
  "Review Documents" in `.github/skills/github-commit/SKILL.md`.
- If a problem turns out to be wrong, mark it `(withdrawn)` with the
  reason; do not delete it.

## Report

Write the report to a new file, `maintenance/docs/DESIGN-REVIEW-<n>.md`,
where `<n>` is one more than the highest number of the existing
`DESIGN-REVIEW-*.md` files (list the file names only, do not open
them; `1` if there are none). Never overwrite an existing report.

Write it in British English and in a formal tone (no contractions, the
Oxford comma, "folder" rather than "directory"), with lines shorter
than 80 characters, except inside code blocks when unavoidable:

```markdown
# Design review

Date: <YYYY-MM-DD HH:MM>, on branch `<branch>`, commit `<hash>`.

Scope: <files and contributions reviewed>.

Method: <how the code was read, the number of files and lines, the
tooling results, how the probes were built, the sample workspaces
used, and who did the newcomer exercise (a sub-agent, or the reviewer
before reading the code)>.

Independence: the earlier reports in `maintenance/docs/`, and the
commits and issues that refer to them, were deliberately not
consulted.

Summary: <n> problems (<open> open, <fixed> fixed, <withdrawn>
withdrawn). <The most serious problems, by number, and the suggested
order of work: defects first, then non-breaking clean-ups, then the
breaking changes, grouped for one release.>

<the meaning of the tags [breaking], [internal], and [confirmed]>

## 1. Defects

- **#1 — <short title>.** [breaking|internal] **[confirmed]**
  `<file>` lines <n> to <m>: <what is wrong, the evidence, and the
  suggested change>

## 2. Usability

## 3. Structure and layering

## 4. Naming and consistency

## 5. Simplicity and duplication

## 6. Modern TypeScript

## 7. Performance and resources

## 8. Security

## 9. Incidental observations

## 10. Reviewed and found sound

- <parts checked without problems>
```

Paths in the report are relative to the repository root.

The `Date:` line gives the local time at which the review was run
(`date '+%Y-%m-%d %H:%M'`). It decides which report is the most recent
(see "Acting on an Item"), so it is never changed afterwards, not even
when items are marked `(fixed)` or `(withdrawn)`.

## Procedure

1. Determine the scope, and the number of the new report (from the
   file names only; do not read the earlier reports).
2. Do the newcomer exercise, or start the sub-agent that does it,
   before reading anything else (see "Using the Extension as a
   Newcomer").
3. Run the tooling (compile, lint, formatting check, bundle size).
4. Read every file in scope in the order given, noting suspected
   problems with their file and line.
5. Read the sample workspaces in `tests/` to see which layouts are
   exercised.
6. Write probes for every suspected defect that can be probed, and
   reproduction steps for the others; record the outcome.
7. Classify, tag, and number the findings, including those of the
   newcomer exercise.
8. Write the report to the new file.
9. Give the user a short summary: the counts, the most serious
   problems by number, and the decisions needed. Do not change the
   code unless asked.

## Acting on an Item

When the user later refers to a number (e.g. "fix #7"), it refers to
the most recent report, unless the user names another report
explicitly. The most recent report is the one with the latest `Date:`
line among `maintenance/docs/DESIGN-REVIEW-*.md`,
`maintenance/docs/CODE-REVIEW-*.md`, and
`maintenance/docs/CONSISTENCY-CHECK.md`; the modification times of the
files do not count, since marking an item changes them. This rule is
the same in the `code-review` and `consistency-check` skills.

1. Make sure that the previous fix is committed; do not start a new
   fix on top of uncommitted changes.
2. If the item has no GitHub issue, offer to create one with the
   `create-github-issue` skill, since the commit subject refers to it,
   and record its number in the report as described there.
3. Change the code, keeping `package.json` and `package.nls.json`
   consistent with it.
4. Run `npm run compile` and `npm run lint`, run the probe again, and
   report the outcome. There is no automated test suite: name the
   sample workspace and the launch configuration with which the
   maintainer should verify the change.
5. Commit only when the user asks, following the `github-commit`
   skill. Do not stage the report in the commit of the fix.
6. After the commit, mark the item `(fixed)` in the report that lists
   it, as described under "Review Documents" in the `github-commit`
   skill. Leave the report uncommitted; the user commits it
   separately, when they ask.
