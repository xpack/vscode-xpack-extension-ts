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

import * as utils from '../functions/utils.js'

// ----------------------------------------------------------------------------

export class TaskProvider implements vscode.TaskProvider, vscode.Disposable {
  // --------------------------------------------------------------------------
  // Static members & methods.

  // Factory method pattern.
  static register(manager: ExtensionManager): TaskProvider {
    const _taskProvider = new TaskProvider(manager)
    manager.vscodeContext.subscriptions.push(_taskProvider)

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
    manager.addCallbackRefresh('Tasks', async () => {
      this.refresh()
    })

    const context = this.manager.vscodeContext
    const taskProvider = vscode.tasks.registerTaskProvider('xPack', this)
    context.subscriptions.push(taskProvider)

    log.trace('task provider registered')
  }

  // --------------------------------------------------------------------------
  // Methods.

  /**
   * Provide the tasks of all the actions, scripts, and commands.
   *
   * @remarks
   * The tasks are created at the first call after a refresh, and kept
   * until the next one.
   *
   * @param token - Cancels the creation.
   * @returns The tasks, or an empty array if cancelled.
   */
  provideTasks(token: vscode.CancellationToken): vscode.Task[] {
    this._tasks ??= this.collectTasks(token)

    return this._tasks ?? []
  }

  /**
   * Resolve a `tasks.json` entry of type `xPack`, by creating the task of
   * the action, script, or command that its definition refers to.
   *
   * @remarks
   * Only the entries of a workspace folder are resolved. For the others,
   * and for those that refer to nothing, VS Code is expected to match the
   * entry with the tasks returned by `provideTasks()`, and to report it
   * as not found if none matches; this was not confirmed.
   *
   * @param task - The task of the entry.
   * @returns A new task with the same definition, or `undefined`.
   */
  resolveTask(task: vscode.Task): vscode.Task | undefined {
    const { scope } = task
    if (scope === undefined || typeof scope === 'number') {
      // Global, or the workspace (a `.code-workspace` file).
      return undefined
    }

    const runnable = this.manager.data.findRunnable(scope, task.definition)
    if (runnable === undefined) {
      this.log.trace('resolveTask(): no match for', task.definition)
      return undefined
    }

    const resolvedTask = runnable.createTask()
    // The API of `resolveTask()` requires the exact same definition
    // object, not a copy.
    resolvedTask.definition = task.definition
    this.log.debug(`Task resolved: ${resolvedTask.name}`)
    return resolvedTask
  }

  // --------------------------------------------------------------------------

  refresh(): void {
    const log = this.log

    log.trace('Tasks.refresh()')

    this._tasks = undefined
  }

  // --------------------------------------------------------------------------

  /**
   * Create the tasks of all the runnable nodes of the data model.
   *
   * @param token - Cancels the creation.
   * @returns The tasks, or `undefined` if cancelled, so that the result
   * is not kept.
   */
  collectTasks(token: vscode.CancellationToken): vscode.Task[] | undefined {
    if (token.isCancellationRequested) {
      return undefined
    }

    const startTime = performance.now()
    const tasks = this.manager.data.runnables.map((runnable) =>
      runnable.createTask()
    )
    this.log.debug(
      `${tasks.length.toString()} tasks created in ` +
        utils.formatElapsed(startTime)
    )
    return tasks
  }

  dispose(): void {
    // Nothing to do.
  }

  // --------------------------------------------------------------------------
}

// ----------------------------------------------------------------------------
