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

// The status bar shows the active build configuration, allows to select
// another one, and has buttons to run its `build`, `run` or `execute`,
// `clean`, and `test` actions.

// ----------------------------------------------------------------------------

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import { ExtensionManager } from './manager.js'
import { DataNodeConfiguration } from './data-model.js'
import { TreeItemConfiguration } from './explorer.js'
import { ActiveConfigurationSource, buildActionName } from './definitions.js'

// ----------------------------------------------------------------------------

/**
 * The actions of the active build configuration that have a button, in the
 * order of the buttons; the configurations without the first one are not
 * listed.
 */
const buttonActions = [
  { button: 'build', actionNames: ['build'], label: 'Build', icon: '$(play)' },
  // Projects use either name for the action which runs the program.
  {
    button: 'run',
    actionNames: ['run', 'execute'],
    label: 'Run',
    icon: '$(rocket)',
  },
  { button: 'clean', actionNames: ['clean'], label: 'Clean', icon: '$(trash)' },
  { button: 'test', actionNames: ['test'], label: 'Test', icon: '$(beaker)' },
] as const

type ButtonName = (typeof buttonActions)[number]['button']

/**
 * The command behind each button.
 */
const buttonCommands: Record<ButtonName, string> = {
  build: 'xpack.buildActiveConfiguration',
  run: 'xpack.runActiveConfiguration',
  clean: 'xpack.cleanActiveConfiguration',
  test: 'xpack.testActiveConfiguration',
}

/**
 * The action that a button runs in a build configuration.
 */
interface ButtonAction {
  /** The name of the action. */
  actionName: string

  /** The task of the action. */
  task: vscode.Task
}

/** The workspace state key of the selected build configuration. */
const stateKey = 'activeBuildConfiguration'

/**
 * A build configuration that has a `build` action.
 */
interface BuildableConfiguration {
  /** The node of the configuration in the data model. */
  dataNode: DataNodeConfiguration

  /** The identification of the configuration, kept between sessions. */
  id: string

  /** The name of the build configuration. */
  name: string

  /**
   * The folder of the package, relative to the workspace folder, preceded
   * by the name of the latter if there are several; may be empty.
   */
  location: string

  /** The heading under which the configuration is listed. */
  group: string

  /** The actions which have a button. */
  actions: Map<ButtonName, ButtonAction>
}

// ----------------------------------------------------------------------------

/**
 * A class to manage the status bar items of the active build
 * configuration.
 */
export class StatusBar implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  // Factory method pattern.
  static register(manager: ExtensionManager): StatusBar {
    const _statusBar = new StatusBar(manager)
    manager.vscodeContext.subscriptions.push(_statusBar)

    manager.log.trace('StatusBar object created')
    return _statusBar
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger
  readonly manager: ExtensionManager

  private readonly _configurationItem: vscode.StatusBarItem
  private readonly _actionItems = new Map<ButtonName, vscode.StatusBarItem>()

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(manager: ExtensionManager) {
    this.manager = manager
    this.log = manager.log

    const { subscriptions } = manager.vscodeContext

    // The priorities keep the two items together.
    this._configurationItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      50
    )
    this._configurationItem.command = 'xpack.selectBuildConfiguration'

    subscriptions.push(this._configurationItem)

    const commands: [string, () => Promise<void>][] = [
      ['xpack.selectBuildConfiguration', () => this.selectBuildConfiguration()],
    ]

    buttonActions.forEach(({ button, label, icon }, index) => {
      const item = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        49 - index
      )
      item.command = buttonCommands[button]
      item.text = `${icon} ${label}`

      this._actionItems.set(button, item)
      subscriptions.push(item)
      commands.push([
        buttonCommands[button],
        () => this.runActiveAction(button),
      ])
    })

    subscriptions.push(
      vscode.commands.registerCommand(
        'xpack.setActiveConfiguration',
        manager.guard(
          'Command xpack.setActiveConfiguration',
          (item: TreeItemConfiguration) => this.setActiveConfiguration(item)
        )
      )
    )

    for (const [id, handler] of commands) {
      subscriptions.push(
        vscode.commands.registerCommand(
          id,
          manager.guard(`Command ${id}`, handler)
        )
      )
    }

    // eslint-disable-next-line @typescript-eslint/require-await
    manager.addCallbackRefresh(async () => {
      this.refresh()
    })
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Show the active build configuration and the buttons of the actions that
   * it has; if no configuration can be listed, hide all items.
   *
   * @param source - Why the configuration is shown.
   */
  refresh(source: ActiveConfigurationSource = 'refresh'): void {
    const log = this.log

    log.trace('StatusBar.refresh()')

    const active = this._findActive(this._findBuildable())
    this.manager.setActiveConfiguration(active?.dataNode, source)

    if (active === undefined) {
      this._configurationItem.hide()
      this._actionItems.forEach((item) => {
        item.hide()
      })
      return
    }

    const { name, location, actions } = active
    const label = location === '' ? name : `${location}: ${name}`
    this._configurationItem.text = `$(tools) ${label}`
    this._configurationItem.tooltip = 'Select the active build configuration'
    this._configurationItem.show()

    this._actionItems.forEach((item, button) => {
      const action = actions.get(button)
      if (action !== undefined) {
        item.tooltip = `Run the ${action.actionName} action of ${label}`
        item.show()
      } else {
        item.hide()
      }
    })
  }

  /**
   * Ask which build configuration to make active, and remember it.
   *
   * @returns A promise that resolves when the choice is stored, or
   * dismissed.
   */
  async selectBuildConfiguration(): Promise<void> {
    const buildable = this._findBuildable()
    if (buildable.length === 0) {
      await this._showNothingToBuild()
      return
    }

    const pick = await vscode.window.showQuickPick(
      this._createPicks(buildable),
      { placeHolder: 'Select the active build configuration' }
    )
    if (pick?.id === undefined) {
      return
    }

    await this.manager.vscodeContext.workspaceState.update(stateKey, pick.id)
    this.refresh('list')
  }

  /**
   * Make a build configuration active, as chosen in the tree view.
   *
   * @param item - The item of the configuration.
   * @returns A promise that resolves when the choice is stored.
   */
  async setActiveConfiguration(item: TreeItemConfiguration): Promise<void> {
    const chosen = this._findBuildable().find(
      ({ dataNode }) => dataNode === item.dataNode
    )
    if (chosen === undefined) {
      return
    }

    await this.manager.vscodeContext.workspaceState.update(stateKey, chosen.id)
    this.refresh('tree')
  }

  /**
   * Run the action of a button, for the active build configuration.
   *
   * @param button - The button.
   * @returns A promise that resolves when the task is started.
   */
  async runActiveAction(button: ButtonName): Promise<void> {
    const active = this._findActive(this._findBuildable())
    if (active === undefined) {
      await this._showNothingToBuild()
      return
    }

    const action = active.actions.get(button)
    if (action === undefined) {
      const names = buttonActions
        .filter((entry) => entry.button === button)
        .flatMap((entry) => entry.actionNames.map((name) => `"${name}"`))
      await vscode.window.showInformationMessage(
        `xPack: the build configuration "${active.name}" has no ` +
          `${names.join(' or ')} action.`
      )
      return
    }

    await vscode.tasks.executeTask(action.task)
  }

  dispose(): void {
    // Nothing to do.
  }

  // --------------------------------------------------------------------------
  // Private methods.

  /**
   * List the build configurations that can be built, in the order of the
   * tree view.
   *
   * @returns The configurations with a `build` action.
   */
  private _findBuildable(): BuildableConfiguration[] {
    const { data } = this.manager
    const isMultiRoot = data.workspaceFolders.length > 1

    // In workspace order, with the packages of each folder sorted; the lists
    // of all packages and configurations depend on which scan ends first.
    return data.workspaceFolders
      .flatMap((workspaceFolder) => workspaceFolder.packages)
      .flatMap((dataNodePackage) => dataNodePackage.xpmConfigurations)
      .flatMap((configuration: DataNodeConfiguration) => {
        const actions = new Map<ButtonName, ButtonAction>()
        for (const { button, actionNames } of buttonActions) {
          // The names are in order of preference.
          const action = actionNames
            .map((actionName) =>
              configuration.xpmActions.find(({ name }) => name === actionName)
            )
            .find((found) => found !== undefined)
          if (action !== undefined) {
            actions.set(button, { actionName: action.name, task: action.task })
          }
        }
        if (!actions.has(buildActionName)) {
          return []
        }

        const { folderPath, folderRelativePath, parent } = configuration.package
        const location = [
          isMultiRoot ? parent.folderName : '',
          folderRelativePath,
        ]
          .filter((part) => part !== '')
          .join('/')
        const packageName = configuration.package.jsonPackage.name ?? ''

        return [
          {
            dataNode: configuration,
            id: `${folderPath}\n${configuration.name}`,
            name: configuration.name,
            location,
            group: location === '' ? packageName : location,
            actions,
          },
        ]
      })
  }

  /**
   * Create the entries of the selection list, under a heading for each
   * package if there are several; the active one has a check mark.
   *
   * @param buildable - The configurations that can be built.
   * @returns The entries; the headings have no identification.
   */
  private _createPicks(
    buildable: BuildableConfiguration[]
  ): (vscode.QuickPickItem & { id?: string })[] {
    const active = this._findActive(buildable)
    const hasHeadings =
      new Set(buildable.map(({ dataNode }) => dataNode.package)).size > 1

    return buildable.flatMap((configuration, index) => {
      const { id, name, group, dataNode } = configuration
      const pick = {
        label: name,
        id,
        ...(configuration === active && {
          iconPath: new vscode.ThemeIcon('check'),
        }),
      }
      const isFirstOfPackage =
        buildable[index - 1]?.dataNode.package !== dataNode.package

      return hasHeadings && isFirstOfPackage
        ? [{ label: group, kind: vscode.QuickPickItemKind.Separator }, pick]
        : [pick]
    })
  }

  /**
   * Find the active build configuration.
   *
   * @param buildable - The configurations that can be built.
   * @returns The selected one, or the first one if the selection is no
   * longer present; `undefined` if the list is empty.
   */
  private _findActive(
    buildable: BuildableConfiguration[]
  ): BuildableConfiguration | undefined {
    const id = this.manager.vscodeContext.workspaceState.get<string>(stateKey)
    return (
      buildable.find((configuration) => configuration.id === id) ??
      buildable.at(0)
    )
  }

  /**
   * Explain why there is nothing to select or to build.
   *
   * @returns A promise that resolves when the message is dismissed.
   */
  private async _showNothingToBuild(): Promise<void> {
    await vscode.window.showInformationMessage(
      `xPack: no build configuration has a "build" action.`
    )
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
