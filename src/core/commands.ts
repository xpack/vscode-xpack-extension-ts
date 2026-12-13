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

/**
 *
 * Commands are defined in package.json as
 * - `contributes.commands` - global definitions
 * - `contributes.menus.commandPalette` - what is shown in the palette
 * - `contributes.menus.'view/title'` - appear in the view title
 * - `contributes.menus.'view/item/context'` - icons associated with tree items
 *
 * For details see:
 * https://code.visualstudio.com/api/references/contribution-points#contributes.menus
 */

import * as os from 'node:os'
import * as path from 'node:path'

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import { ExtensionManager, BuildConfigurationPick } from './manager.js'

import {
  TreeItem,
  TreeItemXpmAction,
  TreeItemNpmCommand,
  TreeItemConfiguration,
  TreeItemPackage,
  TreeItemNpmScript,
  TreeItemXpmCommand,
} from './explorer.js'

import * as utils from '../functions/utils.js'
import { DataNodeConfiguration } from './data-model.js'

// ----------------------------------------------------------------------------

/**
 * A class to manage commands.
 */
export class Commands implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  // Factory method pattern.
  static register(extensionManager: ExtensionManager): Commands {
    const _commands = new Commands(extensionManager)
    extensionManager.vscodeContext.subscriptions.push(_commands)

    const log = extensionManager.log

    // Add possible async calls here.

    log.trace('Commands object created')
    return _commands
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger

  readonly manager: ExtensionManager
  private _buildConfigurationPicks: BuildConfigurationPick[] | undefined

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(manager: ExtensionManager) {
    this.manager = manager
    this.log = manager.log

    // eslint-disable-next-line @typescript-eslint/require-await
    manager.addCallbackRefresh(async () => {
      this.clearConfigurationPicks()
    })

    const context: vscode.ExtensionContext = manager.vscodeContext

    const commands: [string, (item: TreeItem) => Promise<void>][] = [
      ['xpack.treeViewRefresh', () => this.refreshTreeView()],
      [
        'xpack.showLog',
        // eslint-disable-next-line @typescript-eslint/require-await
        async () => {
          manager.showLog()
        },
      ],
      ['xpack.runNpmScript', (item) => this.runNpmScript(item)],
      ['xpack.copyNpmScript', (item) => this.copyNpmScript(item)],
      ['xpack.runNpmCommand', (item) => this.runNpmCommand(item)],
      ['xpack.copyNpmCommand', (item) => this.copyNpmCommand(item)],
      ['xpack.runXpmAction', (item) => this.runXpmAction(item)],
      ['xpack.copyXpmAction', (item) => this.copyXpmAction(item)],
      ['xpack.runXpmCommand', (item) => this.runXpmCommand(item)],
      ['xpack.copyXpmCommand', (item) => this.copyXpmCommand(item)],
      ['xpack.createProjectEmpty', () => this.createProjectEmpty()],
      ['xpack.createProjectHelloQuick', () => this.createProjectHelloQuick()],
      ['xpack.createProjectHello', () => this.createProjectHello()],
      ['xpack.createProjectHelloQemu', () => this.createProjectHelloQemu()],
    ]

    // Not contributed, only invoked by clicking on the tree items.
    context.subscriptions.push(
      vscode.commands.registerCommand(
        'xpack.openDefinition',
        manager.guard(
          'Command xpack.openDefinition',
          (packageJsonPath: string, jsonPaths: string[][]) =>
            this.openDefinition(packageJsonPath, jsonPaths)
        )
      )
    )

    for (const [id, handler] of commands) {
      context.subscriptions.push(
        vscode.commands.registerCommand(
          id,
          manager.guard(`Command ${id}`, handler)
        )
      )
    }
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Open a `package.json` and select the name of a definition.
   *
   * @remarks
   * The position is searched in the current text of the document, so
   * that it is right even if the file changed since the last refresh.
   *
   * @param packageJsonPath - The absolute path of the file.
   * @param jsonPaths - The possible locations, in the order of
   * preference; if none is found, the file is only opened.
   * @returns A promise that resolves when the file is shown.
   */
  async openDefinition(
    packageJsonPath: string,
    jsonPaths: string[][]
  ): Promise<void> {
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.file(packageJsonPath)
    )
    const found = utils.findJsonProperty(document.getText(), jsonPaths)
    const selection =
      found === undefined
        ? undefined
        : new vscode.Range(
            document.positionAt(found.offset),
            document.positionAt(found.offset + found.length)
          )

    await vscode.window.showTextDocument(
      document,
      selection === undefined ? {} : { selection }
    )
  }

  /**
   * Refresh the explorer tree view.
   */
  async refreshTreeView(): Promise<void> {
    const log = this.log

    log.trace('Command.refreshTreeView()')
    await this.manager.refresh()
  }

  /**
   * Run a npm script.
   *
   * @param treeItem - When invoked by the tree viewer it gets the
   * TreeItem where the invocation occurred.
   *
   * Errors trigger a generic message, and the exceptions are not
   * reflected in the output, so better use log messages.
   */
  async runNpmScript(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.runNpmScript()')
    if (treeItem instanceof TreeItemNpmScript) {
      // if (treeItem.task === undefined) {
      //   log.debug('runXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)
      await treeItem.runTask()
    } else {
      log.debug('runNpmScript(): treeItem not yet implemented')
    }
  }

  async copyNpmScript(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.copyNpmScript()')
    if (treeItem instanceof TreeItemNpmScript) {
      // if (treeItem.task === undefined) {
      //   log.debug('copyXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)

      let node = treeItem.parent
      while (!(node instanceof TreeItemPackage)) {
        node = node.parent
      }

      const projectFolderPath = node.dataNode.folderPath

      const command =
        `npm --prefix ${utils.quoteForShell(projectFolderPath)} ` +
        `run ${utils.quoteForShell(treeItem.name)}`
      log.trace(command)
      await vscode.env.clipboard.writeText(command)
    } else {
      log.debug('copyNpmScript(): treeItem not yet implemented')
    }
  }

  /**
   * Run a command.
   *
   * @param treeItem - When invoked by the tree viewer it gets the
   * TreeItem where the invocation occurred.
   */
  async runNpmCommand(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.runNpmCommand()')
    if (treeItem instanceof TreeItemNpmCommand) {
      // if (treeItem.task === undefined) {
      //   log.debug('runNpmCommand(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)
      await treeItem.runTask()
    } else {
      log.debug('runNpmCommand(): treeItem not yet implemented')
    }
  }

  async copyNpmCommand(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.copyNpmCommand()')
    if (treeItem instanceof TreeItemNpmCommand) {
      // if (treeItem.task === undefined) {
      //   log.debug('copyXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)

      let node = treeItem.parent
      while (!(node instanceof TreeItemPackage)) {
        node = node.parent
      }

      const projectFolderPath = node.dataNode.folderPath

      // The command name is like `npm install` or `xpm install`.
      const command =
        `npm --prefix ${utils.quoteForShell(projectFolderPath)} ` +
        treeItem.name
      log.trace(command)
      await vscode.env.clipboard.writeText(command)
    } else {
      log.debug('copyNpmCommand(): treeItem not yet implemented')
    }
  }

  /**
   * Run an xpm action.
   *
   * @param treeItem - When invoked by the tree viewer it gets the
   * TreeItem where the invocation occurred.
   *
   * Errors trigger a generic message, and the exceptions are not
   * reflected in the output, so better use log messages.
   */
  async runXpmAction(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.runXpmAction()')
    if (treeItem instanceof TreeItemXpmAction) {
      // if (treeItem.task === undefined) {
      //   log.debug('runXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)
      await treeItem.runTask()
    } else {
      log.debug('runXpmAction(): treeItem not yet implemented')
    }
  }

  async copyXpmAction(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.copyXpmAction()')
    if (treeItem instanceof TreeItemXpmAction) {
      // if (treeItem.task === undefined) {
      //   log.debug('copyXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)
      let command = `xpm run ${utils.quoteForShell(treeItem.name)}`
      if (treeItem.parent instanceof TreeItemConfiguration) {
        command += ` --config ${utils.quoteForShell(treeItem.parent.name)}`
      }

      let node = treeItem.parent
      while (!(node instanceof TreeItemPackage)) {
        node = node.parent
      }

      const projectFolderPath = node.dataNode.folderPath

      command += ` -C ${utils.quoteForShell(projectFolderPath)}`
      log.trace(command)
      await vscode.env.clipboard.writeText(command)
    } else {
      log.debug('copyXpmAction(): treeItem not yet implemented')
    }
  }

  /**
   * Run an xpm command.
   *
   * @param treeItem - When invoked by the tree viewer it gets the
   * TreeItem where the invocation occurred.
   */
  async runXpmCommand(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.runXpmCommand()')
    if (treeItem instanceof TreeItemXpmCommand) {
      // if (treeItem.task === undefined) {
      //   log.debug('runNpmCommand(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)
      await treeItem.runTask()
    } else {
      log.debug('runXpmCommand(): treeItem not yet implemented')
    }
  }

  async copyXpmCommand(treeItem: TreeItem): Promise<void> {
    const log = this.log

    log.trace('Command.copyXpmCommand()')
    if (treeItem instanceof TreeItemXpmCommand) {
      // if (treeItem.task === undefined) {
      //   log.debug('copyXpmAction(): inconsistent treeItem, no task')
      //   return
      // }
      log.trace(treeItem.task.execution)

      let node = treeItem.parent
      while (!(node instanceof TreeItemPackage)) {
        node = node.parent
      }

      const projectFolderPath = node.dataNode.folderPath

      // The command name is like `npm install` or `xpm install`.
      const command =
        `xpm ${treeItem.name} ` + `-C ${utils.quoteForShell(projectFolderPath)}`
      log.trace(command)
      await vscode.env.clipboard.writeText(command)
    } else {
      log.debug('copyXpmCommand(): treeItem not yet implemented')
    }
  }

  async selectBuildConfiguration(): Promise<void> {
    const log = this.log

    log.trace('Command.selectBuildConfiguration()')

    this._buildConfigurationPicks ??= this.manager.data.xpmConfigurations.map(
      (dataNode: DataNodeConfiguration) => {
        return new BuildConfigurationPick(dataNode)
      }
    )
    const pick = await vscode.window.showQuickPick<BuildConfigurationPick>(
      this._buildConfigurationPicks,
      {
        placeHolder:
          'Select the build configuration for IntelliSense ' +
          '(not yet functional)',
      }
    )

    log.trace(pick)
    if (pick !== undefined) {
      this.manager.setBuildConfiguration(pick.dataNode)
    }
  }

  async createProjectEmpty(): Promise<void> {
    const log = this.log

    log.trace('Command.createProjectEmpty()')

    await this.#createXpmProject(['init'])
  }

  async createProjectHelloQuick(): Promise<void> {
    const log = this.log

    log.trace('Command.createProjectHelloQuick()')

    await this.#createXpmProject([
      'init',
      '--template',
      '@xpack/hello-world-template@latest',
      '--property',
      'language=cpp',
    ])
  }

  async createProjectHello(): Promise<void> {
    const log = this.log

    log.trace('Command.createProjectHello()')

    await this.#createXpmProject([
      'init',
      '--template',
      '@xpack/hello-world-template@latest',
    ])
  }

  async createProjectHelloQemu(): Promise<void> {
    const log = this.log

    log.trace('Command.createProjectHelloQemu()')

    await this.#createXpmProject([
      'init',
      '--template',
      '@micro-os-plus/hello-world-qemu-template@latest',
    ])
  }

  async #createXpmProject(commandArguments: string[]): Promise<void> {
    const log = this.log

    log.trace('Command._createProject()')

    const homeUri = vscode.Uri.file(os.homedir())
    const defaultUri =
      vscode.workspace.workspaceFolders != null &&
      vscode.workspace.workspaceFolders.length > 0
        ? vscode.Uri.file(vscode.workspace.workspaceFolders[0].uri.fsPath)
        : homeUri

    const uris = await vscode.window.showOpenDialog({
      title: 'Choose Folder', // Not used on macOS
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
    })

    if (uris === undefined) {
      return
    }

    const folderUri = uris[0]
    log.trace(folderUri.fsPath)

    if (await utils.pathExists(path.join(folderUri.fsPath, 'package.json'))) {
      await vscode.window.showErrorMessage(
        `xPack: '${folderUri.fsPath}' already has a package.json, ` +
          'choose a folder without one.'
      )
      return
    }

    const xpmProgramName = 'xpm'
    const taskLabel = [xpmProgramName, ...commandArguments].join(' ')

    const task = utils.createTask({
      programName: xpmProgramName,
      commandArguments,
      scope: vscode.TaskScope.Workspace,
      folderPath: folderUri.fsPath,
      taskLabel,
      taskDefinition: { type: 'xPack' },
      log,
    })

    const exitCode = await this.#runTaskToEnd(task)
    log.debug(`'${taskLabel}' exit code: ${String(exitCode)}`)

    if (exitCode !== 0) {
      await vscode.window.showErrorMessage(
        'xPack: the project was not created; see the task terminal. ' +
          'Check that xpm is installed (npm install --global xpm).'
      )
      return
    }

    await this.#offerToOpen(folderUri)
  }

  /**
   * Execute a task and wait for it to end.
   *
   * @param task - The task.
   * @returns A promise that resolves to the exit code of the process, or
   * to `undefined` if the task was terminated or did not start one.
   */
  async #runTaskToEnd(task: vscode.Task): Promise<number | undefined> {
    const exitCodes = new Map<vscode.TaskExecution, number | undefined>()
    const ended = new Set<vscode.TaskExecution>()
    const subscriptions: vscode.Disposable[] = []
    let execution: vscode.TaskExecution | undefined

    try {
      return await new Promise((resolve, reject) => {
        // The events may arrive before executeTask() returns.
        const resolveIfEnded = (): void => {
          if (execution !== undefined && ended.has(execution)) {
            resolve(exitCodes.get(execution))
          }
        }
        subscriptions.push(
          vscode.tasks.onDidEndTaskProcess((event) => {
            exitCodes.set(event.execution, event.exitCode)
          }),
          vscode.tasks.onDidEndTask((event) => {
            ended.add(event.execution)
            resolveIfEnded()
          })
        )
        vscode.tasks.executeTask(task).then((value) => {
          execution = value
          resolveIfEnded()
        }, reject)
      })
    } finally {
      subscriptions.forEach((subscription) => {
        subscription.dispose()
      })
    }
  }

  /**
   * After a project is created in a folder that is not part of the
   * workspace, ask whether to open it.
   *
   * @param folderUri - The folder of the new project.
   * @returns A promise that resolves when the choice is carried out.
   */
  async #offerToOpen(folderUri: vscode.Uri): Promise<void> {
    if (vscode.workspace.getWorkspaceFolder(folderUri) !== undefined) {
      return
    }

    const openItem = 'Open Folder'
    const addItem = 'Add to Workspace'
    const choice = await vscode.window.showInformationMessage(
      `xPack: the project was created in '${folderUri.fsPath}'.`,
      openItem,
      addItem
    )
    if (choice === openItem) {
      await vscode.commands.executeCommand('vscode.openFolder', folderUri)
    } else if (choice === addItem) {
      const start = vscode.workspace.workspaceFolders?.length ?? 0
      vscode.workspace.updateWorkspaceFolders(start, 0, { uri: folderUri })
    }
  }

  // --------------------------------------------------------------------------

  /**
   * Forget the build configurations offered for selection, since a new
   * data model may have others.
   */
  clearConfigurationPicks(): void {
    const log = this.log

    log.trace('Commands.clearConfigurationPicks()')

    this._buildConfigurationPicks = undefined
  }

  // --------------------------------------------------------------------------

  dispose(): void {
    // Nothing to do.
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
