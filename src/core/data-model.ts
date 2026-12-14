/*
 * This file is part of the xPack project (http://xpack.github.io).
 * Copyright (c) 2021-2026 Liviu Ionescu. All rights reserved.
 *
 * Permission to use, copy, modify, and/or distribute this software
 * for any purpose is hereby granted, under the terms of the MIT license.
 *
 * If a copy of the license was not distributed with this file, it can
 * be obtained from https://opensource.org/license/mit.
 *
 * This file was inspired by vscode.git/extensions/npm/src/*.ts.
 * Copyright (c) Microsoft Corporation. All rights reserved.
 */

// ----------------------------------------------------------------------------

import assert from 'node:assert'
import * as fs from 'node:fs/promises'
import { Dirent } from 'node:fs'
import * as path from 'node:path'
import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'
import * as xpmLib from '@xpack/xpm-lib'

import { XpackTaskDefinition } from './definitions.js'

import * as utils from '../functions/utils.js'

// ----------------------------------------------------------------------------

/**
 * A build configuration that could not be evaluated.
 */
export interface InvalidConfiguration {
  /** The name of the build configuration. */
  name: string

  /** The reason why it could not be evaluated. */
  errorMessage: string

  /** The JSON path of the definition in `package.json`. */
  origin: readonly string[]
}

// ----------------------------------------------------------------------------

/**
 * A problem found in the `package.json` of a folder.
 */
export interface PackageProblem {
  /** The absolute path of the folder. */
  folderPath: string

  /** The workspace folder in which the problem was found. */
  workspaceFolder: DataNodeWorkspaceFolder

  /** An error means that something could not be processed at all. */
  severity: 'error' | 'warning'

  /** The description of the problem. */
  message: string

  /**
   * The affected build configuration, which the tree view already marks.
   */
  configurationName?: string
}

// ----------------------------------------------------------------------------

export class DataModel {
  // --------------------------------------------------------------------------
  // Members.

  workspaceFolders: DataNodeWorkspaceFolder[] = []
  packages: DataNodePackage[] = []
  xpmConfigurations: DataNodeConfiguration[] = []

  /** The problems found in the `package.json` files. */
  problems: PackageProblem[] = []

  /**
   * The longest time, in milliseconds, that the evaluation may run
   * without yielding to the event loop.
   */
  static readonly maxBlockMilliseconds = 20

  /** Whether the evaluation yields to the event loop. */
  #shouldYield: boolean

  /** The time of the last yield to the event loop. */
  #lastYieldTime: number = performance.now()

  /** The time when `createTree()` started, for the log. */
  #startTime: number = performance.now()

  /** The number of folders searched, for the log. */
  #searchedFoldersCount = 0

  log: Logger

  cancellation: vscode.CancellationTokenSource =
    new vscode.CancellationTokenSource()

  /** Whether the search found at least one xpm package. */
  hasXpmPackage = false

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create an empty data model; the tree is created by `createTree()`.
   *
   * @param params - The parameters.
   * @param params.log - The logger.
   * @param params.shouldYield - Whether the evaluation yields to the
   * event loop, so that it does not block the extension host for long;
   * see {@link DataModel.maxBlockMilliseconds}. Defaults to `true`.
   */
  constructor({
    log,
    shouldYield = true,
  }: {
    log: Logger
    shouldYield?: boolean
  }) {
    this.log = log
    this.#shouldYield = shouldYield

    log.trace(`${DataModel.name}()`)
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Yield to the event loop if the evaluation has been running for more
   * than {@link DataModel.maxBlockMilliseconds} since the last yield.
   *
   * @remarks
   * The `@xpack/xpm-lib` evaluation is asynchronous only in form; it
   * performs no real I/O, so without explicit yields the evaluation of
   * a large package would block the extension host, shared by all
   * extensions, for seconds. Yielding after every step would instead
   * let other extensions run in every gap; hence the time threshold.
   *
   * While other extensions are activating, even occasional yields delay
   * the refresh by several seconds, so the refresh at activation is
   * created with `shouldYield` set to `false`, and this method does
   * nothing.
   *
   * @returns A promise that resolves when the evaluation may continue.
   */
  async #yieldIfBusy(): Promise<void> {
    if (
      !this.#shouldYield ||
      performance.now() - this.#lastYieldTime < DataModel.maxBlockMilliseconds
    ) {
      return
    }
    await yieldToEventLoop()
    this.#lastYieldTime = performance.now()
  }

  /**
   * Format the time elapsed since `createTree()` started, for the log.
   *
   * @returns The time, preceded by a plus sign.
   */
  #sinceStart(): string {
    return `+${utils.formatElapsed(this.#startTime)}`
  }

  async createTree(): Promise<void> {
    const log = this.log
    this.#startTime = performance.now()
    if (vscode.workspace.workspaceFolders != null) {
      const filteredWorkspaces = vscode.workspace.workspaceFolders.filter(
        (workspaceFolder) => workspaceFolder.uri.scheme === 'file'
      )
      this.workspaceFolders = filteredWorkspaces.map(
        (workspaceFolder) =>
          new DataNodeWorkspaceFolder({ workspaceFolder, log: this.log })
      )

      const promises = this.workspaceFolders.map(
        async (dataNodeWorkspaceFolder) => {
          const folderConfiguration = vscode.workspace.getConfiguration(
            'xpack',
            dataNodeWorkspaceFolder.workspaceFolder.uri
          )
          const excludeArray = utils.getExcludePatterns(folderConfiguration)
          log.trace(`excludeArray [${excludeArray.join(',')}]`)
          await this.#findPackageJsonFilesRecursive({
            folderPath: dataNodeWorkspaceFolder.workspaceFolder.uri.fsPath,
            depth: folderConfiguration.get<number>('maxSearchDepthLevel', 3),
            parentWorkspaceFolder: dataNodeWorkspaceFolder,
            exclude: excludeArray,
          })
        }
      )
      if (!this.cancellation.token.isCancellationRequested) {
        await Promise.all(promises)
      }
      log.debug(
        `Search completed at ${this.#sinceStart()}, ` +
          `${this.#searchedFoldersCount.toString()} folders`
      )

      // The folders are scanned in parallel, so the packages are added
      // in the order of completion; sort them to keep the tree stable.
      const comparePackages = (a: DataNodePackage, b: DataNodePackage) =>
        utils.comparePaths(a.folderRelativePath, b.folderRelativePath)

      this.problems.sort((a, b) =>
        utils.comparePaths(a.folderPath, b.folderPath)
      )
      this.packages.sort(comparePackages)
      this.workspaceFolders.forEach((dataNodeWorkspaceFolder) => {
        dataNodeWorkspaceFolder.packages.sort(comparePackages)
      })
    }
  }

  async #findPackageJsonFilesRecursive({
    folderPath,
    depth,
    parentWorkspaceFolder,
    exclude,
  }: {
    folderPath: string
    depth: number
    parentWorkspaceFolder: DataNodeWorkspaceFolder
    exclude: string[]
  }): Promise<void> {
    assert(folderPath)
    const log = this.log

    if (this.cancellation.token.isCancellationRequested) {
      return
    }
    this.#searchedFoldersCount++

    // As for `npm.exclude`, the patterns are matched against the absolute
    // path of each folder, and exclude only its own `package.json`, not
    // those in its subfolders.
    const excludePattern = exclude.find((pattern) =>
      utils.testForExclusionPattern(folderPath, pattern)
    )

    if (excludePattern !== undefined) {
      log.trace(`excluded ${folderPath} ${excludePattern}`)
    } else {
      log.trace(`check folder ${folderPath} `)

      try {
        await this.#addPackageFromFolder({ folderPath, parentWorkspaceFolder })
      } catch (err) {
        // A single bad `package.json` must not abort the search; the
        // subfolders are still searched.
        const message = `package ignored, ${utils.getErrorMessage(err)}`
        log.warn(`${folderPath}: ${message}`)
        this.problems.push({
          folderPath,
          workspaceFolder: parentWorkspaceFolder,
          severity: 'error',
          message,
        })
      }
    }

    if (depth <= 0) {
      return
    }

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (this.cancellation.token.isCancellationRequested) {
      return
    }

    // Recurse on children folders.
    let entries: Dirent[]
    try {
      entries = await fs.readdir(folderPath, { withFileTypes: true })
    } catch (err) {
      log.warn(
        `${folderPath}: folder not searched, ${utils.getErrorMessage(err)}`
      )
      return
    }

    const filteredFolders: Dirent[] = entries.filter(
      (entry) => entry.isDirectory() && utils.isSearchedFolderName(entry.name)
    )

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (this.cancellation.token.isCancellationRequested) {
      return
    }

    await Promise.all(
      filteredFolders.map(async (entry) => {
        await this.#findPackageJsonFilesRecursive({
          folderPath: path.join(folderPath, entry.name),
          depth: depth - 1,
          parentWorkspaceFolder,
          exclude,
        })
      })
    )
  }

  /**
   * If the folder has a `package.json` with npm scripts or xpm actions,
   * add the package and its runnable entries to the model.
   *
   * @param params - The parameters.
   * @param params.folderPath - The absolute path of the folder.
   * @param params.parentWorkspaceFolder - The node of the workspace
   * folder that includes the folder.
   * @returns A promise that resolves when the package is added, or when
   * it is known that there is nothing to add.
   * @throws An error if the content of `package.json` cannot be
   * processed.
   */
  async #addPackageFromFolder({
    folderPath,
    parentWorkspaceFolder,
  }: {
    folderPath: string
    parentWorkspaceFolder: DataNodeWorkspaceFolder
  }): Promise<void> {
    const log = this.log

    const xpmPackage = new xpmLib.Package({
      log,
      packageFolderPath: folderPath,
    })
    const readStartTime = performance.now()
    const originalJsonPackage = await xpmPackage.readPackageDotJson()
    if (originalJsonPackage === undefined) {
      await this.#checkPackageJson(folderPath)
      return
    }

    log.debug(
      `${folderPath}: package.json read in ` +
        `${utils.formatElapsed(readStartTime)}, at ${this.#sinceStart()}`
    )

    // Evaluate a copy without the sections of the wrong type.
    const prepareStartTime = performance.now()
    const { jsonPackage, removedNames } =
      utils.removeInvalidSections(originalJsonPackage)
    log.debug(
      `${folderPath}: package.json prepared in ` +
        utils.formatElapsed(prepareStartTime)
    )
    xpmPackage.jsonPackage = jsonPackage
    removedNames.forEach((name) => {
      const message = `"${name}" ignored, not a JSON object`
      log.warn(`${folderPath}: ${message}`)
      this.problems.push({
        folderPath,
        workspaceFolder: parentWorkspaceFolder,
        severity: 'warning',
        message,
      })
    })

    if (xpmPackage.isNpmPackage()) {
      // Recorded even if the package has nothing to list.
      if (xpmPackage.isXpmPackage()) {
        this.hasXpmPackage = true
      }

      if (
        xpmPackage.hasNpmScripts() ||
        (xpmPackage.isXpmPackage() && xpmPackage.hasXpmActions())
      ) {
        const dataNodePackage = parentWorkspaceFolder.addPackage({
          folderPath,
          jsonPackage: originalJsonPackage,
        })

        this.packages.push(dataNodePackage)

        if (xpmPackage.hasNpmScripts()) {
          this.addNpmCommands({
            fromJson: jsonPackage,
            parent: dataNodePackage,
          })
          this.addNpmScripts({
            fromJson: jsonPackage.scripts,
            parent: dataNodePackage,
          })
        }

        // The second test only informs the compiler.
        if (xpmPackage.isXpmPackage() && jsonPackage.xpack !== undefined) {
          this.addXpmCommands({
            fromJson: jsonPackage.xpack,
            parent: dataNodePackage,
          })

          const startTime = performance.now()
          // A malformed `xpack` section (for example an action or
          // build configuration referring to an undefined property)
          // must not abort the scan of the entire workspace.
          const liquidDataModel = new xpmLib.DataModel({
            log: log,
            jsonPackage,
          })

          try {
            await liquidDataModel.actions.initialise()
            if (!liquidDataModel.actions.isEmpty) {
              await this.addXpmTopActions({
                liquidDataModel: liquidDataModel,
                parent: dataNodePackage,
              })
            }
          } catch (err) {
            const message = `xpm actions ignored, ` + utils.getErrorMessage(err)
            log.error(`${folderPath}: ${message}`)
            this.problems.push({
              folderPath,
              workspaceFolder: parentWorkspaceFolder,
              severity: 'error',
              message,
            })
          }

          try {
            await liquidDataModel.buildConfigurations.initialise()
            if (!liquidDataModel.buildConfigurations.isEmpty) {
              await this.addXpmBuildConfigurations({
                liquidDataModel,
                parent: dataNodePackage,
              })
            }
          } catch (err) {
            const message =
              `xpm buildConfigurations ignored, ` + utils.getErrorMessage(err)
            log.error(`${folderPath}: ${message}`)
            this.problems.push({
              folderPath,
              workspaceFolder: parentWorkspaceFolder,
              severity: 'error',
              message,
            })
          }
          log.debug(
            `${folderPath}: xpm actions and build configurations ` +
              `evaluated in ${utils.formatElapsed(startTime)}, ` +
              `at ${this.#sinceStart()}`
          )
        }
      }
    }
  }

  /**
   * Find out why `@xpack/xpm-lib` could not read the `package.json` of
   * a folder, since it does not report the reason.
   *
   * @param folderPath - The absolute path of the folder.
   * @returns A promise that resolves if the folder has no
   * `package.json`, or if the file can now be read and parsed.
   * @throws An error if the file exists, but cannot be read or parsed.
   */
  async #checkPackageJson(folderPath: string): Promise<void> {
    try {
      const content = await fs.readFile(path.join(folderPath, 'package.json'))
      JSON.parse(content.toString())
    } catch (err) {
      if (!utils.isFileNotFoundError(err)) {
        throw err
      }
    }
  }

  addNpmCommands({
    fromJson,
    parent,
  }: {
    fromJson: xpmLib.JsonNpmPackage
    parent: DataNodePackage
  }): void {
    if (this.cancellation.token.isCancellationRequested) {
      return
    }

    let scripts: xpmLib.JsonScripts | undefined
    if (parent instanceof DataNodePackage) {
      if (!utils.hasDependencies(fromJson)) {
        // There are no npm dependencies to install.
        return
      }
      scripts = fromJson.scripts
    } else {
      throw new Error('Internal error, unknown parent.')
    }

    if (scripts && ('install' in scripts || 'npm-install' in scripts)) {
      // An action with the explicit name `install` or `npm-install` is present;
      // do not show the default command.
      return
    }

    parent.addNpmCommand({ command: 'install' })
  }

  addNpmScripts({
    fromJson,
    parent,
  }: {
    fromJson: xpmLib.JsonScripts | undefined
    parent: DataNodePackage
  }): void {
    // const log = this.log

    if (fromJson !== undefined) {
      for (const scriptName of Object.keys(fromJson)) {
        if (this.cancellation.token.isCancellationRequested) {
          return
        }

        parent.addNpmScript({
          name: scriptName,
          value: fromJson[scriptName],
        })
      }
    }
  }

  addXpmCommands({
    fromJson,
    parent,
  }: {
    fromJson: xpmLib.JsonXpack | xpmLib.JsonBuildConfiguration
    parent: DataNodeConfiguration | DataNodePackage
  }): void {
    if (this.cancellation.token.isCancellationRequested) {
      return
    }

    let jsonActions: xpmLib.JsonActions | undefined
    if (parent instanceof DataNodeConfiguration) {
      if (!utils.hasDependencies(fromJson)) {
        // There are no xpm dependencies to install.
        return
      }
      jsonActions = (fromJson as xpmLib.JsonBuildConfigurationContent).actions
    } else if (parent instanceof DataNodePackage) {
      if (!utils.hasDependencies(fromJson)) {
        return
      }
      jsonActions = (fromJson as xpmLib.JsonXpack).actions
    } else {
      throw new Error('Internal error, unknown parent.')
    }

    // The inherited actions of a configuration are not in its JSON, but
    // are among those already added to it.
    const actionNames = [
      ...Object.keys(jsonActions ?? {}),
      ...parent.xpmActions.map((action) => action.name),
    ]
    if (
      actionNames.includes('install') ||
      actionNames.includes('xpm-install')
    ) {
      // An action with the explicit name `install` or `xpm-install` is present;
      // do not show the default command.
      return
    }

    parent.addXpmCommand({ command: 'install' })
  }

  async addXpmTopActions({
    liquidDataModel,
    parent,
  }: {
    liquidDataModel: xpmLib.DataModel
    parent: DataNodePackage
  }) {
    const log = this.log

    for (const actionName of liquidDataModel.actions.names) {
      log.trace(actionName)

      if (this.cancellation.token.isCancellationRequested) {
        return
      }

      const action = liquidDataModel.actions.get(actionName)
      checkActionValue(action)

      parent.addXpmAction({ name: actionName, action })

      await this.#yieldIfBusy()
    }
  }

  async addXpmBuildConfigurationActions({
    liquidDataModel,
    parent,
  }: {
    liquidDataModel: xpmLib.DataModel
    parent: DataNodeConfiguration
  }): Promise<void> {
    const buildConfigurationName = parent.name

    const buildConfiguration = liquidDataModel.buildConfigurations.get(
      buildConfigurationName
    )
    await buildConfiguration.initialise()

    await buildConfiguration.actions.initialise()
    if (buildConfiguration.actions.isEmpty) {
      return
    }

    for (const actionName of buildConfiguration.actions.names) {
      if (this.cancellation.token.isCancellationRequested) {
        return
      }

      const action = buildConfiguration.actions.get(actionName)
      checkActionValue(action)

      parent.addXpmAction({ name: actionName, action })
    }
  }

  async addXpmBuildConfigurations({
    liquidDataModel,
    parent,
  }: {
    liquidDataModel: xpmLib.DataModel
    parent: DataNodePackage
  }) {
    const log = this.log

    const buildConfigurationNames = liquidDataModel.buildConfigurations.names
    for (const buildConfigurationName of buildConfigurationNames) {
      log.trace(buildConfigurationName)

      let dataNodeConfiguration: DataNodeConfiguration | undefined
      // Replaced by the exact one, which differs for templates.
      let origin: readonly string[] = [
        'xpack',
        'buildConfigurations',
        buildConfigurationName,
      ]
      try {
        const hidden = liquidDataModel.buildConfigurations.isHidden(
          buildConfigurationName
        )
        if (hidden) {
          continue
        }
        if (
          !liquidDataModel.buildConfigurations.hasJson(buildConfigurationName)
        ) {
          continue
        }

        const buildConfiguration = liquidDataModel.buildConfigurations.get(
          buildConfigurationName
        )
        origin = buildConfiguration.origin
        await buildConfiguration.initialise()

        dataNodeConfiguration = parent.addConfiguration({
          name: buildConfigurationName,
          buildFolderRelativePath: buildConfiguration.buildFolderRelativePath,
          origin,
        })

        await this.addXpmBuildConfigurationActions({
          liquidDataModel,
          parent: dataNodeConfiguration,
        })
      } catch (err) {
        const errorMessage = utils.getErrorMessage(err)
        const message =
          `build configuration "${buildConfigurationName}": ` + errorMessage
        log.error(`${parent.folderPath}: ${message}`)
        this.problems.push({
          folderPath: parent.folderPath,
          workspaceFolder: parent.parent,
          severity: 'error',
          message,
          configurationName: buildConfigurationName,
        })
        if (dataNodeConfiguration === undefined) {
          parent.invalidConfigurations.push({
            name: buildConfigurationName,
            errorMessage,
            origin,
          })
          continue
        }
        // The configuration is usable, only some of its actions are not.
        dataNodeConfiguration.errorMessage = errorMessage
      }

      // After the actions, since an inherited one may replace a command.
      this.addXpmCommands({
        fromJson: liquidDataModel.buildConfigurations.getJson(
          buildConfigurationName
        ),
        parent: dataNodeConfiguration,
      })

      await this.#yieldIfBusy()

      if (this.cancellation.token.isCancellationRequested) {
        return
      }

      // Keep a separate array with all build configurations.
      this.xpmConfigurations.push(dataNodeConfiguration)
    }
  }

  /**
   * All the runnable nodes, in the order of the tree view: for each
   * workspace folder and package, the npm scripts and commands, the xpm
   * actions and commands, then those of each build configuration.
   *
   * @returns A new array with the nodes.
   */
  get runnables(): DataNodeRunnable[] {
    return this.workspaceFolders.flatMap((workspaceFolder) =>
      workspaceFolder.packages.flatMap((dataNodePackage) => [
        ...dataNodePackage.npmScripts,
        ...dataNodePackage.npmCommands,
        ...dataNodePackage.xpmActions,
        ...dataNodePackage.xpmCommands,
        ...dataNodePackage.xpmConfigurations.flatMap((configuration) => [
          ...configuration.xpmActions,
          ...configuration.xpmCommands,
        ]),
      ])
    )
  }

  /**
   * Find the runnable node that a task definition refers to, for
   * example one from `tasks.json`.
   *
   * @param workspaceFolder - The workspace folder of the task.
   * @param taskDefinition - The definition of the task.
   * @returns The node, or `undefined` if none matches.
   */
  findRunnable(
    workspaceFolder: vscode.WorkspaceFolder,
    taskDefinition: XpackTaskDefinition
  ): DataNodeRunnable | undefined {
    // Compared by URI, since the objects may come from different calls.
    const uri = workspaceFolder.uri.toString()
    return this.runnables.find(
      (runnable) =>
        runnable.package.parent.workspaceFolder.uri.toString() === uri &&
        runnable.matchesTaskDefinition(taskDefinition)
    )
  }
}

// ----------------------------------------------------------------------------

/**
 * Check the type of the value of an action, which `Action.initialise()`
 * would check before substituting the commands.
 *
 * @remarks
 * The substitution is delayed until the commands are needed, but a value
 * of the wrong type, such as a template without `{{ matrix.* }}` in its
 * name, must still be reported by the scan. The test and the message are
 * those of `Action._validateJsonAction()` in `@xpack/xpm-lib`, which is
 * protected.
 *
 * @param action - The action.
 * @throws An error if the value is not a string or an array.
 */
function checkActionValue(action: xpmLib.Action): void {
  const jsonAction: unknown = action.jsonAction
  if (
    jsonAction === undefined ||
    jsonAction === null ||
    typeof jsonAction === 'string' ||
    Array.isArray(jsonAction)
  ) {
    return
  }

  let message =
    `action "${action.name}" must be a string ` + 'or an array of strings'
  if (
    typeof jsonAction === 'object' &&
    'matrix' in jsonAction &&
    'template' in jsonAction
  ) {
    message += '; a template needs {{ matrix.* }} in its name'
  }
  throw new Error(message)
}

// ----------------------------------------------------------------------------
// Objects to define a hierarchy of data nodes.

/**
 * The base class for all data model nodes.
 */
export class DataNode {
  // --------------------------------------------------------------------------
  // Members.

  readonly name: string
  readonly log: Logger

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({ name, log }: { name: string; log: Logger }) {
    this.name = name
    this.log = log
  }
}

/**
 * A class to store an workspace folder and an array of packages.
 */
export class DataNodeWorkspaceFolder extends DataNode {
  // --------------------------------------------------------------------------
  // Members.

  readonly workspaceFolder: vscode.WorkspaceFolder
  readonly packages: DataNodePackage[] = []

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    workspaceFolder,
    log,
  }: {
    workspaceFolder: vscode.WorkspaceFolder
    log: Logger
  }) {
    super({ name: workspaceFolder.name, log })
    this.workspaceFolder = workspaceFolder

    log.trace(
      DataNodeWorkspaceFolder.name +
        `(${workspaceFolder.name}, ${workspaceFolder.index.toString()})`
    )
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  // eslint-disable-next-line @typescript-eslint/class-literal-property-style
  get parent(): null {
    return null
  }

  get folderName(): string {
    return this.workspaceFolder.name
  }

  // --------------------------------------------------------------------------
  // Methods.

  addPackage({
    folderPath,
    jsonPackage,
  }: {
    folderPath: string
    jsonPackage: xpmLib.JsonNpmPackage
  }): DataNodePackage {
    const dataNodePackage = new DataNodePackage({
      folderPath,
      jsonPackage,
      parent: this,
      log: this.log,
    })
    this.packages.push(dataNodePackage)

    return dataNodePackage
  }
}

/**
 * A class to store the data related to an xpm package, its location and
 * configurations/actions.
 */
export class DataNodePackage extends DataNode {
  // --------------------------------------------------------------------------
  // Members.

  readonly parent: DataNodeWorkspaceFolder

  /**
   * The xPack folder absolute path.
   * The relative path, is available as folderRelativePath.
   */
  readonly folderPath: string

  /**
   * The parsed package.json
   */
  readonly jsonPackage: xpmLib.JsonNpmPackage

  readonly npmScripts: DataNodeNpmScript[] = []

  /**
   * The npm top commands.
   */
  readonly npmCommands: DataNodeNpmCommand[] = []

  /**
   * The xpm top actions.
   */
  readonly xpmActions: DataNodeXpmAction[] = []

  /**
   * The xpm top commands.
   */
  readonly xpmCommands: DataNodeXpmCommand[] = []

  /**
   * The xpm build configurations.
   */
  readonly xpmConfigurations: DataNodeConfiguration[] = []

  /** The build configurations that could not be evaluated. */
  readonly invalidConfigurations: InvalidConfiguration[] = []

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    folderPath,
    jsonPackage,
    parent,
    log,
  }: {
    folderPath: string
    jsonPackage: xpmLib.JsonNpmPackage
    parent: DataNodeWorkspaceFolder
    log: Logger
  }) {
    // Pass the relative path as name.
    super({
      name: path.relative(parent.workspaceFolder.uri.fsPath, folderPath),
      log,
    })
    this.parent = parent

    this.folderPath = folderPath
    this.jsonPackage = jsonPackage

    log.trace(`${DataNodePackage.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  /** The xPack folder path, relative to the workspace folder. */
  get folderRelativePath(): string {
    return this.name
  }

  get package(): this {
    return this
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Add an npm script of the package.
   *
   * @param params - The parameters.
   * @param params.name - The name of the script.
   * @param params.value - The command line of the script.
   * @returns The new node.
   */
  addNpmScript({
    name,
    value,
  }: {
    name: string
    value: string
  }): DataNodeNpmScript {
    const dataNodeScript = new DataNodeNpmScript({
      name,
      value,
      parent: this,
      log: this.log,
    })
    this.npmScripts.push(dataNodeScript)

    return dataNodeScript
  }

  /**
   * Add an npm command of the package.
   *
   * @param params - The parameters.
   * @param params.command - The npm command, such as `install`.
   * @returns The new node.
   */
  addNpmCommand({ command }: { command: string }): DataNodeNpmCommand {
    const dataNodeNpmCommand = new DataNodeNpmCommand({
      command,
      parent: this,
      log: this.log,
    })
    this.npmCommands.push(dataNodeNpmCommand)

    return dataNodeNpmCommand
  }

  /**
   * Add an xpm action of the package.
   *
   * @param params - The parameters.
   * @param params.name - The name of the action.
   * @param params.action - The action in `@xpack/xpm-lib`, whose commands
   * are not yet substituted.
   * @returns The new node.
   */
  addXpmAction({
    name,
    action,
  }: {
    name: string
    action: xpmLib.Action
  }): DataNodeXpmAction {
    const dataNodeXpmAction = new DataNodeXpmAction({
      name,
      action,
      parent: this,
      log: this.log,
    })
    this.xpmActions.push(dataNodeXpmAction)

    return dataNodeXpmAction
  }

  /**
   * Add an xpm command of the package.
   *
   * @param params - The parameters.
   * @param params.command - The xpm command, such as `install`.
   * @returns The new node.
   */
  addXpmCommand({ command }: { command: string }): DataNodeXpmCommand {
    const dataNodeXpmCommand = new DataNodeXpmCommand({
      command: command,
      parent: this,
      log: this.log,
    })
    this.xpmCommands.push(dataNodeXpmCommand)

    return dataNodeXpmCommand
  }

  addConfiguration({
    name,
    buildFolderRelativePath,
    origin,
  }: {
    name: string
    buildFolderRelativePath: string
    origin: readonly string[]
  }): DataNodeConfiguration {
    const dataNodeConfiguration = new DataNodeConfiguration({
      name,
      parent: this,
      buildFolderRelativePath,
      origin,
      log: this.log,
    })

    this.xpmConfigurations.push(dataNodeConfiguration)

    return dataNodeConfiguration
  }
}

/**
 * A class to store the configuration name and its actions.
 */
export class DataNodeConfiguration extends DataNode {
  // --------------------------------------------------------------------------
  // Members.

  /** The reason why some of the actions could not be evaluated. */
  errorMessage: string | undefined

  readonly parent: DataNodePackage

  /**
   * Configuration actions.
   */
  readonly xpmActions: DataNodeXpmAction[] = []

  /**
   * Configuration xpm commands.
   */
  readonly xpmCommands: DataNodeXpmCommand[] = []

  readonly buildFolderRelativePath: string

  /**
   * The JSON path of the definition in `package.json`; for a generated
   * configuration it leads to the template.
   */
  readonly origin: readonly string[]

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    name,
    parent,
    buildFolderRelativePath,
    origin,
    log,
  }: {
    name: string
    parent: DataNodePackage
    buildFolderRelativePath: string
    origin: readonly string[]
    log: Logger
  }) {
    super({ name, log })
    this.parent = parent

    this.buildFolderRelativePath = buildFolderRelativePath
    this.origin = origin

    log.trace(`${DataNodeConfiguration.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  get package(): DataNodePackage {
    return this.parent
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Add an xpm action of the build configuration.
   *
   * @param params - The parameters.
   * @param params.name - The name of the action.
   * @param params.action - The action in `@xpack/xpm-lib`, whose commands
   * are not yet substituted.
   * @returns The new node.
   */
  addXpmAction({
    name,
    action,
  }: {
    name: string
    action: xpmLib.Action
  }): DataNodeXpmAction {
    const dataNodeAction = new DataNodeXpmAction({
      name,
      action,
      parent: this,
      log: this.log,
    })
    this.xpmActions.push(dataNodeAction)

    return dataNodeAction
  }

  /**
   * Add an xpm command of the build configuration.
   *
   * @param params - The parameters.
   * @param params.command - The xpm command, such as `install`.
   * @returns The new node.
   */
  addXpmCommand({ command }: { command: string }): DataNodeXpmCommand {
    const dataNodeXpmCommand = new DataNodeXpmCommand({
      command,
      parent: this,
      log: this.log,
    })
    this.xpmCommands.push(dataNodeXpmCommand)

    return dataNodeXpmCommand
  }
}

// ----------------------------------------------------------------------------

/**
 * The parts of the task of a runnable node that depend on its kind.
 */
interface TaskDescription {
  /** The program, `npm` or `xpm`. */
  programName: string

  /** The arguments, without those that select the build configuration. */
  commandArguments: string[]

  /**
   * The definition, without the build configuration and the folder of
   * the package.
   */
  taskDefinition: XpackTaskDefinition

  /** The label, without the same two. */
  label: string
}

/**
 * The properties of a task definition that identify a runnable node.
 */
const taskDefinitionKeys = [
  'actionName',
  'xpmCommand',
  'scriptName',
  'buildConfigurationName',
  'packageFolderRelativePath',
] as const

/**
 * A parent class for actions, scripts, and commands, which can be run as
 * VS Code tasks.
 *
 * @remarks
 * The tasks are not kept; one is created each time it is needed, since
 * only a few of them are ever run.
 */
export abstract class DataNodeRunnable extends DataNode {
  // --------------------------------------------------------------------------
  // Members.

  /** The package, or the build configuration, that defines the node. */
  readonly parent: DataNodeConfiguration | DataNodePackage

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create a runnable node.
   *
   * @param params - The parameters.
   * @param params.name - The name of the action, script, or command.
   * @param params.parent - The package, or the build configuration.
   * @param params.log - The logger.
   */
  constructor({
    name,
    parent,
    log,
  }: {
    name: string
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name, log })

    this.parent = parent

    log.trace(`${DataNodeRunnable.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  /** The package of the node, also when it is in a build configuration. */
  get package(): DataNodePackage {
    if (this.parent instanceof DataNodePackage) {
      return this.parent
    } else if (this.parent instanceof DataNodeConfiguration) {
      return this.parent.parent
    } else {
      throw new Error('Unexpected hierarchy')
    }
  }

  /**
   * The name of the build configuration of the node, or an empty string
   * if it belongs to the package itself.
   */
  get configurationName(): string {
    if (this.parent instanceof DataNodeConfiguration) {
      return this.parent.name
    } else {
      return ''
    }
  }

  /** The definition of the task of the node, as in `tasks.json`. */
  get taskDefinition(): XpackTaskDefinition {
    return this.#describeTaskInPackage().taskDefinition
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Check whether a task definition refers to this node; the properties
   * that are missing and those that are empty are equivalent.
   *
   * @param taskDefinition - The definition, for example from `tasks.json`.
   * @returns `true` if it refers to this node.
   */
  matchesTaskDefinition(taskDefinition: XpackTaskDefinition): boolean {
    const ownDefinition = this.taskDefinition
    return taskDefinitionKeys.every(
      (key) => (ownDefinition[key] ?? '') === (taskDefinition[key] ?? '')
    )
  }

  /**
   * Create the VS Code task that runs the node.
   *
   * @returns A new task.
   */
  createTask(): vscode.Task {
    const { programName, commandArguments, taskDefinition, label } =
      this.#describeTaskInPackage()
    const dataNodePackage = this.package

    return utils.createTask({
      programName,
      commandArguments,
      scope: dataNodePackage.parent.workspaceFolder,
      folderPath: dataNodePackage.folderPath,
      taskLabel: label,
      taskDefinition,
      log: this.log,
    })
  }

  /**
   * Describe the parts of the task that depend on the kind of node.
   *
   * @returns The description, without the build configuration and the
   * folder of the package.
   */
  protected abstract describeTask(): TaskDescription

  /**
   * Describe the task, with the build configuration and the folder of the
   * package.
   *
   * @returns A new description.
   */
  #describeTaskInPackage(): TaskDescription {
    const description = this.describeTask()
    const { configurationName } = this
    const relativePath = this.package.folderRelativePath

    const commandArguments = [...description.commandArguments]
    const taskDefinition = { ...description.taskDefinition }
    let { label } = description

    if (configurationName !== '') {
      taskDefinition.buildConfigurationName = configurationName
      commandArguments.push('--config', configurationName)
      label += ` ${configurationName}`
    }

    if (relativePath !== '') {
      taskDefinition.packageFolderRelativePath = relativePath
      label += ` (${relativePath})`
    }

    return {
      programName: description.programName,
      commandArguments,
      taskDefinition,
      label,
    }
  }
}

/**
 * A class to store an xpm action and its value.
 */
export class DataNodeXpmAction extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Members.

  /** The action in `@xpack/xpm-lib`. */
  readonly #action: xpmLib.Action

  /** The substitution of the commands, started by the first request. */
  #commands: Promise<readonly string[]> | undefined

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the node of an xpm action.
   *
   * @param params - The parameters.
   * @param params.name - The name of the action.
   * @param params.action - The action in `@xpack/xpm-lib`, whose commands
   * are not yet substituted.
   * @param params.parent - The package, or the build configuration.
   * @param params.log - The logger.
   */
  constructor({
    name,
    action,
    parent,
    log,
  }: {
    name: string
    action: xpmLib.Action
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name, parent, log })

    this.#action = action

    log.trace(`${DataNodeXpmAction.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  /**
   * The JSON path of the definition in `package.json`. For an inherited
   * action it is in another build configuration, and for a generated one
   * it leads to the template.
   */
  get origin(): readonly string[] {
    return this.#action.origin
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Get the commands of the action, normalised to an array, with all the
   * substitutions performed.
   *
   * @remarks
   * The Liquid substitution takes most of the time of the evaluation of a
   * package, and only the tooltip needs its result, so it is performed at
   * the first call; the later calls return the same result.
   *
   * @returns A promise that resolves with the commands.
   * @throws An error if the commands cannot be substituted, for example
   * because they refer to an undefined property; the later calls throw
   * the same error.
   */
  async getCommands(): Promise<readonly string[]> {
    const action = this.#action
    this.#commands ??= action.initialise().then(() => action.commands)
    return await this.#commands
  }

  /**
   * Describe the task, which runs `xpm run <name>`.
   *
   * @returns The description.
   */
  protected override describeTask(): TaskDescription {
    return {
      programName: 'xpm',
      commandArguments: ['run', this.name],
      taskDefinition: { type: 'xPack', actionName: this.name },
      label: this.name,
    }
  }
}

/**
 * A class to store an xpm command, such as `install`.
 */
export class DataNodeXpmCommand extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the node of an xpm command.
   *
   * @param params - The parameters.
   * @param params.command - The xpm command, such as `install`.
   * @param params.parent - The package, or the build configuration.
   * @param params.log - The logger.
   */
  constructor({
    command,
    parent,
    log,
  }: {
    command: string
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name: command, parent, log })

    log.trace(`${DataNodeXpmCommand.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Describe the task, which runs `xpm <command>`.
   *
   * @returns The description.
   */
  protected override describeTask(): TaskDescription {
    return {
      programName: 'xpm',
      commandArguments: [this.name],
      taskDefinition: { type: 'xPack', xpmCommand: 'xpm' },
      label: `xpm ${this.name}`,
    }
  }
}

/**
 * A class to store an npm script and its value.
 */
export class DataNodeNpmScript extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Members.

  /**
   * The script value is always a string
   */
  readonly value: string

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the node of an npm script.
   *
   * @param params - The parameters.
   * @param params.name - The name of the script.
   * @param params.value - The command line of the script.
   * @param params.parent - The package.
   * @param params.log - The logger.
   */
  constructor({
    name,
    value,
    parent,
    log,
  }: {
    name: string
    value: string
    parent: DataNodePackage
    log: Logger
  }) {
    super({ name, parent, log })

    this.value = value

    log.trace(`${DataNodeNpmScript.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Describe the task, which runs `npm run <name>`.
   *
   * @returns The description.
   */
  protected override describeTask(): TaskDescription {
    return {
      programName: 'npm',
      commandArguments: ['run', this.name],
      taskDefinition: { type: 'xPack', scriptName: this.name },
      label: this.name,
    }
  }
}

// ----------------------------------------------------------------------------

/**
 * A class to store an npm command, such as `install`.
 */
export class DataNodeNpmCommand extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the node of an npm command.
   *
   * @param params - The parameters.
   * @param params.command - The npm command, such as `install`.
   * @param params.parent - The package.
   * @param params.log - The logger.
   */
  constructor({
    command,
    parent,
    log,
  }: {
    command: string
    parent: DataNodePackage
    log: Logger
  }) {
    super({ name: command, parent, log })

    log.trace(`${DataNodeNpmCommand.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Describe the task, which runs `npm <command>`.
   *
   * @returns The description.
   */
  protected override describeTask(): TaskDescription {
    return {
      programName: 'npm',
      commandArguments: [this.name],
      taskDefinition: { type: 'xPack', xpmCommand: 'npm' },
      label: `npm ${this.name}`,
    }
  }
}

// ----------------------------------------------------------------------------
