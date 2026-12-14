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

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { findNodeAtLocation, parseTree } from 'jsonc-parser'
import { minimatch } from 'minimatch'

import * as vscode from 'vscode'

import * as xpmLib from '@xpack/xpm-lib'

import { LogLevelKey, XpackTaskDefinition } from '../core/definitions.js'
import { Logger } from '@xpack/logger'

// ----------------------------------------------------------------------------

/**
 * Compare two relative paths, one segment at a time.
 *
 * @remarks
 * A comparison of the whole strings may place `a-b` between `a` and
 * `a/c`; comparing the segments keeps each folder together with its
 * subfolders.
 *
 * @param a - The first path, with the separators of the platform.
 * @param b - The second path, with the separators of the platform.
 * @returns A negative number if `a` sorts before `b`, a positive number
 * if it sorts after `b`, or zero if they are equivalent.
 */
export function comparePaths(a: string, b: string): number {
  const aSegments = a.split(path.sep)
  const bSegments = b.split(path.sep)

  const length = Math.min(aSegments.length, bSegments.length)
  for (let i = 0; i < length; ++i) {
    const result = aSegments[i].localeCompare(bSegments[i])
    if (result !== 0) {
      return result
    }
  }
  return aSegments.length - bSegments.length
}

// ----------------------------------------------------------------------------

/**
 * Tell whether a value can be used unquoted in a command line.
 *
 * @param value - An argument of a command.
 * @param platform - The platform of the shell; on Windows, backslashes
 * are part of ordinary paths.
 * @returns `true` if the value has no character that a shell may treat
 * specially.
 */
export function isShellSafe(
  value: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  return platform === 'win32'
    ? /^[A-Za-z0-9._:+\\/-]+$/.test(value)
    : /^[A-Za-z0-9._:+/-]+$/.test(value)
}

/**
 * Quote a value, if needed, for a command line copied to the clipboard.
 *
 * @remarks
 * The quoting follows the platform, not the shell of the terminal:
 * double quotes, as understood by `cmd.exe`, on Windows, and POSIX
 * single quotes elsewhere.
 *
 * @param value - An argument of a command.
 * @param platform - The platform of the shell.
 * @returns The value, quoted if it is not safe as it is.
 */
export function quoteForShell(
  value: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (isShellSafe(value, platform)) {
    return value
  }
  return platform === 'win32'
    ? `"${value.replaceAll('"', '""')}"`
    : `'${value.replaceAll("'", "'\\''")}'`
}

/**
 * Create a task that runs a program in a shell.
 *
 * @param params - The parameters.
 * @param params.programName - The program, also used as the source of
 * the task.
 * @param params.commandArguments - The arguments, not quoted.
 * @param params.scope - The scope of the task.
 * @param params.folderPath - The folder in which the program runs.
 * @param params.taskLabel - The name of the task.
 * @param params.taskDefinition - The definition that identifies the task.
 * @param params.log - The logger.
 * @returns The task, not yet executed.
 */
export function createTask({
  programName,
  commandArguments,
  scope,
  folderPath,
  taskLabel,
  taskDefinition,
  log,
}: {
  programName: string
  commandArguments: string[]
  scope:
    | vscode.WorkspaceFolder
    | vscode.TaskScope.Global
    | vscode.TaskScope.Workspace
  folderPath: string
  taskLabel: string
  taskDefinition: XpackTaskDefinition
  log: Logger
}): vscode.Task {
  // VS Code would quote only the arguments with spaces; let it quote,
  // as suitable for the shell, all those with special characters.
  const quotedArguments = commandArguments.map((value) =>
    isShellSafe(value) ? value : { value, quoting: vscode.ShellQuoting.Strong }
  )
  const execution: vscode.ShellExecution = new vscode.ShellExecution(
    programName,
    quotedArguments,
    { cwd: folderPath }
  )

  const taskPrefix = programName

  // The compilers are run by the xpm actions; the matcher, contributed in
  // `package.json`, sends their messages to the Problems panel.
  const problemMatchers =
    taskDefinition.actionName === undefined ? undefined : '$xpack-gcc'
  log.trace('taskDefinition:', taskDefinition)
  log.trace('taskLabel:', taskLabel)
  log.trace('taskPrefix:', taskPrefix)

  const task = new vscode.Task(
    taskDefinition,
    scope,
    taskLabel,
    taskPrefix,
    execution,
    problemMatchers
  )
  task.detail = [programName, ...commandArguments].join(' ')
  // Tasks are not disposable, no need to add them to any subscriptions.

  return task
}

// --------------------------------------------------------------------------

/**
 * Check whether a value parsed from JSON is an object.
 *
 * @param value - The value.
 * @returns `true` if it is an object, not `null` and not an array.
 */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Copy a `package.json` object without the `scripts`, `xpack`,
 * `actions`, and `buildConfigurations` sections that are not JSON
 * objects.
 *
 * @remarks
 * Without this check, a string or an array is enumerated as an object,
 * creating entries named `0`, `1`, and so on. The original object is not
 * changed, so that it still reflects the content of the file.
 *
 * @param jsonPackage - The parsed content of `package.json`.
 * @returns The copy, and the names of the sections that were removed.
 */
export function removeInvalidSections<T extends xpmLib.JsonNpmPackage>(
  jsonPackage: T
): {
  jsonPackage: T
  removedNames: string[]
} {
  const copy = structuredClone(jsonPackage)
  const removedNames: string[] = []

  const check = (parent: unknown, key: string, prefix: string): void => {
    if (!isJsonObject(parent)) {
      return
    }
    if (parent[key] !== undefined && !isJsonObject(parent[key])) {
      removedNames.push(prefix + key)
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete parent[key]
    }
  }

  check(copy, 'scripts', '')
  check(copy, 'xpack', '')

  const xpack = (copy as { xpack?: unknown }).xpack
  check(xpack, 'actions', 'xpack.')
  check(xpack, 'buildConfigurations', 'xpack.')

  if (isJsonObject(xpack)) {
    const { buildConfigurations } = xpack as { buildConfigurations?: object }
    Object.entries(buildConfigurations ?? {}).forEach(([name, value]) => {
      const prefix = `xpack.buildConfigurations.${name}.`
      check(value, 'actions', prefix)
      // Templates keep the actions one level below.
      check(
        (value as { template?: unknown } | null)?.template,
        'actions',
        `${prefix}template.`
      )
    })
  }

  return { jsonPackage: copy, removedNames }
}

/**
 * Tell whether a file or folder exists.
 *
 * @param filePath - The absolute path.
 * @returns A promise that resolves to `true` if it can be accessed.
 */
export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

/**
 * Get the message of a caught value, which is not necessarily an
 * `Error`.
 *
 * @param error - The caught value.
 * @returns The message of an `Error`, otherwise the value as a string.
 */
export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Check if a caught value is the error reported for a file or folder
 * that does not exist.
 *
 * @param error - The caught value.
 * @returns `true` for an `Error` with the code `ENOENT`.
 */
export function isFileNotFoundError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/**
 * Convert the value of the `xpack.loggingLevel` setting to a level of
 * the logger.
 *
 * @param setting - The value of the setting.
 * @returns The logger level; the logger uses `warn` for `warning`.
 */
export function toLoggerLevel(setting: LogLevelKey): string {
  return setting === 'warning' ? 'warn' : setting
}

export function isNonEmptyJsonObject(value: unknown): boolean {
  return isJsonObject(value) && Object.keys(value).length > 0
}

export function hasDependencies(value: unknown): boolean {
  return (
    isNonEmptyJsonObject((value as xpmLib.JsonNpmPackage).dependencies) ||
    isNonEmptyJsonObject((value as xpmLib.JsonNpmPackage).devDependencies)
  )
}

/**
 * Detect the indentation used by a JSON text.
 *
 * @remarks
 * The first line that starts with whitespace followed by a
 * non-whitespace character decides the result: a leading tab selects
 * tab indentation, otherwise the number of leading spaces is used.
 * The result can be passed directly as the `space` argument of
 * `JSON.stringify()`.
 *
 * @param content - The JSON text to analyse.
 * @param defaultIndentation - The value returned when the text is
 * undefined or has no indented lines.
 * @returns `'\t'` for tab indentation, or the number of spaces.
 */
export function detectJsonIndentation(
  content: string | undefined,
  defaultIndentation: string | number = 2
): string | number {
  if (content === undefined) {
    return defaultIndentation
  }

  const match = /^([ \t]+)\S/m.exec(content)
  if (match === null) {
    return defaultIndentation
  }

  const indentation: string = match[1]
  if (indentation.startsWith('\t')) {
    return '\t'
  }

  return indentation.length
}

/**
 * Detect the line ending used by a text.
 *
 * @remarks
 * A text that contains at least one CRLF sequence is considered to use
 * CRLF; any other text, including an undefined one, uses LF.
 *
 * @param content - The text to analyse.
 * @returns `'\r\n'` for CRLF line endings, otherwise `'\n'`.
 */
export function detectLineEnding(content: string | undefined): string {
  return content?.includes('\r\n') === true ? '\r\n' : '\n'
}

/**
 * Check whether the search for packages enters a folder.
 *
 * @remarks
 * Folders with names that start with a dot, and the folders that hold
 * dependencies (`node_modules` and `xpacks`), are not searched.
 *
 * @param name - The name of the folder, without the path.
 * @returns `true` if the folder is searched.
 */
export function isSearchedFolderName(name: string): boolean {
  return !name.startsWith('.') && name !== 'node_modules' && name !== 'xpacks'
}

/**
 * Get the patterns of the `xpack.exclude` setting.
 *
 * @param configuration - The `xpack` configuration of a workspace folder.
 * @returns The patterns, as an array, even if the setting is a string.
 */
export function getExcludePatterns(
  configuration: vscode.WorkspaceConfiguration
): string[] {
  const exclude = configuration.get<string | string[]>('exclude', [])
  return Array.isArray(exclude) ? exclude : [exclude]
}

/**
 * Find where a property is defined in a JSON text.
 *
 * @param text - The content of the file.
 * @param jsonPath - The names of the properties that lead to the
 * definition.
 * @returns The position of the name of the property, with the quotes, or
 * `undefined` if it is not in the text.
 */
export function findJsonProperty(
  text: string,
  jsonPath: string[]
): { offset: number; length: number } | undefined {
  const root = parseTree(text)
  if (root === undefined) {
    return undefined
  }

  // The node is the value; its parent is the property, whose first
  // child is the name.
  const name = findNodeAtLocation(root, jsonPath)?.parent?.children?.[0]
  return name === undefined
    ? undefined
    : { offset: name.offset, length: name.length }
}

export function testForExclusionPattern(
  path: string,
  pattern: string
): boolean {
  return minimatch(path, pattern, { dot: true })
}

// ----------------------------------------------------------------------------

/**
 * Format the time elapsed since a moment, for the log.
 *
 * @param startTime - The moment, as returned by `performance.now()`.
 * @returns The number of milliseconds, rounded, followed by `ms`.
 */
export function formatElapsed(startTime: number): string {
  return `${(performance.now() - startTime).toFixed(0)} ms`
}

// ----------------------------------------------------------------------------
