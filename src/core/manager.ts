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

// This class is a direct dependency for all worker classes.

// ----------------------------------------------------------------------------

import * as os from 'node:os'
import * as path from 'node:path'

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import * as utils from '../functions/utils.js'

import { DataModel, DataNodeConfiguration } from './data-model.js'

import {
  ActiveConfigurationSource,
  AsyncVoidFunction,
  LogLevelKey,
} from './definitions.js'

// ----------------------------------------------------------------------------

/**
 * How long the `package.json` events must stop before the refresh starts.
 */
const refreshDelayMilliseconds = 300

// ----------------------------------------------------------------------------

export class ExtensionManager implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Members.

  readonly vscodeContext: vscode.ExtensionContext
  readonly log: Logger

  /** The functions called after each refresh, in order, named for the log. */
  readonly callbacksRefresh: { name: string; func: AsyncVoidFunction }[] = []

  data: DataModel
  readonly dataCandidates = new Set<DataModel>()

  /** Completes when the models queued for publication are published. */
  #publicationQueue: Promise<void> = Promise.resolve()

  /** Whether `npm.exclude` was already considered in this session. */
  #isNpmExcludeChecked = false

  /** The pending refresh requested by the `package.json` events. */
  #refreshTimer: NodeJS.Timeout | undefined

  /** Reveals the Output channel of the extension. */
  #showLog: () => void

  /** Whether the error message is still waiting for an answer. */
  #isErrorShown = false

  watcherPackageJson: vscode.FileSystemWatcher | undefined

  /** The build configuration of the status bar buttons. */
  #activeConfiguration: DataNodeConfiguration | undefined

  readonly #activeConfigurationEmitter =
    new vscode.EventEmitter<ActiveConfigurationSource>()

  /**
   * Occurs when another build configuration becomes active, or when the
   * user chooses one; the value tells which of these happened.
   */
  readonly onDidChangeActiveConfiguration =
    this.#activeConfigurationEmitter.event

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(
    context: vscode.ExtensionContext,
    log: Logger,
    showLog: () => void
  ) {
    this.vscodeContext = context
    this.log = log
    this.#showLog = showLog

    log.debug(`node: ${process.version}`)
    log.debug(`home: '${os.homedir()}'`)

    if (vscode.workspace.workspaceFolders != null) {
      vscode.workspace.workspaceFolders.forEach((workspaceFolder) => {
        log.debug(
          `workspace folder: ${workspaceFolder.uri.fsPath} ` +
            workspaceFolder.uri.scheme
        )
      })
    }

    this.data = new DataModel({
      log: this.log,
    })
  }

  // --------------------------------------------------------------------------
  // Methods.

  hasLocalWorkspace(): boolean {
    if (vscode.workspace.workspaceFolders != null) {
      return vscode.workspace.workspaceFolders.some((workspaceFolder) => {
        return workspaceFolder.uri.scheme === 'file'
      })
    }
    return false
  }

  /**
   * Reveal the Output channel of the extension.
   */
  showLog(): void {
    this.#showLog()
  }

  /**
   * Log an unexpected error and tell the user about it.
   *
   * @remarks
   * While a message is waiting for an answer, further errors are only
   * logged, so that repeated events do not pile up messages.
   *
   * @param context - The operation that failed.
   * @param error - The caught value.
   */
  reportError(context: string, error: unknown): void {
    const message = utils.getErrorMessage(error)
    this.log.error(`${context} failed: ${message}`)

    if (this.#isErrorShown) {
      return
    }
    this.#isErrorShown = true

    const showLogItem = 'Show Log'
    void vscode.window
      .showErrorMessage(`xPack: ${context} failed: ${message}`, showLogItem)
      .then((item) => {
        this.#isErrorShown = false
        if (item === showLogItem) {
          this.#showLog()
        }
      })
  }

  /**
   * Wrap a command or event handler, to report the errors it does not
   * handle.
   *
   * @param context - The operation, as named in the error message.
   * @param handler - The handler.
   * @returns A handler that does not reject.
   */
  guard<T extends unknown[]>(
    context: string,
    handler: (...args: T) => unknown
  ): (...args: T) => Promise<void> {
    return async (...args: T): Promise<void> => {
      try {
        await handler(...args)
      } catch (err) {
        this.reportError(context, err)
      }
    }
  }

  /**
   * Add a function to be called after each refresh, when the new data
   * model is published.
   *
   * @param name - The name of the feature, used in the log.
   * @param func - The function.
   */
  addCallbackRefresh(name: string, func: AsyncVoidFunction): void {
    this.callbacksRefresh.push({ name, func })
  }

  /**
   * Create a new data model and, unless a newer refresh supersedes it,
   * make it the current one and invoke the refresh callbacks.
   *
   * @param params - The parameters.
   * @param params.isActivation - Whether this is the refresh made at
   * activation. Its evaluation does not yield to the event loop, since
   * while other extensions are activating, yielding delays the refresh
   * by several seconds. Defaults to `false`.
   * @returns A promise that resolves when the refresh is completed,
   * cancelled, or failed; errors are logged, not propagated.
   */
  async refresh({
    isActivation = false,
  }: { isActivation?: boolean } = {}): Promise<void> {
    const log = this.log

    log.trace('ExtensionManager.refresh()')

    const startTime = performance.now()

    // Mark all existing candidates as obsolete, such that
    // only the last one will survive.
    this.dataCandidates.forEach((data) => {
      log.debug('ExtensionManager.refresh() cancel previous')
      data.cancellation.cancel()
    })
    const data = new DataModel({
      log: this.log,
      shouldYield: !isActivation,
    })
    this.dataCandidates.add(data)

    // Start the tree creation process; it might not be ready
    // before another request comes.
    try {
      await data.createTree()
      log.debug(`Data model created in ${utils.formatElapsed(startTime)}`)
    } catch (err) {
      // Keep the current data.
      this.dataCandidates.delete(data)
      data.cancellation.dispose()
      this.reportError('Refresh', err)
      return
    }

    // Publish one model at a time, so that the callbacks of two refreshes
    // never overlap.
    const publication = this.#publicationQueue.then(async () => {
      await this.#publish(data)
      log.debug(`Refresh completed in ${utils.formatElapsed(startTime)}`)
    })
    this.#publicationQueue = publication.catch((err: unknown) => {
      this.reportError('Refresh', err)
    })
    await this.#publicationQueue

    log.trace('ExtensionManager.refresh() completed')
  }

  /**
   * Make a data model the current one and invoke the refresh callbacks,
   * unless a newer refresh superseded it while it was built or queued.
   *
   * @param data - The new data model, still listed as a candidate.
   * @returns A promise that resolves when the callbacks are completed.
   */
  async #publish(data: DataModel): Promise<void> {
    const log = this.log

    // Until now, a newer refresh could still cancel this candidate.
    this.dataCandidates.delete(data)

    // No longer a candidate, so it cannot be cancelled any more; the
    // token remains readable.
    data.cancellation.dispose()

    if (data.cancellation.token.isCancellationRequested) {
      log.debug('ExtensionManager.refresh() cancelled')
      return
    }

    // If no one requested this token cancellation, it is the winner.
    this.data = data

    // Enable the explorer only if there is something to show. Started
    // before the callbacks, and not awaited until after them, so that
    // the view is not hidden while a slow callback, such as the update
    // of `c_cpp_properties.json`, runs; the tree items are created from
    // the new model when the view asks for them.
    const isExplorerShown = data.packages.length > 0 || data.problems.length > 0
    const contextStartTime = performance.now()
    const contextUpdate = Promise.resolve(
      vscode.commands.executeCommand(
        'setContext',
        'xpack:showScriptExplorer',
        isExplorerShown
      )
    ).then(() => {
      log.debug(
        'Explorer ' +
          (isExplorerShown ? 'shown' : 'hidden') +
          ` in ${utils.formatElapsed(contextStartTime)}`
      )
    })

    // Change the settings only for xpm projects, and only once, so that
    // an entry removed by the user is not added again at each refresh.
    if (data.hasXpmPackage && !this.#isNpmExcludeChecked) {
      this.#isNpmExcludeChecked = true
      const startTime = performance.now()
      await this.updateConfigurationNpmExclude()
      log.debug(`npm.exclude checked in ${utils.formatElapsed(startTime)}`)
    }

    // Use loop, not async Promise.all(), to preserve the order.
    for (const { name, func } of this.callbacksRefresh) {
      const startTime = performance.now()
      try {
        await func()
      } catch (err) {
        // The failure of one feature must not affect the others.
        this.reportError('Refresh', err)
      }
      log.debug(`${name} refreshed in ${utils.formatElapsed(startTime)}`)
    }

    await contextUpdate
  }

  // --------------------------------------------------------------------------

  /**
   * Add the xpacks folders to `npm.exclude`, if the automatic update is
   * enabled and the workspace has an xpm package.
   *
   * @remarks
   * Only the workspace settings are written, never those of the user.
   * The new value includes the entries in effect, since a workspace
   * value replaces the user value.
   *
   * The setting belongs to the built-in npm extension; if that is
   * disabled, it cannot be written. Failures are only logged, since
   * they must not stop the activation.
   *
   * @returns A promise that resolves when the setting is updated, or
   * cannot be.
   */
  async updateConfigurationNpmExclude(): Promise<void> {
    const log = this.log

    if (
      !this.data.hasXpmPackage ||
      !vscode.workspace
        .getConfiguration('xpack')
        .get<boolean>('autoUpdateNpmExclude', true)
    ) {
      return
    }

    const npm: vscode.WorkspaceConfiguration =
      vscode.workspace.getConfiguration('npm')

    const inspectedValue = npm.inspect('exclude')
    log.trace(inspectedValue)
    if (inspectedValue === undefined) {
      log.debug('npm.exclude not available, not updated')
      return
    }
    const oldValue: string | string[] | undefined = npm.get('exclude')
    log.trace(oldValue)

    const oldArray =
      oldValue === undefined || oldValue === ''
        ? []
        : Array.isArray(oldValue)
          ? oldValue
          : [oldValue]

    const newValue = '**/xpacks/**'
    const alreadyIn = oldArray.some((value) => value === newValue)

    const newArray = [...oldArray, newValue]
    if (!alreadyIn) {
      try {
        await npm.update(
          'exclude',
          newArray,
          vscode.ConfigurationTarget.Workspace
        )
        log.info(`npm.exclude=${newArray.join()}`)
      } catch (err) {
        log.warn(`npm.exclude not updated, ${utils.getErrorMessage(err)}`)
      }
    }
  }

  // --------------------------------------------------------------------------

  /**
   * The active build configuration, if any.
   */
  get activeConfiguration(): DataNodeConfiguration | undefined {
    return this.#activeConfiguration
  }

  /**
   * Remember which build configuration is active, and inform the features
   * that show it.
   *
   * @param configuration - The active one, or `undefined` if there is none.
   * @param source - Why it is set.
   */
  setActiveConfiguration(
    configuration: DataNodeConfiguration | undefined,
    source: ActiveConfigurationSource = 'refresh'
  ): void {
    if (source !== 'refresh' || configuration !== this.#activeConfiguration) {
      this.#activeConfiguration = configuration
      this.#activeConfigurationEmitter.fire(source)
    }
  }

  // --------------------------------------------------------------------------

  /**
   * Register a watcher to refresh the explorer when packages change.
   */
  registerPackageJsonWatcher(): void {
    const log = this.log

    // Register only once.
    if (
      this.watcherPackageJson === undefined &&
      vscode.workspace.workspaceFolders !== undefined
    ) {
      log.trace('registerPackageJsonWatcher()')
      const watcherPackageJson =
        vscode.workspace.createFileSystemWatcher('**/package.json')
      const handle = (eventName: string) =>
        this.guard('Refresh', (e: vscode.Uri) => {
          if (this.#isSearchedPackageJson(e)) {
            log.trace(`${eventName}() ${e.fsPath}`)
            this.#scheduleRefresh()
          }
        })
      watcherPackageJson.onDidChange(handle('onDidChange'))
      watcherPackageJson.onDidDelete(handle('onDidDelete'))
      watcherPackageJson.onDidCreate(handle('onDidCreate'))
      this.vscodeContext.subscriptions.push(watcherPackageJson)

      this.watcherPackageJson = watcherPackageJson
    }
  }

  /**
   * Check whether the search for packages reads a `package.json` file.
   *
   * @remarks
   * It applies the rules of the search: the names of the folders, the
   * `xpack.maxSearchDepthLevel` setting, and the `xpack.exclude` setting.
   * With nested workspace folders, one that reads the file is enough.
   *
   * @param uri - The `package.json` file.
   * @returns `true` if a change of the file may change the data model.
   */
  #isSearchedPackageJson(uri: vscode.Uri): boolean {
    const folderPath = path.dirname(uri.fsPath)

    return (vscode.workspace.workspaceFolders ?? []).some((workspaceFolder) => {
      const relativePath = path.relative(workspaceFolder.uri.fsPath, folderPath)
      const names = relativePath === '' ? [] : relativePath.split(path.sep)
      const configuration = vscode.workspace.getConfiguration(
        'xpack',
        workspaceFolder.uri
      )
      const depth = configuration.get<number>('maxSearchDepthLevel', 3)

      // A path outside the workspace folder starts with `..`, or, for
      // another Windows drive, is absolute.
      return (
        !path.isAbsolute(relativePath) &&
        names.every((name) => utils.isSearchedFolderName(name)) &&
        names.length <= Math.max(depth, 0) &&
        !utils
          .getExcludePatterns(configuration)
          .some((pattern) => utils.testForExclusionPattern(folderPath, pattern))
      )
    })
  }

  /**
   * Refresh after a short delay, which each new call restarts, so that a
   * series of events, as during `xpm install`, starts a single refresh.
   */
  #scheduleRefresh(): void {
    clearTimeout(this.#refreshTimer)
    this.#refreshTimer = setTimeout(() => {
      void this.guard('Refresh', async () => this.refresh())()
    }, refreshDelayMilliseconds)
  }

  /**
   * Register a watcher to detect when the workspace folders change.
   */
  registerWorkspaceFoldersWatcher(): void {
    const log = this.log

    log.trace('registerWorkspaceFoldersWatcher()')
    const watcherWorkspaceFolders =
      vscode.workspace.onDidChangeWorkspaceFolders(
        this.guard('Refresh', async (e: vscode.WorkspaceFoldersChangeEvent) => {
          log.trace(
            'onDidChangeWorkspaceFolders() ' +
              `+${e.added.length.toString()} -${e.removed.length.toString()}`
          )

          this.registerPackageJsonWatcher()
          await this.refresh()
        })
      )
    this.vscodeContext.subscriptions.push(watcherWorkspaceFolders)
  }

  /**
   * Register a watcher to apply the changes of the `xpack` settings
   * without reloading the window.
   */
  registerConfigurationWatcher(): void {
    const watcherConfiguration = vscode.workspace.onDidChangeConfiguration(
      this.guard(
        'Applying the settings',
        async (e: vscode.ConfigurationChangeEvent) => {
          if (e.affectsConfiguration('xpack.loggingLevel')) {
            this.log.level = utils.toLoggerLevel(
              vscode.workspace
                .getConfiguration('xpack')
                .get<LogLevelKey>('loggingLevel', 'info')
            )
          }
          if (e.affectsConfiguration('xpack.autoUpdateNpmExclude')) {
            await this.updateConfigurationNpmExclude()
          }
          if (
            e.affectsConfiguration('xpack.exclude') ||
            e.affectsConfiguration('xpack.intelliSense') ||
            e.affectsConfiguration('xpack.maxSearchDepthLevel')
          ) {
            await this.refresh()
          }
        }
      )
    )
    this.vscodeContext.subscriptions.push(watcherConfiguration)
  }

  // --------------------------------------------------------------------------

  /**
   * Stop the pending and running refreshes.
   *
   * @remarks
   * Called at deactivation, before VS Code disposes the features, which
   * are in the subscriptions of the extension context.
   */
  dispose(): void {
    clearTimeout(this.#refreshTimer)

    // Abandon the refreshes still in progress.
    this.dataCandidates.forEach((data) => {
      data.cancellation.cancel()
    })

    this.#activeConfigurationEmitter.dispose()
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
