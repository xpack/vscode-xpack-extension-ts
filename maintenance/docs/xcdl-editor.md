# xCDL configuration editor

Status: exploratory; no code written. The design of xCDL itself must be
clarified first (see [Part 2](#part-2-xcdl-design-analysis)); the open
questions are listed in [Resuming](#resuming).

Discussion held on 2026-12-15, on the `development` branch after
v2.1.0 was prepared (commit `e7f38b5`).

## Part 1: the editor

### The request

In Eclipse, a file can be viewed in several modes, for example an XML
configuration file both as source and as a graphical tree of objects.
The goal is the same for the xCDL configuration files in VS Code: the
original JSONC source and a tree, both in the main editor area.

### Decisions taken so far

- The tree is **editable** (probably).
- The files are recognised by the name pattern `*xcdl*.json*`; see the
  problems with this pattern below.
- The feature belongs in **this extension**, since the xCDL files define
  build instructions (as CMake and Meson do) and project configurations
  (as Kconfig does for Linux); [README.md](../../README.md) already
  announces that the future managed build features will be based on
  xCDL.
- The tree shows the **xCDL model**, not the raw JSON structure.

### How VS Code supports it

VS Code has no Eclipse-style multi-page editor (Source/Design tabs at the
bottom of one editor). Each view is a separate editor, and the same file
can be opened in two editor groups, side by side.

The recommended mechanism is a **custom text editor**:

1. Declare it in `package.json`:

   ```jsonc
   "contributes": {
     "customEditors": [{
       "viewType": "xpack.xcdlTree",
       "displayName": "XCDL Configuration Tree",
       "selector": [{ "filenamePattern": "*xcdl*.{json,jsonc}" }],
       "priority": "option"
     }]
   }
   ```

   With `"option"`, the file opens as JSONC by default, and the tree is
   offered by **View: Reopen Editor With…**; with `"default"`, the tree
   opens first.

2. Implement `vscode.CustomTextEditorProvider`;
   `resolveCustomTextEditor(document, webviewPanel, token)` fills a
   webview with the tree. The provider works on the same `TextDocument`
   as the text editor, so saving, the dirty state, undo/redo, hot exit,
   and Git remain handled by VS Code, and both views always show the same
   content. The provider subscribes to `workspace.onDidChangeTextDocument`
   to refresh the webview (`postMessage`); edits made in the tree come
   back as messages and are applied as a `WorkspaceEdit`.

3. Preserve the comments: edit the document with `jsonc-parser`
   (`parseTree` for offsets, `modify` for minimal text edits), never by
   re-serialising it with `JSON.stringify`. `jsonc-parser` is already a
   dependency, used in [src/functions/utils.ts](../../src/functions/utils.ts).

4. Show both side by side: an `editor/title` button or a command running

   ```ts
   await vscode.commands.executeCommand(
     'vscode.openWith', uri, 'xpack.xcdlTree', vscode.ViewColumn.Beside)
   ```

   Selection sync: when a node is clicked, find the text editor of the
   same document in `window.visibleTextEditors` and call `revealRange()`
   and set `selection`; the reverse uses
   `onDidChangeTextEditorSelection`.

5. Render the tree in the webview. There is no native tree widget in the
   editor area; `@vscode-elements/elements` provides a themed
   `vscode-tree` component (the Microsoft Webview UI Toolkit is
   deprecated), or plain HTML with the `--vscode-*` CSS variables.

The webview script needs its own esbuild bundle (browser platform) and a
content security policy. The feature class would be, for example,
`src/core/xcdl-editor.ts`, created through `register(manager)` as the
other features.

Cheaper alternatives, considered and found insufficient for an editable
model tree in the main area:

- a `DocumentSymbolProvider`, which gives a tree in the Outline view and
  in the breadcrumbs, with selection sync for free, but read-only and in
  the side bar;
- a native `TreeView` in the side bar, following the active editor (as
  the existing `xPackActions` view);
- `contributes.jsonValidation` with a JSON Schema, for completion and
  validation in the source view; worth doing in any case, once the
  schema exists.

### Problems with the file name pattern

- `*xcdl*.json*` also matches `xcdl.json.bak`, `xcdl.json.orig`, and
  `xcdl.jsonschema`; `*xcdl*.{json,jsonc}` is safer.
- A `.json` file opens in the `json` language, which reports comments as
  errors; a language association to `jsonc` is needed
  (`contributes.languages[].filenamePatterns`).
- The included fragments in the `xcdl/` folders (`warnings.jsonc`,
  `platform-library.jsonc`, …) do not have `xcdl` in their names, and
  `xcdl/toolchains/*.jsonc` is a different format in the same folder; a
  selector cannot tell them apart by content. A naming convention is
  needed (decision D10 below).
- Several files are generated ("DO NOT EDIT!") and read-only on disk; the
  editor must not offer to edit them.

### What the xCDL model implies for the editor

Reading the files in `micro-os-plus-iii-suite.git` showed that:

- The model belongs to a **project and a configuration**, not to a file.
  `xcdl-project.jsonc` defines a `cdlProject` with project-wide
  `includeCDLs`; each of its `cdlConfigurations` adds `includeCDLs`,
  `inherits`, `buildType`, and `cdlSettings`. Components from several
  files merge into one hierarchy. A package file opened alone can show
  only its own objects.
- Some included files exist only after `xpm install`
  (`{{ buildFolderPath }}/xpacks/...`); the tree must show them as
  unresolved.
- Values need evaluation: Liquid templates in strings, expressions in
  `activeIf`, interfaces, `requires`, `legalValues`.
- There are two different editors:
  - a **configurator** (as Kconfig's `menuconfig`): it changes option
    values, written to `cdlSettings` of a configuration in the project
    file, not to the file that defines the option;
  - a **definitions editor**: it changes components, options, sources,
    and defines in the package files.

The xCDL semantics should not be implemented in the extension, which
would then become the de facto specification; they belong in a library
(`@xpack/xcdl-lib`, or inside `xcdl-cli-ts`), shared with the future
`xcdl` CLI, as `@xpack/xpm-lib` is for xpm. The extension then provides
the views.

### Proposed order of work

1. Decide the open xCDL design points (Part 2, section 5).
2. Write and publish the JSON Schema; validate all existing files.
3. Write the library.
4. In this extension: `jsonValidation` and the language association;
   then a read-only tree for `xcdl-project.jsonc`, with a configuration
   selector, beside the source; then editing.

## Part 2: xCDL design analysis

A comparison of the xCDL design, as documented and as used, with eCos CDL
and Linux Kconfig, and the decisions to take before writing the JSON
schema.

### 1. Sources

xCDL:

- the website sources, `xcdl-cli-ts.git/website/docs` (branch `website`),
  published at <https://xpack.github.io/xcdl/>; most pages are marked
  _Work in progress_, and several large sections are adapted from
  _The eCos Component Writer's Guide_ (2001);
- `xcdl-cli-ts.git/WORK-NOTES.md` and `design-notes.git/xcdl/`;
- the published schema `https://xpack.github.io/xcdl/schemas/xcdl-2.0.0.json`,
  a 441-byte placeholder;
- the real metadata: 41 files in `micro-os-plus-iii-suite.git` and 47
  files in `micro-os-plus-iv-suite.git` (`xcdl-package.jsonc`,
  `xcdl-project.jsonc`, `xcdl-test.jsonc`, `xcdl-artefacts.jsonc`, and the
  files in the `xcdl/` folders), and the `xcdl-export.mjs` scripts that
  consume them;
- the `xcdl` CLI sources: a 76-line stub (`src/lib/xcdl/export.ts`); no
  semantics are implemented.

eCos CDL: _The eCos Component Writer's Guide_ (Veer, Dallaway, 2001),
<https://ecos.sourceware.org/docs-latest/cdl-guide/>.

Kconfig: _Kconfig Language_, `Documentation/kbuild/kconfig-language.rst`
in the Linux kernel sources,
<https://docs.kernel.org/kbuild/kconfig-language.html>, and the
_Kconfig macro language_ (`kconfig-macro-language.rst`).

### 2. Summary

1. The xCDL configuration model (packages, components, options,
   interfaces, active/enabled, `requires`, inference engine) is the eCos
   model, almost unchanged, re-expressed in JSON. The parts that are new
   compared to eCos are the build model (public/private include folders,
   defines and compiler options, artefacts, tests) and the project and
   configuration objects.
2. There is no specification yet: the website is the eCos guide with
   names replaced, it contradicts itself in several places, and the real
   files diverge from it in vocabulary, value types, and expression
   syntax. Only the properties read by `xcdl-export.mjs` have a de facto
   meaning.
3. The most consequential open decision is the **expression language**.
   The documentation says that expressions are JavaScript, evaluated by
   the JavaScript run-time; the real files contain expressions that are not
   valid JavaScript (`"!debug-brk"`), use undeclared environment variables
   (`os.platform`, `buildType`), and embed a second language (Liquid)
   inside string values. Arbitrary JavaScript also cannot be analysed by an
   inference engine and is unsafe to evaluate from third-party package
   metadata, notably inside VS Code.
4. The second is the **value model**. xCDL gives every object two parts
   (enabled flag and data) and lets both be user-modifiable for every
   type; this is the eCos `booldata` flavour applied to everything. The
   real files already show the resulting confusion (`"defaultValue":
   false` on objects without a value type, where `"defaultEnabled": false`
   was meant).
5. The third is **naming and hierarchy**. There are four placement
   mechanisms (nesting, dotted identifiers, `includeCDLs`, `parent`) plus
   an undocumented `alias`, and references are resolved by a five-step
   relative search. The rules do not produce the hierarchy the files
   expect (section 4.3, defect 3).
6. Writing the schema now would freeze accidents. The schema should
   follow a short list of decisions (section 6), and it should be strict
   (`additionalProperties: false`), since misspelt properties are
   currently ignored without any warning.

### 3. xCDL as documented and as used

#### 3.1 Divergences between the documentation and the files

| Topic | Documentation | Real files |
| --- | --- | --- |
| Macro name | `customDefine` | `defaultDefine` (90, mostly commented out), `customDefine` (10) |
| Header file | `headerFile` (object), `childrenGeneratedFile` | `generatedFile: { type: "c-header", filePath }` (15), `headerFile` (project) |
| Value types | `valueType`: `none`, `bool`, `int`, `float`, `string` | `valueType`: `integer`, `boolean`, `string`; also `type` instead of `valueType` (`"type": "integer"`, four options in `core/semihosting`) |
| Interfaces | `implements` | `implements` (9) and `implementedInterfaces` (11), with no documented difference |
| Documentation link | `documentationUrls` | `docsUrl` |
| Enabled default | `defaultEnabled` (also `defaultEnable` in the language page) | `defaultEnabled` (14), `defaultEnable` (1), `default` (2) |
| Expression lists | arrays of strings | arrays (`activeIf`) and plain strings (`requires`) |
| `legalValues` | string or array of strings | number `1` (12), string `"1"`, arrays |
| Parent | `parent` (deprecated on its own page, but used in examples) | not used; dotted identifiers instead |
| Undocumented | | `alias`, `root`, `implementedInterfaces`, `optionalDependencies`, `environment`, `command`, `fileName`, `folderName`, `properties`, `$comments`, `$TODO` |
| Package object | `cdlPackage` (deprecated) | not used; packages are top-level `cdlComponents` |
| Version key | `minimumXcdlRequired` | also `minimumXpmakeRequired` (an earlier name) |

The language page itself is not consistent: it shows paths separated by
both `.` and `/` (`isEnabled('kernel/synch')`), states that "there is no
explicit `parent` property" and then documents it, and shows
`"defaultValue": "true"` (a string) next to `"defaultValue": false`.

#### 3.2 Defects found in the current files

These are silent today, because no tool reads the properties involved.

1. `tests/xcdl/common-options.jsonc` (µTest++, III suite; generated from
   `helpers/tests/templates/common/tests/_micro-os-plus/xcdl/common-options-liquid.jsonc`)
   includes `"xcdl-warnings.jsonc"`, but the file is `warnings.jsonc`.
2. `core/utils-lists/tests/platforms/native/xcdl-artefacts.jsonc` and
   `debug/diag-trace/tests/platforms/native/xcdl-artefacts.jsonc` (IV
   suite) use `"default": false` and
   `"publicCompilerOptions": { "optimisation": "..." }` (singular, and a
   string instead of an array); both are ignored, so code coverage is
   never enabled through this option.
3. The µTest++ project in the III suite includes
   `platforms/native/xcdl-artefacts.jsonc` and other
   `platforms/*/xcdl-artefacts.jsonc` files that do not exist.
4. `platform-library.jsonc` defines a top-level component `native`, but
   the artefacts depend on `micro-os-plus.platforms.native`; under the
   documented placement rules the component is placed at the root, not
   under `micro-os-plus.platforms`.
5. `activeIf: ["!debug-brk"]` (semihosting, IV suite) is evaluated by
   JavaScript as `!debug - brk`, a reference to two undefined variables.
6. `"defaultValue": false` on an object without `valueType`
   (`micro-os-plus.debug` and others): for the `none` type the data part
   is not used, so the value has no effect.
7. `"command": "bash \"${CMAKE_CURRENT_SOURCE_DIR}/..."` in a test
   definition: a CMake variable in metadata that is meant to be
   generator-neutral (Meson and ninja are also targets).
8. `rtos/xcdl-package.jsonc` (III suite) uses `sourceFiles2` to disable a
   list of files; this works only because unknown properties are ignored.

### 4. Comparison

#### 4.1 Overview

| Aspect | eCos CDL | Linux Kconfig | xCDL (documented / used) |
| --- | --- | --- | --- |
| Syntax | Tcl commands | Own line-based language | JSON with comments |
| Objects | package, component, option, interface | config, menuconfig, choice, menu, comment, if | project, configuration, component, option, interface, artefact, test |
| Identifiers | global, unique, the macro name itself (`CYGNUM_KERNEL_SCHED_PRIORITIES`) | global symbols, `CONFIG_` prefix added | hierarchical paths; macro name in a separate property |
| Hierarchy from | nesting, `script`, `parent` | `menu`, `source`, and automatic nesting under `depends on` | nesting, `includeCDLs`, dotted identifiers, `parent`, `alias` |
| Values | `flavor`: `none`, `bool`, `data`, `booldata` | one value per symbol: `bool`, `tristate`, `int`, `hex`, `string` | every object has an enabled flag and a data part; `valueType` selects the data type |
| User-visible | always, unless `calculated` | only if it has a `prompt` | `configurable`, `computed` |
| Visibility condition | `active_if` | `depends on`, `visible if` | `activeIf` |
| Constraints | `requires`, `legal_values`; inference engine | `depends on` (forward), `select` (forced reverse), `imply` (weak reverse), `range`; no solver | `requires`, `legalValues`, `dependencies`; inference engine planned |
| Mutual exclusion | interface with `requires { CYGINT_X == 1 }` | `choice` | interface with `legalValues: 1` |
| Expressions | small CDL expression language (`is_enabled`, `is_loaded`, `get_data`, `version_cmp`) | small expression language (`&&`, `\|\|`, `!`, comparisons) | JavaScript (documented); bare identifiers, environment variables, and Liquid (used) |
| Environment | none (host independent) | macro language: `$(shell,...)`, `$(cc-option,...)` | Liquid variables in string values (`compiler.dialect`, `buildType`, `os.platform`) |
| Build consequences | in CDL: `compile`, `make`, `library`, `include_dir`, `define_header` | none; in Kbuild makefiles (`obj-$(CONFIG_X) += x.o`) | in xCDL: source files, include folders, public/private defines and compiler options, artefacts, tests |
| Headers generated | one per package (`pkgconf/*.h`) | one (`autoconf.h`) | per component or project (`generatedFile`, `headerFile`) |
| Package loading | `ecos.db`, targets, templates; explicit | everything sourced is loaded | explicit `includeCDLs` per project and configuration; packages installed by xpm |
| Saved configuration | `.ecc` savefile: full, records user and inferred values separately | `.config` (full) and `defconfig` (minimal) | `cdlSettings` in the project file: sparse, with `inherits` |
| Tools | `ecosconfig` (CLI), `configtool` (GUI) | `menuconfig`, `nconfig`, `xconfig`, `oldconfig`, `olddefconfig` | none yet |

#### 4.2 Expressions

eCos and Kconfig both use small, purpose-built expression languages. This
is not an accident: the configuration tools must know which objects an
expression depends on (to re-evaluate it, to show the dependencies to the
user, and, in eCos, to let the inference engine find assignments that
satisfy a failed goal). A tool can analyse such expressions; it cannot
analyse arbitrary code.

xCDL documents expressions as JavaScript "evaluated by the JavaScript
run-time". This has three problems:

- **Analysis.** The inference engine described in the concepts page
  needs the structure of each goal expression. With `eval()`, the engine
  can only observe the result, not the dependencies, other than by
  instrumenting the calls to `isEnabled()` and `valueOf()`.
- **Security.** Package metadata comes from third parties, through xpm.
  Evaluating it as JavaScript executes it with the privileges of the
  tool; inside VS Code that means the privileges of the extension host,
  for any repository the user opens. eCos and Kconfig expressions cannot
  do anything but compute a value.
- **Syntax.** Identifiers with dashes (`debug-brk`) are not valid
  JavaScript names, so the real files already rely on a different
  language.

The real files also use **two** languages: JavaScript-like expressions in
`activeIf`, and Liquid in strings, to make individual list entries
conditional (`"{% if compiler.dialect == 'clang' %}-Wno-documentation{% endif %}"`).
Conditional list entries are also expressed, in the same file, with child
options and `activeIf` (`win32`, `darwin`, `linux` under
`micro-os-plus.platforms.native`). Two mechanisms for one purpose will
diverge.

Kconfig solved the environment problem by evaluating the environment once,
before the configuration (`$(cc-option,...)` expands while parsing), so the
symbols themselves remain pure. eCos kept the environment out entirely.

#### 4.3 Names and hierarchy

In eCos and Kconfig, names are global and flat; the hierarchy is only a
presentation and activation structure. A reference never depends on where
it is written.

xCDL combines hierarchical names with relative resolution ("the current
node, the children, the siblings, the parents recursively, the top
nodes"). Consequently:

- the meaning of a reference depends on the location of the expression;
- loading an additional package can change the object a reference
  resolves to, without any change to the referring file;
- an editor cannot rename an object safely.

Placement is defined by four mechanisms, of which only two are used in
practice (nesting and dotted identifiers); `alias` is used without a
definition, and overlaps with `implements` (an architecture component is
aliased to the identifier of the interface it implements). The rules
documented for top-level objects of included files place them at the root,
which contradicts how the files are written (defect 4).

The settings in `cdlSettings` already use absolute dotted paths, which
suggests the intended direction.

#### 4.4 Values

eCos uses four flavours:

- `none`: no value, only the place in the hierarchy (and the enabled state for components);
- `bool`: a checkbox;
- `data`: a value, always enabled, no checkbox;
- `booldata`: a checkbox and a value.

The most common eCos case for numbers is `data`. Kconfig goes further:
one value per symbol, with the type deciding what the value is, and `n`
playing the part of "disabled".

xCDL defines `none` as the default type, with every type user-enable-able
(the table in the language page gives "User-modifiable" for `isEnabled()`
of all types), and `defaultEnabled` defaulting to `true`. So an integer
option such as `printf-buffer-array-size` is a `booldata` object with a
checkbox that the user can clear, after which the value is `0`. This is
rarely what a component author wants, and the files show that the
distinction between "enabled" and "value" is already blurred (defect 6).

#### 4.5 Constraints and conflict resolution

- eCos: `requires` creates conflicts; the inference engine proposes or
  applies changes; the savefile records which values were set by the
  user and which by the engine, so a later change can undo inferred
  values.
- Kconfig: no solver. `depends on` restricts, `select` forces a symbol on
  regardless of its own dependencies (a known source of invalid
  configurations, reported as "unmet direct dependencies"), `imply`
  proposes a default. `choice` handles mutual exclusion directly.
- xCDL: `requires` and an inference engine (as eCos), plus
  `dependencies`, which mixes two meanings: a configuration constraint
  (the dependency must be enabled) and a build relation (public include
  folders, defines, and link order flow from the dependency), like CMake
  `target_link_libraries()`.

An inference engine is the most complex part of eCos and the one least
needed for a first version. A Kconfig-like approach (visibility plus a
small number of forced relations, with conflicts reported but not
resolved) would be enough for the current µOS++ files, and does not
prevent adding an engine later, provided the expressions remain
analysable (section 4.2).

#### 4.6 Build model

Here xCDL goes beyond both: Kconfig has no build model, and eCos has a
build model without public/private separation, without artefacts other
than libraries, and without tests. The xCDL build properties
(`publicIncludeFolders`, `privateDefines`, `publicCompilerOptions` by
category, `cdlArtefacts`, `cdlTests`) correspond closely to CMake target
properties and Meson dependencies, which is what the exporters generate.
This part has the clearest semantics, because the exporters implement
it, and it is the part most worth preserving.

Two points need decisions: whether a test `command` may contain
generator-specific syntax (defect 7), and how the per-artefact option
sets are computed (the open question in `WORK-NOTES.md`: "are
dependencies needed earlier, when collecting options?").

#### 4.7 Configurations

xCDL configurations are closest to Zephyr's use of Kconfig (a board
`defconfig` plus project `prj.conf` fragments) and to Kconfig's
`defconfig`: sparse settings on top of the defaults, with `inherits`.
This is better than the eCos savefile, which stores everything. Two
things are missing:

- the merge rules of `inherits` (are `includeCDLs` arrays concatenated or
  replaced? is a setting removable in a derived configuration?);
- the distinction between user values and inferred values, if an
  inference engine is added.

### 5. Decisions needed before the schema

Each decision lists the options and a recommendation.

**D1. Expression language.**
Options: (a) JavaScript with `eval()`; (b) a restricted, parsed
expression grammar, close to JavaScript (literals, `!`, `&&`, `||`,
comparisons, arithmetic, and a fixed set of functions:
`isEnabled()`, `isActive()`, `isLoaded()`, `valueOf()`,
`implementationsOf()`, version comparisons), with object references only
through the functions; (c) Liquid everywhere.
Recommendation: (b). It is analysable, safe in VS Code, and keeps the
syntax the documentation already uses.

**D2. Environment.**
Decide the evaluation context (`buildType`, `os.platform`,
`compiler.dialect`, `compiler.id`, `compiler.version`, `buildFolderPath`,
`properties`) and when it is evaluated.
Recommendation: evaluate the environment once per configuration, before
the configuration model is built (as Kconfig's macros), expose it to
expressions as read-only values, and restrict Liquid to path and string
substitution in build properties, not conditional list entries; use
`activeIf` options for conditional entries.

**D3. Names and references.**
Recommendation: identifiers are dotted absolute paths; references in
expressions, `dependencies`, `implements`, and `cdlSettings` are absolute;
a relative form, if needed, is explicit (for example a leading `.`). Drop
the five-step search.

**D4. Placement.**
Recommendation: two mechanisms only: nesting, and a dotted identifier at
the top of a file meaning "place at this absolute path". Define
`includeCDLs` as pure file inclusion (top-level objects of the included
file are placed according to their own identifiers). Remove `parent`.
Define `alias` or remove it.

**D5. Value model.**
Options: (a) keep the two-part model; (b) adopt the eCos flavours
explicitly; (c) adopt the Kconfig model (one value; booleans are the
enable state).
Recommendation: (b) or (c); in either case, a value-typed option has no
enable checkbox unless the author asks for one. Fix the type names
(`boolean`, `integer`, `float`, `string`, as in JSON Schema, or the
documented `bool`/`int`; one set).

**D6. Constraints.**
Recommendation: for the first version, `activeIf`, `requires` (reported as
conflicts), `legalValues`, and interfaces; postpone the inference engine.
Separate the configuration meaning of `dependencies` from its build
meaning, or state explicitly that a build dependency implies a `requires`.

**D7. Mutual exclusion.**
Decide whether interfaces with `legalValues: 1` are the only mechanism
(eCos), or whether a `choice`-like container is added (Kconfig). A
graphical editor presents both as radio groups; `choice` is easier to
write and to validate.

**D8. Generated headers and macros.**
Choose one name for the macro property (`customDefine` or
`defaultDefine`) and one for the header file (`headerFile` or
`generatedFile`); define what is emitted for each value type
(`valueFormat`), and for disabled and inactive objects.

**D9. Configurations.**
Define the merge rules of `inherits`, and the representation of a
setting that restores the default.

**D10. File roles and naming.**
Define the file kinds (package, project, test, artefacts, included
fragment) and a naming convention, so that tools, including the VS Code
extension, can recognise them; currently the included fragments in the
`xcdl/` folders have arbitrary names, and `xcdl/toolchains/*.jsonc` is a
different format in the same folder.

### 6. Consequences for the schema

- Use JSON Schema 2020-12, with `$defs` for each object kind
  (`component`, `option`, `interface`, `artefact`, `test`, `project`,
  `configuration`) and for the shared property groups.
- Be strict: `additionalProperties: false` (or `unevaluatedProperties:
  false` with composition), with an explicit allowance for `$comment`,
  `$comments`, and `$TODO`. Defects 2 and 8 would have been reported in
  the editor.
- One file kind per `$schema`, or a single schema with `oneOf` keyed on
  the top-level object (`cdlProject` versus `cdlComponents`).
- Expressions are typed as strings with a `pattern` only where it helps
  (ranges in `legalValues`); their syntax is checked by the library, not
  by the schema.
- Cross-file checks (references resolve, identifiers are unique,
  includes exist, interface counts) cannot be expressed in JSON Schema;
  they belong to the library and are reported as diagnostics.
- Fix the published placeholder: `[]` is not a valid JSON Schema
  (a schema must be an object or a boolean).

### 7. Proposed order of work

1. Take decisions D1 to D10, and record them in the website pages,
   removing the contradictions listed in section 3.1.
2. Write the schema, version it (`xcdl-2.0.0.json` is already referenced
   by the files), and publish it.
3. Fix the files (section 3.2) and the templates that generate them;
   validate all files of both suites against the schema.
4. Write the library (`@xpack/xcdl-lib`, or inside `xcdl-cli-ts`): loading,
   placement, expression parser and evaluator, active/enabled evaluation,
   build property collection.
5. Use the library from the exporters, the `xcdl` CLI, and the VS Code
   extension (tree view, then configuration editing).

## Resuming

### Open questions

1. Which decision should be discussed first? The suggestion is D1
   (expression language) and D5 (value model), on which most of the
   schema depends.
2. Should the defects of section 3.2 be opened as GitHub issues now (in
   the µOS++ repositories and in the templates that generate the files),
   or after the decisions, since some exist only because the vocabulary
   is undecided?
3. Which editor comes first: the configurator (`cdlSettings`) or the
   definitions editor (package files)?
4. Where should the final design live? This note is kept here because the
   discussion started from the extension; the xCDL decisions themselves
   belong in the `xcdl-cli-ts` website (or `design-notes.git/xcdl/`),
   and Part 2 can move there once it is reviewed.

### Caveats

- The eCos CDL and Kconfig descriptions in section 4 were written from
  the reference documentation as previously known; the pages were not
  re-read during the discussion. Verify a specific claim before quoting
  it in the xCDL documentation.
- The property counts in section 3.1 were obtained with `grep` over the
  `xcdl*.jsonc` files and the files in the `xcdl/` folders of both
  suites, excluding `node_modules`, `build`, `xpacks`, `templates`, and
  `toolchains`; they include commented-out lines.

### Local paths

- xCDL website sources: `~/MyProjects/xpack.github/packages/xcdl-cli-ts.git/website/docs`
  (branch `website`); notes: `WORK-NOTES.md` in the same repository.
- Design notes: `~/MyProjects/xpack.github/design-notes.git/xcdl/`.
- Earlier prototype (2017): `~/MyProjects/xpack.github/packages/_work/xcdl-js.git`.
- Real files: `~/MyProjects/micro-os-plus.github/micro-os-plus-iii-suite.git`
  and `~/MyProjects/micro-os-plus.github/micro-os-plus-iv-suite.git`;
  the expected hierarchy, as a folder tree:
  `micro-os-plus-iv-suite.git/maintenance/xcdl-tree`.
- Export scripts: `maintenance/scripts/xcdl-export.mjs` in each project,
  generated from `helpers/top/templates/common/maintenance/scripts/xcdl-export-liquid.mjs`.
