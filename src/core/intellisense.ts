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
 * This file was inspired by vscode-cmake-tools.git/src/*.ts.
 * Copyright (c) Microsoft Corporation. All rights reserved.
 */

// ----------------------------------------------------------------------------

/*
 * Module for vscode-cpptools integration.
 *
 * This module uses the [vscode-cpptools API](https://www.npmjs.com/package/vscode-cpptools)
 * to provide the C/C++ extension with per-file configuration information,
 * similar to vscode-cmake-tools integration.
 */

// import assert from 'node:assert'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

// ----------------------------------------------------------------------------

// https://www.npmjs.com/package/comment-json
import * as jsonc from 'comment-json'

import * as vscode from 'vscode'
import * as cpt from 'vscode-cpptools'

// ----------------------------------------------------------------------------

import { Logger } from '@xpack/logger'

import * as utils from '../functions/utils.js'
import { ExtensionManager } from './manager.js'
import { DataNodeConfiguration, DataNodeWorkspaceFolder } from './data-model.js'

// ----------------------------------------------------------------------------

// The content is actually a bit more complicated, since it includes
// the objects required to store the JSON comments, but this is not
// relevant here, so keep them hidden.
// Both properties are optional, since a file edited by hand may lack them.
interface JsonCCppProperties {
  configurations?: JsonCCppPropertiesConfiguration[]
  version?: number
}

// Same here.
interface JsonCCppPropertiesConfiguration {
  name: string
  configurationProvider?: string
  compileCommands?: string
}

// ----------------------------------------------------------------------------

export class IntelliSense implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  static register(manager: ExtensionManager): IntelliSense {
    const _intellisense = new IntelliSense(manager)
    manager.vscodeContext.subscriptions.push(_intellisense)

    const log = manager.log

    // Temporarily disabled.
    // await _intellisense._register()

    log.trace('IntelliSense object created')
    return _intellisense
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger

  readonly manager: ExtensionManager

  private readonly _configProvider: XpackCppConfigurationProvider
  private _cppToolsAPI?: cpt.CppToolsApi

  watcherCompileCommandsJson: vscode.FileSystemWatcher | undefined

  /** The chosen configuration still to be selected in the C/C++ extension. */
  #pendingSelection: DataNodeConfiguration | undefined

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(manager: ExtensionManager) {
    this.manager = manager
    this.log = manager.log

    // const log = this.log

    manager.addCallbackRefresh('IntelliSense', async () => {
      await this.refresh()
    })

    const context = this.manager.vscodeContext

    this._configProvider = new XpackCppConfigurationProvider(manager)
    context.subscriptions.push(this._configProvider)

    // A choice made by the user applies to IntelliSense too.
    const select = manager.guard('Selecting the C/C++ configuration', () =>
      this.#selectCppConfiguration()
    )
    context.subscriptions.push(
      manager.onDidChangeActiveConfiguration((source) => {
        if (source !== 'refresh') {
          this.#pendingSelection = manager.activeConfiguration
          void select()
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(() => {
        void select()
      })
    )

    // The C/C++ extension may be installed or enabled at any time.
    context.subscriptions.push(
      vscode.extensions.onDidChange(
        manager.guard('Updating c_cpp_properties.json', async () => {
          await this.updateCppPropertiesJson()
        })
      )
    )
  }

  // --------------------------------------------------------------------------
  // Methods.

  // Currently not called.
  async _register(): Promise<void> {
    const log = this.log

    this._cppToolsAPI = await cpt.getCppToolsApi(cpt.Version.v4)

    if (this._cppToolsAPI !== undefined) {
      // Cannot do this in the constructor, since it requires the API,
      // available only as async.
      this._cppToolsAPI.registerCustomConfigurationProvider(
        this._configProvider
      )
      log.trace('CustomConfigurationProvider registered')

      // TODO more inits

      // When done, notify C++.
      // TODO: check if this is the right place for it.
      this._cppToolsAPI.notifyReady(this._configProvider)
    }
  }

  // --------------------------------------------------------------------------

  /**
   * Update all `c_cpp_properties.json` files.
   */
  async updateCppPropertiesJson(): Promise<void> {
    const log = this.log

    log.trace('IntelliSense.updateCppPropertiesJson()')

    // Do not touch the folders without build configurations.
    const workspaceFolders = this.manager.data.workspaceFolders.filter(
      (dataNodeWorkspaceFolder) =>
        dataNodeWorkspaceFolder.packages.some(
          (dataNodePackage) => dataNodePackage.xpmConfigurations.length > 0
        )
    )

    await Promise.all(
      workspaceFolders.map(async (dataNodeWorkspaceFolder) => {
        await this.updateWorkspaceFolderCCppProperties(dataNodeWorkspaceFolder)
      })
    )
  }

  /**
   * Select, in the C/C++ extension, the configuration chosen by the user.
   *
   * @remarks
   * The command applies to the workspace folder of the active editor;
   * with several folders, the selection waits for an editor of the folder
   * of the configuration. A name which the C/C++ extension does not know is
   * ignored by it.
   *
   * @returns A promise that resolves when the command ends.
   */
  async #selectCppConfiguration(): Promise<void> {
    const configuration = this.#pendingSelection
    if (configuration === undefined) {
      return
    }

    const { workspaceFolder } = configuration.package.parent
    if (!this.isCppPropertiesUpdateEnabled(workspaceFolder)) {
      this.#pendingSelection = undefined
      return
    }

    if (this.manager.data.workspaceFolders.length > 1) {
      const uri = vscode.window.activeTextEditor?.document.uri
      const editorFolder =
        uri === undefined ? undefined : vscode.workspace.getWorkspaceFolder(uri)
      if (editorFolder?.uri.fsPath !== workspaceFolder.uri.fsPath) {
        return
      }
    }
    this.#pendingSelection = undefined

    const name = this.cppConfigurationName(
      configuration.package.name,
      configuration.name
    )
    this.log.trace(`c/c++ configuration selected: ${name}`)
    // With a name as argument, no list is shown.
    await vscode.commands.executeCommand('C_Cpp.ConfigurationSelect', name)
  }

  /**
   * The name of a build configuration in `c_cpp_properties.json`.
   *
   * @param packageName - The sub-folder of the package; may be empty.
   * @param configurationName - The name of the build configuration.
   * @returns The name, prefixed with the sub-folder, if any.
   */
  cppConfigurationName(packageName: string, configurationName: string): string {
    return packageName !== ''
      ? `${packageName}/${configurationName}`
      : configurationName
  }

  /**
   * Check whether the `c_cpp_properties.json` file of a workspace folder
   * is to be written.
   *
   * @param workspaceFolder - The workspace folder.
   * @returns `true` if the C/C++ extension, which reads the file, is
   * available, and the `xpack.intelliSense.updateCppProperties` setting
   * allows it.
   */
  isCppPropertiesUpdateEnabled(
    workspaceFolder: vscode.WorkspaceFolder
  ): boolean {
    return (
      vscode.extensions.getExtension('ms-vscode.cpptools') !== undefined &&
      vscode.workspace
        .getConfiguration('xpack', workspaceFolder.uri)
        .get<boolean>('intelliSense.updateCppProperties', true)
    )
  }

  /**
   * Update the `c_cpp_properties.json` file for a workspace folder.
   * - https://code.visualstudio.com/docs/cpp/c-cpp-properties-schema-reference
   *
   * @remarks
   * The entries for the xpm build configurations come first, in their
   * order. Existing entries with a matching name are reused, so the
   * properties added to them by hand are preserved. Of the other entries,
   * only those that the extension wrote earlier, as recorded in the
   * workspace state, are removed; those added by hand are kept. The
   * other top-level properties are kept as they are. The indentation of
   * the existing file (tabs or a number of spaces) is preserved; a new
   * file is indented with 2 spaces.
   *
   * The file is written only when its content changes, since each write
   * makes the C/C++ extension reload it. A file that cannot be read or
   * parsed is left untouched, as it may be in the middle of an edit.
   *
   * @param dataNodeWorkspaceFolder - The workspace folder.
   * @returns A promise that resolves when the file is up to date.
   */
  async updateWorkspaceFolderCCppProperties(
    dataNodeWorkspaceFolder: DataNodeWorkspaceFolder
  ): Promise<void> {
    const log = this.log

    const { workspaceFolder } = dataNodeWorkspaceFolder
    const folderPath = workspaceFolder.uri.fsPath
    log.trace(folderPath)

    if (!this.isCppPropertiesUpdateEnabled(workspaceFolder)) {
      log.trace(`${folderPath}: c_cpp_properties.json not updated, disabled`)
      return
    }

    const vscodeFolderPath: string = path.join(folderPath, '.vscode')

    const jsonFilePath: string = path.join(
      vscodeFolderPath,
      'c_cpp_properties.json'
    )

    // The current content; undefined if the file does not exist.
    let fileOldContent: string | undefined
    try {
      fileOldContent = await fs.readFile(jsonFilePath, 'utf8')
    } catch (err) {
      if (!utils.isFileNotFoundError(err)) {
        log.warn(
          `${jsonFilePath} cannot be read, not updated, ` +
            utils.getErrorMessage(err)
        )
        return
      }
    }

    let json: JsonCCppProperties
    if (fileOldContent === undefined) {
      json = {
        configurations: [],
        version: 4,
      }
    } else {
      let parsed: jsonc.CommentJSONValue
      try {
        parsed = jsonc.parse(fileOldContent)
      } catch (err) {
        log.warn(
          `${jsonFilePath} is not valid JSON, not updated, ` +
            utils.getErrorMessage(err)
        )
        return
      }
      if (!utils.isJsonObject(parsed)) {
        log.warn(`${jsonFilePath} is not a JSON object, not updated`)
        return
      }
      json = parsed as unknown as JsonCCppProperties
    }

    const oldConfigurations: unknown[] = Array.isArray(json.configurations)
      ? json.configurations
      : []

    const managedConfigurations = await this.buildCppConfigurations(
      dataNodeWorkspaceFolder,
      oldConfigurations
    )

    if (managedConfigurations.length === 0) {
      // There are no build configurations; leave the file as it is.
      return
    }

    // Keep the entries that the extension did not create.
    const { workspaceState } = this.manager.vscodeContext
    const stateKey = `cCppConfigurationNames:${folderPath}`
    const managedNames = managedConfigurations.map(({ name }) => name)
    const obsoleteNames = new Set<unknown>([
      ...workspaceState.get<string[]>(stateKey, []),
      ...managedNames,
    ])
    const otherConfigurations = oldConfigurations.filter(
      (configuration) =>
        !utils.isJsonObject(configuration) ||
        !obsoleteNames.has(configuration.name)
    ) as JsonCCppPropertiesConfiguration[]
    json.configurations = [...managedConfigurations, ...otherConfigurations]

    // Preserve the indentation and the line endings of the existing file.
    const indentation = utils.detectJsonIndentation(fileOldContent)
    const lineEnding = utils.detectLineEnding(fileOldContent)
    // Block comments keep their line endings, hence the optional CR.
    const fileNewContent = (
      jsonc.stringify(json, null, indentation) + '\n'
    ).replace(/\r?\n/g, lineEnding)
    if (fileNewContent === fileOldContent) {
      log.trace(`${jsonFilePath} unchanged, not written`)
    } else {
      await fs.mkdir(vscodeFolderPath, { recursive: true })
      await fs.writeFile(jsonFilePath, fileNewContent)
      log.trace(`${jsonFilePath} written back`)
    }

    await workspaceState.update(stateKey, managedNames)
  }

  /**
   * Create the list of C/C++ configurations, one for each visible xpm
   * build configuration of the packages in the workspace folder.
   *
   * @remarks
   * The `compile_commands.json` files are checked in parallel: awaited
   * one after the other, each check waits behind the other extensions
   * while they are activating, which delayed the activation by seconds
   * for a package with hundreds of build configurations.
   *
   * @param dataNodeWorkspaceFolder - The workspace folder.
   * @param oldConfigurations - The entries currently in the file, reused
   * when their names match.
   * @returns The new list of configurations, in the order of the build
   * configurations.
   */
  async buildCppConfigurations(
    dataNodeWorkspaceFolder: DataNodeWorkspaceFolder,
    oldConfigurations: unknown[]
  ): Promise<JsonCCppPropertiesConfiguration[]> {
    const log = this.log

    const newConfigurations = dataNodeWorkspaceFolder.packages.flatMap(
      (dataNodePackage) =>
        dataNodePackage.xpmConfigurations.map((dataNodeConfiguration) => {
          const globalConfigurationName = this.cppConfigurationName(
            dataNodePackage.name,
            dataNodeConfiguration.name
          )
          log.trace(`c/c++ configuration name: ${globalConfigurationName}`)

          // First try to identify an existing configuration;
          // if not found, create a new empty one.
          const jsonConfiguration = this.findOrCreateCppConfiguration(
            globalConfigurationName,
            oldConfigurations
          )

          // Get the variable value (via substitutions).
          const { buildFolderRelativePath } = dataNodeConfiguration

          // Based on feedback and tests, the dependency on CMake seems no
          // longer necessary and was disabled, at least until a proper
          // `ilg-vscode.xpack` provider will be added.
          /*
          if (jsonConfiguration.configurationProvider === undefined) {
            // Configure the provider to the CMake one for now.
            jsonConfiguration.configurationProvider =
            'ms-vscode.cmake-tools' // 'ilg-vscode.xpack'
          }
          */

          return {
            jsonConfiguration,
            // Use relative paths.
            compileCommandsValue: path.join(
              '$' + '{workspaceFolder}',
              dataNodePackage.name, // May be empty
              buildFolderRelativePath,
              'compile_commands.json'
            ),
            compileCommandsFilePath: path.join(
              dataNodePackage.folderPath,
              buildFolderRelativePath,
              'compile_commands.json'
            ),
          }
        })
    )

    await Promise.all(
      newConfigurations.map(
        async ({
          jsonConfiguration,
          compileCommandsValue,
          compileCommandsFilePath,
        }) => {
          if (await utils.pathExists(compileCommandsFilePath)) {
            // If the file exists, configure the path to it.
            jsonConfiguration.compileCommands = compileCommandsValue
          } else {
            // The `compile_commands.json` file does not exist yet,
            // ensure that this property is not set, to avoid an
            // warning from the C/C++ extension.
            delete jsonConfiguration.compileCommands
          }
          log.trace(`c/c++ compileCommands: ${compileCommandsValue}`)
        }
      )
    )

    return newConfigurations.map(({ jsonConfiguration }) => jsonConfiguration)
  }

  /**
   * Find an existing configuration with the given name; if there is
   * none, create a new one with only the name set.
   *
   * @param configurationName - The configuration name as it
   * is expected to appear in the `c_cpp_properties.json` file.
   * @param oldConfigurations - The entries currently in the file; those
   * that are not objects are ignored.
   *
   * @returns Either an existing configuration or a new one. The new one
   * is not added to any array.
   */
  findOrCreateCppConfiguration(
    configurationName: string,
    oldConfigurations: unknown[]
  ): JsonCCppPropertiesConfiguration {
    // If a configuration with the same name exists, return it.
    for (const oldConfiguration of oldConfigurations) {
      if (
        utils.isJsonObject(oldConfiguration) &&
        oldConfiguration.name === configurationName
      ) {
        return oldConfiguration as unknown as JsonCCppPropertiesConfiguration
      }
    }

    // If it does not exist, create a minimal named object.
    return {
      name: configurationName,
    }
  }

  // --------------------------------------------------------------------------

  registerCompileCommandsJsonWatchers(): void {
    const log = this.log

    // Register only once.
    if (
      this.watcherCompileCommandsJson === undefined &&
      vscode.workspace.workspaceFolders !== undefined
    ) {
      log.trace('registerCompileCommandsJsonWatchers()')
      const operation = 'Updating c_cpp_properties.json'
      const watcherCompileCommandsJson =
        vscode.workspace.createFileSystemWatcher('**/compile_commands.json')
      watcherCompileCommandsJson.onDidChange(
        this.manager.guard(operation, async (e: vscode.Uri) => {
          log.trace(`onDidChange() ${e.fsPath}`)
          await this.refreshCompileCommands(vscode.FileChangeType.Changed, e)
        })
      )
      watcherCompileCommandsJson.onDidCreate(
        this.manager.guard(operation, async (e: vscode.Uri) => {
          log.trace(`onDidCreate() ${e.fsPath}`)
          await this.refreshCompileCommands(vscode.FileChangeType.Created, e)
        })
      )

      // Deleting a folder, as `clean` actions do, may report only the
      // folder, not the files in it; hence all deletions are watched.
      const watcherDeletions = vscode.workspace.createFileSystemWatcher(
        '**/*',
        true,
        true,
        false
      )
      watcherDeletions.onDidDelete(
        this.manager.guard(operation, async (e: vscode.Uri) => {
          await this.refreshCompileCommands(vscode.FileChangeType.Deleted, e)
        })
      )

      const context = this.manager.vscodeContext
      context.subscriptions.push(watcherCompileCommandsJson, watcherDeletions)

      this.watcherCompileCommandsJson = watcherCompileCommandsJson
    }
  }

  // --------------------------------------------------------------------------

  async refresh(): Promise<void> {
    const log = this.log

    log.trace('IntelliSense.refresh()')

    await this.updateCppPropertiesJson()
  }

  /**
   * Update the `c_cpp_properties.json` files that refer to a
   * `compile_commands.json` file affected by a file system event.
   *
   * @param changeType - The type of the event.
   * @param uri - The file, or, for deletions, possibly one of the
   * folders that contain it.
   * @returns A promise that resolves when the files are up to date.
   */
  async refreshCompileCommands(
    changeType: vscode.FileChangeType,
    uri: vscode.Uri
  ): Promise<void> {
    const log = this.log
    const workspaceFolders = new Set<DataNodeWorkspaceFolder>()
    for (const node of this.manager.data.xpmConfigurations) {
      const compileCommandsFilePath = path.join(
        node.package.folderPath,
        node.buildFolderRelativePath,
        'compile_commands.json'
      )

      if (
        compileCommandsFilePath === uri.fsPath ||
        compileCommandsFilePath.startsWith(uri.fsPath + path.sep)
      ) {
        workspaceFolders.add(node.package.parent)
      }
    }

    for (const workspaceFolder of workspaceFolders) {
      log.trace(changeType, uri.fsPath)
      await this.updateWorkspaceFolderCCppProperties(workspaceFolder)
    }
  }

  // --------------------------------------------------------------------------

  dispose(): void {
    if (this._cppToolsAPI != null) {
      this._cppToolsAPI.dispose()
    }
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
// Not yet used; its registration, in `IntelliSense`, is disabled.

// Cpp calls:
// - canProvideBrowseConfigurationsPerFolder
// - canProvideBrowseConfiguration

export class XpackCppConfigurationProvider
  implements cpt.CustomConfigurationProvider
{
  // --------------------------------------------------------------------------
  // Members.

  // Name and ID, as visible to cpptools.
  readonly name: string = 'xPack Tools'
  extensionId = 'ilg-vscode.xpack'

  // eslint-disable-next-line max-len
  private readonly _workspaceBrowseConfiguration: cpt.WorkspaceBrowseConfiguration =
    { browsePath: [] }

  private readonly _workspaceBrowseConfigurations = new Map<
    string,
    cpt.WorkspaceBrowseConfiguration
  >()

  readonly log: Logger

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(extensionManager: ExtensionManager) {
    this.log = extensionManager.log
    const log = this.log

    log.trace('XpackCppConfigurationProvider constructed')
  }

  // --------------------------------------------------------------------------
  // Methods.

  canProvideConfiguration(
    _uri: vscode.Uri,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<boolean> {
    const log = this.log

    log.trace(`canProvideConfiguration(${_uri.fsPath})`)
    // throw new Error('Method not implemented.')
    return Promise.resolve(true)
  }

  provideConfigurations(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _uris: vscode.Uri[],
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<cpt.SourceFileConfigurationItem[]> {
    const log = this.log

    log.error(
      'provideConfigurations() not implemented, ' +
        "use 'ms-vscode.cmake-tools'"
    )
    // throw new Error('Method not implemented.')
    return Promise.resolve([])
  }

  canProvideBrowseConfiguration(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<boolean> {
    return Promise.resolve(true)
  }

  provideBrowseConfiguration(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<cpt.WorkspaceBrowseConfiguration | null> {
    return Promise.resolve(this._workspaceBrowseConfiguration)
  }

  canProvideBrowseConfigurationsPerFolder(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<boolean> {
    return Promise.resolve(true)
  }

  provideFolderBrowseConfiguration(
    _uri: vscode.Uri,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _token?: vscode.CancellationToken
  ): Thenable<cpt.WorkspaceBrowseConfiguration | null> {
    const log = this.log

    log.trace(`provideFolderBrowseConfiguration(${_uri.fsPath})`)
    return Promise.resolve(
      this._workspaceBrowseConfigurations.get(_uri.fsPath) ??
        this._workspaceBrowseConfiguration
    )
  }

  dispose(): void {
    // Nothing to do.
  }

  // --------------------------------------------------------------------------

  refresh(): void {
    // Nothing yet.
  }
}

// ----------------------------------------------------------------------------
