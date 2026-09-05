// --- src/main.ts ---
import {
  Notice,
  Plugin,
  Command,
  FileSystemAdapter,
  normalizePath,
} from 'obsidian';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import { AddressInfo } from 'net';
import { randomBytes } from 'crypto';

// Import types and constants
import {
  PythonBridgeSettings,
  JsonResponse,
  JsonRequest,
  EventEnvelope,
} from './types';
import {
  DEFAULT_PORT,
  instancesRegistryPath,
  MAX_BODY_BYTES,
  MCP_ROUTE,
  TOKEN_BYTES,
} from './constants';

// Import functions from new modules
import { checkPythonEnvironment } from './environment_checker';
import {
  getScriptsFolderPath,
  updateAndSyncCommands,
  runAutoStartScripts,
  chooseAndRunPythonScript,
  runAllPythonScripts,
} from './python_executor';
import {
  registerObsidianEventListeners,
  restoreRegisteredListeners,
  clearEventDebouncers,
} from './event_handler';
import { dispatchAction } from './action_handler';
import { handleMcpRequest } from './mcp_server';
import { registerUriProtocolHandler } from './uri_handler';
import { verifyAuth } from './utils/auth';

// Import UI components
import PythonBridgeSettingTab from './PythonBridgeSettingTab';
import UserInputModal from './UserInputModal';
import UserChoiceModal from './UserChoiceModal';
import UserFormModal from './UserFormModal';
import { loadTranslations, t } from './lang/translations';
// ScriptSelectionModal is likely used only within python_executor now

// --- Default Settings ---
const DEFAULT_SETTINGS: PythonBridgeSettings = {
  pythonScriptsFolder: '',
  httpPort: DEFAULT_PORT,
  disablePyCache: true,
  pythonExecutablePath: '', // Default to empty, meaning auto-detect
  autoSetPYTHONPATH: true,
  scriptSettingsDefinitions: {},
  scriptSettingsValues: {},
  scriptActivationStatus: {},
  scriptAutoStartStatus: {},
  scriptAutoStartDelay: {},
  auditLog: {
    enabled: false,
    logFilePath: undefined,
    maxLogFileSize: 10485760, // 10MB in bytes
    maxLogFiles: 5,
  },
  // --- v2.1.0 additions ---
  authToken: '', // Generated on first load; empty = auth disabled (legacy)
  eventDebounceMs: {}, // Per-event overrides merged over DEFAULT_EVENT_DEBOUNCE_MS
  registeredListeners: {}, // Persisted event-listener registrations
  settingsDiscoveryMode: 'ast', // Safe AST parsing by default (never executes scripts)
  allowUriTriggers: false, // obsidian://python-bridge?run=… opt-in
  scriptPermissions: {}, // Parsed `# obsidian-permissions:` declarations
  enforceScriptPermissions: false, // Advisory by default for backward compat
  scriptExecutionTimeout: 0, // Seconds; 0 = unlimited
};

// --- Main Plugin Class ---
export default class ObsidianPythonBridge extends Plugin {
  settings!: PythonBridgeSettings;
  server: http.Server | null = null;
  initialHttpPort = 0; // Store the port used at server start
  pythonExecutable: string | null = null; // Managed by environment_checker
  dynamicScriptCommands: Map<string, Command> = new Map(); // Managed by python_executor
  eventListeners: Map<string, Set<string>> = new Map(); // Managed by event_handler
  pluginDirAbsPath: string | null = null; // Absolute path to the plugin's directory
  /**
   * Queued events per waiting script (wait_for_event long-polling).
   * Key = script relative path. Lets a long-lived Python daemon consume
   * events via push-style polling instead of being re-spawned per event.
   */
  eventQueue: Map<string, EventEnvelope[]> = new Map();
  /** MCP session id issued on initialize (stateless server — advisory). */
  mcpSessionId: string | null = null;

  // --- Logging Helpers ---
  logDebug(message: string, ...optionalParams: unknown[]) {
    console.debug(
      `plugin:obsidian-python-bridge:DEBUG: ${message}`,
      ...optionalParams
    );
  }
  logInfo(message: string, ...optionalParams: unknown[]) {
    console.info(
      `plugin:obsidian-python-bridge:INFO: ${message}`,
      ...optionalParams
    );
  }
  logWarn(message: string, ...optionalParams: unknown[]) {
    console.warn(
      `plugin:obsidian-python-bridge:WARN: ${message}`,
      ...optionalParams
    );
  }
  logError(message: string, ...optionalParams: unknown[]) {
    console.error(
      `plugin:obsidian-python-bridge:ERROR: ${message}`,
      ...optionalParams
    );
  }

  // --- Plugin Lifecycle ---
  async onload() {
    this.logInfo('Loading Obsidian Python Bridge plugin...');
    await this.loadSettings();
    await this.ensureAuthToken(); // Generate bearer token on first run
    await this.validateScriptsFolderPathSetting(); // Validate startup folder path setting
    loadTranslations(this); // Load translations
    restoreRegisteredListeners(this); // Re-arm persisted event listeners (B8 fix)
    registerUriProtocolHandler(this); // obsidian://python-bridge?run=… (gated by setting)
    this.initialHttpPort = this.settings.httpPort; // Store initial port

    // --- Determine plugin absolute path *BEFORE* settings discovery ---
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter && this.manifest.dir) {
      const basePath = adapter.getBasePath();
      const manifestDir = this.manifest.dir;
      this.logDebug(
        `Determining plugin path from basePath: '${basePath}' and manifestDir: '${manifestDir}'`
      );
      const joinedPath = path.join(basePath, manifestDir);
      this.pluginDirAbsPath = normalizePath(joinedPath);

      // Final check and potential correction if normalizePath removed the leading slash (Unix-like systems)
      if (basePath.startsWith('/') && !this.pluginDirAbsPath.startsWith('/')) {
        this.logWarn(
          `normalizePath might have removed the leading slash. Original joined: ${joinedPath}, Normalized: ${this.pluginDirAbsPath}. Attempting to prepend slash.`
        );
        // Prepend slash if missing, remove any multiple leading slashes first just in case
        this.pluginDirAbsPath = '/' + this.pluginDirAbsPath.replace(/^\/+/, '');
      }
      this.logInfo(
        `Plugin absolute directory path determined: ${this.pluginDirAbsPath}`
      );
    } else {
      this.logError(
        'Could not determine plugin absolute directory path. Automatic PYTHONPATH for the bridge library might not work correctly.'
      );
      this.pluginDirAbsPath = null; // Ensure it's null if determination fails
    }
    // --- End Plugin Path Determination ---

    this.addSettingTab(new PythonBridgeSettingTab(this.app, this));
    this.addCommands(); // Add static commands

    // Perform environment check using the dedicated module
    const envCheckOk = await checkPythonEnvironment(this);
    if (envCheckOk) {
      this.startHttpServer(); // Start server only if Python env is okay
      this.writeInstanceRegistry(); // Advertise port/vault for multi-vault discovery
      // Discover script settings and sync commands using the dedicated module
      // This now runs *after* pluginDirAbsPath is potentially determined
      const scriptsFolder = getScriptsFolderPath(this);
      if (scriptsFolder && this.pythonExecutable) {
        // Run discovery and command sync asynchronously
        void updateAndSyncCommands(this, scriptsFolder)
          .catch((err: unknown) => {
            this.logError(
              'Initial script settings discovery and command sync failed:',
              err
            );
          })
          .then(() => {
            void runAutoStartScripts(this);
          }); // Run auto-start scripts AFTER initial discovery/sync
      } else {
        this.logWarn(
          'Skipping initial script settings discovery: Python executable or valid scripts folder not found.'
        );
      }
    } else {
      this.logWarn(
        'Skipping server start and settings discovery due to Python environment issues.'
      );
    }

    // Register cleanup on quit
    this.registerEvent(
      this.app.workspace.on('quit', () => {
        this.logInfo('Obsidian quitting, stopping HTTP server...');
        this.stopHttpServer();
      })
    );
    // Register Obsidian event listeners using the dedicated module
    registerObsidianEventListeners(this);

    this.logInfo('Obsidian Python Bridge plugin loaded.');
  } // --- End onload ---

  onunload() {
    this.logInfo('Unloading Obsidian Python Bridge plugin...');
    this.stopHttpServer(); // Ensure server is stopped on unload
    this.eventListeners.clear(); // Clear listeners map
    this.eventQueue.clear(); // Drop any pending long-poll events
    clearEventDebouncers(); // Cancel any pending debounced event dispatches
    this.removeInstanceRegistry();
    this.logInfo('Obsidian Python Bridge plugin unloaded.');
  }

  // --- Auth Token Management ---
  /**
   * Guarantees a bearer token exists. Tokens are generated once with CSPRNG
   * entropy and stored in data.json; spawned scripts receive it through the
   * OBSIDIAN_BRIDGE_TOKEN environment variable so they authenticate
   * transparently.
   */
  async ensureAuthToken(): Promise<void> {
    if (this.settings.authToken && this.settings.authToken.length >= 32) return;
    this.settings.authToken = randomBytes(TOKEN_BYTES).toString('hex');
    await this.saveData(this.settings);
    this.logInfo(
      'Generated new bearer token for the bridge HTTP server (auth ENABLED).'
    );
  }

  /** Regenerates the token on demand (settings tab button). */
  async regenerateAuthToken(): Promise<void> {
    this.settings.authToken = randomBytes(TOKEN_BYTES).toString('hex');
    await this.saveSettings();
    this.logInfo('Bearer token regenerated by user request.');
  }

  // --- Multi-vault Instance Registry ---
  /**
   * Writes ~/.obsidian-python-bridge/instances.json advertising this running
   * instance (port + vault path). External Python processes read it to
   * discover every active vault without hardcoded ports.
   */
  writeInstanceRegistry(): void {
    try {
      const vaultPath = this.getCurrentVaultAbsolutePath() || 'unknown';
      const registryFile = instancesRegistryPath();
      let registry: Record<string, Record<string, string>> = {};
      if (fs.existsSync(registryFile)) {
        try {
          registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
        } catch {
          registry = {}; // Corrupt file → start fresh
        }
      }
      registry[String(this.initialHttpPort)] = {
        vaultPath,
        vaultName: this.app.vault.getName(),
        updated: new Date().toISOString(),
      };
      fs.mkdirSync(path.dirname(registryFile), { recursive: true });
      fs.writeFileSync(registryFile, JSON.stringify(registry, null, 2), 'utf8');
      this.logDebug(`Instance registry updated: ${registryFile}`);
    } catch (error) {
      this.logWarn('Could not update multi-vault instance registry:', error);
    }
  }

  /** Removes this instance's entry from the shared registry. */
  removeInstanceRegistry(): void {
    try {
      const registryFile = instancesRegistryPath();
      if (!fs.existsSync(registryFile)) return;
      const registry: Record<string, unknown> = JSON.parse(
        fs.readFileSync(registryFile, 'utf8')
      );
      delete registry[String(this.initialHttpPort)];
      fs.writeFileSync(registryFile, JSON.stringify(registry, null, 2), 'utf8');
    } catch (error) {
      this.logDebug('Could not clean instance registry:', error);
    }
  }

  // --- Settings Management ---
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    // Ensure new settings fields exist
    this.settings.pythonExecutablePath =
      this.settings.pythonExecutablePath ?? ''; // Ensure default for existing users
    this.settings.autoSetPYTHONPATH = this.settings.autoSetPYTHONPATH ?? true; // Ensure default for existing users
    this.settings.scriptSettingsDefinitions =
      this.settings.scriptSettingsDefinitions || {};
    this.settings.scriptSettingsValues =
      this.settings.scriptSettingsValues || {};
    this.settings.scriptActivationStatus =
      this.settings.scriptActivationStatus || {};
    this.settings.scriptAutoStartStatus =
      this.settings.scriptAutoStartStatus || {};
    this.settings.scriptAutoStartDelay =
      this.settings.scriptAutoStartDelay || {};
    // --- v2.1.0 field defaults ---
    this.settings.authToken = this.settings.authToken ?? '';
    this.settings.eventDebounceMs = this.settings.eventDebounceMs || {};
    this.settings.registeredListeners = this.settings.registeredListeners || {};
    this.settings.settingsDiscoveryMode =
      this.settings.settingsDiscoveryMode === 'exec' ? 'exec' : 'ast';
    this.settings.allowUriTriggers = this.settings.allowUriTriggers ?? false;
    this.settings.scriptPermissions = this.settings.scriptPermissions || {};
    this.settings.enforceScriptPermissions =
      this.settings.enforceScriptPermissions ?? false;
    this.settings.scriptExecutionTimeout =
      typeof this.settings.scriptExecutionTimeout === 'number'
        ? this.settings.scriptExecutionTimeout
        : 0;
    // Validate loaded port
    if (
      typeof this.settings.httpPort !== 'number' ||
      !Number.isInteger(this.settings.httpPort) ||
      (this.settings.httpPort !== 0 &&
        (this.settings.httpPort < 1024 || this.settings.httpPort > 65535))
    ) {
      this.logWarn(
        `Invalid httpPort loaded (${this.settings.httpPort}), resetting to default ${DEFAULT_PORT}`
      );
      this.settings.httpPort = DEFAULT_PORT;
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
    // Check if port setting needs server restart
    const currentPortSetting = this.settings.httpPort;
    const actualListeningPort = this.server
      ? ((this.server.address() as AddressInfo)?.port ?? this.initialHttpPort)
      : this.initialHttpPort;
    if (this.server && currentPortSetting !== actualListeningPort) {
      if (
        currentPortSetting === 0 ||
        (currentPortSetting >= 1024 && currentPortSetting <= 65535)
      ) {
        this.logInfo(
          `HTTP port setting changed or differs from listening port (${actualListeningPort} -> ${currentPortSetting}). Restarting server...`
        );
        new Notice(
          `${t('NOTICE_PLUGIN_NAME')}: ${t('NOTICE_PORT_CHANGED_PREFIX')} ${currentPortSetting}. ${t('NOTICE_PORT_CHANGED_SUFFIX')}`,
          3000
        );
        this.stopHttpServer();
        this.startHttpServer();
      } else {
        this.logError(
          `Attempted to save invalid port ${currentPortSetting}. Server not restarted.`
        );
      }
    }
    // Settings discovery & command sync on folder change is handled in the settings tab
  }

  // --- Validate Scripts Folder Path on Startup ---
  async validateScriptsFolderPathSetting(): Promise<void> {
    const configuredPath = this.settings.pythonScriptsFolder;
    if (!configuredPath || !configuredPath.trim()) return;
    this.logDebug(
      `Validating configured scripts folder path on startup: ${configuredPath}`
    );
    const resolvedPath = getScriptsFolderPath(this); // Use helper from python_executor
    if (!resolvedPath) {
      this.logWarn(
        `Configured Python scripts folder path "${configuredPath}" is invalid or not found/directory. Clearing setting.`
      );
      new Notice(
        t('NOTICE_INVALID_STARTUP_FOLDER_PATH').replace(
          '{path}',
          configuredPath
        )
      );
      this.settings.pythonScriptsFolder = '';
      await this.saveSettings();
    } else {
      this.logDebug(
        `Configured scripts folder path validated successfully on startup: ${resolvedPath}`
      );
    }
  }

  // --- Command Registration ---
  addCommands() {
    // Static commands remain here
    this.addCommand({
      id: 'run-specific-python-script',
      name: t('CMD_RUN_SPECIFIC_SCRIPT_NAME'),
      callback: () => chooseAndRunPythonScript(this),
    }); // Use helper from python_executor
    this.addCommand({
      id: 'run-all-python-scripts',
      name: t('CMD_RUN_ALL_SCRIPTS_NAME'),
      callback: () => runAllPythonScripts(this),
    }); // Use helper from python_executor
    this.addCommand({
      id: 'refresh-script-settings',
      name: t('CMD_REFRESH_SCRIPT_SETTINGS_NAME'),
      callback: async () => {
        const scriptsFolder = getScriptsFolderPath(this);
        if (!scriptsFolder) {
          new Notice(t('NOTICE_SCRIPTS_FOLDER_INVALID'), 5000);
          return;
        }
        if (!this.pythonExecutable) {
          new Notice(t('NOTICE_PYTHON_EXEC_MISSING_FOR_REFRESH'), 5000);
          await checkPythonEnvironment(this); // Re-check env
          if (!this.pythonExecutable) return;
        }
        new Notice(t('NOTICE_REFRESHING_SCRIPT_SETTINGS'));
        try {
          await updateAndSyncCommands(this, scriptsFolder, true); // Use the combined update function from python_executor
          new Notice(t('NOTICE_REFRESH_SCRIPT_SETTINGS_SUCCESS'));
          // Force redraw settings tab if open? (Complex, maybe defer)
        } catch (error) {
          this.logError('Manual script settings refresh failed:', error);
          new Notice(t('NOTICE_REFRESH_SCRIPT_SETTINGS_FAILED'));
        }
      },
    });
    // Dynamic script commands are handled by updateAndSyncCommands in python_executor.ts
  }

  // --- HTTP Server Management ---
  stopHttpServer() {
    if (this.server) {
      this.logInfo('Stopping HTTP server...');
      this.server.close((err) => {
        if (err) this.logError('Error closing HTTP server:', err);
        else this.logInfo('HTTP server stopped.');
        this.server = null;
      });
    } else {
      this.logDebug('HTTP server already stopped or not started.');
    }
  }

  startHttpServer() {
    this.logDebug('Attempting to start HTTP server...');
    if (this.server) {
      this.logWarn('Server already running. Stopping first.');
      this.stopHttpServer();
    }
    // Validate port
    if (
      (!this.settings.httpPort && this.settings.httpPort !== 0) ||
      typeof this.settings.httpPort !== 'number' ||
      !Number.isInteger(this.settings.httpPort) ||
      this.settings.httpPort < 0 ||
      this.settings.httpPort > 65535
    ) {
      const errorMsg = `${t('NOTICE_INVALID_PORT_CONFIG_PREFIX')} ${this.settings.httpPort}. ${t('NOTICE_INVALID_PORT_CONFIG_SUFFIX')}`;
      this.logError(errorMsg);
      new Notice(`${t('NOTICE_PLUGIN_NAME')}: ${errorMsg}`, 7000);
      return;
    }
    this.server = http.createServer(
      (req: http.IncomingMessage, res: http.ServerResponse) => {
        const { method, url } = req;
        const remoteAddress = req.socket.remoteAddress || 'unknown';
        this.logDebug(
          `HTTP Request received: ${method} ${url} from ${remoteAddress}`
        );
        // Basic validation (POST, known path, localhost)
        const isMcpRoute = url === MCP_ROUTE;
        if (
          (!isMcpRoute && url !== '/') ||
          method !== 'POST' ||
          !['127.0.0.1', '::1', 'localhost'].includes(remoteAddress)
        ) {
          this.logWarn(
            `Ignoring request: Invalid method/path/origin (${method} ${url} from ${remoteAddress})`
          );
          res.writeHead(method !== 'POST' ? 405 : 404, {
            'Content-Type': 'application/json',
          });
          res.end(
            JSON.stringify({
              status: 'error',
              error:
                method !== 'POST'
                  ? 'Method Not Allowed: Please POST'
                  : 'Not Found: Please POST to / (or /mcp)',
            })
          );
          return;
        }
        // --- Bearer-token authentication (G1) ---
        // Empty configured token = legacy mode (auth disabled) — allowed but
        // loudly logged once per session by ensureAuthToken/loadSettings.
        if (
          !verifyAuth(this.settings.authToken, req.headers['authorization'])
        ) {
          this.logWarn(
            `Rejected unauthorized request (${method} ${url}) from ${remoteAddress}.`
          );
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'error',
              error:
                'Unauthorized: missing or invalid Authorization header. Send "Authorization: Bearer <token>" (token in plugin settings / OBSIDIAN_BRIDGE_TOKEN env var).',
            })
          );
          return;
        }
        // Check Content-Type
        if (req.headers['content-type'] !== 'application/json') {
          this.logWarn(
            `Ignoring request: Invalid Content-Type (${req.headers['content-type']})`
          );
          res.writeHead(415, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'error',
              error: 'Invalid Content-Type: application/json required',
            })
          );
          return;
        }
        // Process request body (with hard size cap — B11 fix)
        let body = '';
        let bodyBytes = 0;
        let oversized = false;
        req.on('data', (chunk) => {
          if (oversized) return; // Drain remaining chunks until destroyed below
          bodyBytes += chunk.length;
          if (bodyBytes > MAX_BODY_BYTES) {
            oversized = true;
            this.logWarn(
              `Request body exceeded ${MAX_BODY_BYTES} bytes from ${remoteAddress}. Rejecting with 413.`
            );
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'error',
                error: 'Payload Too Large',
              })
            );
            req.destroy(); // Kill the connection — do not buffer further
            return;
          }
          body += chunk.toString();
        });
        req.on('end', () => {
          if (oversized) return; // Response already sent + connection destroyed
          void (async () => {
            let response: JsonResponse;
            let statusCode = 200; // Assume success initially
            try {
              this.logDebug(`Attempting to parse JSON request body: ${body}`);
              // --- Route: embedded MCP server ---
              if (isMcpRoute) {
                const mcpResult = await handleMcpRequest(this, body, {
                  protocolVersion: req.headers['mcp-protocol-version'],
                  mcpMethod: req.headers['mcp-method'],
                  mcpName: req.headers['mcp-name'],
                });
                statusCode = mcpResult.httpStatus;
                const responseHeaders: http.OutgoingHttpHeaders = {
                  'Content-Type': 'application/json',
                };
                res.writeHead(statusCode, responseHeaders);
                res.end(mcpResult.body);
                this.logDebug(`MCP response sent (Status ${statusCode}).`);
                return;
              }
              // --- Regular action API ---
              const request = JSON.parse(body) as JsonRequest;
              if (
                !request ||
                typeof request !== 'object' ||
                typeof request.action !== 'string' ||
                !request.action
              ) {
                throw new Error(
                  "Invalid JSON request structure. 'action' (non-empty string) is required."
                );
              }
              // --- Delegate action handling ---
              response = await dispatchAction(this, request);
              // --- End Delegation ---
              this.logDebug(
                `Action ${request.action} handled, sending response:`,
                response
              );
            } catch (error) {
              const errorMessage =
                error instanceof Error ? error.message : String(error);
              this.logError('Error processing request:', errorMessage);
              statusCode = error instanceof SyntaxError ? 400 : 500; // Bad Request for JSON parse errors
              response = {
                status: 'error',
                error: `Failed to process request: ${errorMessage}`,
              };
            }
            // Send response
            if (!res.writableEnded) {
              const responseJson = JSON.stringify(response);
              res.writeHead(statusCode, {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(responseJson),
              });
              res.end(responseJson);
              this.logDebug(`HTTP Response sent (Status ${statusCode}).`);
            }
          })();
        });
        req.on('error', (err) => {
          this.logError('Error reading request stream:', err.message);
          if (!res.writableEnded) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'error',
                error: 'Error reading request data',
              })
            );
          }
        });
      }
    );
    this.server.on('error', (err: NodeJS.ErrnoException) => {
      let errorMsg = `HTTP server error: ${err.message}`;
      if (err.code === 'EADDRINUSE')
        errorMsg = `${t('NOTICE_PORT_IN_USE_PREFIX')} ${this.settings.httpPort} ${t('NOTICE_PORT_IN_USE_SUFFIX')}`;
      else this.logError('Unhandled HTTP server error:', err);
      new Notice(`${t('NOTICE_PLUGIN_NAME')}: ${errorMsg}`, 10000);
      this.server = null;
    });
    try {
      this.server.listen(this.settings.httpPort, '127.0.0.1', () => {
        const address = this.server?.address() as AddressInfo;
        const actualPort = address?.port || this.settings.httpPort;
        this.logInfo(`HTTP server listening on http://127.0.0.1:${actualPort}`);
        if (this.settings.httpPort === 0 && actualPort !== 0) {
          this.logInfo(
            `Server assigned dynamic port: ${actualPort}. Updating internal reference.`
          );
          this.initialHttpPort = actualPort; // Update the actual listening port reference
          // Optionally update setting in memory for display, but don't save
          // this.settings.httpPort = actualPort;
        } else {
          this.initialHttpPort = this.settings.httpPort;
        }
      });
    } catch (listenErr) {
      const errorMsg =
        listenErr instanceof Error ? listenErr.message : String(listenErr);
      this.logError('Failed to listen on HTTP port:', errorMsg);
      new Notice(
        `${t('NOTICE_PLUGIN_NAME')}: ${t('NOTICE_SERVER_START_FAILED_PREFIX')} ${this.settings.httpPort}${t('NOTICE_SERVER_START_FAILED_SUFFIX')} ${errorMsg}`,
        7000
      );
      this.server = null;
    }
  }

  // --- Obsidian Interaction Helpers ---
  // These methods are called by action_handler and other modules via `plugin.xxx()`.
  showNotification(message: string, duration = 4000) {
    new Notice(message, duration);
  }

  // Keep requestUserInput as it instantiates the Modal
  /**
   * Shows a single-field input modal.
   *
   * B2 fix: resolves with **null** when the user cancels/closes the modal,
   * instead of leaving the caller's HTTP request hanging until timeout.
   * The action registry translates null into a proper "User cancelled" error
   * response so Python callers fail fast with a clear message.
   */
  async requestUserInput(
    scriptName: string,
    inputType: string,
    message: string,
    validationRegex?: string,
    minValue?: number,
    maxValue?: number,
    step?: number
  ): Promise<string | number | boolean | null> {
    return new Promise((resolve) => {
      let resolved = false;
      const settle = (value: string | number | boolean | null) => {
        if (!resolved) {
          resolved = true;
          resolve(value);
        }
      };
      const modal = new UserInputModal(
        this.app,
        scriptName,
        inputType,
        message,
        (input) => settle(input),
        validationRegex,
        minValue,
        maxValue,
        step
      );
      modal.onClose = () => {
        // Modal dismissed via Esc/close without submitting → cancel cleanly.
        settle(null);
      };
      modal.open();
    });
  }

  /**
   * Shows a selection modal (suggester or multi-select checkboxes).
   * Resolves null on cancel; string[] for multi, string for single.
   */
  async requestUserChoice(
    scriptName: string,
    message: string,
    options: string[],
    multi: boolean
  ): Promise<string[] | string | null> {
    return new Promise((resolve) => {
      const modal = new UserChoiceModal(
        this.app,
        scriptName,
        message,
        options,
        multi,
        (result) => resolve(result)
      );
      modal.open();
    });
  }

  /**
   * Shows a multi-field form modal. Field definitions follow the same shape
   * as ScriptSettingDefinition (key/type/label/default…).
   * Resolves null on cancel.
   */
  async requestUserForm(
    scriptName: string,
    title: string,
    fields: Record<string, unknown>[]
  ): Promise<Record<string, string | number | boolean> | null> {
    return new Promise((resolve) => {
      const modal = new UserFormModal(
        this.app,
        scriptName,
        title,
        fields,
        (result) => resolve(result)
      );
      modal.open();
    });
  }

  // getCurrentVaultAbsolutePath is used by python_executor.ts via plugin.getCurrentVaultAbsolutePath()
  getCurrentVaultAbsolutePath(): string | null {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter && adapter.getBasePath)
      return adapter.getBasePath();
    this.logWarn(
      'Vault adapter is not FileSystemAdapter or lacks getBasePath method.'
    );
    return null;
  }

  // checkPythonEnvironment is used by python_executor.ts via plugin.checkPythonEnvironment()
  async checkPythonEnvironment(): Promise<boolean> {
    return checkPythonEnvironment(this);
  }

  // Other API helpers are in obsidian_api.ts, Python execution in python_executor.ts, events in event_handler.ts
}
