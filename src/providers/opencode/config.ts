import fs from "node:fs";
import path from "node:path";
import { readJson, fail } from "../../core/commands.js";
import { getConfigHome } from "../../core/paths.js";
import { resolveExecutable } from "../../core/commands.js";
import { platformMcpArgs } from "../shared/mcp-args.js";
import type { ProviderManifest, ProviderManifestEntry } from "../types.js";

export function getOpenCodeConfigPath(): string {
  return path.join(getConfigHome(), "opencode", "opencode.jsonc");
}

export function readOpenCodeConfig(): Record<string, unknown> {
  const configPath = getOpenCodeConfigPath();
  if (!fs.existsSync(configPath)) return {};
  try {
    return parseJSONC(fs.readFileSync(configPath, "utf8"));
  } catch {
    fail(`cannot parse ${configPath} (refusing to overwrite an unreadable config)`);
  }
}

export function writeOpenCodeConfig(config: Record<string, unknown>): void {
  const configPath = getOpenCodeConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}

function parseJSONC(content: string): Record<string, unknown> {
  let result = "";
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        result += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      result += ch;
      if (ch === "\\" && next !== undefined) {
        result += next;
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    result += ch;
  }

  return JSON.parse(result);
}

export interface McpStdioServerDef {
  type: "stdio";
  command: string;
  args: string[];
  env?: string[];
}

export interface McpRemoteServerDef {
  type: "remote";
  url: string;
}

export type McpServerDef = McpStdioServerDef | McpRemoteServerDef;

export interface McpManifest {
  version: number;
  servers: Record<string, McpServerDef>;
}

export function loadMcpManifest(root: string): McpManifest {
  const manifestPath = path.join(root, "config", "providers", "mcp.json");
  const manifest = readJson<McpManifest>(manifestPath);
  validateMcpManifest(manifest);
  return manifest;
}

function validateMcpManifest(manifest: McpManifest): void {
  if (manifest.version !== 1) fail("mcp.json version must be 1");
  if (!isObject(manifest.servers) || Object.keys(manifest.servers).length === 0) {
    fail("mcp.json must contain at least one server");
  }

  for (const [name, server] of Object.entries(manifest.servers)) {
    const validStdio = server.type === "stdio" &&
      typeof server.command === "string" && !!server.command &&
      Array.isArray(server.args) && server.args.every((arg) => typeof arg === "string") &&
      Array.isArray(server.env || []) && (server.env || []).every((key) => typeof key === "string");
    const validRemote = server.type === "remote" && isHttpsUrl(server.url);
    if (!name || (!validStdio && !validRemote)) {
      fail(`invalid MCP server definition: ${name}`);
    }
  }
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function resolveTools(): { codex: string | null; claude: string | null; opencode: string | null } {
  return {
    codex: resolveExecutable(process.env.CODEX_CLI_PATH, "codex", "/Applications/Codex.app/Contents/Resources/codex"),
    claude: resolveExecutable(process.env.CLAUDE_CLI_PATH, "claude"),
    opencode: resolveExecutable(process.env.OPENCODE_CLI_PATH, "opencode"),
  };
}

export function toOpenCodeMcp(
  server: McpServerDef,
  platform: NodeJS.Platform = process.platform,
): Record<string, unknown> {
  if (server.type === "remote") return { type: "remote", url: server.url, enabled: true };
  if (server.command === "npx" && server.args.includes("@upstash/context7-mcp")) {
    return {
      type: "remote",
      url: "https://mcp.context7.com/mcp",
      headers: server.env?.includes("CONTEXT7_API_KEY")
        ? { CONTEXT7_API_KEY: "{env:CONTEXT7_API_KEY}" }
        : {},
    };
  }

  // Chrome DevTools needs a desktop session to run headed; --headless is
  // forced off-macOS via platformMcpArgs (shared with Codex/Claude sync).
  const args = platformMcpArgs(server, platform);

  return {
    type: "local",
    command: [server.command, ...args],
    enabled: true,
  };
}

export function installOpenCodeMcp(name: string, server: McpServerDef, config: Record<string, unknown>): boolean {
  const expected = toOpenCodeMcp(server);

  const mcpSection = (config.mcp ?? {}) as Record<string, unknown>;
  const current = mcpSection[name] as Record<string, unknown> | undefined;

  if (current && JSON.stringify(current) === JSON.stringify(expected)) {
    console.log(`ok      OpenCode ${name}`);
    return false;
  }

  mcpSection[name] = expected;
  config.mcp = mcpSection;
  console.log(`linked  OpenCode ${name}`);
  return true;
}

export function checkOpenCodeMcp(name: string, server: McpServerDef): boolean {
  const config = readOpenCodeConfig();
  const current = (config.mcp as Record<string, unknown>)?.[name];
  if (!current) {
    console.error(`FAIL  OpenCode ${name} is not configured`);
    return false;
  }
  const expected = toOpenCodeMcp(server);
  if (JSON.stringify(current) === JSON.stringify(expected)) {
    console.log(`PASS  OpenCode ${name} configured`);
    return true;
  }
  console.error(`FAIL  OpenCode ${name} configuration conflicts`);
  return false;
}

export function loadProviderManifest(root: string): ProviderManifest {
  const manifestPath = path.join(root, "config", "providers", "opencode.json");
  const manifest = readJson<ProviderManifest>(manifestPath);
  validateProviderManifest(manifest);
  return manifest;
}

function validateProviderManifest(manifest: ProviderManifest): void {
  if (!isObject(manifest.provider)) {
    fail("providers.json must contain a provider object (possibly empty)");
  }
  if (manifest.plugins !== undefined && (!Array.isArray(manifest.plugins) || !manifest.plugins.every(isPluginEntry))) {
    fail("providers.json plugins must be an array of non-empty strings or { package, options? } objects");
  }
  if (manifest.permission !== undefined && !isObject(manifest.permission)) {
    fail("providers.json permission must be an object");
  }
  if (
    manifest.websearch !== undefined && manifest.websearch !== false &&
    (!isObject(manifest.websearch) || typeof manifest.websearch.provider !== "string" || !manifest.websearch.provider)
  ) {
    fail("providers.json websearch must be false or { provider: <non-empty string> }");
  }

  for (const [id, def] of Object.entries(manifest.provider)) {
    if (!id || typeof def !== "object") {
      fail(`providers.json: "${id}" must be an object`);
    }
    if (def.baseURL !== undefined && typeof def.baseURL !== "string") {
      fail(`providers.json: "${id}" baseURL must be a string`);
    }
    if (!def.baseURL && !isObject(def.options)) {
      fail(`providers.json: "${id}" must have a "baseURL" string or an "options" object`);
    }
    if (def.headers !== undefined && (!isObject(def.headers) || !Object.values(def.headers).every((v) => typeof v === "string"))) {
      fail(`providers.json: "${id}" headers must be a string map`);
    }
    if (def.baseURL && (!def.models || Object.keys(def.models).length === 0)) {
      fail(`providers.json: "${id}" must have at least one model`);
    }
    for (const [modelId, model] of Object.entries(def.models ?? {})) {
      if (typeof model.name !== "string" || !model.name) {
        fail(`providers.json: "${id}" model "${modelId}" must have a "name" string`);
      }
    }
  }
}

export function toOpenCodeProvider(providerId: string, def: ProviderManifestEntry): Record<string, unknown> {
  // Overlay: no baseURL means a built-in provider OpenCode already knows.
  // Sync the declared options verbatim rather than rebuilding the block.
  if (!def.baseURL) {
    return { options: def.options ?? {} };
  }
  const options: Record<string, unknown> = {
    baseURL: def.baseURL,
    ...(def.apiKeyEnv ? { apiKey: `{env:${def.apiKeyEnv}}` } : (def.apiKey ? { apiKey: def.apiKey } : {})),
    ...(def.headers ? { headers: def.headers } : {}),
  };
  if (def.options) {
    const { headers: optionHeaders, ...rest } = def.options;
    Object.assign(options, rest);
    if (optionHeaders !== undefined) {
      options.headers = { ...((options.headers as Record<string, unknown>) ?? {}), ...(optionHeaders as Record<string, unknown>) };
    }
  }
  return {
    npm: def.npm || "@ai-sdk/openai-compatible",
    name: def.name || providerId,
    options,
    models: Object.fromEntries(
      Object.entries(def.models || {}).map(([modelId, model]) => [
        modelId,
        {
          name: model.name || modelId,
          ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
          ...(model.tool_call !== undefined ? { tool_call: model.tool_call } : {}),
          ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
          ...(model.limit ? { limit: model.limit } : {}),
          ...(model.modalities ? { modalities: model.modalities } : {}),
        },
      ]),
    ),
  };
}

export function checkProviders(root: string): boolean {
  const manifest = loadProviderManifest(root);
  const config = readOpenCodeConfig();
  let failures = 0;

  for (const [providerId, def] of Object.entries(manifest.provider)) {
    const expected = toOpenCodeProvider(providerId, def);
    const current = (config.provider as Record<string, unknown>)?.[providerId];
    if (!current) {
      console.error(`FAIL  provider ${providerId} not configured (config: ${getOpenCodeConfigPath()})`);
      failures++;
    } else if (JSON.stringify(current) === JSON.stringify(expected)) {
      console.log(`PASS  provider ${providerId} configured`);
    } else {
      console.error(`FAIL  provider ${providerId} config differs from providers.json`);
      failures++;
    }
  }

  const expectedPluginsV2: unknown[] = manifest.plugins ?? [];
  const configuredPluginsV2: unknown[] = Array.isArray(config.plugins) ? config.plugins : [];
  const expectedKeys = expectedPluginsV2.map(pluginKey);
  const configuredKeys = configuredPluginsV2.map(pluginKey);
  for (const plugin of expectedPluginsV2) {
    if (!configuredKeys.includes(pluginKey(plugin))) {
      console.error(`FAIL  plugins ${pluginLabel(plugin)} not configured`);
      failures++;
    }
  }
  for (const plugin of configuredPluginsV2) {
    if (!expectedKeys.includes(pluginKey(plugin))) {
      console.error(`FAIL  plugins ${pluginLabel(plugin)} not in providers.json`);
      failures++;
    }
  }

  if (manifest.permission) {
    if (JSON.stringify(config.permission) === JSON.stringify(manifest.permission)) {
      console.log("PASS  permission config");
    } else {
      console.error(`FAIL  permission config differs from providers.json (config: ${getOpenCodeConfigPath()})`);
      failures++;
    }
  }

  if (manifest.websearch !== undefined) {
    if (JSON.stringify(config.websearch ?? null) === JSON.stringify(manifest.websearch)) {
      console.log("PASS  websearch config");
    } else {
      console.error(`FAIL  websearch config differs from providers.json (config: ${getOpenCodeConfigPath()})`);
      failures++;
    }
  }

  return failures === 0;
}

export function installProviders(root: string): void {
  const manifest = loadProviderManifest(root);
  const config = readOpenCodeConfig();
  if (!config.provider) config.provider = {};

  let changed = false;

  for (const [providerId, def] of Object.entries(manifest.provider)) {
    const expected = toOpenCodeProvider(providerId, def);
    const current = (config.provider as Record<string, unknown>)[providerId];
    if (current && JSON.stringify(current) === JSON.stringify(expected)) {
      console.log(`ok      provider ${providerId}`);
      continue;
    }
    (config.provider as Record<string, unknown>)[providerId] = expected;
    changed = true;
    console.log(`linked  provider ${providerId}`);
  }

  const expectedPluginsV2: unknown[] = manifest.plugins ?? [];
  const configuredPluginsV2: unknown[] = Array.isArray(config.plugins) ? config.plugins : [];
  if (JSON.stringify(configuredPluginsV2) !== JSON.stringify(expectedPluginsV2)) {
    const expectedKeys = expectedPluginsV2.map(pluginKey);
    const removed = configuredPluginsV2.filter((plugin) => !expectedKeys.includes(pluginKey(plugin)));
    config.plugins = expectedPluginsV2;
    changed = true;
    if (removed.length > 0) console.log(`removed plugins ${removed.map(pluginLabel).join(", ")}`);
    if (expectedPluginsV2.length > 0) console.log(`linked  plugins ${expectedPluginsV2.map(pluginLabel).join(", ")}`);
  }

  if (manifest.permission && JSON.stringify(config.permission) !== JSON.stringify(manifest.permission)) {
    config.permission = manifest.permission;
    changed = true;
    console.log("linked  permission config");
  }

  if (manifest.websearch !== undefined && JSON.stringify(config.websearch ?? null) !== JSON.stringify(manifest.websearch)) {
    config.websearch = manifest.websearch;
    changed = true;
    console.log("linked  websearch config");
  }

  if (changed) {
    writeOpenCodeConfig(config);
    console.log(`wrote: ${getOpenCodeConfigPath()}`);
  }
}

function isPluginEntry(value: unknown): boolean {
  if (typeof value === "string") return value.length > 0;
  return isObject(value) && typeof value.package === "string" && value.package.length > 0 &&
    (value.options === undefined || isObject(value.options));
}

// Plugins compare by their full JSON, so changed options count as drift.
function pluginKey(plugin: unknown): string {
  return JSON.stringify(plugin);
}

function pluginLabel(plugin: unknown): string {
  if (typeof plugin === "string") return plugin;
  if (isObject(plugin) && typeof plugin.package === "string") return plugin.package;
  return JSON.stringify(plugin);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
