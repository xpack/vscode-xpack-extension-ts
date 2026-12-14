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
 * To locate commands use:
 * - `view == xPackActions` (set via createTreeView())
 * - `viewItem == <value>` (set via treeItem.contextValue), where the
 *   value is one of `package`, `configuration`, `invalidConfiguration`,
 *   `npmScript`, `npmCommand`, `xpmAction`, `xpmCommand`, or `problem`
 */

import * as path from 'node:path'

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import * as xpmLib from '@xpack/xpm-lib'

import { ExtensionManager } from './manager.js'

import {
  DataNodeXpmAction,
  DataNodeNpmCommand,
  DataNodeConfiguration,
  DataNodePackage,
  DataNodeNpmScript,
  DataNodeRunnable,
  DataNodeWorkspaceFolder,
  DataNodeXpmCommand,
  InvalidConfiguration,
  PackageProblem,
} from './data-model.js'
import { buildActionName } from './definitions.js'

import { packageJsonFileName } from './definitions.js'

import * as utils from '../functions/utils.js'

// ----------------------------------------------------------------------------

/**
 * With more build configurations than this, the active one also has an
 * entry at the top of the tree, unless the user decides otherwise.
 */
const fewConfigurationsLimit = 4

type ActionsTree = (
  | TreeItemActiveConfiguration
  | TreeItemWorkspaceFolder
  | TreeItemPackage
  | TreeItemProblem
)[]
type TreeItemRunnableParent = TreeItemPackage | TreeItemConfiguration
type TreeItemPackageChild =
  | TreeItemNpmScript
  | TreeItemNpmCommand
  | TreeItemXpmAction
  | TreeItemXpmCommand
  | TreeItemConfiguration
  | TreeItemInvalidConfiguration
  | TreeItemProblem
type TreeItemConfigurationChild = TreeItemXpmCommand | TreeItemXpmAction

// ----------------------------------------------------------------------------

export class Explorer implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  static register(manager: ExtensionManager): Explorer {
    const _explorer = new Explorer(manager)
    manager.vscodeContext.subscriptions.push(_explorer)

    const log = manager.log

    // Add possible async calls here.

    log.trace('Explorer object created')
    return _explorer
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger

  private readonly _treeDataProvider: XpackTreeDataProvider
  private readonly _treeView: vscode.TreeView<TreeItem>

  /** Whether the chosen configuration is still to be shown in the view. */
  private _isRevealPending = false

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(readonly manager: ExtensionManager) {
    this.log = manager.log

    const log = this.log

    this._treeDataProvider = new XpackTreeDataProvider(manager)

    // eslint-disable-next-line @typescript-eslint/require-await
    manager.addCallbackRefresh('Explorer', async () => {
      this._treeDataProvider.refresh()
    })

    this._treeView = vscode.window.createTreeView('xPackActions', {
      treeDataProvider: this._treeDataProvider,
      showCollapseAll: true,
    })
    log.trace('tree view xPackActions registered')

    const reveal = manager.guard('Reveal', () => this._revealActive())
    manager.vscodeContext.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('xpack.showActiveConfigurationAtTop')) {
          this._treeDataProvider.refresh()
        }
      }),
      manager.onDidChangeActiveConfiguration((source) => {
        this._treeDataProvider.refresh()
        // Not scrolled after a choice in the tree, the user is working in it.
        if (source === 'list') {
          this._isRevealPending = true
          void reveal()
        }
      }),
      this._treeView.onDidChangeVisibility(() => {
        void reveal()
      })
    )
  }

  // --------------------------------------------------------------------------
  // Methods.

  dispose(): void {
    this._treeView.dispose()
    this._treeDataProvider.dispose()
  }

  // --------------------------------------------------------------------------
  // Private methods.

  /**
   * Select the entry of the configuration that the user has chosen and
   * scroll to it, without moving the focus. A hidden view is not opened;
   * this is done when it becomes visible.
   *
   * @returns A promise that resolves when the item is shown.
   */
  private async _revealActive(): Promise<void> {
    if (!this._isRevealPending || !this._treeView.visible) {
      return
    }
    this._isRevealPending = false

    const item = this._treeDataProvider.findActiveEntry()
    if (item !== undefined) {
      await this._treeView.reveal(item, { select: true, focus: false })
    }
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------

/**
 * Base class for all tree items.
 *
 * @description
 * Makes sure that all classes have a parent and implement get children(),
 * to simplify the data provider.
 */
export class TreeItem extends vscode.TreeItem {
  // --------------------------------------------------------------------------
  // Members.

  readonly name: string
  readonly parent: TreeItem | null = null

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    name: string
  ) {
    super(label, collapsibleState)

    this.name = name
  }

  // --------------------------------------------------------------------------
  // Getters & Setters.

  get children(): TreeItem[] {
    return []
  }
}

/**
 * Create the command which shows where an item is defined.
 *
 * @param packageItem - The item of the package that defines it.
 * @param jsonPath - The names of the properties of `package.json` that
 * lead to the definition.
 * @returns The command to run when the item is clicked.
 */
function openDefinitionCommand(
  packageItem: TreeItemPackage,
  jsonPath: readonly string[]
): vscode.Command {
  return {
    title: 'Open Definition',
    command: 'xpack.openDefinition',
    arguments: [packageItem.packageJsonPath, jsonPath],
  }
}

// ----------------------------------------------------------------------------

export class TreeItemWorkspaceFolder extends TreeItem {
  // --------------------------------------------------------------------------
  // Members.
  readonly packages: TreeItemPackage[] = []

  /** The problems of the folders whose packages are not listed. */
  problems: TreeItemProblem[] = []

  constructor(dataNode: DataNodeWorkspaceFolder) {
    super(
      dataNode.folderName,
      vscode.TreeItemCollapsibleState.Expanded,
      dataNode.folderName
    )
  }

  get children(): TreeItem[] {
    return [...this.packages, ...this.problems]
  }

  addPackage(treeItemPackage: TreeItemPackage) {
    this.packages.push(treeItemPackage)
  }
}

// ----------------------------------------------------------------------------

export class TreeItemPackage extends TreeItem {
  // --------------------------------------------------------------------------
  // Members.

  // Inherit the null parent and name.
  readonly packageJsonPath: string

  readonly npmScripts: TreeItemNpmScript[] = []
  readonly npmCommands: TreeItemNpmCommand[] = []

  readonly xpmActions: TreeItemXpmAction[] = []
  readonly xpmCommands: TreeItemXpmCommand[] = []

  readonly xpmConfigurations: TreeItemConfiguration[] = []
  readonly invalidConfigurations: TreeItemInvalidConfiguration[] = []
  problems: TreeItemProblem[] = []

  readonly dataNode: DataNodePackage

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(dataNode: DataNodePackage) {
    super(
      path.join(dataNode.folderRelativePath, packageJsonFileName),
      vscode.TreeItemCollapsibleState.Expanded,
      dataNode.name
    )

    this.packageJsonPath = path.join(dataNode.folderPath, packageJsonFileName)
    this.dataNode = dataNode

    const jsonPackage: xpmLib.JsonNpmPackage = dataNode.jsonPackage
    const jsonPackageName: string = jsonPackage.name ?? 'name?'
    const jsonPackageVersion: string = jsonPackage.version ?? 'version?'

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    // Tree item properties.
    this.iconPath = new vscode.ThemeIcon('json')
    this.resourceUri = vscode.Uri.file(this.packageJsonPath)
    this.tooltip =
      `The '${jsonPackageName}@${jsonPackageVersion}' package at ` +
      `'${this.packageJsonPath}'`
    this.contextValue = 'package'
    this.description = `(${jsonPackageName})`
  }

  // --------------------------------------------------------------------------
  // Getters & setters.

  get children(): TreeItemPackageChild[] {
    return [
      ...this.npmScripts,
      ...this.npmCommands,
      ...this.xpmActions,
      ...this.xpmCommands,
      ...this.xpmConfigurations,
      ...this.invalidConfigurations,
      ...this.problems,
    ]
  }

  get package(): this {
    return this
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Add the item of an npm script of the package.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addNpmScript(dataNode: DataNodeNpmScript): TreeItemNpmScript {
    const treeItem = new TreeItemNpmScript(dataNode, this)
    this.npmScripts.push(treeItem)
    return treeItem
  }

  /**
   * Add the item of an npm command of the package.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addNpmCommand(dataNode: DataNodeNpmCommand): TreeItemNpmCommand {
    const treeItem = new TreeItemNpmCommand(dataNode, this)
    this.npmCommands.push(treeItem)
    return treeItem
  }

  /**
   * Add the item of an xpm action of the package.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addXpmAction(dataNode: DataNodeXpmAction): TreeItemXpmAction {
    const treeItem = new TreeItemXpmAction(dataNode, this)
    this.xpmActions.push(treeItem)
    return treeItem
  }

  /**
   * Add the item of an xpm command of the package.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addXpmCommand(dataNode: DataNodeXpmCommand): TreeItemXpmCommand {
    const treeItem = new TreeItemXpmCommand(dataNode, this)
    this.xpmCommands.push(treeItem)
    return treeItem
  }

  addConfiguration(dataNode: DataNodeConfiguration): TreeItemConfiguration {
    const treeItem = new TreeItemConfiguration(dataNode, this)
    this.xpmConfigurations.push(treeItem)
    return treeItem
  }
}

// ----------------------------------------------------------------------------

/**
 * An item that can be run as a task, or copied as a command line.
 */
export abstract class TreeItemRunnable extends TreeItem {
  // --------------------------------------------------------------------------
  // Members.

  /** The node in the data model, which creates the task. */
  readonly dataNode: DataNodeRunnable

  /** The item of the package, or of the build configuration. */
  readonly parent: TreeItemRunnableParent

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the item of a runnable node; the task is created only when
   * the item is run.
   *
   * @param dataNode - The node in the data model.
   * @param parent - The item of the package, or of the build
   * configuration.
   */
  constructor(dataNode: DataNodeRunnable, parent: TreeItemRunnableParent) {
    super(dataNode.name, vscode.TreeItemCollapsibleState.None, dataNode.name)

    this.parent = parent
    this.dataNode = dataNode

    let packageJsonPath = ''
    if (parent.name !== '') {
      if (parent instanceof TreeItemConfiguration) {
        const relativePath = parent.parent.name
        if (relativePath !== '') {
          this.description = `(${parent.name} - ${relativePath})`
        } else {
          this.description = `(${parent.name})`
        }
        packageJsonPath = parent.parent.packageJsonPath
      } else if (parent instanceof TreeItemPackage) {
        this.description = `(${parent.name})`
        packageJsonPath = parent.packageJsonPath
      }
    } else {
      if (parent instanceof TreeItemConfiguration) {
        const relativePath = parent.parent.name
        if (relativePath !== '') {
          this.description = `(${relativePath})`
        }
        packageJsonPath = parent.parent.packageJsonPath
      } else if (parent instanceof TreeItemPackage) {
        packageJsonPath = parent.packageJsonPath
      }
    }

    // The command to run when clicking the command item in the tree.
    this.command = {
      title: 'Open package.json',
      command: 'vscode.open',
      arguments: [vscode.Uri.file(packageJsonPath)],
    }
  }

  // --------------------------------------------------------------------------
  // Methods.

  /** The command line that does the same as the task, for a terminal. */
  abstract get commandLine(): string

  /** The item of the package that the runnable belongs to. */
  get packageItem(): TreeItemPackage {
    return this.parent instanceof TreeItemConfiguration
      ? this.parent.parent
      : this.parent
  }

  /** The folder of the package, quoted for a command line. */
  protected get quotedFolderPath(): string {
    return utils.quoteForShell(this.packageItem.dataNode.folderPath)
  }

  /**
   * Create the task of the item, and run it.
   *
   * @returns A promise that resolves when the task is started.
   */
  async runTask(): Promise<vscode.TaskExecution> {
    return await vscode.tasks.executeTask(this.dataNode.createTask())
  }
}

// ----------------------------------------------------------------------------

/**
 * The item of an npm script.
 */
export class TreeItemNpmScript extends TreeItemRunnable {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the item of an npm script.
   *
   * @param dataNode - The node in the data model.
   * @param parent - The item of the package, or of the build
   * configuration.
   */
  constructor(dataNode: DataNodeNpmScript, parent: TreeItemRunnableParent) {
    super(dataNode, parent)

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    this.iconPath = new vscode.ThemeIcon('wrench')
    this.tooltip = dataNode.value
    this.contextValue = 'npmScript'
    this.command = openDefinitionCommand(this.packageItem, [
      'scripts',
      dataNode.name,
    ])
  }

  get commandLine(): string {
    const name = utils.quoteForShell(this.name)
    return `npm --prefix ${this.quotedFolderPath} run ${name}`
  }
}

// ----------------------------------------------------------------------------

/**
 * The item of an npm command, such as `install`.
 */
export class TreeItemNpmCommand extends TreeItemRunnable {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the item of an npm command.
   *
   * @param dataNode - The node in the data model.
   * @param parent - The item of the package, or of the build
   * configuration.
   */
  constructor(dataNode: DataNodeNpmCommand, parent: TreeItemRunnableParent) {
    super(dataNode, parent)

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    this.iconPath = new vscode.ThemeIcon('wrench-subaction')
    // The only command is `install`; the name is used to copy it.
    this.label = 'Install npm Dependencies'
    this.tooltip = 'npm ' + dataNode.name
    this.contextValue = 'npmCommand'
  }

  get commandLine(): string {
    return `npm --prefix ${this.quotedFolderPath} ${this.name}`
  }
}

// ----------------------------------------------------------------------------

/**
 * The item of an xpm action.
 */
export class TreeItemXpmAction extends TreeItemRunnable {
  // --------------------------------------------------------------------------
  // Members.

  /** The node in the data model, which also provides the commands. */
  declare readonly dataNode: DataNodeXpmAction

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the item of an xpm action; the tooltip, which shows the
   * commands, is set by {@link XpackTreeDataProvider.resolveTreeItem}.
   *
   * @param dataNode - The node in the data model.
   * @param parent - The item of the package, or of the build
   * configuration.
   */
  constructor(dataNode: DataNodeXpmAction, parent: TreeItemRunnableParent) {
    super(dataNode, parent)

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    // xpm actions have a slightly more complicated icon.
    this.iconPath = new vscode.ThemeIcon('tools')
    this.contextValue = 'xpmAction'

    this.command = openDefinitionCommand(this.packageItem, dataNode.origin)
  }

  get commandLine(): string {
    let command = `xpm run ${utils.quoteForShell(this.name)}`
    if (this.parent instanceof TreeItemConfiguration) {
      command += ` --config ${utils.quoteForShell(this.parent.name)}`
    }
    return `${command} -C ${this.quotedFolderPath}`
  }
}

// ----------------------------------------------------------------------------

/**
 * The item of an xpm command, such as `install`.
 */
export class TreeItemXpmCommand extends TreeItemRunnable {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * Create the item of an xpm command.
   *
   * @param dataNode - The node in the data model.
   * @param parent - The item of the package, or of the build
   * configuration.
   */
  constructor(dataNode: DataNodeXpmCommand, parent: TreeItemRunnableParent) {
    super(dataNode, parent)

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    this.iconPath = new vscode.ThemeIcon('tools')
    // The only command is `install`; the name is used to copy it.
    this.label = 'Install xpm Dependencies'
    this.tooltip = 'xpm ' + dataNode.name
    this.contextValue = 'xpmCommand'
  }

  get commandLine(): string {
    let command = `xpm ${this.name}`
    if (this.parent instanceof TreeItemConfiguration) {
      command += ` --config ${utils.quoteForShell(this.parent.name)}`
    }
    return `${command} -C ${this.quotedFolderPath}`
  }
}

// ----------------------------------------------------------------------------

/**
 * A build configuration that could not be evaluated; it has no actions.
 */
export class TreeItemInvalidConfiguration extends TreeItem {
  override readonly parent: TreeItemPackage

  /**
   * Create the item.
   *
   * @param invalidConfiguration - The name and the error message.
   * @param parent - The item of the package that defines it.
   */
  constructor(
    invalidConfiguration: InvalidConfiguration,
    parent: TreeItemPackage
  ) {
    super(
      invalidConfiguration.name,
      vscode.TreeItemCollapsibleState.None,
      invalidConfiguration.name
    )

    this.parent = parent
    this.iconPath = new vscode.ThemeIcon('error')
    this.tooltip = invalidConfiguration.errorMessage
    this.contextValue = 'invalidConfiguration'
    this.description = 'invalid'
    this.command = openDefinitionCommand(parent, invalidConfiguration.origin)
  }
}

// ----------------------------------------------------------------------------

export class TreeItemConfiguration extends TreeItem {
  // --------------------------------------------------------------------------
  // Members.

  readonly parent: TreeItemPackage
  readonly xpmActions: TreeItemXpmAction[] = []
  readonly xpmCommands: TreeItemXpmCommand[] = []

  readonly dataNode: DataNodeConfiguration

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(dataNode: DataNodeConfiguration, parent: TreeItemPackage) {
    super(
      dataNode.name,
      vscode.TreeItemCollapsibleState.Collapsed,
      dataNode.name
    )

    this.dataNode = dataNode
    this.parent = parent

    const jsonPackage: xpmLib.JsonXpmPackage = parent.dataNode.jsonPackage
    const jsonPackageName: string = jsonPackage.name ?? 'name?'
    const jsonPackageVersion: string = jsonPackage.version ?? 'version?'

    // https://code.visualstudio.com/api/references/icons-in-labels#icon-listing
    // Tree item properties.
    this.iconPath = vscode.ThemeIcon.Folder
    this.tooltip =
      `The ${this.name} build configuration ` +
      `of the '${jsonPackageName}@${jsonPackageVersion}' xpm package`
    this.contextValue = dataNode.xpmActions.some(
      ({ name }) => name === buildActionName
    )
      ? 'buildableConfiguration'
      : 'configuration'
    this.description = `(${jsonPackageName})`
    this.command = openDefinitionCommand(parent, dataNode.origin)

    if (dataNode.errorMessage !== undefined) {
      this.iconPath = new vscode.ThemeIcon('error')
      this.tooltip += `\n${dataNode.errorMessage}`
    }
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Show that the status bar buttons apply to this configuration.
   */
  markActive(): void {
    this.contextValue = 'activeConfiguration'
    // VS Code has no bold labels; a highlight is shown in bold, and coloured.
    this.label = { label: this.name, highlights: [[0, this.name.length]] }
    this.iconPath = new vscode.ThemeIcon('check')
    this.description = `${String(this.description)} - active`
    if (typeof this.tooltip === 'string') {
      this.tooltip += '\nThe active build configuration'
    }
  }

  // --------------------------------------------------------------------------
  // Getters & Setters.

  get children(): TreeItemConfigurationChild[] {
    return [...this.xpmActions, ...this.xpmCommands]
  }

  get package(): TreeItemPackage {
    return this.parent
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Add the item of an xpm action of the build configuration.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addXpmAction(dataNode: DataNodeXpmAction): TreeItemXpmAction {
    const treeItem = new TreeItemXpmAction(dataNode, this)
    this.xpmActions.push(treeItem)
    return treeItem
  }

  /**
   * Add the item of an xpm command of the build configuration.
   *
   * @param dataNode - The node in the data model.
   * @returns The new item.
   */
  addXpmCommand(dataNode: DataNodeXpmCommand): TreeItemXpmCommand {
    const treeItem = new TreeItemXpmCommand(dataNode, this)
    this.xpmCommands.push(treeItem)
    return treeItem
  }
}

// ----------------------------------------------------------------------------

/**
 * A second item of the active build configuration, shown at the top of the
 * tree, to be found without scrolling.
 */
export class TreeItemActiveConfiguration extends TreeItemConfiguration {
  // --------------------------------------------------------------------------
  // Constructor.

  constructor(dataNode: DataNodeConfiguration, parent: TreeItemPackage) {
    super(dataNode, parent)

    this.contextValue = 'activeConfiguration'
    this.label = `Active: ${dataNode.name}`
    this.collapsibleState = vscode.TreeItemCollapsibleState.Expanded
    this.iconPath = new vscode.ThemeIcon('check')
  }
}

// ----------------------------------------------------------------------------

/**
 * A problem of a `package.json`; selecting it opens the file.
 */
export class TreeItemProblem extends TreeItem {
  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * @param problem - The problem.
   * @param label - The text of the item.
   * @param description - The text shown after the label.
   */
  constructor(problem: PackageProblem, label: string, description = '') {
    super(label, vscode.TreeItemCollapsibleState.None, '')

    const packageJsonPath = path.join(problem.folderPath, packageJsonFileName)

    this.contextValue = 'problem'
    this.description = description
    this.iconPath = new vscode.ThemeIcon(problem.severity)
    this.tooltip = `${packageJsonPath}\n${problem.message}`
    this.command = {
      command: 'vscode.open',
      title: 'Open package.json',
      arguments: [vscode.Uri.file(packageJsonPath)],
    }
  }
}

// ----------------------------------------------------------------------------

/**
 * The data provider for the xpm Actions & npm Scripts tree view.
 */
export class XpackTreeDataProvider
  implements vscode.TreeDataProvider<TreeItem>, vscode.Disposable
{
  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger
  readonly manager: ExtensionManager

  // Lazy creation at first use and after Refresh.
  private _tree: ActionsTree | null = null

  // eslint-disable-next-line max-len
  private readonly _onDidChangeTreeDataEmitter: vscode.EventEmitter<TreeItem | null> =
    new vscode.EventEmitter<TreeItem | null>()

  readonly onDidChangeTreeData: vscode.Event<TreeItem | null> =
    this._onDidChangeTreeDataEmitter.event

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(manager: ExtensionManager) {
    this.manager = manager
    this.log = manager.log
  }

  // --------------------------------------------------------------------------
  // Methods.

  dispose(): void {
    this._onDidChangeTreeDataEmitter.dispose()
  }

  /**
   * Create the view tree, based on the data tree.
   *
   * @returns An array of top nodes.
   */
  private _createTree(): ActionsTree {
    const startTime = performance.now()
    const tree = this._createPackageTree()
    const active = this._createActiveEntry(tree)

    this.log.debug(`Tree items created in ${utils.formatElapsed(startTime)}`)
    return active === undefined ? tree : [active, ...tree]
  }

  /**
   * Create the entry of the active build configuration.
   *
   * @param tree - The rest of the tree.
   * @returns The new item, or `undefined` if no configuration is active, or
   * the entry is not wanted.
   */
  private _createActiveEntry(
    tree: ActionsTree
  ): TreeItemActiveConfiguration | undefined {
    const dataNode = this.manager.activeConfiguration
    if (dataNode === undefined || !this._isActiveEntryWanted()) {
      return undefined
    }

    const packageItem = tree
      .flatMap((item) =>
        item instanceof TreeItemWorkspaceFolder ? item.packages : [item]
      )
      .filter((item) => item instanceof TreeItemPackage)
      .find((item) => item.dataNode === dataNode.package)
    if (packageItem === undefined) {
      return undefined
    }

    const entry = new TreeItemActiveConfiguration(dataNode, packageItem)
    this._addXpmActions(dataNode.xpmActions, entry)
    this._addXpmCommands(dataNode.xpmCommands, entry)

    return entry
  }

  /**
   * Check the `xpack.showActiveConfigurationAtTop` setting.
   *
   * @returns With `auto`, `true` if there are many build configurations.
   */
  private _isActiveEntryWanted(): boolean {
    const value = vscode.workspace
      .getConfiguration('xpack')
      .get<string>('showActiveConfigurationAtTop', 'auto')
    if (value === 'auto') {
      const { length } = this.manager.data.xpmConfigurations
      return length > fewConfigurationsLimit
    }
    return value === 'always'
  }

  /**
   * Create the items of the packages, and of the problems.
   *
   * @returns An array of top nodes, without the entry of the active
   * configuration.
   */
  private _createPackageTree(): ActionsTree {
    const log = this.log

    log.trace('XpackTreeDataProvider._createPackageTree()')

    // Basically replicate the data model tree created by the manager.

    if (this.manager.data.workspaceFolders.length > 1) {
      // If multiple workspace folders, the tree has additional levels.
      const tree: TreeItemWorkspaceFolder[] = []
      this.manager.data.workspaceFolders.forEach((dataNodeWorkspaceFolder) => {
        const treeItemWorkspaceFolder = new TreeItemWorkspaceFolder(
          dataNodeWorkspaceFolder
        )
        this._addPackages(
          dataNodeWorkspaceFolder.packages,
          treeItemWorkspaceFolder
        )
        treeItemWorkspaceFolder.problems = this._createUnlistedProblems(
          dataNodeWorkspaceFolder
        )
        // A folder with nothing to show is not listed.
        if (treeItemWorkspaceFolder.children.length > 0) {
          tree.push(treeItemWorkspaceFolder)
        }
      })
      log.trace('items tree created with', tree.length, 'folders')
      return tree
    } else {
      // If a single workspace folder, the tree lists only packages.
      const tree = this.manager.data.packages.map((dataNodePackage) =>
        this._createPackageItem(dataNodePackage)
      )

      log.trace('items tree created with', tree.length, 'packages')
      return [
        ...tree,
        ...this.manager.data.workspaceFolders.flatMap((workspaceFolder) =>
          this._createUnlistedProblems(workspaceFolder)
        ),
      ]
    }
  }

  private _addPackages(
    dataNodePackages: DataNodePackage[],
    parentTreeItem: TreeItemWorkspaceFolder
  ): void {
    dataNodePackages.forEach((dataNodePackage) => {
      parentTreeItem.addPackage(this._createPackageItem(dataNodePackage))
    })
  }

  /**
   * Create the item of a package, with all its children.
   *
   * @param dataNodePackage - The package.
   * @returns The new item.
   */
  private _createPackageItem(
    dataNodePackage: DataNodePackage
  ): TreeItemPackage {
    const treeItemPackage = new TreeItemPackage(dataNodePackage)

    this._addNpmScripts(dataNodePackage.npmScripts, treeItemPackage)
    this._addNpmCommands(dataNodePackage.npmCommands, treeItemPackage)

    this._addXpmActions(dataNodePackage.xpmActions, treeItemPackage)
    this._addXpmCommands(dataNodePackage.xpmCommands, treeItemPackage)

    this._addConfigurations(dataNodePackage.xpmConfigurations, treeItemPackage)
    this._addInvalidConfigurations(dataNodePackage, treeItemPackage)
    this._addProblems(dataNodePackage, treeItemPackage)

    return treeItemPackage
  }

  /**
   * Add the items of the problems of a listed package.
   *
   * @param dataNodePackage - The package.
   * @param parentTreeItem - The item of the package.
   */
  private _addProblems(
    dataNodePackage: DataNodePackage,
    parentTreeItem: TreeItemPackage
  ): void {
    // The build configurations have their own items.
    parentTreeItem.problems = this.manager.data.problems
      .filter(
        (problem) =>
          problem.configurationName === undefined &&
          problem.workspaceFolder === dataNodePackage.parent &&
          problem.folderPath === dataNodePackage.folderPath
      )
      .map((problem) => new TreeItemProblem(problem, problem.message))
  }

  /**
   * Create the items of the problems of the packages that are not listed.
   *
   * @param workspaceFolder - The workspace folder.
   * @returns The items, labelled with the relative path of the file.
   */
  private _createUnlistedProblems(
    workspaceFolder: DataNodeWorkspaceFolder
  ): TreeItemProblem[] {
    return this.manager.data.problems
      .filter(
        (problem) =>
          problem.workspaceFolder === workspaceFolder &&
          !workspaceFolder.packages.some(
            (dataNodePackage) =>
              dataNodePackage.folderPath === problem.folderPath
          )
      )
      .map(
        (problem) =>
          new TreeItemProblem(
            problem,
            path.join(
              path.relative(
                workspaceFolder.workspaceFolder.uri.fsPath,
                problem.folderPath
              ),
              packageJsonFileName
            ),
            problem.message
          )
      )
  }

  /**
   * Add the items of the build configurations that could not be
   * evaluated.
   *
   * @param dataNodePackage - The package.
   * @param parentTreeItem - The item of the package.
   */
  private _addInvalidConfigurations(
    dataNodePackage: DataNodePackage,
    parentTreeItem: TreeItemPackage
  ): void {
    dataNodePackage.invalidConfigurations.forEach((invalidConfiguration) => {
      parentTreeItem.invalidConfigurations.push(
        new TreeItemInvalidConfiguration(invalidConfiguration, parentTreeItem)
      )
    })
  }

  private _addNpmScripts(
    dataNodeScripts: DataNodeNpmScript[],
    parentTreeItem: TreeItemPackage
  ): void {
    dataNodeScripts.forEach((dataNodeNpmScript) => {
      parentTreeItem.addNpmScript(dataNodeNpmScript)
    })
  }

  private _addNpmCommands(
    dataNodeNpmCommands: DataNodeNpmCommand[],
    parentTreeItem: TreeItemPackage
  ): void {
    dataNodeNpmCommands.forEach((dataNodeNpmCommand) => {
      parentTreeItem.addNpmCommand(dataNodeNpmCommand)
    })
  }

  private _addXpmActions(
    dataNodeActions: DataNodeXpmAction[],
    parentTreeItem: TreeItemPackage | TreeItemConfiguration
  ): void {
    dataNodeActions.forEach((dataNodeXpmAction) => {
      parentTreeItem.addXpmAction(dataNodeXpmAction)
    })
  }

  private _addXpmCommands(
    dataNodeXpmCommands: DataNodeXpmCommand[],
    parentTreeItem: TreeItemPackage | TreeItemConfiguration
  ): void {
    dataNodeXpmCommands.forEach((dataNodeXpmCommand) => {
      parentTreeItem.addXpmCommand(dataNodeXpmCommand)
    })
  }

  private _addConfigurations(
    dataNodeConfigurations: DataNodeConfiguration[],
    parentTreeItem: TreeItemPackage
  ): void {
    dataNodeConfigurations.forEach((dataNodeConfiguration) => {
      const treeItemConfiguration = parentTreeItem.addConfiguration(
        dataNodeConfiguration
      )
      if (dataNodeConfiguration === this.manager.activeConfiguration) {
        treeItemConfiguration.markActive()
      }

      this._addXpmActions(
        dataNodeConfiguration.xpmActions,
        treeItemConfiguration
      )

      this._addXpmCommands(
        dataNodeConfiguration.xpmCommands,
        treeItemConfiguration
      )
    })
  }

  // --------------------------------------------------------------------------

  refresh(): void {
    const log = this.log

    log.trace('XpackTreeDataProvider.refresh()')

    this._tree = null
    // Inform the tree that a repaint is necessary.
    this._onDidChangeTreeDataEmitter.fire(null)
  }

  getTreeItem(element: TreeItem): TreeItem {
    // const log = this.log
    // log.trace('getTreeItem', element)
    return element
  }

  /**
   * Set the tooltip of an xpm action, when it is about to be shown.
   *
   * @remarks
   * VS Code calls this method only for the items whose tooltip is not
   * set. The commands of the actions are substituted only here, since
   * the substitution of all of them would delay the tree; an error is
   * shown in the tooltip, and is reported again when the action is run.
   *
   * @param item - The item, as returned by `getTreeItem()`.
   * @param element - The element of the item.
   * @returns A promise that resolves with the item.
   */
  async resolveTreeItem(
    item: vscode.TreeItem,
    element: TreeItem
  ): Promise<vscode.TreeItem> {
    if (element instanceof TreeItemXpmAction && item.tooltip === undefined) {
      try {
        const commands = await element.dataNode.getCommands()
        item.tooltip = commands.join('\n')
      } catch (err) {
        const message = utils.getErrorMessage(err)
        this.log.warn(`${element.packageItem.packageJsonPath}: ${message}`)
        item.tooltip = `Error: ${message}`
      }
    }
    return item
  }

  /**
   * Find the parent of an item; required to reveal items.
   *
   * @remarks
   * Only the entry of the active configuration is revealed, and it is at
   * the top of the tree.
   *
   * @returns Always `null`.
   */
  getParent(): null {
    return null
  }

  /**
   * Find the entry of the active build configuration.
   *
   * @returns The item, or `undefined` if there is none.
   */
  findActiveEntry(): TreeItemActiveConfiguration | undefined {
    return this.getChildren().find(
      (item) => item instanceof TreeItemActiveConfiguration
    )
  }

  getChildren(element?: TreeItem): TreeItem[] {
    // const log = this.log
    // log.trace('getChildren', element)

    // Lazy creation, delay to first use or after 'Refresh'.
    this._tree ??= this._createTree()

    if (element === undefined) {
      return this._tree
    }

    if (element instanceof TreeItem) {
      return element.children
    } else {
      return []
    }
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
