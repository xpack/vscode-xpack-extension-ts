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

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import * as utils from '../functions/utils.js'

import { DataModel, DataNodeConfiguration } from './data-model.js'

import { AsyncVoidFunction } from './definitions.js'

// ----------------------------------------------------------------------------

export class ExtensionManager implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Members.

  vscodeContext: vscode.ExtensionContext
  log: Logger

  callbacksRefresh: AsyncVoidFunction[] = []

  data: DataModel
  dataCandidates = new Set<DataModel>()

  /** Completes when the models queued for publication are published. */
  #publicationQueue: Promise<void> = Promise.resolve()

  watcherPackageJson: vscode.FileSystemWatcher | undefined

  selectedBuildConfiguration: DataNodeConfiguration | undefined

  subscriptions: vscode.Disposable[] = []

  onSelectBuildConfiguration: vscode.EventEmitter<DataNodeConfiguration> =
    new vscode.EventEmitter<DataNodeConfiguration>()

  maxSearchDepthLevel: number

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(context: vscode.ExtensionContext, log: Logger) {
    this.vscodeContext = context
    this.log = log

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

    this.maxSearchDepthLevel = vscode.workspace
      .getConfiguration('xpack')
      .get<number>('maxSearchDepthLevel', 3)
    log.trace(`maxSearchDepthLevel = ${this.maxSearchDepthLevel.toString()}`)
    this.data = new DataModel({
      log: this.log,
      maxSearchDepth: this.maxSearchDepthLevel,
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

  addCallbackRefresh(func: AsyncVoidFunction): void {
    this.callbacksRefresh.push(func)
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
      maxSearchDepth: this.maxSearchDepthLevel,
      shouldYield: !isActivation,
    })
    this.dataCandidates.add(data)

    // Start the tree creation process; it might not be ready
    // before another request comes.
    try {
      await data.createTree()
    } catch (err) {
      // Keep the current data.
      this.dataCandidates.delete(data)
      data.cancellation.dispose()
      log.error(`Refresh failed, ${(err as Error).message}`)
      return
    }

    // Publish one model at a time, so that the callbacks of two refreshes
    // never overlap.
    const publication = this.#publicationQueue.then(async () => {
      await this.#publish(data)
      log.debug(
        `Refresh completed in ${(performance.now() - startTime).toFixed(0)} ms`
      )
    })
    this.#publicationQueue = publication.catch((err: unknown) => {
      log.error(`Refresh failed, ${(err as Error).message}`)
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

    // Use loop, not async Promise.all(), to preserve the order.
    for (const func of this.callbacksRefresh) {
      try {
        await func()
      } catch (err) {
        // The failure of one feature must not affect the others.
        log.error(`Refresh callback failed, ${(err as Error).message}`)
      }
    }

    // Enable the explorer only if there were xPacks identified.
    await vscode.commands.executeCommand(
      'setContext',
      'xpack:showScriptExplorer',
      this.data.packages.length > 0
    )
    log.debug(
      'Explorer ' + (this.data.packages.length > 0 ? 'shown' : 'hidden')
    )
  }

  // --------------------------------------------------------------------------

  async updateConfigurationNpmExclude(): Promise<void> {
    const log = this.log

    if (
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
    const isGlobal =
      inspectedValue !== undefined &&
      inspectedValue.workspaceValue === undefined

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
      await npm.update('exclude', newArray, isGlobal)
      log.info(`npm.exclude=${newArray.join()}`)
    }
  }

  // --------------------------------------------------------------------------

  // Currently not used.
  setBuildConfiguration(treeNode: DataNodeConfiguration): void {
    this.selectedBuildConfiguration = treeNode

    this.onSelectBuildConfiguration.fire(treeNode)
  }

  /**
   * Register listeners to refresh the explorer when packages change.
   */
  registerPackageJsonWatchers(): void {
    const log = this.log

    // Register only once.
    if (
      this.watcherPackageJson === undefined &&
      vscode.workspace.workspaceFolders !== undefined
    ) {
      log.trace('registerPackageJsonWatchers()')
      const watcherPackageJson =
        vscode.workspace.createFileSystemWatcher('**/package.json')
      watcherPackageJson.onDidChange(async (e): Promise<void> => {
        log.trace(`onDidChange() ${e.fsPath}`)
        await this.refresh()
      })
      watcherPackageJson.onDidDelete(async (e): Promise<void> => {
        log.trace(`onDidDelete() ${e.fsPath}`)
        await this.refresh()
      })
      watcherPackageJson.onDidCreate(async (e): Promise<void> => {
        log.trace(`onDidCreate() ${e.fsPath}`)
        await this.refresh()
      })
      this.vscodeContext.subscriptions.push(watcherPackageJson)

      this.watcherPackageJson = watcherPackageJson
    }
  }

  /**
   * Register a watcher to detect when the workspace folders change.
   */
  registerWorkspaceFoldersWatcher(): void {
    const log = this.log

    log.trace('registerWor kspaceFoldersWatcher()')
    const watcherWorkspaceFolders =
      vscode.workspace.onDidChangeWorkspaceFolders(async (e) => {
        log.trace(
          'onDidChangeWorkspaceFolders() ' +
            `+${e.added.length.toString()} -${e.removed.length.toString()}`
        )

        this.registerPackageJsonWatchers()
        await this.refresh()
      })
    this.vscodeContext.subscriptions.push(watcherWorkspaceFolders)
  }

  // --------------------------------------------------------------------------

  async dispose(): Promise<void> {
    // Abandon the refreshes still in progress.
    this.dataCandidates.forEach((data) => {
      data.cancellation.cancel()
    })

    for (const element of this.subscriptions) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const object = element.dispose()
      if (utils.isPromise(object)) {
        await object
      }
    }

    this.onSelectBuildConfiguration.dispose()
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
// Not yet used, the C/C++ configuration picker is used instead.

export class BuildConfigurationPick implements vscode.QuickPickItem {
  // --------------------------------------------------------------------------
  // Members.

  label: string
  description?: string
  dataNode: DataNodeConfiguration

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(dataNode: DataNodeConfiguration) {
    this.label = dataNode.name
    const relativePath = dataNode.parent.name
    if (relativePath !== '') {
      this.description = `(${relativePath})`
    }
    this.dataNode = dataNode
  }
}

// ----------------------------------------------------------------------------
