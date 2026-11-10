---
name: code-review
description: 'Perform a thorough, uncompromising code review of a change (uncommitted changes, a set of commits, or a path) in the xPack C/C++ Managed Build Tools VS Code extension: style, naming, TSDoc documentation, contributions, and correctness. Report the problems found in a new numbered report, each with a permanent number. Use when the user asks for a "code review", to "review the code", to "review changes", or to check a file, folder, or diff before a commit.'
argument-hint: 'Optional: path, commit range, or "staged"; defaults to the uncommitted changes, or to the commits on development not yet on master'
---

# Code Review — xPack VS Code Extension

## When to Use

- The user asks for a code review of a file, folder, diff, or set of
  commits.
- The user asks to check adherence to the project's coding standards
  before a commit.

This skill reviews a change against the project's conventions. The
design of the extension as a whole (usability, structure, duplication,
performance, and security across modules) is reviewed by the
`design-review` skill; suggest it when a change raises a question of
that kind, rather than extending this review.

## Review Scope

- If the user specifies a path, review that path in full.
- If the user specifies commits or a range, review their diff
  (`git diff <range>`), reading the changed files in full for context.
- Otherwise, review the uncommitted changes (`git diff HEAD`); if the
  working tree is clean, review the commits on `development` that are
  not on `master` (`git diff master...development`).

Include the parts of `package.json` and `package.nls.json` that must
stay consistent with the changed code (see "Contributions"). `tests/`
holds sample workspaces for manual testing, not test code; review only
the `package.json` files there if they are part of the change. Do not
review `dist/`, `node_modules/`, or `xpacks/`.

The deliberate decisions listed under "Restrictions" in
`.github/skills/design-review/SKILL.md` apply to this review too; read
that section before reporting.

State the scope, the branch, and the commit (`git rev-parse --short
HEAD`) at the top of the report.

## Checklist

Review every item below. Do not soften findings; state flaws directly
and specifically, with file and line references.

### Naming and style

- Formatting matches `config/.prettierrc.json` (80 columns, no
  semicolons, single quotes, ES5 trailing commas); no line exceeds 80
  characters, including comments, except for URLs.
- Classes are `PascalCase`, functions, methods, and variables are
  `camelCase`; private members follow the convention already used in
  the file (leading underscore).
- File names are lower-case words separated by dashes
  (`data-model.ts`).
- Relative imports use the `.js` extension (ESM resolution).
- Method names start with a verb that states their effect; getters
  have no side effects.
- The `DataNode*` and `TreeItem*` classes mirror each other; flag a
  node type that exists in one hierarchy but not in the other without
  reason.
- The change follows the patterns already used elsewhere in the code
  base, or has a visible reason not to.

### Documentation (TSDoc)

- Every class, method, property, parameter, and return value has a
  TSDoc comment, including `private` and `protected` members.
- Comments use British English spelling ("behaviour", "colour",
  "initialise"), formal wording, no contractions, and the Oxford comma.
- If the code already has documentation, review it and improve it
  where it is vague, repeats the signature, or is out of date with the
  change.
- The file header carries the xPack MIT licence block, with a
  plausible copyright year range, and an attribution when the file was
  inspired by Microsoft code (as in `commands.ts`).

### Architecture and conventions

- Feature classes implement `vscode.Disposable`, are created through a
  static `register(manager)` factory, and push themselves onto
  `manager.subscriptions`; flag resources (watchers, event
  subscriptions, status items) that are not disposed.
- Features subscribe to model changes via
  `manager.addCallbackRefresh()`; they do not rebuild the model.
- The `DataModel` remains independent of the tree view and of
  commands.
- Commands are registered with `this` as `thisArg`, with the
  `@typescript-eslint/unbound-method` suppression inline at the
  registration, and not wider.
- Logging goes through `manager.log`, at a level that suits the
  message; no `console.log`.
- Stateless helpers belong in `src/functions/utils.ts`.
- The change adds no dead code, and does not duplicate logic that
  already exists elsewhere.

### Contributions (`package.json`)

- Every command registered in the code has a `contributes.commands`
  entry, with the title as a `%key%` defined in `package.nls.json`, and
  vice versa.
- The `contextValue` of each `TreeItem*` matches the `when` clauses in
  `contributes.menus` (`view/item/context`).
- `commandPalette` visibility is deliberate for each command; a
  command that needs a tree node is hidden from the Command Palette or
  handles the missing argument.
- `XpackTaskDefinition` in `src/core/definitions.ts` matches
  `contributes.taskDefinitions`.
- Settings read in the code (`xpack.*`) exist in
  `contributes.configuration`, with matching types and defaults.
- A change to a command ID, a setting name, type, or default, the task
  definition, or a `contextValue` string changes the contract with the
  users; flag it as **[breaking]**, and ask for a migration path.
- `engines.vscode` and the `@types/vscode` version are compatible, and
  the activation events are sufficient.

### Correctness and robustness

- Asynchronous code: missing `await`, floating promises, unhandled
  rejections, and callbacks that run after the extension was
  deactivated or after the model was replaced.
- Cancellation: long operations in `DataModel` honour the
  `CancellationToken`; a stale refresh must not overwrite a newer one.
- Behaviour on a workspace with no folders, several folders, nested
  packages, no `xpack` property, no actions, a malformed
  `package.json`, or an excluded path (`xpack.exclude`,
  `xpack.maxSearchDepthLevel`).
- Paths: Windows and POSIX separators, spaces in paths, and the
  normalisation done in `utils.ts`; no string concatenation of paths.
- Editing `package.json` (adding, duplicating, removing actions and
  configurations): the formatting, the key order, and the other
  properties of the file are preserved; the file is not overwritten
  with stale content.
- Writing `.vscode/c_cpp_properties.json`: existing user settings are
  preserved, and the file is not rewritten when the content does not
  change.
- File watchers: debouncing, and duplicate events.
- Type guards on parsed JSON instead of casts; no `any`, no
  non-null assertions without justification.
- Shell command construction for tasks and `xpm init`: quoting and
  injection through folder or action names.
- Errors are reported to the user where they need to act on them, not
  only logged.

## Evidence

A suspected defect is reported as a defect only after it has been
reproduced; otherwise say that it is derived from reading the code.
Code that does not need a running VS Code is probed with a small
program in the scratchpad, bundled with the `vscode` module replaced by
a stub, as described under "Confirming Findings with Probes" in
`.github/skills/design-review/SKILL.md`. For behaviour that needs VS
Code, name the sample workspace and the launch configuration that
reproduce it, and give the steps.

## Tooling Verification

Verify by running rather than by reading only:

```sh
npm run compile
npm run lint
npx prettier src --check --config config/.prettierrc.json \
  --ignore-path config/.prettierignore
```

Report every error and warning. The ESLint configuration is
`strictTypeChecked` plus `stylisticTypeChecked`, so type-level issues
appear as lint errors. Do not edit `config/eslint.config.js`; it is
generated. Do not accept inline `eslint-disable` comments that silence
a finding without a stated reason.

## Manual Verification

There is no automated test suite. For a behavioural change, name the
sample workspace under `tests/` and the launch configuration that
should be used to verify it manually, and the steps.

The release notes in `README.md` and `CHANGELOG.md` are written during
the release preparation (see `maintenance/docs/README-MAINTAINER.md`),
not with each change; do not report their absence from a change.

## Judging Findings

- Report a problem only when it can mislead a user, cause a wrong
  result, cost resources, or make the code harder to understand or
  maintain. Do not report a preference.
- Each finding cites the file and the line, states the problem
  directly, gives the evidence, and proposes a concrete change. When
  several solutions are reasonable, offer them and leave the decision
  to the maintainer.
- Verify every line number before writing it.
- Tag each finding **[breaking]** or **[internal]**, as defined under
  "Judging Findings" in `.github/skills/design-review/SKILL.md`, and
  **[confirmed]** when a probe or a reproduction confirmed it.

## Numbering

Every actionable item gets a permanent number, `#1`, `#2`, and so on,
counting through the whole report (not restarting in each section).
Each new report starts again from `#1`, so an item is identified by
the report and the number (e.g. `CODE-REVIEW-4.md #3`).

- Each problem is a separate item; several occurrences of the same
  problem are one item.
- The numbers never change once assigned, and are never reused. A
  fixed item is marked `(fixed)` as described under "Review Documents"
  in `.github/skills/github-commit/SKILL.md`; a wrong item is marked
  `(withdrawn)` with the reason, not deleted.

## Report

Write the report to a new file, `maintenance/docs/CODE-REVIEW-<n>.md`,
where `<n>` is one more than the highest number of the existing
`CODE-REVIEW-*.md` files (`1` if there are none). Never overwrite an
existing report. Write it in British English, formally, with lines
shorter than 80 characters:

```markdown
# Code review

Date: <YYYY-MM-DD HH:MM>, on branch `<branch>`, commit `<hash>`.

Scope: <the path, the range, or the uncommitted changes>.

Tooling: <the results of compile, lint, and the formatting check>.

Summary: <n> problems. <The most serious, by number.>

## Naming and style

- **#1 — <short title>.** [internal] **[confirmed]**
  `<file>` line <n>: <what is wrong, the evidence, and the suggested
  change>

## Documentation

## Architecture and conventions

## Contributions

## Correctness and robustness

## Manual verification

<the sample workspaces and the launch configurations to use>

## Not reported

<anything left out because it was not certain enough to include>
```

The `Date:` line gives the local time at which the review was run
(`date '+%Y-%m-%d %H:%M'`), and is never changed afterwards; it decides
which report is the most recent (see "Procedure").

## Procedure

1. Identify the review scope, and the number of the new report.
2. Read the changed files fully; do not review from partial context.
3. Go through the checklist section by section, collecting concrete
   findings (file, line, description, why it matters).
4. Probe the suspected defects that can be probed.
5. Run the tooling, and include the results.
6. Write the report to the new file.
7. Give the user a short summary: the counts and the most serious
   problems by number.
8. Do not fix the issues unless the user asks for that separately.
   When the user refers to a number (e.g. "fix #3"), it refers to the
   most recent report, as defined under "Acting on an Item" in
   `.github/skills/design-review/SKILL.md`; follow that section.
