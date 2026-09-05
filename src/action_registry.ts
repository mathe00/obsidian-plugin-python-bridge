// --- src/action_registry.ts ---
// Registry-based action definitions. Replaces the giant switch/case in action_handler.
// Each action defines an optional validator and an async executor that either
// returns data (on success) or throws an Error (on failure — caught by the dispatcher).

import * as path from 'path';
import { normalizePath } from 'obsidian';
import type ObsidianPythonBridge from './main';
import {
  getAllNotePaths,
  getActiveNoteContent,
  getActiveNoteRelativePath,
  getActiveNoteAbsolutePath,
  getActiveNoteTitle,
  getActiveNoteFrontmatter,
  getCurrentVaultAbsolutePath,
  getNoteContentByPath,
  getNoteFrontmatterByPath,
  getSelectedText,
  replaceSelectedText,
  getEditorContext,
  setCursor,
  getLine,
  setLine,
  replaceRange,
  scrollIntoView,
  openNote,
  toggleTheme,
  getObsidianLanguage,
  createNote,
  checkPathExists,
  deletePath,
  renamePath,
  runObsidianCommand,
  getAllTags,
  getVaultName,
  getThemeMode,
  createFolder,
  listFolder,
  getLinks,
  getBacklinks,
  modifyNoteContentByRelativePath,
} from './obsidian_api';
import {
  addListenerPersisted,
  removeListenerPersisted,
  dequeueEvent,
} from './event_handler';
import { EVENT_WAIT_MAX_MS, EVENT_WAIT_POLL_MS } from './constants';
import { appendToNote, prependToNote } from './api/note-append-prepend';
import { searchNotes } from './api/search-notes';
import {
  setFrontmatterKey,
  deleteFrontmatterKey,
} from './api/frontmatter-keys';
import { replaceInSection } from './api/replace-section';
import { getSecretValue } from './secrets';
import type { EventEnvelope, PermissionCategory } from './types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Validates payload fields — returns an error string, or null if valid. */
export type PayloadValidator = (
  payload: Record<string, unknown>
) => string | null;

/** Executes the action — returns response data, or throws on error. */
export type ActionExecutor = (
  plugin: ObsidianPythonBridge,
  payload: Record<string, unknown>
) => Promise<unknown>;

export interface ActionDefinition {
  validate?: PayloadValidator;
  execute: ActionExecutor;
}

// ---------------------------------------------------------------------------
// Permission model (F5-lite)
// ---------------------------------------------------------------------------

/**
 * Permission categories required by each action, consulted by the dispatcher
 * when `settings.enforceScriptPermissions` is enabled. Actions absent from
 * this map are considered unclassified and never blocked.
 */
const ACTION_PERMISSIONS: Record<string, PermissionCategory[]> = {
  // Vault reads
  get_all_note_paths: ['vault.read'],
  get_active_note_content: ['vault.read'],
  get_active_note_relative_path: ['vault.read'],
  get_active_note_absolute_path: ['vault.read'],
  get_active_note_title: ['vault.read'],
  get_current_vault_absolute_path: ['vault.read'],
  get_active_note_frontmatter: ['vault.read'],
  get_note_content: ['vault.read'],
  get_note_frontmatter: ['vault.read'],
  get_links: ['vault.read'],
  get_backlinks: ['vault.read'],
  get_all_tags: ['vault.read'],
  get_vault_name: ['vault.read'],
  get_obsidian_language: ['vault.read'],
  list_folder: ['vault.read'],
  check_path_exists: ['vault.read'],
  get_script_settings: ['vault.read'],
  get_theme_mode: ['vault.read'],
  // Vault writes
  modify_note_content: ['vault.write'],
  modify_note_content_by_path: ['vault.write'],
  create_note: ['vault.write'],
  delete_path: ['vault.write'],
  rename_path: ['vault.write'],
  create_folder: ['vault.write'],
  append_to_note: ['vault.write'],
  prepend_to_note: ['vault.write'],
  set_frontmatter_key: ['vault.write'],
  delete_frontmatter_key: ['vault.write'],
  replace_in_section: ['vault.write'],
  // Editor
  get_selected_text: ['vault.read'],
  get_editor_context: ['vault.read'],
  get_line: ['vault.read'],
  replace_selected_text: ['vault.write'],
  set_cursor: ['vault.write'],
  set_line: ['vault.write'],
  replace_range: ['vault.write'],
  scroll_into_view: ['ui'],
  // Search
  search_notes: ['search'],
  // UI
  show_notification: ['ui'],
  request_user_input: ['ui'],
  request_user_choice: ['ui'],
  request_user_form: ['ui'],
  open_note: ['ui'],
  toggle_theme: ['ui'],
  // Events
  register_event_listener: ['events'],
  unregister_event_listener: ['events'],
  wait_for_event: ['events'],
  // System
  run_obsidian_command: ['system'],
};

/**
 * Returns the permission categories an action requires ([] when the action
 * is unknown or unclassified — unknown actions are rejected earlier anyway).
 */
export function requiredPermissionsFor(action: string): PermissionCategory[] {
  return ACTION_PERMISSIONS[action] ?? [];
}

// ---------------------------------------------------------------------------
// Reusable validators
// ---------------------------------------------------------------------------

/** Requires a field to be a non-empty string. */
export function requireString(field: string): PayloadValidator {
  return (p) =>
    typeof p[field] === 'string' && p[field]
      ? null
      : `Invalid payload: '${field}' (non-empty string) required.`;
}

/** Requires a field to be of type string (allows empty). */
export function requireStringType(field: string): PayloadValidator {
  return (p) =>
    typeof p[field] === 'string'
      ? null
      : `Invalid payload: '${field}' (string) required.`;
}

/** Requires a field to be of type number. */
export function requireNumber(field: string): PayloadValidator {
  return (p) =>
    typeof p[field] === 'number'
      ? null
      : `Invalid payload: '${field}' (number) required.`;
}

/** Requires multiple fields to be non-empty strings. */
export function requireStrings(...fields: string[]): PayloadValidator {
  return (p) => {
    for (const f of fields) {
      if (typeof p[f] !== 'string' || !p[f])
        return `Invalid payload: '${f}' (non-empty string) required.`;
    }
    return null;
  };
}

// ---------------------------------------------------------------------------
// Action registry
// ---------------------------------------------------------------------------

export const actionRegistry: Record<string, ActionDefinition> = {
  // =========================================================================
  // Vault / Note Info
  // =========================================================================

  get_all_note_paths: {
    execute: async (plugin, payload) => {
      const getAbsolutePaths =
        typeof payload === 'object' && payload?.absolute === true;
      return getAllNotePaths(plugin, getAbsolutePaths);
    },
  },

  get_active_note_content: {
    execute: async (plugin, payload) => {
      const returnFormat =
        typeof payload.return_format === 'string'
          ? payload.return_format
          : 'string';
      const content = await getActiveNoteContent(plugin, returnFormat);
      if (content === null) throw new Error('No active Markdown note found.');
      return content;
    },
  },

  get_active_note_relative_path: {
    execute: async (plugin) => {
      const p = getActiveNoteRelativePath(plugin);
      if (p === null) throw new Error('No active Markdown note found.');
      return p;
    },
  },

  get_active_note_absolute_path: {
    execute: async (plugin) => {
      const p = getActiveNoteAbsolutePath(plugin);
      if (p === null)
        throw new Error('No active note or vault path unavailable.');
      return p;
    },
  },

  get_active_note_title: {
    execute: async (plugin) => {
      const t = getActiveNoteTitle(plugin);
      if (t === null) throw new Error('No active Markdown note found.');
      return t;
    },
  },

  get_current_vault_absolute_path: {
    execute: async (plugin) => {
      const vp = getCurrentVaultAbsolutePath(plugin);
      if (vp === null)
        throw new Error('Could not determine vault absolute path.');
      return vp;
    },
  },

  get_active_note_frontmatter: {
    execute: async (plugin) => getActiveNoteFrontmatter(plugin),
  },

  get_note_content: {
    validate: requireStringType('path'),
    execute: async (plugin, payload) =>
      getNoteContentByPath(plugin, payload.path as string),
  },

  get_note_frontmatter: {
    validate: requireStringType('path'),
    execute: async (plugin, payload) =>
      getNoteFrontmatterByPath(plugin, payload.path as string),
  },

  // =========================================================================
  // Theme
  // =========================================================================

  toggle_theme: {
    execute: async (plugin) => {
      toggleTheme(plugin);
      return null;
    },
  },

  get_theme_mode: {
    execute: async (plugin) => getThemeMode(plugin),
  },

  // =========================================================================
  // Editor — Selection
  // =========================================================================

  get_selected_text: {
    execute: async (plugin) => getSelectedText(plugin),
  },

  replace_selected_text: {
    validate: requireStringType('replacement'),
    execute: async (plugin, payload) => {
      replaceSelectedText(plugin, payload.replacement as string);
      return null;
    },
  },

  get_editor_context: {
    execute: async (plugin) => getEditorContext(plugin),
  },

  // =========================================================================
  // Editor — Advanced cursor / line / range
  // =========================================================================

  set_cursor: {
    validate: (p) =>
      typeof p.line !== 'number' || typeof p.ch !== 'number'
        ? "Invalid payload: 'line' and 'ch' (numbers) required."
        : null,
    execute: async (plugin, payload) => {
      setCursor(plugin, payload.line as number, payload.ch as number);
      return null;
    },
  },

  get_line: {
    validate: requireNumber('line_number'),
    execute: async (plugin, payload) =>
      getLine(plugin, payload.line_number as number),
  },

  set_line: {
    validate: (p) =>
      typeof p.line_number !== 'number' || typeof p.text !== 'string'
        ? "Invalid payload: 'line_number' (number) and 'text' (string) required."
        : null,
    execute: async (plugin, payload) => {
      setLine(plugin, payload.line_number as number, payload.text as string);
      return null;
    },
  },

  replace_range: {
    validate: (p) =>
      typeof p.replacement !== 'string' ||
      typeof p.from_line !== 'number' ||
      typeof p.from_ch !== 'number'
        ? "Invalid payload: 'replacement' (string), 'from_line' and 'from_ch' (numbers) required."
        : null,
    execute: async (plugin, payload) => {
      replaceRange(
        plugin,
        payload.replacement as string,
        payload.from_line as number,
        payload.from_ch as number,
        payload.to_line as number | undefined,
        payload.to_ch as number | undefined
      );
      return null;
    },
  },

  scroll_into_view: {
    validate: (p) => {
      if (typeof p.from_line !== 'number' || typeof p.from_ch !== 'number')
        return "Invalid payload: 'from_line' and 'from_ch' (numbers) required.";
      if (p.to_line !== undefined && typeof p.to_line !== 'number')
        return "Invalid payload: 'to_line' must be a number if provided.";
      if (p.to_ch !== undefined && typeof p.to_ch !== 'number')
        return "Invalid payload: 'to_ch' must be a number if provided.";
      if (p.center !== undefined && typeof p.center !== 'boolean')
        return "Invalid payload: 'center' must be a boolean if provided.";
      return null;
    },
    execute: async (plugin, payload) => {
      scrollIntoView(
        plugin,
        payload.from_line as number,
        payload.from_ch as number,
        payload.to_line as number | undefined,
        payload.to_ch as number | undefined,
        payload.center as boolean | undefined
      );
      return null;
    },
  },

  // =========================================================================
  // Note CRUD / Modification
  // =========================================================================

  create_note: {
    validate: requireString('path'),
    execute: async (plugin, payload) => {
      const content =
        typeof payload.content === 'string' ? payload.content : '';
      return createNote(plugin, payload.path as string, content);
    },
  },

  check_path_exists: {
    validate: requireString('path'),
    execute: async (plugin, payload) =>
      checkPathExists(plugin, payload.path as string),
  },

  delete_path: {
    validate: requireString('path'),
    execute: async (plugin, payload) => {
      const permanently =
        typeof payload.permanently === 'boolean' ? payload.permanently : false;
      return deletePath(plugin, payload.path as string, permanently);
    },
  },

  rename_path: {
    validate: requireStrings('old_path', 'new_path'),
    execute: async (plugin, payload) =>
      renamePath(
        plugin,
        payload.old_path as string,
        payload.new_path as string
      ),
  },

  // --- Note content modification (two variants) ---

  modify_note_content: {
    // Backward-compatible action: accepts absolute file path, converts to relative
    validate: (p) =>
      typeof p.filePath !== 'string' || typeof p.content !== 'string'
        ? "Invalid payload: 'filePath' (absolute path string) and 'content' (string) required."
        : null,
    execute: async (plugin, payload) => {
      const vaultAbsPath = getCurrentVaultAbsolutePath(plugin);
      if (!vaultAbsPath)
        throw new Error('Vault path unavailable for conversion.');

      const receivedFilePath = payload.filePath as string;
      const vaultPathWithSeparator = vaultAbsPath.endsWith(path.sep)
        ? vaultAbsPath
        : vaultAbsPath + path.sep;

      if (!receivedFilePath.startsWith(vaultPathWithSeparator)) {
        throw new Error(
          `Path is outside the current vault. File='${receivedFilePath}' Vault='${vaultAbsPath}'`
        );
      }

      const relativePath = normalizePath(
        path.relative(vaultAbsPath, receivedFilePath)
      );
      await modifyNoteContentByRelativePath(
        plugin,
        relativePath,
        payload.content as string
      );
      return null;
    },
  },

  modify_note_content_by_path: {
    // Preferred action: accepts relative vault path directly
    validate: (p) =>
      typeof p.path !== 'string' || typeof p.content !== 'string'
        ? "Invalid payload: 'path' (relative vault path string) and 'content' (string) required."
        : null,
    execute: async (plugin, payload) => {
      await modifyNoteContentByRelativePath(
        plugin,
        payload.path as string,
        payload.content as string
      );
      return null;
    },
  },

  open_note: {
    validate: requireStringType('path'),
    execute: async (plugin, payload) => {
      const newLeaf =
        typeof payload.new_leaf === 'boolean' ? payload.new_leaf : false;
      return openNote(plugin, payload.path as string, newLeaf);
    },
  },

  // =========================================================================
  // Folder operations
  // =========================================================================

  create_folder: {
    validate: requireString('path'),
    execute: async (plugin, payload) =>
      createFolder(plugin, payload.path as string),
  },

  list_folder: {
    validate: requireStringType('path'),
    execute: async (plugin, payload) =>
      listFolder(plugin, payload.path as string),
  },

  // =========================================================================
  // Links & Backlinks
  // =========================================================================

  get_links: {
    validate: requireString('path'),
    execute: async (plugin, payload) =>
      getLinks(plugin, payload.path as string),
  },

  get_backlinks: {
    validate: (p) => {
      if (typeof p.path !== 'string' || !p.path)
        return "Invalid payload: 'path' (non-empty string) required.";
      if (
        p.use_cache_if_available !== undefined &&
        typeof p.use_cache_if_available !== 'boolean'
      )
        return "Invalid payload: 'use_cache_if_available' must be a boolean.";
      if (
        p.cache_mode !== undefined &&
        p.cache_mode !== 'fast' &&
        p.cache_mode !== 'safe'
      )
        return "Invalid payload: 'cache_mode' must be 'fast' or 'safe'.";
      return null;
    },
    execute: async (plugin, payload) => {
      const targetPath = normalizePath(payload.path as string);
      const useCache = (payload.use_cache_if_available as boolean) ?? true;
      const cacheMode = payload.cache_mode === 'safe' ? 'safe' : 'fast';
      return getBacklinks(plugin, targetPath, useCache, cacheMode);
    },
  },

  // =========================================================================
  // UI Interactions
  // =========================================================================

  show_notification: {
    validate: requireString('content'),
    execute: async (plugin, payload) => {
      const duration =
        typeof payload.duration === 'number' ? payload.duration : 4000;
      plugin.showNotification(payload.content as string, duration);
      return null;
    },
  },

  request_user_input: {
    validate: requireStrings('scriptName', 'inputType', 'message'),
    execute: async (plugin, payload) => {
      const result = await plugin.requestUserInput(
        payload.scriptName as string,
        payload.inputType as string,
        payload.message as string,
        payload.validationRegex as string | undefined,
        payload.minValue as number | undefined,
        payload.maxValue as number | undefined,
        payload.step as number | undefined
      );
      if (result === null) throw new Error('User cancelled input.');
      return result;
    },
  },

  // =========================================================================
  // Obsidian metadata
  // =========================================================================

  get_obsidian_language: {
    execute: async (plugin) => getObsidianLanguage(plugin),
  },

  get_all_tags: {
    execute: async (plugin) => getAllTags(plugin),
  },

  get_vault_name: {
    execute: async (plugin) => getVaultName(plugin),
  },

  run_obsidian_command: {
    validate: requireString('command_id'),
    execute: async (plugin, payload) => {
      runObsidianCommand(plugin, payload.command_id as string);
      return null;
    },
  },

  // =========================================================================
  // Script Settings
  // =========================================================================

  get_script_settings: {
    validate: requireStringType('scriptPath'),
    execute: async (plugin, payload) => {
      const relativePath = normalizePath(payload.scriptPath as string);
      const definitions =
        plugin.settings.scriptSettingsDefinitions[relativePath] || [];
      const storedValues =
        plugin.settings.scriptSettingsValues[relativePath] || {};

      // Merge: stored value wins, fallback to definition default.
      // "secret" settings bypass data.json entirely — their value lives in
      // the vault-scoped secret store and is injected here at read time.
      const finalValues: Record<string, string | number | boolean> = {};
      for (const def of definitions) {
        if (def.type === 'secret') {
          finalValues[def.key] =
            getSecretValue(plugin, relativePath, def.key) ?? '';
        } else {
          finalValues[def.key] = Object.prototype.hasOwnProperty.call(
            storedValues,
            def.key
          )
            ? storedValues[def.key]
            : def.default;
        }
      }
      return finalValues;
    },
  },

  // =========================================================================
  // Event Listener Management
  // =========================================================================

  register_event_listener: {
    validate: (p) => {
      if (typeof p.eventName !== 'string' || !p.eventName)
        return "Invalid payload: 'eventName' (string) required.";
      if (typeof p.scriptPath !== 'string' || !p.scriptPath)
        return 'Internal error: Script path not provided in payload for registration.';
      return null;
    },
    execute: async (plugin, payload) => {
      const eventName = payload.eventName as string;
      const scriptPath = payload.scriptPath as string;
      // Persisted registration (B8 fix): listeners survive Obsidian restarts.
      addListenerPersisted(plugin, eventName, scriptPath);
      plugin.logInfo(
        `Script '${scriptPath}' registered for event '${eventName}'. Current listeners:`,
        plugin.eventListeners.get(eventName)
      );
      return null;
    },
  },

  unregister_event_listener: {
    validate: (p) => {
      if (typeof p.eventName !== 'string' || !p.eventName)
        return "Invalid payload: 'eventName' (string) required.";
      if (typeof p.scriptPath !== 'string' || !p.scriptPath)
        return 'Internal error: Script path not provided in payload for unregistration.';
      return null;
    },
    execute: async (plugin, payload) => {
      const eventName = payload.eventName as string;
      const scriptPath = payload.scriptPath as string;
      removeListenerPersisted(plugin, eventName, scriptPath);
      plugin.logInfo(
        `Script '${scriptPath}' unregistered from event '${eventName}'.`
      );
      return null;
    },
  },

  // =========================================================================
  // Long-poll event consumption (daemon-friendly)
  // =========================================================================

  wait_for_event: {
    validate: (p) => {
      if (typeof p.scriptPath !== 'string' || !p.scriptPath)
        return "Invalid payload: 'scriptPath' (string) required — identifies whose event queue to read.";
      if (
        p.event_name !== undefined &&
        (typeof p.event_name !== 'string' || !p.event_name)
      )
        return "Invalid payload: 'event_name' must be a non-empty string if provided.";
      if (
        p.timeout_ms !== undefined &&
        (typeof p.timeout_ms !== 'number' || p.timeout_ms < 0)
      )
        return "Invalid payload: 'timeout_ms' must be a non-negative number if provided.";
      return null;
    },
    execute: async (plugin, payload) => {
      const scriptPath = payload.scriptPath as string;
      const eventNameFilter =
        typeof payload.event_name === 'string' ? payload.event_name : null;
      const requested =
        typeof payload.timeout_ms === 'number'
          ? payload.timeout_ms
          : EVENT_WAIT_MAX_MS;
      const timeoutMs = Math.min(Math.max(requested, 100), EVENT_WAIT_MAX_MS);
      const deadline = Date.now() + timeoutMs;

      // Long-poll: check immediately, then on a fixed interval until the
      // deadline. The plugin-side queue is capped (EVENT_QUEUE_MAX_PER_SCRIPT)
      // so a slow consumer drops the OLDEST events rather than growing
      // without bound.
      while (Date.now() < deadline) {
        const envelope: EventEnvelope | null = dequeueEvent(
          plugin,
          scriptPath,
          eventNameFilter
        );
        if (envelope) return envelope;
        await new Promise((resolve) => setTimeout(resolve, EVENT_WAIT_POLL_MS));
      }
      throw new Error(
        `Event wait timed out after ${timeoutMs}ms${eventNameFilter ? ` for event '${eventNameFilter}'` : ''}.`
      );
    },
  },

  // =========================================================================
  // Surgical note writes
  // =========================================================================

  append_to_note: {
    validate: requireStrings('path', 'content'),
    execute: async (plugin, payload) => {
      await appendToNote(
        plugin,
        payload.path as string,
        payload.content as string
      );
      return null;
    },
  },

  prepend_to_note: {
    validate: requireStrings('path', 'content'),
    execute: async (plugin, payload) => {
      await prependToNote(
        plugin,
        payload.path as string,
        payload.content as string
      );
      return null;
    },
  },

  replace_in_section: {
    validate: (p) => {
      if (typeof p.path !== 'string' || !p.path)
        return "Invalid payload: 'path' (non-empty string) required.";
      if (typeof p.heading !== 'string' || !p.heading.trim())
        return "Invalid payload: 'heading' (non-empty string) required.";
      if (typeof p.find_text !== 'string' || !p.find_text)
        return "Invalid payload: 'find_text' (non-empty string) required.";
      if (typeof p.replace_text !== 'string')
        return "Invalid payload: 'replace_text' (string) required.";
      return null;
    },
    execute: async (plugin, payload) => {
      await replaceInSection(
        plugin,
        payload.path as string,
        payload.heading as string,
        payload.find_text as string,
        payload.replace_text as string
      );
      return null;
    },
  },

  // =========================================================================
  // Search
  // =========================================================================

  search_notes: {
    validate: (p) => {
      if (typeof p.query !== 'string' || !p.query.trim())
        return "Invalid payload: 'query' (non-empty string) required.";
      if (
        p.case_sensitive !== undefined &&
        typeof p.case_sensitive !== 'boolean'
      )
        return "Invalid payload: 'case_sensitive' must be a boolean if provided.";
      if (p.limit !== undefined && typeof p.limit !== 'number')
        return "Invalid payload: 'limit' must be a number if provided.";
      return null;
    },
    execute: async (plugin, payload) => {
      return searchNotes(
        plugin,
        payload.query as string,
        payload.case_sensitive === true,
        typeof payload.limit === 'number' ? payload.limit : 100
      );
    },
  },

  // =========================================================================
  // Granular frontmatter
  // =========================================================================

  set_frontmatter_key: {
    validate: (p) => {
      if (typeof p.path !== 'string' || !p.path)
        return "Invalid payload: 'path' (non-empty string) required.";
      if (typeof p.key !== 'string' || !p.key.trim())
        return "Invalid payload: 'key' (non-empty string) required.";
      return null;
    },
    execute: async (plugin, payload) => {
      await setFrontmatterKey(
        plugin,
        payload.path as string,
        payload.key as string,
        payload.value
      );
      return null;
    },
  },

  delete_frontmatter_key: {
    validate: requireStrings('path', 'key'),
    execute: async (plugin, payload) => {
      await deleteFrontmatterKey(
        plugin,
        payload.path as string,
        payload.key as string
      );
      return null;
    },
  },

  // =========================================================================
  // Rich prompts
  // =========================================================================

  request_user_choice: {
    validate: (p) => {
      if (typeof p.scriptName !== 'string' || !p.scriptName)
        return "Invalid payload: 'scriptName' (non-empty string) required.";
      if (typeof p.message !== 'string' || !p.message)
        return "Invalid payload: 'message' (non-empty string) required.";
      if (
        !Array.isArray(p.options) ||
        p.options.length === 0 ||
        !p.options.every((o: unknown) => typeof o === 'string')
      )
        return "Invalid payload: 'options' (non-empty array of strings) required.";
      if (p.multi !== undefined && typeof p.multi !== 'boolean')
        return "Invalid payload: 'multi' must be a boolean if provided.";
      return null;
    },
    execute: async (plugin, payload) => {
      const result = await plugin.requestUserChoice(
        payload.scriptName as string,
        payload.message as string,
        payload.options as string[],
        payload.multi === true
      );
      if (result === null) throw new Error('User cancelled the choice prompt.');
      return result;
    },
  },

  request_user_form: {
    validate: (p) => {
      if (typeof p.scriptName !== 'string' || !p.scriptName)
        return "Invalid payload: 'scriptName' (non-empty string) required.";
      if (
        !Array.isArray(p.fields) ||
        p.fields.length === 0 ||
        !p.fields.every(
          (f: unknown) =>
            typeof f === 'object' &&
            f !== null &&
            typeof (f as Record<string, unknown>).key === 'string'
        )
      )
        return "Invalid payload: 'fields' (non-empty array of {key, type, label, …} objects) required.";
      if (p.title !== undefined && typeof p.title !== 'string')
        return "Invalid payload: 'title' must be a string if provided.";
      return null;
    },
    execute: async (plugin, payload) => {
      const result = await plugin.requestUserForm(
        payload.scriptName as string,
        typeof payload.title === 'string' ? payload.title : '',
        payload.fields as Record<string, unknown>[]
      );
      if (result === null) throw new Error('User cancelled the form.');
      return result;
    },
  },

  // =========================================================================
  // Internal / Test
  // =========================================================================

  _test_connection_ping: {
    execute: async () => 'pong',
  },
};
