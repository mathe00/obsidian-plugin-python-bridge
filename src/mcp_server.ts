// --- src/mcp_server.ts ---
// Embedded Model Context Protocol server over the bridge's local HTTP port.
//
// COMPLIANCE TARGET: MCP specification **2026-07-28** (stateless era), with a
// compatibility fallback for legacy session-era clients (2025-03-26 →
// 2025-11-25) that still perform the initialize handshake.
//
// 2026-07-28 rules implemented here:
//   • Stateless core — no initialize/initialized handshake, no
//     Mcp-Session-Id. Protocol version, client info and capabilities travel
//     in `_meta` of EVERY request; the version also arrives via the
//     `MCP-Protocol-Version` header (mandatory on modern requests).
//   • Header-based routing — `Mcp-Method` (and `Mcp-Name` for tools/call)
//     headers are REQUIRED and cross-checked against the JSON-RPC body;
//     disagreement → 400 `HeaderMismatch`.
//   • Version negotiation — unsupported requested version → 400 with an
//     UnsupportedProtocolVersionError payload listing MCP_SUPPORTED_VERSIONS.
//   • Unknown method → HTTP 404 whose body is a JSON-RPC error -32601.
//   • GET endpoint removed by the spec → always 405.
//   • List results may carry cache hints (`ttlMs`) — we advertise 60 s.
//   • Legacy clients (no version header) MAY be treated as 2025-06-18; we go
//     further and answer the full legacy initialize flow so today's desktop
//     clients (Claude, Cursor…) keep working until they upgrade.
//
// Tool surface = curated vault actions + **every enabled user script exposed
// automatically as a tool** (inputSchema derived from its define_settings
// definitions). That second part is what makes this bridge unique.

import type ObsidianPythonBridge from './main';
import { dispatchAction } from './action_handler';
import type { JsonRequest, ScriptSettingDefinition } from './types';
import { buildPythonArgs, buildPythonEnv } from './python_env';
import { scriptToolName, jsonSchemaFromSettings } from './utils/mcpNames';
import {
  MCP_DEFAULT_FALLBACK_VERSION,
  MCP_LEGACY_VERSIONS,
  MCP_PROTOCOL_VERSION,
  MCP_SUPPORTED_VERSIONS,
} from './constants';

// ---------------------------------------------------------------------------
// Wire types (kept minimal — JSON-RPC 2.0 + MCP result shapes)
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpTextContent {
  type: 'text';
  text: string;
}

interface McpToolResult {
  content: McpTextContent[];
  isError?: boolean;
  structuredContent?: unknown;
}

interface McpToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpHttpResponse {
  httpStatus: number;
  /** Raw JSON body to send (already serialized), or empty string for 202. */
  body: string;
}

// ---------------------------------------------------------------------------
// Curated action tools (fixed surface, always available)
// ---------------------------------------------------------------------------

function str(desc: string): Record<string, unknown> {
  return { type: 'string', description: desc };
}
function num(desc: string): Record<string, unknown> {
  return { type: 'number', description: desc };
}
function bool(desc: string): Record<string, unknown> {
  return { type: 'boolean', description: desc };
}

/** objectSchema helper: builds a JSON Schema object with properties/required. */
function schema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return { type: 'object', properties, required };
}

/**
 * The fixed tool catalog. Each entry maps 1:1 onto an actionRegistry action,
 * executed through dispatchAction so permission checks + audit logging stay
 * consistent with direct API calls.
 */
const CURATED_TOOLS: Record<string, McpToolDefinition> = {
  get_all_note_paths: {
    name: 'get_all_note_paths',
    title: 'List note paths',
    description:
      'Return every Markdown note path in the active vault (relative or absolute).',
    inputSchema: schema({
      absolute: bool(
        'Return absolute filesystem paths instead of vault-relative.'
      ),
    }),
  },
  get_note_content: {
    name: 'get_note_content',
    title: 'Read note content',
    description: 'Read the full Markdown content of one note by vault path.',
    inputSchema: schema({ path: str('Vault-relative note path.') }, ['path']),
  },
  search_notes: {
    name: 'search_notes',
    title: 'Search notes',
    description:
      'Full-text search across all Markdown notes. Returns matching file paths, line numbers and line text.',
    inputSchema: schema(
      {
        query: str(
          'Text to search for (case-insensitive unless case_sensitive).'
        ),
        case_sensitive: bool('Match case exactly (default false).'),
        limit: num('Maximum number of matches returned (default 100).'),
      },
      ['query']
    ),
  },
  append_to_note: {
    name: 'append_to_note',
    title: 'Append to note',
    description: 'Append content to the end of a note without rewriting it.',
    inputSchema: schema(
      {
        path: str('Vault-relative note path.'),
        content: str('Text to append.'),
      },
      ['path', 'content']
    ),
  },
  prepend_to_note: {
    name: 'prepend_to_note',
    title: 'Prepend to note',
    description:
      'Insert content right after the frontmatter block (or at the top when none exists).',
    inputSchema: schema(
      {
        path: str('Vault-relative note path.'),
        content: str('Text to insert.'),
      },
      ['path', 'content']
    ),
  },
  set_frontmatter_key: {
    name: 'set_frontmatter_key',
    title: 'Set frontmatter property',
    description:
      'Create or update one YAML frontmatter key on a note (JSON value types preserved).',
    inputSchema: schema(
      {
        path: str('Vault-relative note path.'),
        key: str('Frontmatter key name.'),
        value: {
          description:
            'Any JSON value (string, number, boolean, array or object) to store under the key.',
        },
      },
      ['path', 'key', 'value']
    ),
  },
  create_note: {
    name: 'create_note',
    title: 'Create note',
    description: 'Create a new Markdown note with optional initial content.',
    inputSchema: schema(
      {
        path: str('Vault-relative path for the new note (include .md).'),
        content: str('Initial content (default empty).'),
      },
      ['path']
    ),
  },
  open_note: {
    name: 'open_note',
    title: 'Open note',
    description: 'Open a note in the Obsidian workspace.',
    inputSchema: schema(
      {
        path: str('Note path or link path (without extension is accepted).'),
        new_leaf: bool('Open in a new tab/split.'),
      },
      ['path']
    ),
  },
  show_notification: {
    name: 'show_notification',
    title: 'Show notification',
    description: 'Display an Obsidian notice popup for the user.',
    inputSchema: schema(
      {
        content: str('Message text.'),
        duration: num('Visibility duration in milliseconds (default 4000).'),
      },
      ['content']
    ),
  },
  run_obsidian_command: {
    name: 'run_obsidian_command',
    title: 'Run Obsidian command',
    description: 'Execute any registered Obsidian command by its ID.',
    inputSchema: schema(
      { command_id: str('Command ID as listed by the commands palette.') },
      ['command_id']
    ),
  },
};

// ---------------------------------------------------------------------------
// Dynamic script-as-tool catalog
// ---------------------------------------------------------------------------

/**
 * Builds tool definitions for every ENABLED script that has discovered
 * settings. define_settings() doubles as the argument schema.
 */
function buildScriptTools(plugin: ObsidianPythonBridge): McpToolDefinition[] {
  const tools: McpToolDefinition[] = [];
  const definitions = plugin.settings.scriptSettingsDefinitions || {};
  const activation = plugin.settings.scriptActivationStatus || {};

  for (const [relPath, defs] of Object.entries(definitions)) {
    if (activation[relPath] === false) continue; // Disabled scripts are invisible
    const safeDefs: ScriptSettingDefinition[] = Array.isArray(defs) ? defs : [];
    const { properties, required } = jsonSchemaFromSettings(safeDefs);
    tools.push({
      name: scriptToolName(relPath),
      title: relPath,
      description: `Run the user Python script "${relPath}" inside this vault. Arguments come from the script's own define_settings() declarations.`,
      inputSchema: schema(properties, required),
      annotations: { readOnlyHint: false, destructiveHint: true },
    });
  }
  return tools;
}

function listAllTools(plugin: ObsidianPythonBridge): McpToolDefinition[] {
  return [...Object.values(CURATED_TOOLS), ...buildScriptTools(plugin)];
}

// ---------------------------------------------------------------------------
// Tool execution
// ---------------------------------------------------------------------------

async function callCuratedTool(
  plugin: ObsidianPythonBridge,
  name: string,
  args: Record<string, unknown>
): Promise<McpToolResult> {
  if (!CURATED_TOOLS[name]) {
    return errResult(`Unknown tool: ${name}`);
  }
  const request: JsonRequest = { action: name, payload: args };
  const response = await dispatchAction(plugin, request);
  if (response.status === 'success') {
    return okResult(response.data);
  }
  return errResult(response.error || `Action ${name} failed.`);
}

/**
 * Runs a user script as an MCP tool. Arguments are passed through the
 * OBSIDIAN_SCRIPT_ARGS environment variable (JSON string); stdout is
 * captured and returned as the tool's text content.
 */
async function callScriptTool(
  plugin: ObsidianPythonBridge,
  toolName: string,
  args: Record<string, unknown>
): Promise<McpToolResult> {
  const { spawn } = await import('child_process');
  const pathMod = await import('path');
  // Resolve the script relative path from any registered tool name
  const definitions = plugin.settings.scriptSettingsDefinitions || {};
  let targetRelPath: string | null = null;
  for (const relPath of Object.keys(definitions)) {
    if (scriptToolName(relPath) === toolName) {
      targetRelPath = relPath;
      break;
    }
  }
  if (!targetRelPath) return errResult(`Unknown script tool: ${toolName}`);
  if (plugin.settings.scriptActivationStatus[targetRelPath] === false) {
    return errResult(`Script "${targetRelPath}" is disabled.`);
  }

  const { getScriptsFolderPath } = await import('./python_executor');
  const scriptsFolder = getScriptsFolderPath(plugin);
  if (!scriptsFolder) return errResult('Scripts folder not configured.');
  const absPath = pathMod.join(scriptsFolder, targetRelPath);

  if (!plugin.pythonExecutable) {
    return errResult('Python executable not available.');
  }

  const cmd = plugin.pythonExecutable;
  const fullArgs = buildPythonArgs(
    cmd,
    absPath,
    plugin.settings.disablePyCache
  );
  const env = buildPythonEnv(plugin, pathMod.dirname(absPath), {
    extraVars: {
      OBSIDIAN_SCRIPT_RELATIVE_PATH: targetRelPath,
      OBSIDIAN_SCRIPT_ARGS: JSON.stringify(args ?? {}),
    },
  });

  return await new Promise<McpToolResult>((resolve) => {
    const child = spawn(cmd, fullArgs, { env, cwd: pathMod.dirname(absPath) });
    let stdout = '';
    let stderr = '';
    const timeoutMs =
      Math.max(1, plugin.settings.scriptExecutionTimeout || 120) * 1000;
    const timer = setTimeout(() => {
      stderr += `\n[bridge] killed after ${timeoutMs / 1000}s timeout`;
      child.kill('SIGTERM');
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout?.on('data', (d) => (stdout += d.toString()));
    child.stderr?.on('data', (d) => (stderr += d.toString()));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve(errResult(`Failed to start script: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const trimmedOut = stdout.trim();
      const trimmedErr = stderr.trim();
      if (code !== 0 && code !== null) {
        resolve(
          errResult(
            `Script exited with code ${code}${trimmedErr ? `:\n${trimmedErr.slice(-2000)}` : ''}`
          )
        );
        return;
      }
      resolve({
        content: [
          {
            type: 'text',
            text:
              trimmedOut ||
              trimmedErr ||
              `(script "${targetRelPath}" finished with no output)`,
          },
        ],
        structuredContent: { exit_code: code ?? 0 },
      });
    });
  });
}

function okResult(data: unknown): McpToolResult {
  const text =
    data === undefined || data === null
      ? 'OK'
      : typeof data === 'string'
        ? data
        : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    structuredContent: data ?? undefined,
  };
}

function errResult(message: string): McpToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

// ---------------------------------------------------------------------------
// JSON-RPC plumbing
// ---------------------------------------------------------------------------

interface RpcOutcome {
  httpStatus: number;
  payload: unknown | null; // null → 202 Accepted, empty body
}

function rpcResult(id: JsonRpcRequest['id'], result: unknown): RpcOutcome {
  return { httpStatus: 200, payload: { jsonrpc: '2.0', id, result } };
}

function rpcError(
  id: JsonRpcRequest['id'],
  code: number,
  message: string,
  data?: unknown,
  httpStatus = 200
): RpcOutcome {
  return {
    httpStatus,
    payload: { jsonrpc: '2.0', id: id ?? null, error: { code, message, data } },
  };
}

const CODE_METHOD_NOT_FOUND = -32601;
const CODE_INVALID_PARAMS = -32602;

/**
 * Server capability document shared by server/discover (modern) and
 * initialize (legacy).
 */
function serverInfoDocument(): Record<string, unknown> {
  return {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: { tools: { listChanged: false } },
    serverInfo: {
      name: 'obsidian-python-bridge',
      version: '2.1.0',
      title: 'Obsidian Python Bridge',
    },
    instructions:
      'Bridge into the running Obsidian vault. Use the curated vault_* tools, ' +
      'or invoke any enabled user script exposed as pyb_script_<name> tools.',
  };
}

/** Handles the modern stateless-era methods. */
async function handleModernMethod(
  plugin: ObsidianPythonBridge,
  req: JsonRpcRequest
): Promise<RpcOutcome> {
  const id = req.id ?? null;
  switch (req.method) {
    case 'server/discover':
      return rpcResult(id, serverInfoDocument());
    case 'tools/list':
      return rpcResult(id, {
        tools: listAllTools(plugin),
        ttlMs: 60000, // Cache hint per SEP-2549
        cacheScope: 'server',
      });
    case 'tools/call': {
      const params = (req.params || {}) as Record<string, unknown>;
      const name = typeof params.name === 'string' ? params.name : '';
      const args =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!name) {
        return rpcError(id, CODE_INVALID_PARAMS, 'params.name is required.');
      }
      const result = CURATED_TOOLS[name]
        ? await callCuratedTool(plugin, name, args)
        : await callScriptTool(plugin, name, args);
      return rpcResult(id, result);
    }
    default:
      // Unknown method → HTTP 404 carrying a -32601 JSON-RPC error
      // (modern servers distinguish themselves from legacy SSE hosts).
      return rpcError(
        id,
        CODE_METHOD_NOT_FOUND,
        `Method not found: ${req.method}`,
        undefined,
        404
      );
  }
}

/** Handles legacy session-era methods (initialize handshake etc.). */
async function handleLegacyMethod(
  plugin: ObsidianPythonBridge,
  req: JsonRpcRequest,
  negotiatedVersion: string
): Promise<RpcOutcome> {
  const id = req.id ?? null;
  switch (req.method) {
    case 'initialize': {
      const result = {
        ...(serverInfoDocument() as Record<string, unknown>),
        protocolVersion: negotiatedVersion, // Echo the negotiated legacy version
      };
      return rpcResult(id, result);
    }
    case 'ping': // Kept for ≤2025-11-25 clients only (removed in modern era)
      return rpcResult(id, {});
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/progress':
      return { httpStatus: 202, payload: null }; // Notifications → no body
    case 'tools/list':
    case 'tools/call':
      return handleModernMethod(plugin, req);
    default:
      return rpcError(
        id,
        CODE_METHOD_NOT_FOUND,
        `Method not found: ${req.method}`
      );
  }
}

// ---------------------------------------------------------------------------
// Entry point wired into main.ts
// ---------------------------------------------------------------------------

/**
 * Processes one POST /mcp request body.
 *
 * Era detection: presence of an `MCP-Protocol-Version` header equal to a
 * modern version selects stateless handling (with header/body consistency
 * checks). Missing header → treated as legacy (defaults to 2025-06-18 per
 * spec backward-compatibility guidance). A KNOWN legacy version in the
 * header also selects the legacy handler.
 */
export async function handleMcpRequest(
  plugin: ObsidianPythonBridge,
  rawBody: string,
  headers: {
    protocolVersion?: string | string[];
    mcpMethod?: string | string[];
    mcpName?: string | string[];
  } = {}
): Promise<McpHttpResponse> {
  const first = (v?: string | string[]): string | undefined =>
    Array.isArray(v) ? v[0] : v;

  // ---- Parse the JSON-RPC body -------------------------------------------
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(rawBody) as JsonRpcRequest;
  } catch {
    return finalize(
      rpcError(
        null,
        -32700,
        'Parse error: body is not valid JSON.',
        undefined,
        400
      )
    );
  }
  if (!req || typeof req.method !== 'string') {
    return finalize(
      rpcError(
        null,
        -32600,
        'Invalid Request: missing JSON-RPC method.',
        undefined,
        400
      )
    );
  }

  // ---- Version negotiation ------------------------------------------------
  const headerVersion = first(headers.protocolVersion)?.trim();
  const bodyMeta = (req.params?._meta ?? {}) as Record<string, unknown>;
  const bodyVersion = bodyMeta['io.modelcontextprotocol/protocolVersion'];

  const isModernHeader =
    headerVersion !== undefined &&
    !MCP_LEGACY_VERSIONS.includes(
      headerVersion as (typeof MCP_LEGACY_VERSIONS)[number]
    );

  if (headerVersion && !MCP_SUPPORTED_VERSIONS.includes(headerVersion)) {
    // Unknown version entirely → 400 UnsupportedProtocolVersionError listing
    // everything this server supports.
    return finalize(
      rpcError(
        req.id ?? null,
        -32000,
        `UnsupportedProtocolVersionError: server does not implement protocol version ${headerVersion}.`,
        { supported: MCP_SUPPORTED_VERSIONS },
        400
      )
    );
  }

  if (isModernHeader) {
    const version = headerVersion as string;
    // Header ↔ body `_meta` version must agree (spec Server Validation).
    if (
      typeof bodyVersion === 'string' &&
      bodyVersion &&
      bodyVersion !== version
    ) {
      return finalize(
        rpcError(
          req.id ?? null,
          -32000,
          'HeaderMismatch: MCP-Protocol-Version header does not match _meta protocolVersion.',
          { header: version, meta: bodyVersion },
          400
        )
      );
    }
    // Required routing headers: Mcp-Method must match body method.
    const hdrMethod = first(headers.mcpMethod)?.trim();
    if (!hdrMethod) {
      return finalize(
        rpcError(
          req.id ?? null,
          -32000,
          'MissingRequiredHeaderError: Mcp-Method header is required.',
          undefined,
          400
        )
      );
    }
    if (hdrMethod !== req.method) {
      return finalize(
        rpcError(
          req.id ?? null,
          -32000,
          'HeaderMismatch: Mcp-Method header does not match the JSON-RPC method.',
          { header: hdrMethod, body: req.method },
          400
        )
      );
    }
    // For tools/call the Mcp-Name header must match params.name.
    if (req.method === 'tools/call') {
      const hdrName = first(headers.mcpName)?.trim();
      const bodyName = (req.params?.name as string) ?? '';
      if (!hdrName) {
        return finalize(
          rpcError(
            req.id ?? null,
            -32000,
            'MissingRequiredHeaderError: Mcp-Name header is required for tools/call.',
            undefined,
            400
          )
        );
      }
      if (bodyName && hdrName !== bodyName) {
        return finalize(
          rpcError(
            req.id ?? null,
            -32000,
            'HeaderMismatch: Mcp-Name header does not match params.name.',
            { header: hdrName, body: bodyName },
            400
          )
        );
      }
    }
    return finalize(await handleModernMethod(plugin, req));
  }

  // ---- Legacy era ---------------------------------------------------------
  const legacyRequested =
    headerVersion && MCP_LEGACY_VERSIONS.includes(headerVersion as never)
      ? headerVersion
      : MCP_DEFAULT_FALLBACK_VERSION;
  return finalize(await handleLegacyMethod(plugin, req, legacyRequested));

  // Serialize; notifications produce an empty-body 202.
  function finalize(outcome: RpcOutcome): McpHttpResponse {
    if (outcome.payload === null) {
      return { httpStatus: outcome.httpStatus, body: '' };
    }
    return {
      httpStatus: outcome.httpStatus,
      body: JSON.stringify(outcome.payload),
    };
  }
}
