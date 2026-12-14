# Design review

Date: 2026-11-10 03:31, on branch `development`, commit `5a8fa7e`.

Scope: all the sources in `src/` (10 files, 5,004 lines); the
contributions in `package.json` (`activationEvents`, `contributes`,
except the obsolete `contributes.configuration.none` block,
`extensionDependencies`, `engines`, and the absent `capabilities`);
`package.nls.json`; `esbuild.js` and `.vscodeignore`. The sample
workspaces in `tests/` were read, not reviewed.

Method: every file in scope was read in full, in the order given by
the `design-review` skill, and the use of each entity was checked with
`grep`. Tooling: `npm run compile`, `npm run lint`, and the Prettier
check all pass with no error and no warning. The production bundle
(`npm run package`) is 356,532 bytes; its composition was measured
with an esbuild metafile (see #54). Six probe programs (P1 to P6) were
bundled with esbuild, with `vscode` replaced by a stub, and run with
Node.js; they call `@xpack/xpm-lib`, `comment-json`, `minimatch`, and
`src/functions/utils.ts` exactly as the extension does, or replicate
three to ten lines of the extension verbatim where the code cannot be
imported without VS Code (this is stated in each finding). Probes and
their sources are in the session scratchpad, not in the repository.
No finding was reproduced in an Extension Development Host; those that
need one give the steps. The newcomer exercise was given to a fresh
sub-agent, which read only `README.md`, the contributions, and the
sample `package.json` files, and wrote 23 `package.json` files for the
eight tasks; the reviewer then parsed them with probe P6.

Independence: the earlier reports in `maintenance/docs/`, and the
commits and issues that refer to them, were deliberately not
consulted. (There are no earlier design reviews.)

Summary: 71 problems (0 open, 58 fixed, 13 withdrawn).

The most serious are the defects that make the whole extension fail
or lose user data:

- #1: one malformed field in any `package.json` within the search
  depth, or one unreadable folder, makes the activation fail;
- #16: the activation also fails when the built-in npm extension is
  disabled;
- #8 and #10: edits of `package.json` may overwrite newer content, and
  every refresh deletes hand-written C/C++ configurations;
- #26: the hard dependency on `ms-vscode.cpptools` excludes every
  VS Code distribution in which that extension cannot be installed.

Suggested order of work:

1. Robustness of the refresh: #1, #2, #3, #4, #17, #21, #39.
2. Edits made by the commands: #5, #6, #7, #8, #18, #19, #20, #68.
3. IntelliSense file: #9, #11, #12, #13.
4. Settings, activation, and trust: #14, #15, #16, #52, #53, #55.
5. Usability of the contributions (non-breaking): #23, #24, #25,
   #28 to #34.
6. Clean-ups (non-breaking): #22, #35 to #51, #54, and #56 to #67.
7. Breaking changes, grouped for one release with release notes: #10,
   #26, #27, and the optional parts of #28 and #40.

Tags:

- **[breaking]**: the suggested change alters the contract with the
  users (command IDs, setting names, types, or defaults, the task
  definition, the `contextValue` strings, the dependencies, or the
  files the extension writes); the migration path is given.
- **[internal]**: the suggested change does not alter that contract.
- **[confirmed]**: a probe or a reproduction confirmed the problem;
  findings without it are derived from reading the code.

## 1. Defects

- **#1 — One bad `package.json` or one unreadable folder makes the
  refresh, and the activation, fail.** [internal] **[confirmed]** (fixed)
  `src/core/data-model.ts` lines 204 to 213 and 301,
  `src/core/manager.ts` lines 130 to 141, `src/extension.ts` line 100.
  - The calls `xpmPackage.isNpmPackage()`, `hasNpmScripts()`, and
    `hasXpmActions()` (lines 210 to 213) are outside the `try` of
    line 253. Probe P1: `"name": 1` throws `TypeError:
    jsonPackage.name.trim is not a function`; `"scripts": null` throws
    `TypeError: Cannot convert undefined or null to object`.
  - `fs.readdir()` (line 301) has no `catch`. Probe P5, case C, which
    replicates the recursion of lines 300 to 329: a folder with mode
    `000` three levels down rejects the whole search with `EACCES:
    permission denied, scandir ...`.
  - Both rejections propagate through `Promise.all()` to
    `createTree()`, then to `refresh()`, which has no `try`/`finally`
    (the candidate is never removed from `dataCandidates`), then to
    `activate()` at `src/extension.ts` line 100. At activation, the
    extension fails to activate; later, the rejection is unhandled in
    the watcher listener and the tree keeps the old content. A test
    fixture with a deliberately broken `package.json`, or a
    root-owned build folder, is enough.

  Suggested change: process each folder in its own `try`/`catch`,
  logging the path and the error at the `warn` level and continuing
  with the siblings; wrap the body of `refresh()` in `try`/`finally`
  for `dataCandidates`, and catch and report its errors (see #39).
  Issue #63.
  Fixed in `dba300e` (#63): the errors of each folder are caught and
  logged, and `refresh()` logs the errors instead of propagating them.

- **#2 — `package.json` files that cannot be parsed are skipped
  without any message.** [internal] **[confirmed]** (fixed)
  `src/core/data-model.ts` line 208. `readPackageDotJson()` is called
  without `withThrow`, so `@xpack/xpm-lib` returns `undefined` and
  logs nothing, at any level. Probe P1: a trailing comma, a byte order
  mark, and an empty file are all reported as `read=undefined`. The
  byte order mark case is a valid file for many Windows editors.
  Probe P6: the newcomer's `task8/malformed/package.json` simply
  disappears; newcomer task 8 cannot be completed.

  Suggested change: call `readPackageDotJson({ withThrow: true })`,
  catch the `InputError`, and log it at the `warn` level with the
  path; strip a leading byte order mark before parsing (this belongs
  in `@xpack/xpm-lib`). See also #23 for showing such problems.
  Issue #64.
  Fixed in `a910851` (#64): a warning with the path and the cause is
  logged. Files with a byte order mark are reported, but still not
  loaded; see xpack/xpm-lib-ts#17.

- **#3 — Values of the wrong type create bogus scripts and actions.**
  [internal] **[confirmed]** (fixed) `src/core/data-model.ts` lines 229 to 238
  and 384 to 406. Probe P1: `"scripts": "abc"` passes
  `hasNpmScripts()`, and `Object.keys()` yields the scripts `0`, `1`,
  and `2`, each with a task `npm run 0`, and so on. Probe P6:
  `"actions": ["echo"]` (newcomer `task8/wrong-types`) creates an
  action named `0`. Suggested change: accept `scripts` and `actions`
  only when they are plain objects (`utils.isJsonObject()`), and log
  a warning otherwise; for `actions`, the check belongs in
  `@xpack/xpm-lib`.
  Issue #66.
  Fixed in `9098ee6` (#66): sections that are not JSON objects are
  ignored, with a warning. The check was made in the extension, not in
  `@xpack/xpm-lib`; showing the problem in the tree is left to #23.

- **#4 — One invalid build configuration hides all the configurations
  that follow it.** [internal] **[confirmed]** (fixed)
  `src/core/data-model.ts` lines 253 to 282 and 558 to 604. One
  `try` covers the evaluation of all the build configurations. Probe
  P2, case A (the same calls as lines 257 to 276 and 558 to 594):
  with `Alpha`, `Debug` (inheriting from a missing `Base`), and `Zeta`,
  only `Alpha` is shown; the error `buildConfiguration "Debug" inherits
  from missing "Base"` goes to the Output channel only. Suggested
  change: evaluate each configuration in its own `try`, and show the
  failing one in the tree with an error icon and the message as its
  tooltip.
  Issue #65.
  Fixed in `93d23f1` (#65): each configuration is evaluated separately,
  and a failing one is shown with an error icon. The message of a
  failing configuration may be misleading if another one that inherits
  it is evaluated first.

- **#5 — The names typed in the input boxes are not validated.**
  [internal] **[confirmed]** (fixed) `src/core/commands.ts` lines 483 to 511,
  531 to 564, and 632 to 659.
  - An empty name is accepted (`showInputBox()` returns `''` when
    Enter is pressed on an empty box). Probe P2, case C: a
    configuration named `''` fails with `buildConfigurationName is
    required`, and, through #4, every configuration of the package
    disappears from the tree. Independently,
    `src/core/data-model.ts` lines 716 and 726 treat the name `''` as
    "no configuration", so the task of such an action would run as a
    top-level action.
  - The test `x[name] !== undefined` (lines 499, 556, and 647) reads
    the prototype. Probe P4, case B: `constructor`, `toString`, and
    `__proto__` are all reported as "already present".
  - Leading and trailing spaces, and characters that need quoting in
    a shell (see #19), are accepted.

  Suggested change: pass a `validateInput` function to
  `showInputBox()` that rejects empty and whitespace-only names,
  existing names (tested with `Object.hasOwn()`), and characters
  outside an agreed set.
  Issue #70.
  Fixed in `cf35783` (#70): the input boxes reject empty and existing names,
  and characters other than letters, digits, `.`, `_`, and `-`.
  The input boxes were removed later, in `8d2d19b` (#71).

- **#6 — Removing a configuration leaves dangling `inherit`
  references.** [internal] **[confirmed]** (withdrawn) `src/core/commands.ts`
  lines 666 to 697. A configuration inherited by others is removed
  without a check. The resulting file is the input of probe P2,
  case A, and, through #4, hides the configurations that inherit from
  it and those after them. Suggested change: list the configurations
  that inherit from it and refuse, or ask whether to remove them too.
  Withdrawn (#71): the commands that edit `package.json` were
  removed in `8d2d19b`.

- **#7 — "Remove xpm Action" on an inherited action does nothing.**
  [internal] **[confirmed]** (withdrawn) `src/core/commands.ts` lines 591 to 620.
  The tree shows the inherited actions under each configuration
  (probe P2, case B: `Debug` lists `clean`, which is defined only in
  the hidden `Common`), and offers "Remove xpm Action" on them. The
  command deletes `clean` from the `actions` of `Debug`, where it does
  not exist, rewrites the file, and says nothing; the action is still
  shown. Suggested change: when the action is not in the
  configuration's own `actions`, say where it is defined and do not
  write the file; optionally show inherited actions with a different
  icon.
  Withdrawn (#71): the commands that edit `package.json` were
  removed in `8d2d19b`.

- **#8 — `package.json` edits use the model of the last refresh,
  bypass the editor, and reformat the file.** [internal] partly
  **[confirmed]** (withdrawn) `src/core/commands.ts` lines 492 to 514, 540 to 568,
  593 to 620, 641 to 662, 687 to 696, and 712 to 736.
  - The edit is applied to `dataNode.jsonPackage`, the object parsed
    at the last refresh, and written over the file. Changes saved
    since then, but not yet seen by a refresh, are lost; if the file
    is open with unsaved changes, VS Code reports a conflict on the
    next save. (Derived from the code.)
  - The whole file is serialised again. Probe P4, case A (lines 725
    to 732 replicated): adding a configuration also reformats
    `"files": ["src", "include"]` and `"actions": { "test": "echo" }`
    over several lines. A missing final newline is added, and keys
    that are integer-like (for example a configuration named `2`) are
    moved first by the JavaScript object order.
  - `duplicateConfiguration()` (line 657) makes a shallow copy. Probe
    P4, case C: the copy shares `actions` and `properties` with the
    source, so an edit of the source made before the next refresh
    also changes the copy.
  - The edit is not undoable, and the model's parsed JSON is mutated
    by another module (`commands.ts` casts it to `JsonXpmPackage` at
    lines 492, 540, 593, 641, and 687, although it may not be one).

  Suggested change: read the current text (from the open
  `TextDocument` if there is one), compute the change with
  `jsonc-parser` (`modify()` and `applyEdits()`), which preserves all
  the other text, and apply it with a `vscode.WorkspaceEdit`, which
  handles open and dirty documents and provides undo. Use
  `structuredClone()` for the duplicate. See also #47.
  Withdrawn (#71): the commands that edit `package.json` were
  removed in `8d2d19b`.

- **#9 — The order of the packages changes from one refresh to the
  next.** [internal] **[confirmed]** (fixed) `src/core/data-model.ts` lines
  216 to 221 and 316 to 329, `src/core/intellisense.ts` line 281,
  `src/core/explorer.ts` line 712. The sibling folders are searched
  concurrently and the packages are appended in the order in which
  the reads complete. Probe P5, case A (the same calls and filter):
  three successive searches of twelve sibling packages give three
  different orders. The tree order changes, and so does the order of
  the entries in `c_cpp_properties.json`, which is then rewritten
  (making the C/C++ extension reload it, and creating differences in
  version control). Suggested change: sort the folder entries by name
  and keep the result order independent of completion, for example by
  collecting per-folder results and concatenating them in sorted
  order; this also bounds the number of concurrent reads, which is
  currently the number of folders within the depth.
  Issue #62.
  Fixed in `4af4419` (#62): the packages are sorted by path segments
  after the search completes. The number of concurrent reads is still
  not bounded.

- **#10 — Hand-written C/C++ configurations are deleted from
  `c_cpp_properties.json`.** [breaking] (fixed) `src/core/intellisense.ts`
  lines 161 to 164 and 232 to 239. The `configurations` array is
  rebuilt from the xpm build configurations at every refresh;
  entries whose names do not match one are removed. A configuration
  the user added by hand (for example for a host build outside xpm)
  disappears without notice the next time any `package.json` changes.
  Newcomer task 5 also found that the README does not say that the
  file is written at all (T5-3). Suggested change: remove only the
  entries that the extension created, recorded by name in
  `workspaceState`, or recognised by a `compileCommands` value under a
  build folder; keep the others, after the managed ones. Migration:
  none needed for users; the release notes should say "Configurations
  added by hand to `.vscode/c_cpp_properties.json` are now
  preserved."
  Issue #79.
  Fixed in `0721ee2` (#79): only the entries recorded in the workspace
  state as written by the extension are removed. Release notes:
  "Configurations added by hand to `.vscode/c_cpp_properties.json` are
  now preserved."

- **#11 — The line endings of `c_cpp_properties.json` are changed to
  LF.** [internal] **[confirmed]** (fixed) `src/core/intellisense.ts` lines
  246 to 248. Probe P4, case D: a CRLF file is parsed and written back
  with LF, unlike `package.json` (`src/core/commands.ts` line 726).
  Suggested change: use `utils.detectLineEnding()` as for
  `package.json`.
  `utils.detectLineEnding()` was removed in `8d2d19b` (#71), with the
  writing of `package.json`; it has to be restored for this change.
  Issue #76.
  Fixed in `fb0fd08` (#76): the file is written with its existing line
  endings, with `detectLineEnding()` restored.

- **#12 — Changes of `compile_commands.json` are handled only for
  creation in a top-level package.** [internal] (fixed)
  `src/core/intellisense.ts` lines 436 to 470. A deleted file (for
  example by a `clean` action that removes the build folder) leaves
  a `compileCommands` entry pointing to a missing file, which is the
  warning that lines 346 to 351 try to avoid. A file created in the
  build folder of a sub-folder package is ignored (line 459), although
  its configuration is listed in the root file (lines 284 to 288).
  Both are fixed only by the next unrelated refresh. Suggested change:
  handle all three event types, and find the root package of the
  workspace folder that contains the configuration.
  Issue #77.
  Fixed in `f227fcb` (#77): all events are handled, for every package,
  including the deletion of parent folders.

- **#13 — A workspace folder without a listed root package gets no
  `c_cpp_properties.json`.** [internal] (fixed) `src/core/data-model.ts`
  lines 223 to 227, `src/core/intellisense.ts` lines 149 to 151. Only a
  package at the root of the workspace folder that has npm scripts or
  xpm actions is a "workspace project". A folder that contains only
  sub-folder packages, or a root `package.json` without scripts or
  actions, gets nothing, although the sub-folder packages are in the
  tree. Probe P6 shows the contrast: in newcomer `task7/sub` the root
  has the npm script `lint`, so `firmware/Debug` is written; without
  that script, it would not be. Suggested change: write the file for
  each workspace folder that contains at least one package with build
  configurations.
  Issue #78.
  Fixed in `7d1ddb4` (#78): the file is written for each workspace folder
  that has build configurations.

- **#14 — `xpack.exclude` patterns are matched against absolute
  paths.** [internal] **[confirmed]** (withdrawn) `src/functions/utils.ts` lines
  208 to 213, `src/core/data-model.ts` lines 194 to 199. Probe P3: for
  the folder `/Users/u/proj/build`, the patterns `build`, `build/**`,
  `./build`, and `proj/build` do not exclude it; `**/build` does.
  Probe P6: `**/vendor/**` excludes the sub-folders of `vendor` but
  still reads `vendor/package.json`. The conventions of VS Code's own
  `files.exclude` and `search.exclude` (patterns relative to the
  workspace folder) do not apply, and the description does not say so
  (#28). Suggested change: match the path relative to the workspace
  folder, with `/` separators, and also the absolute path, so that
  existing absolute patterns keep working.
  Issue #80.
  Withdrawn (#80): matching absolute paths is intended, as for
  `npm.exclude`. In `55c40fb` (#80), a matching folder no longer hides
  its subfolders, also as `npm.exclude`, and the setting description
  says how the patterns are matched.

- **#15 — Setting changes are not honoured until the window is
  reloaded, and `maxSearchDepthLevel` ignores its folder scope.**
  [internal] (fixed) `src/core/manager.ts` lines 77 to 84 and 130 to 134,
  `src/extension.ts` lines 49 to 51. No `onDidChangeConfiguration`
  listener exists in the code. `xpack.maxSearchDepthLevel` and
  `xpack.loggingLevel` are read once at activation; `xpack.exclude` is
  read at each refresh, but changing it does not trigger one.
  `maxSearchDepthLevel` is declared with `"scope": "resource"`
  (`package.json` line 363) but read without a resource, so a
  per-folder value in a multi-root workspace is ignored (newcomer
  T7-3). Suggested change: read the depth per workspace folder in
  `createTree()`, as `exclude` is; listen to
  `onDidChangeConfiguration` for `xpack` and refresh, or update the
  logger level.
  Issue #81.
  Fixed in `fd359ff` (#81): configuration changes are listened for, and
  the search depth is read for each workspace folder.

- **#16 — The activation fails when `npm.exclude` cannot be
  written.** [internal] (fixed) `src/core/manager.ts` lines 177 to 215,
  `src/extension.ts` lines 73 to 75. `npm.update('exclude', ...)` is
  not guarded. `npm.exclude` is contributed by the built-in npm
  extension; when that extension is disabled, the setting is not
  registered and VS Code rejects the write, so `activate()` rejects
  before the tree, the tasks, and the commands are registered. Steps:
  disable "NPM Support for VS Code" (`vscode.npm`), open
  `tests/single-workspace` with "Run Extension Single Folder". Not
  reproduced by the reviewer. Suggested change: skip the update when
  `npm.inspect('exclude')` returns `undefined`, and catch and log any
  error. See also #25.
  Issue #82.
  Fixed in `e754b08` (#82): the update is skipped when the setting is
  not available, and a failed write is logged.

- **#17 — Disposed models and tree items are still used.** [internal] (fixed)
  `src/core/manager.ts` lines 149 to 156, `src/core/data-model.ts`
  lines 772 to 775 and the other `dispose()` methods,
  `src/core/explorer.ts` lines 163 to 166, 391 to 396, and 829 to 841.
  The `dispose()` methods set every field to `undefined` (with
  `undefined as unknown as`), although the nodes hold no resources.
  Two paths then reach a disposed object:
  - refreshes are not serialised; when refresh B completes while the
    callbacks of refresh A are still running, B disposes A's model
    (line 151) while `IntelliSense.updateCompileCommandsReferences()`
    awaits `fs.stat()` inside a loop over A's packages; its next
    iteration reads `xpmConfigurations === undefined` and throws;
  - a tree item disposed by a refresh can still receive a context
    menu command (the menu was opened before the refresh); its `task`
    is `undefined` and `executeTask(undefined)` throws.

  Derived from the code; the window is small but real during an
  `xpm install`. Suggested change: remove the field-clearing
  `dispose()` methods of the nodes and tree items (garbage collection
  is enough); run the refreshes through a queue, so that the callbacks
  of two refreshes never overlap.
  Issue #67.
  Fixed in `38c51cc` (#67): the field-clearing `dispose()` methods were
  removed, and the data models are published one at a time.

- **#18 — `resolveTask()` throws.** [internal] (fixed) `src/core/tasks.ts`
  lines 88 to 96. VS Code calls `resolveTask()` for a `tasks.json`
  entry of type `xPack` that the provider did not supply (for example
  after an action was renamed, or with a typing error, both invited by
  the task definition descriptions "to customize"). The exception
  surfaces as an internal error instead of "task not found". Steps:
  add `{ "type": "xPack", "actionName": "nope" }` to
  `tests/single-workspace/.vscode/tasks.json` and run it. Suggested
  change: return `undefined`, or build the task from its definition
  with the same code as `createTaskForAction()`.
  Issue #72.
  Fixed in `dff417c` (#72): `resolveTask()` returns `undefined`.

- **#19 — Names and paths are not quoted portably in command lines.**
  [internal] (fixed) `src/core/commands.ts` lines 313, 362, 405 to 417, and
  466; `src/functions/utils.ts` lines 93 to 97.
  - The copied commands quote the folder with POSIX single quotes;
    `cmd.exe` does not recognise them, and a folder name containing
    `'` breaks the quoting on every shell. Action, script, and
    configuration names are not quoted at all.
  - The tasks pass plain strings to `ShellExecution`, which quotes an
    argument only when it contains white space; a configuration
    named `a&b` (accepted by #5) splits the command on `cmd.exe` and
    PowerShell.

  Within a trusted workspace this is not an injection boundary, since
  the actions are commands anyway (see #55). Suggested change: pass
  `vscode.ShellQuotedString` values with `ShellQuoting.Strong`; for
  the clipboard, quote with a small helper chosen by the
  `terminal.integrated.defaultProfile` platform, or copy the command
  without `-C` and with names only, documented as POSIX.
  Issue #73.
  Fixed in `8fab3bd` (#73): task arguments with special characters are
  quoted by VS Code, and copied commands are quoted according to the
  platform; the terminal profile is not detected.

- **#20 — "Create ... project" adds the folder before `xpm init` has
  finished, and reports no failure.** [internal] (fixed)
  `src/core/commands.ts` lines 814 to 865. `executeTask()` returns
  when the task starts (as the comment at line 853 says); the folder
  is then added to the workspace at line 862 whatever the outcome:
  `xpm` missing, no network, or a non-empty folder. With a single
  folder open, this silently turns the window into an untitled
  multi-root workspace; with no folder open, adding the first folder
  restarts the extension host while the task runs. Newcomer T1-1 and
  T1-5 found none of this documented. Suggested change: wait for
  `vscode.tasks.onDidEndTaskProcess` of that execution, check the exit
  code, show an error with the next step on failure, and offer "Open
  Folder" or "Add to Workspace" on success; refuse a non-empty folder
  before starting.
  Issue #74.
  Fixed in `de54fe9` (#74): the end of the task is awaited, failures are
  shown, and opening the folder is offered. Only a folder with a
  `package.json` is refused, not every non-empty folder.

- **#21 — Lifetimes at deactivation.** [internal] (fixed)
  `src/extension.ts` lines 37 and 112 to 118, `src/core/manager.ts`
  line 53, `src/core/data-model.ts` line 66, `src/core/explorer.ts`
  line 660. `_manager` is declared as always defined, but is
  `undefined` when `activate()` failed before line 71, and
  `deactivate()` then throws. The `EventEmitter` objects and the
  `CancellationTokenSource` of every `DataModel` are never disposed.
  Suggested change: type `_manager` as possibly `undefined` and test
  it; dispose the emitters with the manager and the token source with
  its model.
  Issue #68.
  Fixed in `69d68ef` (#68): a missing manager is tested for, and the
  emitters and the cancellation token sources are disposed.

- **#22 — The disabled status bar refers to an unregistered command.**
  [internal] (withdrawn) Surfaces when the status bar is enabled again.
  `src/core/status-bar.ts` line 126 sets `xpack.selectBuildConfiguration`
  as the command of the item; that command is neither registered (its
  registration is commented out at `src/core/commands.ts` lines 174 to
  180) nor contributed. Suggested change: register and contribute it
  together with the status bar.
  Withdrawn: the code is left as it is; registering the command is
  part of finishing the status bar, recorded as #71.

- **#70 — The `npm install` and `xpm install` tasks of a package have
  identical definitions.** [internal] (withdrawn) `src/core/data-model.ts`,
  `createTaskForCommand()`: for a package with both npm and xpm
  dependencies, the two tasks have the definition
  `{ "type": "xPack", "xpmCommand": "install" }` (plus the package
  folder) and the label "install project dependencies"; only the source
  differs. A `tasks.json` entry cannot choose between them, and VS Code
  may run the wrong one. (Inferred from the code; not reproduced.)
  Suggested change: distinguish them in the definition, for example
  with a separate `npmCommand` property, and in the label.
  Withdrawn: the finding was wrong. The definitions differ, since
  `xpmCommand` holds the tool, `npm` or `xpm`.

## 2. Usability

- **#23 — Failures are visible only in the Output channel, if at
  all.** [internal] (fixed) Newcomer T8-1, T8-2, and X5. Every problem met
  during a refresh (#1 to #4, the files in #11, the warnings at
  `src/core/intellisense.ts` lines 200, 219, and 226) is either
  unreported or only logged; the default level `info` hides the
  exclusions and the depth limit (`trace`). The view itself is hidden
  when no package is found (`package.json` line 438,
  `src/core/manager.ts` lines 159 to 163), so a user whose only
  package is malformed sees nothing at all. The `xpack.loggingLevel`
  description ("used during debugging") does not name the channel.
  Suggested change: show packages and configurations that failed as
  tree nodes with an error icon and the message; publish the parse
  errors of `package.json` as diagnostics; add a "Show Log" action in
  the view title; keep the view visible with a welcome message
  (`viewsWelcome`) instead of hiding it.
  Issue #86.
  Fixed in `fc52774` (#86): problems of `package.json` are published as
  diagnostics and listed in the view with an icon, the view is also
  shown when there are only problems (not always, with a welcome
  message, as suggested), a Show Log button is in the view title, and
  the `xpack.loggingLevel` description names the channel. The
  `c_cpp_properties.json` warnings are still only logged.

- **#24 — Thirteen commands that need a tree node are shown in the
  Command Palette, where they do nothing.** [internal] (fixed) Newcomer X1.
  `package.json` lines 140 to 204 and 207 to 228: the run, copy, add,
  duplicate, and remove commands have no `category` and no
  `commandPalette` entry with `"when": "false"`; invoked from the
  palette they only log at the `debug` level (`src/core/commands.ts`
  lines 291, 317, 339, 366, 391, 421, 443, and 470) or return silently
  (lines 480, 528, 577, 629, and 672). Suggested change: add
  `{ "command": ..., "when": "false" }` for each; the five `"when":
  "true"` entries are redundant and may be removed.
  The add, duplicate, and remove commands were removed in `8d2d19b`
  (#71); the run and copy commands remain.
  Issue #87.
  Fixed in `2c3a288` (#87): the eight remaining run and copy commands are
  hidden from the Command Palette, and the `"when": "true"` entries
  are removed. No `category` is added to the hidden commands.

- **#25 — The extension changes the user settings at activation
  without asking.** [internal] (fixed) Newcomer T6-3. `src/core/manager.ts`
  lines 191 to 214: when `npm.exclude` has no workspace value, the
  extension writes `**/xpacks/**` to the user settings (`isGlobal`),
  the first time any folder with a `package.json` is opened, including
  ordinary Node.js projects (#53). The setting description
  (`package.nls.json` line 29) does not say which settings are
  written. Suggested change: write to the workspace settings only, and
  only in workspaces that contain an xpm package; state the target in
  the description.
  Issue #88.
  Fixed in `162d8f3` (#88): only the workspace settings are written, with
  the entries in effect, and the description states the target. The
  restriction to workspaces with an xpm package was made in
  `18801e8` (#84).

- **#26 — The hard dependency on `ms-vscode.cpptools` excludes many
  users.** [breaking] (fixed) `package.json` lines 105 to 107. The only active
  use of the C/C++ extension is writing a JSON file (the provider is
  disabled), yet the dependency prevents installing or activating the
  tree view and the tasks wherever that extension cannot be installed
  (its licence restricts it to Microsoft products, so VSCodium and
  other distributions are excluded) or is not wanted (users of
  `clangd`). Suggested change: remove `extensionDependencies`; write
  `c_cpp_properties.json` only when `vscode.extensions.getExtension(
  'ms-vscode.cpptools')` is present, or behind a setting (#27).
  Migration: the release notes should say "The C/C++ extension is no
  longer installed automatically; install `ms-vscode.cpptools` to get
  IntelliSense from the build configurations."
  Issue #120.
  Fixed in `51ad684` (#120): `ms-vscode.cpptools` is in `extensionPack`, so it is
  still installed where available, instead of being removed, as suggested;
  the file is written only when it is present, and a GCC problem matcher is
  contributed, since `$gcc` came from it.

- **#27 — Writing `c_cpp_properties.json` cannot be turned off.**
  [breaking] (fixed) `src/core/intellisense.ts` lines 143 to 257. The file is
  created in every workspace folder with a root xpm package, at every
  refresh. Users of the CMake Tools provider, of `clangd`, or with a
  hand-maintained file have no way to stop it. Suggested change: a
  setting `xpack.intelliSense.updateCppProperties` (boolean, default
  `true`, so that nothing changes for existing users). It is tagged
  breaking only because it adds to the settings contract; no
  migration is needed.
  Issue #121.
  Fixed in `51ad684` (#121): the setting `xpack.intelliSense.updateCppProperties`,
  `true` by default.

- **#28 — The setting descriptions do not state their meaning,
  unit, or default.** [internal] (fixed) Newcomer T6-1, T6-2, T8-1;
  `package.json` lines 359 to 394, `package.nls.json` lines 27 to 30.
  - `maxSearchDepthLevel`: "maximum number of folders" is wrong; it
    is the number of levels below the workspace folder (probe P6:
    with `2`, `a/b` is searched and `a/b/c` is not). The type is
    `number` with no minimum, so `2.5` and `-1` are accepted.
  - `exclude`: no default, no example, and no statement of what the
    patterns are matched against (#14); the `["string", "array"]`
    type prevents editing in the Settings UI.
  - `loggingLevel`: does not name the Output channel, and does not
    say that a reload is needed (#15).
  - None says that `node_modules`, `xpacks`, and folders starting
    with `.` are never searched (`src/core/data-model.ts` lines 303 to
    309), or that symbolic links to folders are not followed (probe
    P5, case B).

  Suggested change: rewrite the descriptions as
  `markdownDescription` with the unit, the origin, the default, and an
  example; use `"type": "integer", "minimum": 0`. Optional and
  [breaking]: make `exclude` an array only, with
  `markdownDeprecationMessage` guidance for string values during one
  release.
  Issue #89.
  Fixed in `fb8d413` (#89): the descriptions are `markdownDescription`
  with the meaning, default, and examples, the depth is an `integer`
  with minimum 0, and `exclude` defaults to an empty list. The
  optional breaking change (array only) is not made.

- **#29 — The inline icons invite the wrong action.** [internal] (withdrawn)
  Newcomer T3-1 and T3-2. `package.json` lines 297 to 346: on a
  package, "+" (`$(add)`) adds an action while "Add New Empty
  Configuration" uses `$(empty-window)`; on a configuration, three
  inline icons are shown, the first being Remove (`$(trash)`), next to
  Add Action. The copy commands use the run icon (lines 148, 158, 168,
  and 178; newcomer X10). Suggested change: keep Run as the only
  inline action of runnables and "Add Action" as the only one of
  configurations; move Remove and Duplicate to the context menu, in a
  separate group; give the copy commands `$(copy)`.
  The add, duplicate, and remove icons were removed in `8d2d19b`
  (#71); the icons of the copy commands remain.
  Withdrawn: the add, duplicate, and remove icons went with `8d2d19b`
  (#71). The icons of the copy commands have no visible effect, since
  these commands appear only in the context menu, which shows no
  icons, and are hidden from the Command Palette (#87).

- **#30 — Removal confirmations use the information severity.**
  [internal] (withdrawn) `src/core/commands.ts` lines 582 and 677. A modal
  "Do you really want to remove ...?" is shown with
  `showInformationMessage()`. Suggested change: use
  `showWarningMessage()`, and name the package in the text, since
  configuration names repeat across packages.
  Withdrawn (#71): there are no removal confirmations any more;
  the commands that edit `package.json` were
  removed in `8d2d19b`.

- **#31 — Clicking an action opens `package.json` at its top.**
  [internal] (fixed) Newcomer T3-4. `src/core/explorer.ts` lines 373 to 381
  (with a `TODO`). For a large `package.json` (the sample
  `tests/inherit-workspace/package.json` has 21 KB) the user must
  search for the definition. Suggested change: compute the range with
  `jsonc-parser` (`findNodeAtLocation()`) and pass `{ selection }` to
  `vscode.open`.
  Issue #90.
  Fixed in `01074b3` (#90): a click on a script or an action selects its
  name in `package.json`, found with `jsonc-parser`. An inherited
  action selects the configuration that inherits it, and a generated
  name only opens the file; see #69.

- **#32 — Compiler errors never reach the Problems panel.**
  [internal] (fixed) Newcomer T4-1. `src/functions/utils.ts` line 101 creates
  every task with no problem matcher, and the README does not say how
  to add one. Suggested change: attach `$gcc` to xpm action tasks by
  default (it is supplied by the C/C++ extension; see #26), or offer a
  setting for the list of matchers.
  Issue #91.
  Fixed in `cea3d1a` (#91): `$gcc` is attached to the tasks of the xpm
  actions, without a setting. Messages with paths relative to a build
  folder may point to the wrong file.

- **#33 — npm scripts are offered twice, and npm-only packages make
  the view appear in every Node.js project.** [internal] (withdrawn) Newcomer
  T2-2 and T2-3; probe P6 (`task8/no-xpack` is listed; `test` appears
  both as an npm script and as an xpm action in `task1`).
  `src/core/data-model.ts` lines 211 to 213 treat any npm package with
  scripts as a package; the built-in npm extension already shows the
  same scripts in its own view and supplies the same tasks, also with
  the source `npm` (`src/core/data-model.ts` line 686 and
  `src/functions/utils.ts` line 99). Suggested change: list npm-only
  packages only when the workspace contains at least one xpm package,
  or behind a setting; give the extension's tasks a distinct source.
  Withdrawn: this is the expected behaviour; the extension ignores the
  built-in npm view and presents the npm scripts even without xpm
  actions. Checking that the default install commands are replaced by
  explicit scripts and actions found a defect with inherited actions,
  fixed in `561214c` (#92).

- **#34 — The task definition does not say which properties go
  together.** [internal] (fixed) Newcomer T4-2. `package.json` lines 443 to
  471, `package.nls.json` lines 22 to 26. `"required": []` accepts
  `{ "type": "xPack" }`; the descriptions do not say that exactly one
  of `actionName`, `scriptName`, and `xpmCommand` is expected, nor the
  valid values of `xpmCommand` (`install`). Suggested change: rewrite
  the descriptions; JSON schema `oneOf` is not supported in task
  definitions, so the descriptions are the only means.
  Issue #93.
  Fixed in `8e84a6e` (#93): the descriptions say which properties go
  together, and `install` is declared as the only value of
  `xpmCommand`.
  Correction: `8e84a6e` declared `install` as the value of
  `xpmCommand`, as stated in this item; the values are `npm` and
  `xpm`, corrected in `fde87cd` (#93).

- **#69 — Study how to open the line that defines a generated or
  inherited action.** [internal] (fixed) A click can find only the actions
  written literally in `package.json` (#31). An inherited action is
  defined in another configuration, and a name generated from a
  template does not occur in the file; the same applies to generated
  build configurations. This is not obvious to solve: the line where
  the template is located must be preserved by the parser. The
  evaluation is done by `@xpack/xpm-lib`, which receives the parsed
  JSON object, without positions. Suggested change: study whether the
  library can report, for each action and configuration, the JSON path
  of the template or parent definition that produced it, which the
  extension can then locate in the text.
  Issue #119.
  Fixed in `12c02fa` (#119): the clicks use the `origin` reported by
  `@xpack/xpm-lib` 6.0.0 (added there as finding #67 of its review), for
  actions and build configurations. The positions of the parser were not
  needed.

- **#71 — Future: finish the status bar for the IntelliSense build
  configuration.** [internal] (fixed) The status bar was started, but the part
  that does the work was never written; it is disabled in
  `src/extension.ts`, and its code is left as it is (#22, #35).
  - Present: the item in `src/core/status-bar.ts`, showing a build
    configuration name, and the selection list,
    `selectBuildConfiguration()` in `src/core/commands.ts`, with the
    events in `src/core/manager.ts`.
  - Missing: the command `xpack.selectBuildConfiguration` is neither
    registered nor contributed, so a click would fail; the choice is
    stored but never read, as the "(not yet functional)" tooltip says.
  - No way is known for one extension to set the configuration selected
    in the C/C++ extension, so this extension would have to supply the
    IntelliSense settings itself.
  Steps:

  1. Register and contribute the command.
  2. Enable `XpackCppConfigurationProvider` in
     `src/core/intellisense.ts` (`_register()` is not called, and
     `provideConfigurations()` returns nothing).
  3. Read the `compile_commands.json` of the chosen configuration, and
     extract the include folders, defines, language standard, and
     compiler of each source file.
  4. Update after each build or selection, remember the choice between
     sessions, and test with real projects.

  Steps 3 and 4 are a new feature of several hundred lines (estimate).
  It largely duplicates the C/C++ extension, which already reads the
  same `compile_commands.json` files and has its own status bar item to
  choose among them. A possibly more useful alternative is an item that
  selects the active build configuration for one-click build and run,
  designed from scratch.
  Issue #122.
  Fixed in `fb5fd34` (#122): the status bar was finished for building,
  not for IntelliSense. It selects the active configuration, also from
  the tree view, and has `Build`, `Clean`, and `Test` buttons; the tree
  view shows the active configuration at its top. The IntelliSense
  selection remains that of the C/C++ extension; a possible way to
  follow the status bar, through an additional entry in
  `c_cpp_properties.json`, is not implemented.

## 3. Structure and layering

- **#35 — The code of the disabled status bar has spread into active
  modules.** [internal] (withdrawn) `src/core/manager.ts` lines 49, 53 and 54, 219
  to 224, and 293 to 315; `src/core/commands.ts` lines 38, 53, 83, 92
  to 95, 740 to 766, and 867 to 875. `selectedBuildConfiguration`,
  `onSelectBuildConfiguration`, `setBuildConfiguration()`,
  `BuildConfigurationPick`, `selectBuildConfiguration()`, and the
  `Commands` refresh callback exist only for it. Suggested change:
  move them into `src/core/status-bar.ts`, so that enabling the
  feature is one registration.
  Withdrawn: the code is left as it is until the status bar is
  finished (#71).

- **#36 — Dead code.** [internal] (fixed) Unused, verified with `grep`:
  `normalizePath()`, `replaceAll()`, `escapeStringForRegex()`,
  `isString()`, and `isBoolean()` (`src/functions/utils.ts` lines 29
  to 77 and 150 to 156); `buildFolderRelativePathPropertyName`
  (`src/core/definitions.ts` line 50); `DataNodePackage.isXpack` and
  `isPackageJsonDirty` (written, never read; `src/core/data-model.ts`
  lines 244, 874, and 876); the arrays `DataModel.npmScripts`,
  `npmCommands`, `xpmActions`, and `xpmCommands` (lines 43 to 46,
  never read outside the class); `DataNodeConfiguration.hidden`
  (always `false`, since hidden configurations are skipped at line
  563, so the tests at `src/core/explorer.ts` line 809 and
  `src/core/intellisense.ts` line 290 are dead); `TreeItemEmpty`
  (`src/core/explorer.ts` lines 623 to 641 and 689 to 692, never
  visible, since the view is hidden when there are no packages);
  `getParent()` (lines 867 to 876, returns `null` for packages in
  multi-root workspaces, and is needed only by `reveal()`, which is
  not used). Suggested change: remove them.
  Issue #94.
  Fixed in `5ad25f5` (#94): all the listed declarations are removed.

- **#37 — The tree items duplicate the data nodes.** [internal] (withdrawn)
  `src/core/explorer.ts` lines 133 to 641 and 682 to 825. Eight
  `TreeItem*` classes copy names, values, and tasks out of the
  `DataNode*` classes, and keep a second parent hierarchy, rebuilt at
  every refresh. Suggested change: implement
  `TreeDataProvider<DataNode>` directly; `getChildren()` returns the
  node's children and `getTreeItem()` builds a `vscode.TreeItem` from
  the node on demand. The commands then receive the data node, which
  removes the walks up to the package in `commands.ts` (#44) and
  roughly 600 lines.
  Withdrawn: the tree items hold the presentation decisions, which do
  not belong in the data model; users would see no change, the saving
  is uncertain, and without automated tests the risk of regressions is
  real.

- **#38 — Disposables are split between two lists.** [internal] (fixed)
  `src/core/manager.ts` line 51 and lines 280 to 288, against
  `context.subscriptions` in every module. The feature objects go to
  `manager.subscriptions`, their watchers and registrations to
  `context.subscriptions`; the tree view is in both and disposed
  twice (`src/core/explorer.ts` lines 106 and 118). Suggested change:
  push everything to `context.subscriptions` and remove
  `manager.dispose()`.
  Issue #95.
  Fixed in `4f40486` (#95): everything is pushed to
  `context.subscriptions`. `manager.dispose()` is kept, only to stop
  the refreshes, and the features no longer log when disposed.

- **#39 — There is no error policy for the refresh and the
  commands.** [internal] (fixed) The watcher listeners
  (`src/core/manager.ts` lines 240 to 251 and 266 to 274,
  `src/core/intellisense.ts` lines 406 to 417) are `async` functions
  whose rejections nobody handles; the commands show an error for some
  cases and return silently for others (#24); the refresh logs some
  errors at `error` and others at `warn`. Suggested change: one
  wrapper for event and command handlers that catches, logs with the
  context, and shows one non-modal error with a "Show Log" button.

## 4. Naming and consistency
  Issue #69.
  Fixed in `1a62224` (#69): the errors of the command and watcher handlers and of the
  refresh are logged and shown, with a "Show Log" button. The silent
  returns of the commands are left to #24.

- **#40 — One concept, several names.** [internal] (fixed), optional parts
  [breaking]. Newcomer X3, X4, X7, X8, and X9.

  Consistency table (README / tree view and titles / code):

  - the extension: "xPack C/C++ Managed Build" / "xPack C/C++
    Managed Build Tools", and "xPack C/C++ Build Tools" in Settings /
    `ilg-vscode.xpack`;
  - the view: screenshot "XPACK ACTIONS" / "xpm Actions & npm
    Scripts", and "... explorer" in the refresh title /
    `xPackActions`, `Explorer`;
  - a folder with a `package.json`: project and package / package
    (`contextValue`), project (create commands) / `DataNodePackage`,
    `workspaceProjects`;
  - the `xpm install` node: not mentioned / "xpm Command" /
    `xpmCommand`;
  - a build configuration: build configuration / "Configuration" /
    `configuration`, `xpmConfigurations`;
  - a line of an action: command / tooltip only / `value`,
    `commands`.

  "Command" has four meanings (a VS Code command, the `install` node,
  a line of an action, and the copied command line). Suggested change:
  use "build configuration" and "package" everywhere in the titles,
  "Install Dependencies" for the `install` nodes, and one product
  name. Renaming the `contextValue` strings or command IDs would be
  [breaking] and is not recommended; titles are not part of the
  contract.
  Issue #96.
  Fixed in `e8aed6a` (#96): one product name, and the default install
  entries are named after the installation of dependencies. The other
  names in the table, including the view and "explorer" wording, are
  not changed.

- **#41 — Two different tasks have the same label.** [internal] (fixed)
  `src/core/data-model.ts` lines 636 to 641: `npm install` and
  `xpm install` of a package are both labelled "install project
  dependencies", distinguished only by the source. Suggested change:
  "npm install" and "xpm install", followed by the configuration and
  the folder.
  Issue #97.
  Fixed in `1e48bcf` (#97): the tasks are labelled "npm install" and
  "xpm install", followed by the configuration and the folder.

- **#42 — Names that do not describe the effect.** [internal] (fixed)
  `updateCompileCommandsReferences()` (`src/core/intellisense.ts` line
  270) builds and returns a new list and touches the file system;
  `prepareCCppPropertiesConfiguration()` (line 372) finds or creates;
  `Commands.refresh()` (`src/core/commands.ts` line 869) clears a
  cache; `TaskProvider.addTasks()` (`src/core/tasks.ts` line 110)
  copies; `registerPackageJsonWatchers()` registers one watcher;
  `_createXpmProject()` is public; `DataNodeWorkspaceFolder.name` is
  the folder index (`src/core/data-model.ts` line 799);
  `DataModel.xpmCommands` is typed `DataNodeNpmCommand[]` (line 46).
  Suggested change: `buildCppConfigurations()`,
  `findOrCreateCppConfiguration()`, `clearConfigurationPicks()`,
  `collectTasks()`, `registerPackageJsonWatcher()`, a private
  `#createXpmProject()`, and `DataNodeXpmCommand[]`.
  Issue #98.
  Fixed in `a883080` (#98): the methods are renamed as suggested, the
  project creation method is private, and the workspace folder node is
  named after the folder. `DataModel.xpmCommands` had been removed in
  `5ad25f5` (#94).

- **#43 — `createTask()` takes seven positional parameters.**
  [internal] (fixed) `src/functions/utils.ts` lines 81 to 92: two adjacent
  strings (`folderPath`, `taskLabel`) are easy to swap at the call
  sites. Suggested change: one object parameter, as the rest of the
  code base does.
  Issue #99.
  Fixed in `97b40bf` (#99): `createTask()` takes one object, and is
  documented.

## 5. Simplicity and duplication

- **#44 — Eight near-identical run and copy handlers.** [internal] (fixed)
  `src/core/commands.ts` lines 279 to 472, with four copies of the
  walk up to the package (lines 306 to 309, 354 to 357, 410 to 413,
  and 458 to 461). Suggested change: one `runTreeItem()` and one
  `copyTreeItem()` that use the task of the node (and its
  `task.detail`), registered for the four command IDs.
  Issue #100.
  Fixed in `a912d2e` (#100): one method runs a tree item and one copies
  its command line, provided by each kind of item. The handlers also
  revealed that the copied install command of a configuration lacked
  `--config`, fixed in `9c9954a` (#101).

- **#45 — Duplicated tree and task construction.** [internal] (fixed)
  `src/core/explorer.ts` lines 712 to 726 repeat lines 737 to 751;
  `createTaskForCommand()`, `createTaskForScript()`, and
  `createTaskForAction()` (`src/core/data-model.ts` lines 607 to 745)
  repeat the definition, the label, and the call. Suggested change:
  call `_addPackages()` for the single-folder case; one task factory
  with the program, the arguments, and the definition.
  Issue #102.
  Fixed in `3a2a135` (#102): the item of a package is built in one method,
  and the tasks by one private factory.

- **#46 — Command registration boilerplate.** [internal] (fixed)
  `src/core/commands.ts` lines 99 to 254 register 17 commands with
  the same eight lines each, each with an inline lint suppression.
  Suggested change: a table of `[id, handler]` pairs and one loop with
  arrow functions, which also removes the `unbound-method`
  suppressions.
  Issue #69.
  Fixed in `1a62224` (#69): the commands are registered from a table.

- **#47 — Two ways to edit JSON files.** [internal] (withdrawn)
  `src/core/commands.ts` lines 712 to 736 (detection, then
  `JSON.stringify()`), against `src/core/intellisense.ts` lines 208 to
  256 (`comment-json`). Neither preserves the text outside the edited
  part (#8, #11). Suggested change: use `jsonc-parser` for both files;
  it also shrinks the bundle (#57).
  Withdrawn (#71): only `c_cpp_properties.json` is edited now;
  the commands that edit `package.json` were
  removed in `8d2d19b`.

## 6. Modern TypeScript

- **#48 — Type guards that are not type predicates.** [internal] (fixed)
  `src/functions/utils.ts` lines 122 to 156 return `boolean`, so every
  caller casts afterwards (`src/core/intellisense.ts` lines 225 to 229
  and 379 to 383, `src/functions/utils.ts` lines 133 and 138).
  `isPromise()` uses `Object.prototype.toString` where `instanceof
  Promise` (or an unconditional `await`) is enough
  (`src/core/manager.ts` lines 283 to 286). Suggested change: return
  `value is Record<string, unknown>` and similar predicates.
  Issue #103.
  Fixed in `da2af11` (#103): `isJsonObject()` is a type predicate, and
  `isPromise()` and `isPrimitive()` are removed.
  `isNonEmptyJsonObject()` still returns `boolean`, since a
  predicate would mislead the compiler about empty objects.

- **#49 — Mutable public members.** [internal] (fixed) The fields of
  `ExtensionManager` (`src/core/manager.ts` lines 39 to 56), of the
  `DataNode*` classes, and of the tree items are public and mutable,
  although they are assigned once (`vscodeContext`, `log`, `parent`,
  `folderPath`, `task`). Suggested change: `readonly`, after #17
  removes the field-clearing `dispose()`.
  Issue #104.
  Fixed in `9a76282` (#104): the fields that are not reassigned are
  `readonly`.

- **#50 — `forEach()` with `push()` instead of `map()`.** [internal] (fixed)
  `src/core/data-model.ts` lines 149 to 169 and 316 to 327,
  `src/core/intellisense.ts` lines 148 to 151. The comment at
  `src/core/data-model.ts` line 316 (".map() confuses the linter")
  is mistaken: `await Promise.all(items.map(async (item) => ...))`
  passes the configured rules. Suggested change: use `map()`.
  Issue #105.
  Fixed in `835fa71` (#105): the three loops use `map()`, after `filter()` in
  `updateCppPropertiesJson()`, and the comment is removed.

- **#51 — Errors are cast instead of narrowed.** [internal] (fixed)
  `(err as Error).message` at `src/core/data-model.ts` line 280 and
  `src/core/intellisense.ts` lines 199 to 221. A thrown non-`Error`
  value gives `undefined` in the message. Suggested change:
  `err instanceof Error ? err.message : String(err)`, in one helper.
  Issue #106.
  Fixed in `d497908` (#106): `getErrorMessage()` and `isFileNotFoundError()` in
  `utils.ts` replace the casts, including those in `manager.ts` and the
  `ENOENT` checks.

## 7. Performance and resources

- **#52 — Refreshes are not debounced, and the watcher sees the
  dependencies.** [internal] (fixed) `src/core/manager.ts` lines 238 to 251,
  `src/core/intellisense.ts` lines 404 to 417. Every event on
  `**/package.json` starts a full refresh, including the events under
  `xpacks/` and `node_modules/`, which the search itself ignores; an
  `xpm install` that writes N packages starts N refreshes, each
  cancelling the previous one only at its next check. (The count is
  derived from the code; the time was not measured.) Suggested
  change: ignore events under `xpacks`, `node_modules`, and the
  excluded folders, and debounce the rest (for example 300 ms).
  Issue #83.
  Fixed in `4437677` (#83): `package.json` events for files that the
  search does not read (by folder name, depth, or `xpack.exclude`) are
  ignored, and the refresh starts 300 ms after the last remaining
  event. The `compile_commands.json` watchers are unchanged, since
  they already act only on the files of build configurations.

- **#53 — The extension activates on any JSON file and in every
  Node.js project.** [internal] (fixed) Newcomer T8-3. `package.json` lines
  108 to 111. `onLanguage:json` activates it when any JSON file is
  opened (for example the user `settings.json` in an empty window),
  although the hover provider that needed it is disabled;
  `workspaceContains:**/package.json` activates it, and writes the
  user settings (#25), in every Node.js project. Suggested change:
  remove `onLanguage:json`; keep `workspaceContains`, but do the work
  only when an xpm package is found.
  Issue #84.
  Fixed in `18801e8` (#84): `onLanguage:json` is removed, and
  `npm.exclude` is updated only when the search finds an xpm package,
  once in a session. The target of the write is not changed (#25).

- **#54 — The production bundle is dominated by a parser that is
  not needed.** [internal] (withdrawn) An esbuild metafile of the production
  build (356,418 bytes) gives `esprima` 138,517 bytes (39 %),
  `liquidjs` 75,423, the extension 38,743, `@xpack/xpm-lib` 28,509,
  `semver` 25,913, `minimatch` 21,421, and `comment-json` 11,209.
  `esprima` is pulled in only by `comment-json`, used for one file.
  Suggested change: replace `comment-json` with `jsonc-parser` (see
  #47).
  Withdrawn: `comment-json` is kept. With `esprima`, it takes about
  156 KB of the bundle, but loading it takes only about 10 ms, and
  `jsonc-parser` cannot rewrite `c_cpp_properties.json` while keeping
  both its comments and the order of its entries.

## 8. Security

- **#55 — The workspace capabilities are not declared.** [internal] (fixed)
  `package.json` has no `capabilities`. The extension runs commands
  taken from the workspace content (actions and scripts) and writes
  files into it; VS Code then applies its defaults, which disable the
  extension in Restricted Mode, and the code silently ignores folders
  that are not on the `file` scheme (`src/core/data-model.ts` lines
  141 to 143). Suggested change: declare `untrustedWorkspaces` as
  `limited` (show the tree, but do not run tasks or write files until
  `vscode.workspace.isTrusted`), with a `description`, and
  `virtualWorkspaces` as `false`, with a description.
  Issue #85.
  Fixed in `13d2999` (#85): Restricted Mode and virtual workspaces are
  declared as not supported, with descriptions. Restricted Mode is not
  `limited`, as suggested, because `ms-vscode.cpptools`, a hard
  dependency (#26), does not support it.

## 9. Incidental observations

- **#56 — Spelling mistakes in messages.** [internal] (fixed)
  `src/core/manager.ts` line 264 (`registerWor kspaceFoldersWatcher`),
  `src/core/explorer.ts` lines 691 (`packges`) and 695 (`aditional`),
  `src/extension.ts` line 111 (`the extension in disabled`).
  Issue #107.
  Fixed in `2347498` (#107): the three remaining mistakes are corrected;
  `packges` was no longer in the code.

- **#57 — Stale comments.** [internal] (fixed) `src/extension.ts` lines 28
  and 29 import from `./lib/`, which does not exist (`./core/`);
  `src/core/explorer.ts` lines 17 to 22 list `contextValue` strings
  that are not used; `src/core/intellisense.ts` line 488 says the
  CMake provider is used, contradicted by lines 328 to 337;
  `src/core/data-model.ts` line 201 ("May be null.");
  `src/core/commands.ts` line 817 logs `_createProject()`, and line
  852 names a `TaskExecution` `code`.
  Issue #108.
  Fixed in `f35cea7` (#108): the comments and the trace message are updated;
  the `TaskExecution` named `code` was no longer in the code.

- **#58 — The command of every runnable is titled "Edit Script".**
  [internal] (fixed) `src/core/explorer.ts` line 375, also for xpm actions and
  commands. Suggested change: "Open package.json".
  Issue #109.
  Fixed in `3cc423e` (#109): the command is titled "Open package.json". Since
  #90 it remained only on the install items.

- **#59 — The README does not cover four of the eight newcomer
  tasks.** [internal] (fixed) Covered by `consistency-check`. Newcomer tasks
  4, 5, 6, and 8: the README never mentions the settings, the tasks,
  the Output channel, the name and location of the view, or how a
  package is recognised (`grep -c` gives 0 for "setting", "exclude",
  "task", and "output"). Creating a project (task 1) depends on the
  website.
  Issue #110.
  Fixed in `edb6437` (#110): the README has a section on using the extension
  (packages, the view, tasks, settings, and the Output channel), and says
  what the project creation commands do.

- **#60 — README statements contradicted by the code or the
  contributions.** [internal] (fixed) Covered by `consistency-check`.
  - `README.md` line 32 says all dependencies are handled
    automatically; lines 36 to 41 require installing `xpm`.
  - Lines 232 to 238 say IntelliSense is not enabled when a folder
    contains several packages; `src/core/intellisense.ts` lines 281 to
    288 add the sub-folder configurations, prefixed with the folder.
  - Lines 245 to 250 say the build generator creates
    `compile_commands.json` automatically; CMake needs
    `CMAKE_EXPORT_COMPILE_COMMANDS`, which three of the four samples
    do not pass (newcomer T5-1).
  - Line 3: the licence badge links to `blob/xpack/LICENSE`; there is
    no `xpack` branch.
  - Lines 264 to 266 ("Known Issues: None at present") follow three
    sections of known limitations.
  - The example at lines 115 to 200 refers to `toolchain-gcc.cmake`,
    which is not shown (newcomer T1-4).
  Issue #111.
  Fixed in `30eaba4` (#111): the statements and the badge link are corrected,
  and a minimal toolchain file is shown. The statement about multiple
  packages had already been corrected (#78).

- **#61 — Contribution strings.** [internal] (fixed) Covered by
  `consistency-check`. `package.nls.json` line 17 defines
  `command.selectBuildConfiguration`, used by no contribution
  (newcomer X2); the command titles mix sentence and title case, and
  "meson" is spelt in lower case in `package.nls.json` lines 20 and 21
  and in `package.json` line 4 (newcomer X6); lines 22 to 24 use
  "customize".
  Issue #112.
  Fixed in `7ca05a8` (#112): all command titles use title case, "Meson" is
  capitalised, and the unused string is removed. "customize" was no
  longer in the file.

- **#62 — The README does not explain how a build folder is found.**
  [internal] (fixed) Covered by `consistency-check`. Probe P6: newcomer
  `task5` declares `Custom-Dir` with an `outDir` property; the
  extension computes `build/custom-dir` (the `@xpack/xpm-lib` default
  for `buildFolderRelativePath`), so IntelliSense is silently not
  configured for it. The property name is not documented (newcomer
  T5-1).
  Issue #113.
  Fixed in `d39265c` (#113): the README describes `buildFolderRelativePath` and
  the default folder.

- **#63 — Several sample layouts are not exercised by `tests/`.**
  [internal] (fixed) There is no sample with a malformed `package.json`,
  wrong value types, inherited actions, an empty or unusual
  configuration name, a path with spaces or quotes, sub-folder
  packages without a root package (#13), or a project deeper than the
  default depth. The newcomer files in the probe folder cover most of
  them and could be added.
  Issue #114.
  Fixed in `5968315` (#114): `tests/edge-cases` has one sub-folder per case and
  a launch configuration. The samples were written afresh, as the probe
  files no longer exist.

- **#64 — `createTaskForCommand()` mutates its argument.** [internal] (fixed)
  `src/core/data-model.ts` lines 634 and 638: `taskCommandArguments`
  is the caller's array, to which `--config` is appended. The callers
  pass fresh literals, so there is no effect today. Suggested change:
  copy the array.
  Issue #115.
  Fixed in `edfc3a2` (#115): the arguments are copied in `#createPackageTask()`,
  where `--config` is now appended.

- **#65 — Multi-root workspaces show empty folder nodes.** [internal] (fixed)
  `src/core/explorer.ts` lines 694 to 708: every workspace folder is
  listed, expanded, even when it contains no package. Suggested
  change: list only the folders with packages.
  Issue #116.
  Fixed in `2e8b21a` (#116): only the folders with packages or problems are
  listed, so that the error of a folder without a listed package stays
  visible.

- **#66 — The README example has a duplicated `test` name.**
  [internal] (fixed) Covered by `consistency-check`. Probe P6, newcomer
  `task1`: the README example (lines 115 to 200) defines an npm script
  `test` that fails by design and an xpm action `test`; both appear in
  the tree (#33).
  Issue #117.
  Fixed in `b6c28b7` (#117): the `scripts` section is removed from the example.

- **#67 — `.vscodeignore` lists files that do not exist.** [internal] (fixed)
  `.vscodeignore` lists `.yarnrc`, `vsc-extension-quickstart.md`,
  `out/**`, and `**/.eslintrc.json`, which are not in the
  repository. Harmless; covered by
  `consistency-check`.
  Fixed in `9a4ea37`: the four entries and `out/test/**` are removed.

- **#68 — The `xpack` property is replaced in the model when it is
  not an object.** [internal] (fixed) `src/core/data-model.ts` lines 241 to
  245 set `jsonPackage.xpack = {}`; with #8, the next edit of that
  package writes `"xpack": {}` over the original value. Suggested
  change: do not mutate the parsed JSON; skip the xpm part instead.
  Issue #75.
  Fixed in `2cb9bd6` (#75): such a value is ignored with a warning, and
  the parsed content is not changed.

## 10. Reviewed and found sound

- The tooling: type checking, linting (`strictTypeChecked` and
  `stylisticTypeChecked`), and formatting pass without exceptions;
  every lint suppression is local and commented by context.
- The evaluation by `@xpack/xpm-lib` does not modify the parsed
  `package.json` (probe P2, all cases), so the edits of #8 do not
  write computed values back.
- The cancellation of superseded refreshes
  (`src/core/manager.ts` lines 124 to 146) and the time-based yielding
  of `DataModel.#yieldIfBusy()`, with the reasoned exception at
  activation.
- `c_cpp_properties.json` is not rewritten when its content is
  unchanged; a file that cannot be read or parsed is left untouched;
  hand-added properties of the managed entries are preserved;
  `comment-json` accepts a byte order mark (probe P4, case E).
- The indentation of `package.json` and `c_cpp_properties.json` is
  preserved (probe P3 for the detection), and the line endings of
  `package.json` are preserved.
- The Output channel logger, created first and disposed by VS Code
  after `deactivate()`, so that the final lines are not lost; the same
  logger is shared with `@xpack/xpm-lib`.
- All file-system access is asynchronous (`node:fs/promises`); all
  imports of Node.js built-ins use the `node:` prefix; file-system
  paths are built with `path.join()`.
- No file is written outside the workspace folders.
- `XpackTaskDefinition` matches `contributes.taskDefinitions`, and
  every `contextValue` used in the menus is set by a tree item.
- The esbuild configuration (ESM, `vscode` external, the `require`
  banner) and `.vscodeignore`, which keeps `src/`, the maps, and the
  dependencies out of the package.
- The disabled hover provider and cpptools configuration provider
  contain no defect that would surface when enabled, other than the
  unimplemented methods they document as such.
