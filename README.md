[![Visual Studio Marketplace Version](https://vsmarketplacebadges.dev/version/ilg-vscode.xpack.svg)](https://marketplace.visualstudio.com/items?itemName=ilg-vscode.xpack)
[![GitHub tag (latest by date)](https://img.shields.io/github/v/tag/xpack/vscode-xpack-extension-ts)](https://github.com/xpack/vscode-xpack-extension-ts)
[![license](https://img.shields.io/github/license/xpack/vscode-xpack-extension-ts.svg)](https://github.com/xpack/vscode-xpack-extension-ts/blob/master/LICENSE)
[![Code Style: typescript-eslint](https://badgen.net/badge/code%20style/typescript-eslint/blue?icon=typescript)](https://typescript-eslint.io)

# xPack C/C++ Managed Build Tools

A Visual Studio Code extension for managing and building C/C++ projects with CMake, Meson,
and other tools, utilising the xPack tools.

This extension is intended as a replacement for the managed build system available
in [Eclipse Embedded CDT](https://projects.eclipse.org/projects/iot.embed-cdt/).
Features related to the automatic generation of build configurations, similar to
Eclipse managed builds, will be available in a future release and will be based on
[xcdl](https://xpack.github.io/xcdl/).

## Features

Manage typical **multi-configuration projects** (such as _Debug/Release_), as well as
complex, **multi-platform**, **multi-architecture**, and **multi-toolchain**
projects, with an emphasis on **modern C/C++** and **embedded** applications.

- A tree view of the npm scripts, xpm actions, and build configurations
  of all packages in the workspace.
- All scripts and actions as VS Code tasks, with the compiler messages in
  the **Problems** panel.
- Status bar buttons to build, run, clean, and test the active build
  configuration.
- IntelliSense configurations for the C/C++ extension, one for each build
  configuration.
- Commands to create new projects from templates.

## Overview

The [xPack C/C++ Managed Build Tools extension](https://xpack.github.io/vscode/)
is an open-source project hosted on
[GitHub](https://github.com/xpack/vscode-xpack-extension-ts) and
forms part of the [xPack Reproducible Build Framework](https://xpack.github.io/).

It can be installed from the Visual Studio Marketplace as
[ilg-vscode.xpack](https://marketplace.visualstudio.com/items?itemName=ilg-vscode.xpack).
The C/C++ extension, used for IntelliSense, is installed together with
it, where available, and can be disabled or uninstalled; `xpm` must be
installed separately, as described below.

## Prerequisites (Node.js/npm)

Visual Studio Code 1.125 or later and a recent version of [xpm](https://xpack.github.io/xpm/),
which is a portable [Node.js](https://nodejs.org/) command-line application,
available from [npmjs.com](https://www.npmjs.com/package/xpm/).

```sh
npm install --global xpm@latest
```

For further details, please follow the instructions on the
[installation](https://xpack.github.io/install/) page.

## Quick Start

TL;DR: **View** → **Command Palette...** →
**xPack: Quick Start a Hello World Project (C++, CMake)**
(however, it is recommended to read the
[Quick Start](https://xpack.github.io/vscode/quick-start/) page).

The simplest way to begin with the VS Code **xPack C/C++ Managed Build Tools**
extension is to create a basic _Hello World_ project.

Open the
[Quick Start](https://xpack.github.io/vscode/quick-start/)
page in your browser and follow the steps. In addition to being
a fully functional project, the result can serve as an excellent
starting point for more complex projects.

See [Project Templates](#project-templates) for the other ways to create
a project.

## Concepts (Configurations & Actions)

Compared to typical CMake/Meson projects, which in most cases use a
single build folder, an xPack Managed Build project is
by design defined as

> a collection of named **build configurations**

each using a separate build folder, and

> each with its own set of named **actions**

defined as sequences of commands (stored in JSON as
arrays of strings).

![xPack Actions](assets/docs-images/xpack-actions.png)

To avoid redundant definitions between configurations,
the actions can use generic templates, with substitutions performed by the
[LiquidJS](https://liquidjs.com) template engine, based on
user-defined string **properties**.

A typical example of a project with two build configurations,
using CMake, may look like:

```json
{
  "name": "@my-scope/sample",
  "version": "0.1.0",
  "description": "A source code Hello World application",
  "main": "",
  "scripts": {
    "test": "echo \"Error: no test specified\" && exit 1"
  },
  "repository": {
    "type": "git",
    "url": "https://github.com/ilg-ul/sample.git"
  },
  "bugs": {
    "url": "https://github.com/ilg-ul/sample/issues/"
  },
  "homepage": "https://github.com/ilg-ul/sample/",
  "keywords": [
    "xpack"
  ],
  "author": {
    "name": "Liviu Ionescu",
    "email": "ilg@livius.net",
    "url": "https://github.com/ilg-ul/"
  },
  "license": "MIT",
  "config": {},
  "engines": {
    "node": " >=18.0.0"
  },
  "dependencies": {},
  "bundledDependencies": [],
  "devDependencies": {},
  "xpack": {
    "minimumXpmRequired": "0.19.4",
    "dependencies": {},
    "devDependencies": {
      "@xpack-dev-tools/clang": "18.1.8-2.1",
      "@xpack-dev-tools/cmake": "3.28.6-1.1",
      "@xpack-dev-tools/ninja-build": "1.11.1-3.1"
    },
    "properties": {
      "buildFolderRelativePath": "{{ 'build' | path_join: configuration.name | to_filename | downcase }}",
      "toolchainFileName": "clang.cmake",
      "commandPrepare": "cmake -S . -B {{ properties.buildFolderRelativePath }} -G Ninja {% if os.platform == 'win32' %}-D CMAKE_MAKE_PROGRAM=ninja.cmd{% endif %} -D CMAKE_BUILD_TYPE={{ properties.buildType }} -D CMAKE_EXPORT_COMPILE_COMMANDS=ON",
      "commandPrepareWithToolchain": "{{ properties.commandPrepare }} -D CMAKE_TOOLCHAIN_FILE=cmake/toolchains/{{ properties.toolchainFileName }}",
      "commandReconfigure": "{{ properties.commandPrepare }}",
      "commandBuild": "cmake --build {{ properties.buildFolderRelativePath }} --verbose",
      "commandClean": "cmake --build {{ properties.buildFolderRelativePath }} --target clean",
      "commandExecuteHello": "{{ properties.buildFolderRelativePath }}{{ path.sep }}hello-world"
    },
    "actions": {
      "test-debug": [
        "xpm run prepare --config debug",
        "xpm run build --config debug",
        "xpm run execute --config debug"
      ],
      "test-release": [
        "xpm run prepare --config release",
        "xpm run build --config release",
        "xpm run execute --config release"
      ],
      "test-all": [
        "xpm run test-debug",
        "xpm run test-release"
      ]
    },
    "buildConfigurations": {
      "debug": {
        "properties": {
          "buildType": "Debug"
        },
        "actions": {
          "prepare": "{{ properties.commandPrepareWithToolchain }}",
          "build": [
            "{{ properties.commandReconfigure }}",
            "{{ properties.commandBuild }}"
          ],
          "clean": "{{ properties.commandClean }}",
          "run": "{{ properties.commandExecuteHello }}"
        }
      },
      "release": {
        "inherit": [
          "debug"
        ],
        "properties": {
          "buildType": "Release"
        }
      }
    }
  }
}
```

With a bit of `xpm` magic, the complete cycle of prepare/build/execute
can be reduced to:

```sh
cd <project>

xpm install
xpm run test-all
```

The `prepare` action passes the toolchain file to CMake; run it once for
each configuration before the first build, otherwise CMake configures the
build folder with the compiler of the system.

Note: this example does not require the presence of a compiler
on the system, as it includes a dependency on xPack clang and a CMake
toolchain description file using it, to prevent CMake from selecting
any other unwanted compiler that may be present.

## Using the Extension

### Packages

The extension searches the workspace folders for `package.json` files.
A package is listed if its `package.json` has a `name`, a `version`,
and at least one npm script or xpm action (in the `xpack` section,
either directly or in a build configuration).

The folders named `node_modules` or `xpacks`, and those with names
starting with `.`, are not searched; the depth of the search and other
exclusions are configurable (see [Settings](#settings)).

### The Explorer View

The packages are shown in the **xpm Actions & npm Scripts** view, in
the Explorer side bar; the view is present only when there is something
to show.

- Click a script, an action, or a build configuration to see its
  definition in `package.json`.
- Use the button on the line of a script or action to run it.
- Use the context menu to run it, or to copy the equivalent command line,
  for use in a terminal.
- Packages with dependencies also have entries to install them.
- The active build configuration is marked in the list. To make another
  configuration active, use its check mark button.
- With more than four build configurations, the active one is also shown,
  with its actions, in an entry at the top (see the
  `xpack.showActiveConfigurationAtTop` setting).

The buttons at the top of the view refresh it and show the log of the
extension.

### The Status Bar

The status bar shows the active build configuration, followed by buttons
to run its most common actions, for example:

```text
debug    ▷ Build    🚀 Run    🗑 Clean
```

| Item | Click to |
| --- | --- |
| The configuration name | Select another build configuration. |
| `Build` | Run the `build` action. |
| `Run` | Run the `run` action or, if there is none, the `execute` action. |
| `Clean` | Run the `clean` action. |
| `Test` | Run the `test` action. |

A button is shown only if the active configuration has the corresponding
action; many projects, for example, have no `test` action, and show only
three buttons. The output of each action appears in a terminal.

The `Run` button does not build the program first; use `Build` before it,
unless the action of the project also builds.

Only the configurations with a `build` action can be selected; if there
are none, nothing is shown. Until you select one, the first is active.
With several packages, the list is grouped by package, and the status bar
also shows the folder of the package. The choice is remembered for the
workspace.


![Active Configuration](assets/docs-images/switch-configs.png)


The selection applies to [IntelliSense](#intellisense) too.

### Tasks

The scripts and actions are also VS Code tasks, available with
**Terminal** → **Run Task...** → **xPack**. The messages of GCC and
Clang, run by xpm actions, are shown in the **Problems** panel.

To assign a keyboard shortcut, or to make an action the default build
task, add it to `.vscode/tasks.json`, for example:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "build Debug",
      "type": "xPack",
      "actionName": "build",
      "buildConfigurationName": "Debug",
      "problemMatcher": "$xpack-gcc",
      "group": { "kind": "build", "isDefault": true }
    }
  ]
}
```

A task has one of `actionName`, `scriptName` (an npm script), or
`xpmCommand` (`npm` or `xpm`, to install the dependencies). For a package
in a sub-folder, add `packageFolderRelativePath`.

### IntelliSense

When the C/C++ extension is installed and enabled, the xPack extension
writes one `.vscode/c_cpp_properties.json` file in each workspace folder
that has build configurations, with one C/C++ configuration for each
build configuration. The names of those from packages in sub-folders are
prefixed with the sub-folder path.

Configurations added by hand to this file are preserved; the extension
removes only those that it created, when their build configurations no
longer exist. To manage the file by hand, or to use another language
server, turn off the `xpack.intelliSense.updateCppProperties` setting.

Select the configuration used by IntelliSense with the selector of the
C/C++ extension, in the status bar, shown while a C or C++ file is open.

When you select an active build configuration, the xPack extension also
selects it in the C/C++ extension. In a workspace with several folders,
this happens when a file of the folder of that configuration is in the
active editor. You can still choose another configuration with the C/C++
selector, to analyse the code for a configuration other than the one
being built.

#### Available Only After the First Build

In order to correctly parse the project, for managed projects,
IntelliSense requires a file called `compile_commands.json`.
One such file is expected in each build
folder; it is created by the build system generator when the project is
prepared, such as during the first build.

The build folder of a configuration is given by the
`buildFolderRelativePath` property, relative to the folder of the
package; it may be defined in the `properties` of the package or of the
configuration, and may use substitutions, as in the example above.
Other property names are not recognised. Without it, the folder is
`build/<name>`, where `<name>` is the configuration name with each
sequence of characters other than letters, digits, and path separators
replaced by a hyphen (for example, `build/Debug-x64` for `Debug x64`).
If the build is made in another folder, IntelliSense is not configured
for that configuration.

Meson creates `compile_commands.json` by default. CMake creates it only
with the Ninja and Makefile generators, and only when asked, with
`-D CMAKE_EXPORT_COMPILE_COMMANDS=ON` on the command line, or
`set(CMAKE_EXPORT_COMPILE_COMMANDS ON)` in `CMakeLists.txt`.

### Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `xpack.maxSearchDepthLevel` | `3` | How many levels of folders are searched for `package.json` files. |
| `xpack.exclude` | `[]` | Glob patterns of folders whose `package.json` is ignored. |
| `xpack.intelliSense.updateCppProperties` | `true` | Write `.vscode/c_cpp_properties.json` for the C/C++ extension. |
| `xpack.showActiveConfigurationAtTop` | `auto` | Show the active build configuration also at the top of the tree view: `always`, `never`, or `auto`, with more than four configurations. |
| `xpack.autoUpdateNpmExclude` | `true` | Add `**/xpacks/**` to the workspace `npm.exclude` setting. |
| `xpack.loggingLevel` | `info` | The level of the messages in the Output channel. |

### Commands

The following commands are available in the **Command Palette**, prefixed
with **xPack:**.

| Command | Purpose |
| --- | --- |
| Quick Start a Hello World Project (C++, CMake) | Create a project, without questions. |
| Create a Hello World Project (C/C++, CMake/Meson) | Create a project, after a few questions. |
| Create a Hello World QEMU Semihosted Project (Arm/RISC-V, C/C++, CMake/Meson) | Create a bare-metal project. |
| Create an Empty Project | Run `xpm init` in a folder. |
| Select Active Build Configuration | Choose the configuration of the status bar buttons. |
| Build Active Configuration | Run its `build` action. |
| Run Active Configuration | Run its `run` or `execute` action. |
| Clean Active Configuration | Run its `clean` action. |
| Test Active Configuration | Run its `test` action. |
| Refresh the xpm Actions & npm Scripts Explorer | Search the packages again. |
| Show the Log of the xPack Extension | Open the Output channel. |

### Troubleshooting

The messages of the extension are in the
**xPack C/C++ Managed Build Tools** channel of the **Output** view,
also available with the **xPack: Show the Log of the xPack Extension**
command. Set `xpack.loggingLevel` to `debug` or `trace` for details.

Errors in `package.json` are shown in the view and in the **Problems**
panel.

## Project Templates

Creating new projects is automated using project templates.

The project creation commands ask for a folder without a `package.json`,
create the project there with `xpm init`, showing its output in a
terminal, and then offer to open the folder.

### Create a Hello World Project

The **Quick Start a Hello World Project** command described above creates
a C++ project built with CMake.

The full set of options is available when executing the
**xPack: Create a Hello World Project** command, which is an interactive
application requiring user input.

The result is similar, but may use different build tools or
languages (C vs C++).

When this command is invoked, VS Code instantiates the separate
project template available from:

- <https://github.com/xpack/hello-world-template-xpack/>

### Create an Empty Project

The **xPack: Create an Empty Project** command only creates the
`package.json` of a new package.

### Create a Hello World QEMU Semihosted Project

In addition to native projects running on the host system, it is possible
to create Arm Cortex-M, Arm Cortex-A (32/64-bit), and RISC-V (32/64-bit)
bare-metal projects running on QEMU.

When this command is invoked, VS Code instantiates the separate
project template available from:

- <https://github.com/micro-os-plus/hello-world-qemu-template-xpack>

## Known Issues

- Workspaces in Restricted Mode and virtual workspaces are not
  supported.

### The Kits Selection Prompt of CMake Tools

Although not required by the xPack extension, the CMake extension still
prompts for a _kit_:

![CMake kits](assets/docs-images/cmake-kits-unspecified.png)

Select _Unspecified_, as kits are not used by the xPack extension.

This issue is currently under consideration by the CMake Tools project
and is expected to be resolved in a future release.

## How it Works

The **xPack Reproducible Build Framework** is not specific to VS Code; it is a set of portable CLI tools,
agnostic to any build system,
which can invoke any third-party tools, both legacy and modern, to perform the actual build.
It favours modern tools
(such as CMake and Meson) which can
generate a `compile_commands.json` file, as this
greatly simplifies integration with indexers (such as VS Code IntelliSense),
but, with some care, can also be used with legacy tools
such as autotools and make.

Future versions of the xPack Reproducible Build Framework are planned to
include an integrated build system generator, similar to that used in
Eclipse CDT.

## xPacks and npm

The xPack project does not introduce a new package format, but
inherits the simplicity of **npm**; it adds a few additional definitions
to `package.json`, but otherwise uses exactly the same project
format as **npm**. **xPacks are actually npm packages**, and can be
stored in standard Git repositories, or even published on
[npmjs.com](https://www.npmjs.com/search?q=xpack)
or compatible servers.

## Release Notes

The latest release is **v2.1.0**, which,
according to [semantic versioning](https://semver.org) rules,
means it is in the _production_ phase.

The xPack extension is functional, but further improvements are to be
expected in future releases.

### Changes in 2.0.0

New:

- the active build configuration in the status bar and in the tree view,
  with buttons to build, run, clean, and test it;
- IntelliSense follows that selection;
- errors in `package.json` are shown in the view and in the **Problems**
  panel;
- clicking an item of the tree view opens its definition;
- the messages of the extension are in an Output channel.

Changes which may require attention:

- the commands which added, duplicated, or removed build configurations
  and actions were removed; edit `package.json` instead;
- the C/C++ extension is optional;
- `**/xpacks/**` is added to the workspace `npm.exclude` setting, no
  longer to the user settings;
- `xpack.exclude` patterns are matched as those of `npm.exclude`: add
  `/**` to a pattern to also exclude the subfolders;
- the tasks which install dependencies have new labels;
- Restricted Mode and virtual workspaces are not supported.

More details about each release can be found on the
[releases](https://xpack.github.io/web-archive-jekyll/vscode/releases/) pages.

## Licence

The original content is released under the
[MIT Licence](https://opensource.org/licenses/MIT), with all rights
reserved to [Liviu Ionescu](https://github.com/ilg-ul/).
