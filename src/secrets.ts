// --- src/secrets.ts ---
// Vault-scoped secret storage for "secret"-type script settings.
//
// Problem: scripts legitimately need API keys, and storing them in data.json
// means they sync with the vault, land in git, and leak through backups.
//
// Solution (same pattern QuickAdd validated in production): keep secrets in
// the app's localStorage — which Obsidian does NOT sync and does NOT include
// in data.json — namespaced per vault so two vaults never share tokens.
// Audit logging additionally redacts anything that looks like a credential.

import type ObsidianPythonBridge from './main';
import type { ScriptSettingDefinition } from './types';

const STORAGE_KEY_PREFIX = 'obsidian-python-bridge-secrets';

/** Namespaced, vault-scoped bucket inside localStorage. */
function storageKey(plugin: ObsidianPythonBridge): string {
  let vaultId = 'default-vault';
  try {
    const adapter = plugin.app.vault.adapter as unknown as {
      basePath?: string;
    };
    if (adapter?.basePath) vaultId = adapter.basePath;
    else vaultId = plugin.app.vault.getName();
  } catch {
    // Fall back to a stable generic bucket
  }
  return `${STORAGE_KEY_PREFIX}::${vaultId}`;
}

interface SecretBucket {
  [compositeKey: string]: string;
}

function composite(scriptPath: string, key: string): string {
  return `${scriptPath}::${key}`;
}

function readBucket(plugin: ObsidianPythonBridge): SecretBucket {
  try {
    const raw = window.localStorage.getItem(storageKey(plugin));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as SecretBucket)
      : {};
  } catch (error) {
    plugin.logWarn('Could not read the bridge secret store:', error);
    return {};
  }
}

function writeBucket(plugin: ObsidianPythonBridge, bucket: SecretBucket): void {
  try {
    window.localStorage.setItem(storageKey(plugin), JSON.stringify(bucket));
  } catch (error) {
    plugin.logError('Could not persist to the bridge secret store:', error);
  }
}

/** Reads one secret. Returns undefined when not set. */
export function getSecretValue(
  plugin: ObsidianPythonBridge,
  scriptPath: string,
  key: string
): string | undefined {
  const value = readBucket(plugin)[composite(scriptPath, key)];
  return typeof value === 'string' ? value : undefined;
}

/** Writes one secret (settings tab password field). */
export function setSecretValue(
  plugin: ObsidianPythonBridge,
  scriptPath: string,
  key: string,
  value: string
): void {
  const bucket = readBucket(plugin);
  if (value === '') delete bucket[composite(scriptPath, key)];
  else bucket[composite(scriptPath, key)] = value;
  writeBucket(plugin, bucket);
}

/**
 * Removes every secret belonging to a script.
 * Called when a script is disabled or deleted so credentials never linger.
 */
export function deleteScriptSecrets(
  plugin: ObsidianPythonBridge,
  scriptPath: string
): void {
  const bucket = readBucket(plugin);
  const prefix = `${scriptPath}::`;
  let changed = false;
  for (const key of Object.keys(bucket)) {
    if (key.startsWith(prefix)) {
      delete bucket[key];
      changed = true;
    }
  }
  if (changed) writeBucket(plugin, bucket);
}

/**
 * Extracts the set of lowercase secret setting keys declared by a script,
 * used by the audit logger for defensive redaction.
 */
export function secretKeysForDefinitions(
  definitions: ScriptSettingDefinition[] | undefined
): Set<string> {
  const out = new Set<string>();
  for (const def of definitions || []) {
    if (def.type === 'secret') out.add(def.key.toLowerCase());
  }
  return out;
}
