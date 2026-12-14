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

The project creation commands ask for a folder without a
`package.json`, create the project there with `xpm init`, showing its
output in a terminal, and then offer to open the folder.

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
to show. Click a script, an action, or a build configuration to see its
definition in `package.json`, and use the button on the line of a script
or action to run it. The context menu also copies the equivalent command
line, for use in a terminal.

Packages with dependencies also have entries to install them.

### Tasks

The scripts and actions are also VS Code tasks, available with
**Terminal** → **Run Task...** → **xPack**. The messages of the
compilers run by xpm actions are shown in the **Problems** panel.

### Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `xpack.maxSearchDepthLevel` | `3` | How many levels of folders are searched for `package.json` files. |
| `xpack.exclude` | `[]` | Glob patterns of folders whose `package.json` is ignored. |
| `xpack.intelliSense.updateCppProperties` | `true` | Write `.vscode/c_cpp_properties.json` for the C/C++ extension. |
| `xpack.autoUpdateNpmExclude` | `true` | Add `**/xpacks/**` to the workspace `npm.exclude` setting. |
| `xpack.loggingLevel` | `info` | The level of the messages in the Output channel. |

### Troubleshooting

The messages of the extension are in the
**xPack C/C++ Managed Build Tools** channel of the **Output** view,
also available with the **xPack: Show the Log of the xPack Extension**
command. Set `xpack.loggingLevel` to `debug` or `trace` for details.

Errors in `package.json` are shown in the view and in the **Problems**
panel.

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

## Disclaimer

The xPack project does not introduce a new package format, but
inherits the simplicity of **npm**; it adds a few additional definitions
to `package.json`, but otherwise uses exactly the same project
format as **npm**. **xPacks are actually npm packages**, and can be
stored in standard Git repositories, or even published on
[npmjs.com](https://www.npmjs.com/search?q=xpack)
or compatible servers.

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
  "name": "hello-world",
  "version": "0.1.0",
  "description": "A Hello World project",
  "main": "",
  "keywords": [
    "xpack"
  ],
  "license": "MIT",
  "config": {},
  "dependencies": {},
  "devDependencies": {},
  "xpack": {
    "minimumXpmRequired": "0.20.8",
    "properties": {
      "buildFolderRelativePath": "build{{ path.sep }}{{ configuration.name | downcase }}",
      "toolchainFileName": "toolchain-gcc.cmake",
      "commandPrepare": "cmake -S . -B {{ properties.buildFolderRelativePath }} -G Ninja -D CMAKE_BUILD_TYPE={{ properties.buildType }} -D CMAKE_EXPORT_COMPILE_COMMANDS=ON",
      "commandPrepareWithToolchain": "{{ properties.commandPrepare }} -D CMAKE_TOOLCHAIN_FILE={{ properties.toolchainFileName }}",
      "commandReconfigure": "{{ properties.commandPrepare }}",
      "commandBuild": "cmake --build {{ properties.buildFolderRelativePath }}",
      "commandClean": "cmake --build {{ properties.buildFolderRelativePath }} --target clean",
      "commandExecuteHello": "{{ properties.buildFolderRelativePath }}{{ path.sep }}hello-world"
    },
    "devDependencies": {
      "@xpack-dev-tools/cmake": "3.19.2-2.1",
      "@xpack-dev-tools/gcc": "8.5.0-1.1",
      "@xpack-dev-tools/ninja-build": "1.10.2-2.1"
    },
    "actions": {
      "prepare-all": [
        "xpm run prepare --config Debug",
        "xpm run prepare --config Release"
      ],
      "build-all": [
        "xpm run build --config Debug",
        "xpm run build --config Release"
      ],
      "clean-all": [
        "xpm run clean --config Debug",
        "xpm run clean --config Release"
      ],
      "execute-all": [
        "xpm run execute --config Debug",
        "xpm run execute --config Release"
      ],
      "test": [
        "xpm run build-all",
        "xpm run execute-all"
      ]
    },
    "buildConfigurations": {
      "Debug": {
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
          "execute": "{{ properties.commandExecuteHello }}"
        }
      },
      "Release": {
        "properties": {
          "buildType": "Release"
        },
        "actions": {
          "prepare": "{{ properties.commandPrepareWithToolchain }}",
          "build": [
            "{{ properties.commandReconfigure }}",
            "{{ properties.commandBuild }}"
          ],
          "clean": "{{ properties.commandClean }}",
          "execute": "{{ properties.commandExecuteHello }}"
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
xpm run test
```

Note: this example does not require the presence of a compiler
on the system, as it includes a dependency on xPack GCC and a CMake
toolchain description file using it, to prevent CMake from selecting
any other unwanted compiler that may be present.

That file, `toolchain-gcc.cmake`, is located next to `package.json`; a
minimal version is:

```cmake
set(CMAKE_C_COMPILER "gcc")
set(CMAKE_CXX_COMPILER "g++")

# On Windows, the xpm shims of the compilers are .cmd files.
if("${CMAKE_HOST_SYSTEM_NAME}" STREQUAL "Windows")
  set(CMAKE_C_COMPILER "${CMAKE_C_COMPILER}.cmd")
  set(CMAKE_CXX_COMPILER "${CMAKE_CXX_COMPILER}.cmd")
endif()
```

## VS Code Configurations

The VS Code C/C++ extension manages multiple configurations
in the `.vscode/c_cpp_properties.json` file, and the xPack
extension automatically maps the `package.json` build configurations
to VS Code configurations.

The file is written only when the C/C++ extension is installed and
enabled. To manage the file by hand, or to use another language server,
turn off the `xpack.intelliSense.updateCppProperties` setting.

Configurations added by hand to this file are preserved; the extension
removes only those that it created, when their build configurations no
longer exist.

IntelliSense correctly renders the content for the _active_
configuration, shown in the status bar.

![Active Configuration](assets/docs-images/switch-configs.png)

## IntelliSense in Folders with Multiple Packages

The xPack extension writes one `.vscode/c_cpp_properties.json` file in
each workspace folder that has build configurations, also when the
packages are in sub-folders. The file lists the configurations of all
the packages in the folder; the names of those from sub-folders are
prefixed with the sub-folder path.

Select the configuration to be used by IntelliSense in the status bar.

## The Active Build Configuration

For quick builds, the status bar shows the active build configuration,
followed by the `Build`, `Clean`, and `Test` buttons, which run its
`build`, `clean`, and `test` actions; a button is shown only if the
configuration has the corresponding action. Click the name of the
configuration to select another one, or use the check mark button of a
configuration in the xPack tree view; the choice is remembered for the
workspace. The xPack tree view shows the active configuration, with its
actions, in an entry at the top, and marks it in the list. The same
operations are available as the `xPack: Select Active Build
Configuration`, `xPack: Build Active Configuration`, `xPack: Clean
Active Configuration`, and `xPack: Test Active Configuration` commands,
to which keyboard shortcuts can be assigned.

Only the configurations with a `build` action are listed; if there are
none, nothing is shown.

This selection is independent of the one made for IntelliSense.

## IntelliSense Available Only After the First Build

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

## Ignore the Kits Selection Prompt

Although not required by the xPack extension, the CMake extension still
prompts for a _kit_:

![CMake kits](assets/docs-images/cmake-kits-unspecified.png)

Select _Unspecified_, as kits are not used by the xPack extension.

This issue is currently under consideration by the CMake Tools project
and is expected to be resolved in a future release.

## Known Issues

- Workspaces in Restricted Mode and virtual workspaces are not
  supported.

## Project Templates

Creating new projects is automated using project templates.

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

### Create a Hello World QEMU Semihosted Project

In addition to native projects running on the host system, it is possible
to create Arm Cortex-M, Arm Cortex-A (32/64-bit), and RISC-V (32/64-bit)
bare-metal projects running on QEMU.

When this command is invoked, VS Code instantiates the separate
project template available from:

- <https://github.com/micro-os-plus/hello-world-qemu-template-xpack>

## Release Notes

The latest release is **v2.0.0**, which,
according to [semantic versioning](https://semver.org) rules,
means it is in the _production_ phase.

The xPack extension is functional, but further improvements are to be
expected in future releases.

More details about each release can be found on the
[releases](https://xpack.github.io/web-archive-jekyll/vscode/releases/) pages.

## Licence

The original content is released under the
[MIT Licence](https://opensource.org/licenses/MIT), with all rights
reserved to [Liviu Ionescu](https://github.com/ilg-ul/).
