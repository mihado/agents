import { loadMcpManifest, resolveTools } from "./opencode/config.js";
import { platformMcpArgs } from "./shared/mcp-args.js";
import { installCodexMcp, checkCodexMcp, installCodexRemoteMcp, checkCodexRemoteMcp } from "./codex.js";
import { installClaudeMcp, checkClaudeMcp, installClaudeRemoteMcp, checkClaudeRemoteMcp } from "./claude.js";
import { fail } from "../core/commands.js";

export function installMcp(root: string): void {
  if (process.env.APM_SKIP_MCP === "1") {
    console.log("skip     MCP sync (APM_SKIP_MCP=1)");
    return;
  }

  const manifest = loadMcpManifest(root);
  const tools = resolveTools();

  if (!tools.codex && !tools.claude) {
    console.log("skip     MCP sync (codex and claude not installed)");
    return;
  }

  for (const [name, server] of Object.entries(manifest.servers)) {
    if (server.type === "remote") {
      if (tools.codex) installCodexRemoteMcp(tools.codex, name, server.url);
      if (tools.claude) installClaudeRemoteMcp(tools.claude, name, server.url);
      continue;
    }
    if (tools.codex) {
      const args = platformMcpArgs(server);
      const added = installCodexMcp(tools.codex, name, server.command, args);
      console.log(added ? `linked  Codex ${name}` : `ok      Codex ${name}`);
    }
    if (tools.claude) {
      const args = platformMcpArgs(server);
      const added = installClaudeMcp(tools.claude, name, server.command, args);
      console.log(added ? `linked  Claude ${name}` : `ok      Claude ${name}`);
    }
  }
}

export function checkMcp(root: string): void {
  if (process.env.APM_SKIP_MCP === "1") {
    console.log("skip     MCP check (APM_SKIP_MCP=1)");
    return;
  }

  const manifest = loadMcpManifest(root);
  const tools = resolveTools();
  let failures = 0;

  if (!tools.codex && !tools.claude) {
    console.log("skip     MCP check (codex and claude not installed)");
    return;
  }

  for (const [name, server] of Object.entries(manifest.servers)) {
    if (server.type === "remote") {
      if (tools.codex && !checkCodexRemoteMcp(tools.codex, name, server.url)) failures++;
      if (tools.claude && !checkClaudeRemoteMcp(name, server.url)) failures++;
      continue;
    }
    const args = platformMcpArgs(server);
    if (tools.codex && !checkCodexMcp(tools.codex, name, server.command, args)) failures++;
    if (tools.claude && !checkClaudeMcp(name, server.command, args)) failures++;
  }

  if (failures > 0) {
    fail(`mcp check found ${failures} problem(s)`);
  }
}
