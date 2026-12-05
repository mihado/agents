import type { SpawnSyncReturns } from "node:child_process";

/**
 * Ceiling for `* mcp add` subprocesses. Remote servers can trigger browser
 * OAuth, which never completes on headless machines; without a ceiling `apm`
 * hangs forever instead of failing loudly. Reruns are idempotent (the
 * "already exists" path), so a slow interactive login can just retry.
 */
export const MCP_ADD_TIMEOUT_MS = 120_000;

/**
 * True on Linux with no display server. Browser OAuth (which remote `mcp add`
 * can trigger) needs DISPLAY (X11, incl. SSH -X forwarding) or
 * WAYLAND_DISPLAY (incl. WSLg); without either the localhost callback can
 * never complete. macOS is excluded: a GUI session is effectively always
 * present, and `open` works even over SSH.
 */
export function isHeadlessLinux(): boolean {
  return process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
}

export function mcpAddTimedOut(result: SpawnSyncReturns<string>): boolean {
  return result.status !== 0 && (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
}

export function reportMcpAddTimeout(cli: string, name: string, manualAuth: string): void {
  console.error(`error   ${cli} mcp add ${name} timed out after ${MCP_ADD_TIMEOUT_MS / 1000}s and was killed.`);
  console.error(`        Remote MCP servers can trigger browser OAuth, which cannot complete on headless machines.`);
  console.error(`        ${manualAuth}, then rerun. Or set APM_SKIP_MCP=1 to skip MCP setup.`);
}
