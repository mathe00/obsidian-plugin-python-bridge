// --- src/action_handler.ts ---
// Lean dispatcher: looks up the action in the registry, validates, checks
// declared script permissions, executes, and wraps the result in a
// JsonResponse with audit logging.

import type ObsidianPythonBridge from './main';
import type { JsonRequest, JsonResponse } from './types';
import { actionRegistry, requiredPermissionsFor } from './action_registry';
import { logApiAction } from './audit_logger';
import { redactObject } from './utils/redact';
import { secretKeysForDefinitions } from './secrets';

/**
 * Collects every secret setting key declared across all scripts so payloads
 * can be redacted before they reach debug logs or the audit trail.
 */
function collectSecretKeys(plugin: ObsidianPythonBridge): Set<string> {
  const all = new Set<string>();
  for (const definitions of Object.values(
    plugin.settings.scriptSettingsDefinitions || {}
  )) {
    for (const key of secretKeysForDefinitions(definitions)) all.add(key);
  }
  return all;
}

/**
 * Dispatches an incoming JSON request to the appropriate action handler.
 *
 * Flow:
 *   1. Look up the action in the registry
 *   2. Run the optional payload validator
 *   3. Enforce declared script permissions (when enabled — F5-lite)
 *   4. Execute the action (catches errors)
 *   5. Wrap result in JsonResponse and log the outcome
 *
 * @param plugin  - The plugin instance.
 * @param request - The parsed JSON request from the Python client.
 * @returns A JSON response object.
 */
export async function dispatchAction(
  plugin: ObsidianPythonBridge,
  request: JsonRequest
): Promise<JsonResponse> {
  const { action, payload = {} } = request;
  // B13 fix: the official Python client tags every request with
  // _meta.source_script (its relative path); fall back to the legacy
  // payload.scriptPath convention used by register_event_listener.
  const sourceScript =
    request._meta?.source_script ??
    (typeof payload.scriptPath === 'string' ? payload.scriptPath : undefined);

  plugin.logDebug(
    `Executing action: ${action} with payload:`,
    redactObject(payload, collectSecretKeys(plugin))
  );

  // --- 1. Look up action ---
  const definition = actionRegistry[action];
  if (!definition) {
    const errorMsg = `Unknown action: ${action}`;
    plugin.logWarn(errorMsg);
    logApiAction(plugin, action, 'error', sourceScript, errorMsg);
    return { status: 'error', error: errorMsg };
  }

  // --- 2. Validate payload ---
  if (definition.validate) {
    const validationError = definition.validate(payload);
    if (validationError) {
      logApiAction(plugin, action, 'error', sourceScript, validationError);
      return { status: 'error', error: validationError };
    }
  }

  // --- 3. Enforce declared script permissions (F5-lite) ---
  // Only applies when the call is attributable to a known script: external
  // callers (MCP clients, curl) are already gated by bearer-token auth.
  const requiredPerms = requiredPermissionsFor(action);
  if (
    plugin.settings.enforceScriptPermissions &&
    sourceScript &&
    requiredPerms.length > 0
  ) {
    const declared = plugin.settings.scriptPermissions[sourceScript];
    if (!declared || declared.length === 0) {
      const errorMsg = `Permission denied: script '${sourceScript}' declares no obsidian-permissions but action '${action}' requires [${requiredPerms.join(', ')}]. Add a "# obsidian-permissions:" comment to the script or disable permission enforcement.`;
      plugin.logWarn(errorMsg);
      logApiAction(plugin, action, 'error', sourceScript, errorMsg);
      return { status: 'error', error: errorMsg };
    }
    const missing = requiredPerms.filter((p) => !declared.includes(p));
    if (missing.length > 0) {
      const errorMsg = `Permission denied: script '${sourceScript}' lacks declared permission(s) [${missing.join(', ')}] required by '${action}'.`;
      plugin.logWarn(errorMsg);
      logApiAction(plugin, action, 'error', sourceScript, errorMsg);
      return { status: 'error', error: errorMsg };
    }
  }

  // --- 4. Execute action ---
  try {
    const data = await definition.execute(plugin, payload);
    logApiAction(plugin, action, 'success', sourceScript, undefined, payload);
    return { status: 'success', data };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    plugin.logError(`Error executing action "${action}":`, errorMsg);
    if (error instanceof Error && error.stack) {
      plugin.logError('Stack trace:', error.stack);
    }
    logApiAction(plugin, action, 'error', sourceScript, errorMsg);
    return {
      status: 'error',
      error: `Failed to execute action "${action}": ${errorMsg}`,
    };
  }
}
