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

  tasks: vscode.Task[] = []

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

  async createTree(): Promise<void> {
    const log = this.log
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
    const originalJsonPackage = await xpmPackage.readPackageDotJson()
    if (originalJsonPackage === undefined) {
      await this.#checkPackageJson(folderPath)
      return
    }

    // Evaluate a copy without the sections of the wrong type.
    const { jsonPackage, removedNames } =
      utils.removeInvalidSections(originalJsonPackage)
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
              `evaluated in ${(performance.now() - startTime).toFixed(0)} ms`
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

    const task = this.createTaskForCommand({
      command: 'npm',
      commandArguments: ['install'],
      configurationName: '',
      dataNodePackage: parent.package,
    })
    this.tasks.push(task)

    parent.addNpmCommand({
      command: 'install',
      task,
    })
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
        const task = this.createTaskForScript({
          scriptName,
          dataNodePackage: parent.package,
        })

        if (this.cancellation.token.isCancellationRequested) {
          return
        }

        parent.addNpmScript({
          name: scriptName,
          value: fromJson[scriptName],
          task,
        })

        this.tasks.push(task)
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
    const configurationName =
      parent instanceof DataNodeConfiguration ? parent.name : ''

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

    const task = this.createTaskForCommand({
      command: 'xpm',
      commandArguments: ['install'],
      configurationName,
      dataNodePackage: parent.package,
    })
    this.tasks.push(task)

    parent.addXpmCommand({
      command: 'install',
      task,
    })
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
      const task = this.createTaskForAction({
        actionName,
        configurationName: '',
        dataNodePackage: parent.package,
      })

      if (this.cancellation.token.isCancellationRequested) {
        return
      }

      const action = liquidDataModel.actions.get(actionName)
      await action.initialise()

      parent.addXpmAction({
        name: actionName,
        value: action.commands,
        origin: action.origin,
        task,
      })

      this.tasks.push(task)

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
      const task = this.createTaskForAction({
        actionName,
        configurationName: buildConfigurationName,
        dataNodePackage: parent.package,
      })

      if (this.cancellation.token.isCancellationRequested) {
        return
      }

      const action = buildConfiguration.actions.get(actionName)
      await action.initialise()

      parent.addXpmAction({
        name: actionName,
        value: action.commands,
        origin: action.origin,
        task,
      })

      this.tasks.push(task)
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

  createTaskForCommand({
    command,
    commandArguments,
    configurationName,
    dataNodePackage,
  }: {
    command: string
    commandArguments: string[]
    configurationName: string
    dataNodePackage: DataNodePackage
  }): vscode.Task {
    return this.#createPackageTask({
      programName: command,
      commandArguments,
      taskDefinition: { type: 'xPack', xpmCommand: command },
      label: `${command} install`,
      configurationName,
      dataNodePackage,
    })
  }

  createTaskForScript({
    scriptName,
    dataNodePackage,
  }: {
    scriptName: string
    dataNodePackage: DataNodePackage
  }): vscode.Task {
    return this.#createPackageTask({
      programName: 'npm',
      commandArguments: ['run', scriptName],
      taskDefinition: { type: 'xPack', scriptName },
      label: scriptName,
      dataNodePackage,
    })
  }

  createTaskForAction({
    actionName,
    configurationName,
    dataNodePackage,
  }: {
    actionName: string
    configurationName: string
    dataNodePackage: DataNodePackage
  }): vscode.Task {
    return this.#createPackageTask({
      programName: 'xpm',
      commandArguments: ['run', actionName],
      taskDefinition: { type: 'xPack', actionName },
      label: actionName,
      configurationName,
      dataNodePackage,
    })
  }

  /**
   * Create the task that runs a program for a package.
   *
   * @param params - The parameters.
   * @param params.programName - The program, `npm` or `xpm`.
   * @param params.commandArguments - The arguments, without those that
   * select the build configuration.
   * @param params.taskDefinition - The definition, without the build
   * configuration and the folder of the package.
   * @param params.label - The label, without the same two.
   * @param params.configurationName - The build configuration, or an
   * empty string for the package itself.
   * @param params.dataNodePackage - The package.
   * @returns The task.
   */
  #createPackageTask({
    programName,
    commandArguments,
    taskDefinition,
    label,
    configurationName = '',
    dataNodePackage,
  }: {
    programName: string
    commandArguments: string[]
    taskDefinition: XpackTaskDefinition
    label: string
    configurationName?: string
    dataNodePackage: DataNodePackage
  }): vscode.Task {
    const relativePath = dataNodePackage.folderRelativePath
    let taskLabel = label
    // A copy, since the array belongs to the caller.
    const taskArguments = [...commandArguments]

    if (configurationName !== '') {
      taskDefinition.buildConfigurationName = configurationName
      taskArguments.push('--config', configurationName)
      taskLabel += ` ${configurationName}`
    }

    if (relativePath !== '') {
      taskDefinition.packageFolderRelativePath = relativePath
      taskLabel += ` (${relativePath})`
    }

    return utils.createTask({
      programName,
      commandArguments: taskArguments,
      scope: dataNodePackage.parent.workspaceFolder,
      folderPath: dataNodePackage.folderPath,
      taskLabel,
      taskDefinition,
      log: this.log,
    })
  }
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

  addNpmScript({
    name,
    value,
    task,
  }: {
    name: string
    value: string
    task: vscode.Task
  }): DataNodeNpmScript {
    const dataNodeScript = new DataNodeNpmScript({
      name,
      value,
      task,
      parent: this,
      log: this.log,
    })
    this.npmScripts.push(dataNodeScript)

    return dataNodeScript
  }

  addNpmCommand({
    command,
    task,
  }: {
    command: string
    task: vscode.Task
  }): DataNodeNpmCommand {
    const dataNodeNpmCommand = new DataNodeNpmCommand({
      command,
      task,
      parent: this,
      log: this.log,
    })
    this.npmCommands.push(dataNodeNpmCommand)

    return dataNodeNpmCommand
  }

  addXpmAction({
    name,
    value,
    origin,
    task,
  }: {
    name: string
    value: readonly string[]
    origin: readonly string[]
    task: vscode.Task
  }): DataNodeXpmAction {
    const dataNodeXpmAction = new DataNodeXpmAction({
      name,
      value,
      origin,
      task,
      parent: this,
      log: this.log,
    })
    this.xpmActions.push(dataNodeXpmAction)

    return dataNodeXpmAction
  }

  addXpmCommand({
    command,
    task,
  }: {
    command: string
    task: vscode.Task
  }): DataNodeXpmCommand {
    const dataNodeXpmCommand = new DataNodeXpmCommand({
      command: command,
      task,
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

  addXpmAction({
    name,
    value,
    origin,
    task,
  }: {
    name: string
    value: readonly string[]
    origin: readonly string[]
    task: vscode.Task
  }): DataNodeXpmAction {
    const dataNodeAction = new DataNodeXpmAction({
      name,
      value,
      origin,
      task,
      parent: this,
      log: this.log,
    })
    this.xpmActions.push(dataNodeAction)

    return dataNodeAction
  }

  addXpmCommand({
    command,
    task,
  }: {
    command: string
    task: vscode.Task
  }): DataNodeXpmCommand {
    const dataNodeXpmCommand = new DataNodeXpmCommand({
      command,
      task,
      parent: this,
      log: this.log,
    })
    this.xpmCommands.push(dataNodeXpmCommand)

    return dataNodeXpmCommand
  }
}

// ----------------------------------------------------------------------------

/**
 * A parent class for actions and commands to store the associated task.
 */
class DataNodeRunnable extends DataNode {
  // --------------------------------------------------------------------------
  // Members.

  readonly parent: DataNodeConfiguration | DataNodePackage

  /**
   * The VS Code task to be executed when the Run button is pressed.
   */
  readonly task: vscode.Task

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    name,
    task,
    parent,
    log,
  }: {
    name: string
    task: vscode.Task
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name, log })

    this.parent = parent
    this.task = task

    log.trace(`${DataNodeRunnable.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  get package(): DataNodePackage {
    if (this.parent instanceof DataNodePackage) {
      return this.parent
    } else if (this.parent instanceof DataNodeConfiguration) {
      return this.parent.parent
    } else {
      throw new Error('Unexpected hierarchy')
    }
  }

  get configurationName(): string {
    if (this.parent instanceof DataNodeConfiguration) {
      return this.parent.name
    } else {
      return ''
    }
  }
}

/**
 * A class to store the action value and the associated task.
 */
export class DataNodeXpmAction extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Members.

  /**
   * The action value is always normalised to an array of commands,
   * and has all substitutions performed.
   */
  readonly value: readonly string[]

  /**
   * The JSON path of the definition in `package.json`. For an inherited
   * action it is in another build configuration, and for a generated one
   * it leads to the template.
   */
  readonly origin: readonly string[]

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    name,
    value,
    origin,
    task,
    parent,
    log,
  }: {
    name: string
    value: readonly string[]
    origin: readonly string[]
    task: vscode.Task
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name, task, parent, log })

    this.value = value
    this.origin = origin

    log.trace(`${DataNodeXpmAction.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.
}

/**
 * A class to store the command and the associated task.
 */
export class DataNodeXpmCommand extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Members.

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    command,
    task,
    parent,
    log,
  }: {
    command: string
    task: vscode.Task
    parent: DataNodeConfiguration | DataNodePackage
    log: Logger
  }) {
    super({ name: command, task, parent, log })

    log.trace(`${DataNodeXpmCommand.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.
}

/**
 * A class to store the npm script value and the associated task.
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

  constructor({
    name,
    value,
    task,
    parent,
    log,
  }: {
    name: string
    value: string
    task: vscode.Task
    parent: DataNodePackage
    log: Logger
  }) {
    super({ name, task, parent, log })

    this.value = value

    log.trace(`${DataNodeNpmScript.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.
}

// ----------------------------------------------------------------------------

/**
 * A class to store the command and the associated task.
 */
export class DataNodeNpmCommand extends DataNodeRunnable {
  // --------------------------------------------------------------------------
  // Members.

  // --------------------------------------------------------------------------
  // Constructor.

  constructor({
    command,
    task,
    parent,
    log,
  }: {
    command: string
    task: vscode.Task
    parent: DataNodePackage
    log: Logger
  }) {
    super({ name: command, task, parent, log })

    log.trace(`${DataNodeNpmCommand.name}(${this.name})`)
  }

  // --------------------------------------------------------------------------
  // Getters & setters.
}

// ----------------------------------------------------------------------------
