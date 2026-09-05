// --- src/uri_handler.ts ---
// URI triggers: obsidian://python-bridge?run=<script>&args=<json>
//
// Lets external tools (Alfred, shortcuts, cron wrappers…) launch a Python
// script without touching the HTTP API. OFF by default — enabling it means
// any app on the machine can trigger script execution through this URL
// scheme, so it is strictly opt-in (audit blueprint item 7).
//
// Examples:
//   obsidian://python-bridge?run=daily-note.py
//   obsidian://python-bridge?run=scripts%2Findex.py&args=%7B%22mode%22%3A%22fast%22%7D

import { Notice } from 'obsidian';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import type ObsidianPythonBridge from './main';
import { buildPythonArgs, buildPythonEnv } from './python_env';
import { getScriptsFolderPath } from './python_executor';
import { logScriptExecution } from './audit_logger';
import { BRIDGE_PROTOCOL } from './constants';
import { t } from './lang/translations';

/**
 * Registers the `python-bridge` obsidian:// protocol handler.
 * The handler is registered unconditionally but rejects every request while
 * `settings.allowUriTriggers` is false, so toggling the setting takes effect
 * immediately without needing to reload the plugin.
 */
export function registerUriProtocolHandler(plugin: ObsidianPythonBridge): void {
  plugin.registerObsidianProtocolHandler(BRIDGE_PROTOCOL, (params) => {
    const run = typeof params.run === 'string' ? params.run.trim() : '';
    if (!plugin.settings.allowUriTriggers) {
      plugin.logWarn(
        `Rejected URI trigger for "${run}": obsidian:// triggers are disabled in settings.`
      );
      new Notice(
        `${t('NOTICE_PLUGIN_NAME')}: URI triggers are disabled (enable them in the plugin settings).`,
        6000
      );
      return;
    }
    if (!run) {
      new Notice(
        `${t('NOTICE_PLUGIN_NAME')}: URI trigger requires a ?run=<script> parameter.`,
        6000
      );
      return;
    }
    void runScriptFromUri(plugin, run, params.args);
  });
}

/** Resolves the `run` parameter to a script and executes it. */
async function runScriptFromUri(
  plugin: ObsidianPythonBridge,
  run: string,
  argsJson: string | undefined
): Promise<void> {
  const scriptsFolder = getScriptsFolderPath(plugin);
  if (!scriptsFolder) {
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: ${t('NOTICE_SCRIPTS_FOLDER_INVALID')}`,
      6000
    );
    return;
  }

  const resolved = resolveScriptPath(plugin, scriptsFolder, run);
  if (!resolved) {
    plugin.logWarn(`URI trigger: no script matched "${run}".`);
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: ${t('NOTICE_SCRIPT_NOT_FOUND_PREFIX')} ${run}`,
      6000
    );
    return;
  }

  // Optional JSON args forwarded to the script via OBSIDIAN_SCRIPT_ARGS
  let args: Record<string, unknown> = {};
  if (argsJson) {
    try {
      const parsed: unknown = JSON.parse(argsJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      plugin.logWarn(
        `URI trigger args for "${run}" are not valid JSON — ignored.`
      );
    }
  }

  plugin.logInfo(
    `URI trigger: running "${resolved}" (args: ${JSON.stringify(args)})`
  );
  await spawnForUri(plugin, scriptsFolder, resolved, args);
}

/**
 * Matches the `run` parameter against known scripts.
 * Accepts: exact relative path ("sub/dir/script.py"), file name with or
 * without extension ("script.py" / "script"), or a path suffix.
 */
function resolveScriptPath(
  plugin: ObsidianPythonBridge,
  scriptsFolder: string,
  run: string
): string | null {
  const knownScripts = Object.keys(
    plugin.settings.scriptSettingsDefinitions || {}
  );
  const target = run.replace(/\\/g, '/').replace(/^\/+/, '');

  // 1. Exact relative path (with or without a trailing .py)
  const directCandidates = [
    target,
    target.endsWith('.py') ? target : `${target}.py`,
  ];
  for (const candidate of directCandidates) {
    const absolute = path.join(scriptsFolder, candidate);
    try {
      if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) {
        return candidate;
      }
    } catch {
      // Fall through to fuzzy matching
    }
  }

  // 2. Suffix / basename match against discovered scripts
  const suffixMatches = knownScripts.filter(
    (rel) =>
      rel === target ||
      rel.endsWith(`/${target}`) ||
      path.basename(rel) === path.basename(target) ||
      path.basename(rel) === path.basename(target) + '.py'
  );
  if (suffixMatches.length === 1) return suffixMatches[0];
  if (suffixMatches.length > 1) {
    plugin.logWarn(
      `URI trigger "${run}" is ambiguous: ${suffixMatches.join(', ')} — refusing to guess.`
    );
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: URI trigger "${run}" matches multiple scripts — use a more specific path.`,
      8000
    );
    return null;
  }
  return null;
}

/**
 * Spawns the script directly (mirrors the MCP script-tool execution):
 * arguments travel through OBSIDIAN_SCRIPT_ARGS, relative path through
 * OBSIDIAN_SCRIPT_RELATIVE_PATH, with the optional execution timeout applied.
 */
async function spawnForUri(
  plugin: ObsidianPythonBridge,
  scriptsFolder: string,
  relativePath: string,
  args: Record<string, unknown>
): Promise<void> {
  if (!plugin.pythonExecutable) {
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: ${t('NOTICE_PYTHON_EXEC_MISSING_FOR_RUN')}`,
      6000
    );
    return;
  }
  if (plugin.settings.scriptActivationStatus[relativePath] === false) {
    plugin.logInfo(
      `URI trigger skipped: script "${relativePath}" is disabled.`
    );
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: Script "${relativePath}" is disabled in settings.`,
      6000
    );
    return;
  }

  const absolutePath = path.join(scriptsFolder, relativePath);
  const scriptDir = path.dirname(absolutePath);
  const cmd = plugin.pythonExecutable;
  const fullArgs = buildPythonArgs(
    cmd,
    absolutePath,
    plugin.settings.disablePyCache
  );
  const timeoutSec = plugin.settings.scriptExecutionTimeout || 0;
  const env = buildPythonEnv(plugin, scriptDir, {
    extraVars: {
      OBSIDIAN_SCRIPT_RELATIVE_PATH: relativePath,
      OBSIDIAN_SCRIPT_ARGS: JSON.stringify(args),
    },
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, fullArgs, {
        env,
        cwd: scriptDir,
        ...(timeoutSec > 0 ? { timeout: timeoutSec * 1000 } : {}),
      });
      let stderr = '';
      child.stderr?.on('data', (d) => (stderr += d.toString()));
      child.stdout?.on('data', (d) =>
        plugin.logDebug(`[stdout URI ${relativePath}]: ${d.toString().trim()}`)
      );
      child.on('error', reject);
      child.on('close', (code, signal) => {
        if (signal === 'SIGTERM' && timeoutSec > 0) {
          reject(new Error(`Timed out after ${timeoutSec}s`));
          return;
        }
        if (code !== 0 && code !== null) {
          reject(
            new Error(
              `Exit code ${code}${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ''}`
            )
          );
          return;
        }
        resolve();
      });
    });
    logScriptExecution(plugin, relativePath, 'uri', 'success');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logScriptExecution(
      plugin,
      relativePath,
      'uri',
      'error',
      undefined,
      message
    );
    plugin.logError(
      `URI-triggered script "${relativePath}" failed: ${message}`
    );
    new Notice(
      `${t('NOTICE_PLUGIN_NAME')}: "${relativePath}" failed (${message})`,
      8000
    );
  }
}
