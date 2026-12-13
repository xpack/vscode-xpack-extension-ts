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

// This extension contribute tasks using a
// [Task Provider](https://code.visualstudio.com/api/extension-guides/task-provider).

// For details about using the tasks:
// https://code.visualstudio.com/docs/editor/tasks

// ----------------------------------------------------------------------------

import * as vscode from 'vscode'

import { Logger } from '@xpack/logger'

import { ExtensionManager } from './manager.js'

// ----------------------------------------------------------------------------

export class TaskProvider implements vscode.TaskProvider, vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  // Factory method pattern.
  static register(manager: ExtensionManager): TaskProvider {
    const _taskProvider = new TaskProvider(manager)
    manager.subscriptions.push(_taskProvider)

    const log = manager.log

    // Add possible async calls here.

    log.trace('TaskProvider object created')
    return _taskProvider
  }

  // --------------------------------------------------------------------------
  // Members.

  readonly log: Logger
  readonly manager: ExtensionManager

  private _tasks: vscode.Task[] | undefined

  // --------------------------------------------------------------------------
  // Constructor.

  constructor(manager: ExtensionManager) {
    this.manager = manager
    this.log = manager.log

    const log = this.log

    // eslint-disable-next-line @typescript-eslint/require-await
    manager.addCallbackRefresh(async () => {
      this.refresh()
    })

    const context = this.manager.vscodeContext
    const taskProvider = vscode.tasks.registerTaskProvider('xPack', this)
    context.subscriptions.push(taskProvider)

    log.trace('task provider registered')
  }

  // --------------------------------------------------------------------------
  // Methods.

  provideTasks(token: vscode.CancellationToken): vscode.Task[] {
    this._tasks ??= this.addTasks(token)

    return this._tasks
  }

  /**
   * Resolve a `tasks.json` entry of type `xPack`.
   *
   * @remarks
   * The tasks are not built from their definitions; VS Code matches the
   * entry with the tasks returned by `provideTasks()`, and reports it as
   * not found if none matches.
   *
   * @returns Always `undefined`.
   */
  resolveTask(): vscode.Task | undefined {
    return undefined
  }

  // --------------------------------------------------------------------------

  refresh(): void {
    const log = this.log

    log.trace('Tasks.refresh()')

    this._tasks = undefined
  }

  // --------------------------------------------------------------------------

  addTasks(token: vscode.CancellationToken): vscode.Task[] {
    const tasks: vscode.Task[] = []

    if (token.isCancellationRequested) {
      return tasks
    }

    // Currently there are no additional tasks to create here,
    // all tasks were created by the manager, copy them here.
    tasks.push(...this.manager.data.tasks)
    return tasks
  }

  dispose(): void {
    const log = this.log

    log.trace('TaskProvider.dispose()')
    // Nothing to do
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
