/*
 * This file is part of the xPack project (http://xpack.github.io).
 * Copyright (c) 2021-2026 Liviu Ionescu. All rights reserved.
 *
 * Permission to use, copy, modify, and/or distribute this software
 * for any purpose is hereby granted, under the terms of the MIT license.
 *
 * If a copy of the license was not distributed with this file, it can
 * be obtained from https://opensource.org/license/mit.
 */

// ----------------------------------------------------------------------------

import * as path from 'node:path'

import * as vscode from 'vscode'

import { ExtensionManager } from './manager.js'

import { packageJsonFileName } from './definitions.js'

// ----------------------------------------------------------------------------

/**
 * Publish the problems of the `package.json` files in the Problems panel.
 */
export class Diagnostics implements vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  /**
   * Create the object and subscribe it to the refreshes.
   *
   * @param manager - The extension manager.
   * @returns The new object.
   */
  static register(manager: ExtensionManager): Diagnostics {
    const _diagnostics = new Diagnostics(manager)
    manager.vscodeContext.subscriptions.push(_diagnostics)

    manager.log.trace('Diagnostics object created')
    return _diagnostics
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly #collection: vscode.DiagnosticCollection

  // --------------------------------------------------------------------------
  // Constructor.

  /**
   * @param manager - The extension manager.
   */
  constructor(readonly manager: ExtensionManager) {
    this.#collection = vscode.languages.createDiagnosticCollection('xpack')

    // eslint-disable-next-line @typescript-eslint/require-await
    manager.addCallbackRefresh('Diagnostics', async () => {
      this.refresh()
    })
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Replace the published problems with those of the current data model.
   */
  refresh(): void {
    const diagnostics = new Map<string, vscode.Diagnostic[]>()

    for (const problem of this.manager.data.problems) {
      // Parse errors give the position; for others it is not known.
      const position = /line (\d+) column (\d+)/.exec(problem.message)
      const line = position === null ? 0 : Number(position[1]) - 1
      const column = position === null ? 0 : Number(position[2]) - 1

      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(line, column, line, column + 1),
        problem.message,
        problem.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning
      )
      diagnostic.source = 'xPack'

      const filePath = path.join(problem.folderPath, packageJsonFileName)
      const fileDiagnostics = diagnostics.get(filePath) ?? []
      fileDiagnostics.push(diagnostic)
      diagnostics.set(filePath, fileDiagnostics)
    }

    this.#collection.clear()
    for (const [filePath, fileDiagnostics] of diagnostics) {
      this.#collection.set(vscode.Uri.file(filePath), fileDiagnostics)
    }
  }

  dispose(): void {
    this.#collection.dispose()
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
