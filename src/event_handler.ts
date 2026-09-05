// --- src/event_handler.ts ---
// Handles registration for and triggering of Obsidian events for Python scripts.
//
// v2.1.0 additions over the original design:
//   • Per-event DEBOUNCING — bursts of `vault-modify` / `metadata-changed`
//     collapse into a single spawn (configurable via settings.eventDebounceMs,
//     defaults from DEFAULT_EVENT_DEBOUNCE_MS).
//   • An in-memory event QUEUE feeding the `wait_for_event` long-poll action
//     so a long-lived Python daemon can consume events push-style without
//     being re-spawned per occurrence.
//   • PERSISTED listener registrations — listeners survive Obsidian restarts;
//     scripts no longer need to re-register themselves on every boot.

import { TFile, MarkdownView } from 'obsidian';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import type ObsidianPythonBridge from './main'; // Import the main plugin type
import { getScriptsFolderPath } from './python_executor'; // Import helper
import { buildPythonEnv, buildPythonArgs } from './python_env'; // DRY env construction
import { DebounceMap } from './utils/debounce';
import {
  DEFAULT_EVENT_DEBOUNCE_MS,
  EVENT_QUEUE_MAX_PER_SCRIPT,
  FALLBACK_EVENT_DEBOUNCE_MS,
} from './constants';
import type { EventEnvelope } from './types';

/**
 * Resolves the effective debounce window (ms) for an event:
 * user override > built-in default > fallback (0 = immediate).
 */
export function resolveDebounceMs(
  plugin: ObsidianPythonBridge,
  eventName: string
): number {
  const override = plugin.settings.eventDebounceMs?.[eventName];
  if (typeof override === 'number' && override >= 0) return override;
  return DEFAULT_EVENT_DEBOUNCE_MS[eventName] ?? FALLBACK_EVENT_DEBOUNCE_MS;
}

/** Shared debouncer instance (one bucket per event name). */
let globalDebouncer: DebounceMap | null = null;

function getDebouncer(): DebounceMap {
  if (!globalDebouncer)
    globalDebouncer = new DebounceMap(FALLBACK_EVENT_DEBOUNCE_MS);
  return globalDebouncer;
}

/** Clears every pending debounced trigger (called on unload). */
export function clearEventDebouncers(): void {
  globalDebouncer?.clearAll();
}

/**
 * Registers internal listeners for Obsidian events that can trigger Python scripts.
 * @param plugin The ObsidianPythonBridge plugin instance.
 */
export function registerObsidianEventListeners(
  plugin: ObsidianPythonBridge
): void {
  plugin.logInfo('Registering Obsidian event listeners...');

  // Vault changes
  plugin.registerEvent(
    plugin.app.vault.on('modify', (file) => {
      if (file instanceof TFile) {
        triggerEvent(plugin, 'vault-modify', { path: file.path });
      }
    })
  );
  plugin.registerEvent(
    plugin.app.vault.on('delete', (file) => {
      triggerEvent(plugin, 'vault-delete', {
        path: file.path,
        type: file instanceof TFile ? 'file' : 'folder',
      });
    })
  );
  plugin.registerEvent(
    plugin.app.vault.on('rename', (file, oldPath) => {
      triggerEvent(plugin, 'vault-rename', {
        path: file.path,
        oldPath: oldPath,
        type: file instanceof TFile ? 'file' : 'folder',
      });
    })
  );

  // Metadata changes
  plugin.registerEvent(
    plugin.app.metadataCache.on('changed', (file) => {
      triggerEvent(plugin, 'metadata-changed', { path: file.path });
    })
  );

  // Layout changes
  plugin.registerEvent(
    plugin.app.workspace.on('layout-change', () => {
      triggerEvent(plugin, 'layout-change', {});
    })
  );

  // Active leaf change
  plugin.registerEvent(
    plugin.app.workspace.on('active-leaf-change', (leaf) => {
      const view = leaf?.view;
      let filePath = null;
      if (view instanceof MarkdownView && view.file) {
        filePath = view.file.path;
      }
      triggerEvent(plugin, 'active-leaf-change', { path: filePath });
    })
  );

  plugin.logInfo('Obsidian event listeners registered.');
}

/**
 * Entry point fired by raw Obsidian events. Applies the per-event debounce
 * window, then dispatches to all listening scripts exactly once.
 */
export function triggerEvent(
  plugin: ObsidianPythonBridge,
  eventName: string,
  payload: unknown
): void {
  const listeningScripts = plugin.eventListeners.get(eventName);
  if (!listeningScripts || listeningScripts.size === 0) {
    return; // Nothing listens — skip silently (this path can be very hot)
  }

  getDebouncer().schedule(eventName, () => {
    void dispatchToListeners(plugin, eventName, payload);
  });
}

async function dispatchToListeners(
  plugin: ObsidianPythonBridge,
  eventName: string,
  payload: unknown
): Promise<void> {
  const listeningScripts = plugin.eventListeners.get(eventName);
  if (!listeningScripts || listeningScripts.size === 0) return;

  plugin.logInfo(
    `Event triggered: ${eventName}. Notifying ${listeningScripts.size} script(s). Payload:`,
    payload
  );
  const scriptsFolder = getScriptsFolderPath(plugin);
  if (!scriptsFolder) {
    plugin.logError(
      `Cannot trigger event ${eventName}: Scripts folder path is invalid.`
    );
    return;
  }

  let payloadJson: string;
  try {
    payloadJson = JSON.stringify(payload);
  } catch (error) {
    plugin.logError(
      `Failed to serialize payload for event ${eventName}:`,
      error
    );
    plugin.logError(`Original payload was:`, payload);
    return;
  }

  const payloadObject =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};

  listeningScripts.forEach((relativePath) => {
    const absolutePath = path.join(scriptsFolder, relativePath);

    // Queue for wait_for_event long-pollers FIRST so a fast consumer never
    // races against process startup.
    enqueueEvent(plugin, relativePath, eventName, payloadObject);

    // Check if script still exists and is active before running
    if (plugin.settings.scriptActivationStatus[relativePath] !== false) {
      try {
        if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
          plugin.logDebug(
            `Running script ${relativePath} for event ${eventName}`
          );
          void runPythonScriptForEvent(
            plugin,
            absolutePath,
            relativePath,
            eventName,
            payloadJson
          );
        } else {
          plugin.logWarn(
            `Script ${relativePath} registered for event ${eventName} not found at ${absolutePath}. Removing listener.`
          );
          removeListener(plugin, eventName, relativePath); // Clean up stale listener
        }
      } catch (error) {
        plugin.logError(
          `Error checking file status for event script ${absolutePath}:`,
          error
        );
      }
    } else {
      plugin.logDebug(
        `Skipping event notification for ${relativePath}: Script is disabled.`
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Long-poll event queue (wait_for_event)
// ---------------------------------------------------------------------------

/** Appends an envelope to a script's queue, respecting the per-script cap. */
export function enqueueEvent(
  plugin: ObsidianPythonBridge,
  scriptRelativePath: string,
  eventName: string,
  payload: Record<string, unknown>
): void {
  let queue = plugin.eventQueue.get(scriptRelativePath);
  if (!queue) {
    queue = [];
    plugin.eventQueue.set(scriptRelativePath, queue);
  }
  queue.push({
    eventName,
    payload,
    timestamp: new Date().toISOString(),
  });
  while (queue.length > EVENT_QUEUE_MAX_PER_SCRIPT) {
    queue.shift(); // Drop oldest when overflowing
  }
}

/**
 * Pops the next queued event for a script, or null when empty.
 * When `eventNameFilter` is provided, only envelopes for that event match —
 * other events stay queued for later consumption.
 */
export function dequeueEvent(
  plugin: ObsidianPythonBridge,
  scriptRelativePath: string,
  eventNameFilter?: string | null
): EventEnvelope | null {
  const queue = plugin.eventQueue.get(scriptRelativePath);
  if (!queue || queue.length === 0) return null;
  if (!eventNameFilter) return queue.shift() ?? null;
  const idx = queue.findIndex(
    (envelope) => envelope.eventName === eventNameFilter
  );
  if (idx < 0) return null;
  const [matched] = queue.splice(idx, 1);
  return matched ?? null;
}

// ---------------------------------------------------------------------------
// Listener persistence (survives restarts)
// ---------------------------------------------------------------------------

/** Adds a listener to the runtime map AND persists it into settings. */
export function addListenerPersisted(
  plugin: ObsidianPythonBridge,
  eventName: string,
  scriptPath: string
): void {
  if (!plugin.eventListeners.has(eventName)) {
    plugin.eventListeners.set(eventName, new Set());
  }
  plugin.eventListeners.get(eventName)?.add(scriptPath);

  const persisted = plugin.settings.registeredListeners;
  const list = persisted[eventName] ?? [];
  if (!list.includes(scriptPath)) list.push(scriptPath);
  persisted[eventName] = list;
  void plugin.saveData(plugin.settings);
}

/** Removes a listener from both the runtime map and persisted settings. */
export function removeListenerPersisted(
  plugin: ObsidianPythonBridge,
  eventName: string,
  scriptPath: string
): void {
  removeListener(plugin, eventName, scriptPath);

  const persisted = plugin.settings.registeredListeners;
  const list = persisted[eventName];
  if (!list) return;
  const idx = list.indexOf(scriptPath);
  if (idx >= 0) {
    list.splice(idx, 1);
    if (list.length === 0) delete persisted[eventName];
    void plugin.saveData(plugin.settings);
  }
}

/**
 * Rebuilds the runtime listener map from persisted settings.
 * Called during onload so scripts keep working across restarts WITHOUT
 * having to re-register themselves (fixes the old silent-loss footgun).
 */
export function restoreRegisteredListeners(plugin: ObsidianPythonBridge): void {
  const persisted = plugin.settings.registeredListeners || {};
  let restored = 0;
  for (const [eventName, scriptPaths] of Object.entries(persisted)) {
    if (!Array.isArray(scriptPaths)) continue;
    for (const scriptPath of scriptPaths) {
      if (typeof scriptPath !== 'string' || !scriptPath) continue;
      if (!plugin.eventListeners.has(eventName)) {
        plugin.eventListeners.set(eventName, new Set());
      }
      plugin.eventListeners.get(eventName)?.add(scriptPath);
      restored++;
    }
  }
  if (restored > 0) {
    plugin.logInfo(
      `Restored ${restored} persisted event listener(s) across ${
        Object.keys(persisted).length
      } event(s).`
    );
  }
}

// ---------------------------------------------------------------------------
// Script execution for events (unchanged behavior, env vars + logging)
// ---------------------------------------------------------------------------

/**
 * Executes a Python script specifically for an event trigger, adding event env vars.
 * @param plugin The ObsidianPythonBridge plugin instance.
 * @param scriptAbsolutePath Absolute path to the script.
 * @param scriptRelativePath Relative path (for logging/identification).
 * @param eventName Name of the event.
 * @param payloadJson JSON string payload for the event.
 */
async function runPythonScriptForEvent(
  plugin: ObsidianPythonBridge,
  scriptAbsolutePath: string,
  scriptRelativePath: string,
  eventName: string,
  payloadJson: string
) {
  if (!plugin.pythonExecutable) {
    plugin.logError(
      `Cannot run event script ${scriptRelativePath}: Python executable not found.`
    );
    return;
  }
  const pythonCmd = plugin.pythonExecutable;
  const scriptFilename = path.basename(scriptAbsolutePath);
  const scriptDir = path.dirname(scriptAbsolutePath);

  plugin.logDebug(
    `Running event handler: ${pythonCmd} ${scriptAbsolutePath} for event ${eventName}`
  );

  // Build environment for event execution (includes event-specific env vars)
  const env = buildPythonEnv(plugin, scriptDir, {
    extraVars: {
      OBSIDIAN_EVENT_NAME: eventName,
      OBSIDIAN_EVENT_PAYLOAD: payloadJson,
    },
  });

  // Build command arguments
  const fullArgs = buildPythonArgs(
    pythonCmd,
    scriptAbsolutePath,
    plugin.settings.disablePyCache
  );

  // Optional kill-switch for runaway event handlers
  const timeoutSec = plugin.settings.scriptExecutionTimeout || 0;

  try {
    await new Promise<void>((resolve, reject) => {
      const pythonProcess = spawn(pythonCmd, fullArgs, {
        env, // Use the correctly defined env
        cwd: scriptDir, // Set CWD
        ...(timeoutSec > 0 ? { timeout: timeoutSec * 1000 } : {}),
      });

      let stderrOutput = '';
      pythonProcess.stderr?.on('data', (data) => {
        stderrOutput += data.toString();
      });

      pythonProcess.stdout?.on('data', (data) => {
        plugin.logDebug(
          `[stdout EVENT ${scriptFilename}]: ${data.toString().trim()}`
        );
      });

      pythonProcess.on('error', (error) => {
        plugin.logError(
          `Failed to start event script ${scriptRelativePath}: ${error.message}`
        );
        reject(error);
      });

      pythonProcess.on('close', (code, signal) => {
        if (signal === 'SIGTERM' && timeoutSec > 0) {
          plugin.logError(
            `Event script ${scriptRelativePath} timed out after ${timeoutSec}s for event ${eventName}.`
          );
          reject(new Error(`Event script timed out after ${timeoutSec}s`));
          return;
        }
        if (code !== 0 && code !== null) {
          plugin.logError(
            `Event script ${scriptRelativePath} failed for event ${eventName} with exit code ${code}.`
          );
          if (stderrOutput.trim()) {
            plugin.logError(
              `[Error Summary EVENT ${scriptFilename}]: ${stderrOutput.trim()}`
            );
          }
          reject(new Error(`Event script exited with non-zero code: ${code}`));
        } else {
          plugin.logDebug(
            `Event script ${scriptRelativePath} finished for event ${eventName}.`
          );
          resolve();
        }
      });
    });
  } catch (error) {
    plugin.logWarn(
      `Event script ${scriptRelativePath} execution failed for event ${eventName}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Helper to remove a script listener from the plugin's internal map.
 * @param plugin The ObsidianPythonBridge plugin instance.
 * @param eventName The name of the event.
 * @param relativePath The relative path of the script listener to remove.
 */
export function removeListener(
  plugin: ObsidianPythonBridge,
  eventName: string,
  relativePath: string
): void {
  const listeners = plugin.eventListeners.get(eventName);
  if (listeners) {
    listeners.delete(relativePath);
    if (listeners.size === 0) {
      plugin.eventListeners.delete(eventName);
      plugin.logDebug(`Removed last listener for event: ${eventName}`);
    } else {
      plugin.logDebug(
        `Removed listener ${relativePath} for event: ${eventName}. Remaining: ${listeners.size}`
      );
    }
  }
}
