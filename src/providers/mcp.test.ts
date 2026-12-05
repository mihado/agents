import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { installMcp, checkMcp } from "./mcp.js";
import { installCodexRemoteMcp } from "./codex.js";
import { installClaudeRemoteMcp } from "./claude.js";
import { MCP_ADD_TIMEOUT_MS, mcpAddTimedOut } from "./shared/mcp-add.js";
import { platformMcpArgs } from "./shared/mcp-args.js";

function timeoutResult(): SpawnSyncReturns<string> {
  return {
    pid: 0, output: [], stdout: "", stderr: "",
    status: null, signal: "SIGTERM",
    error: Object.assign(new Error("spawnSync timed out"), { code: "ETIMEDOUT" }),
  };
}

vi.mock("node:child_process", () => ({
  spawnSync: vi.fn(),
}));

const root = path.resolve(fileURLToPath(import.meta.url), "../../..");

afterEach(() => {
  vi.restoreAllMocks();
});

function withoutTools(fn: () => void): void {
  const savedPath = process.env.PATH;
  const savedCodex = process.env.CODEX_CLI_PATH;
  const savedClaude = process.env.CLAUDE_CLI_PATH;
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "agents-no-tools-"));
  process.env.PATH = emptyDir;
  delete process.env.CODEX_CLI_PATH;
  delete process.env.CLAUDE_CLI_PATH;
  try {
    fn();
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedCodex === undefined) delete process.env.CODEX_CLI_PATH;
    else process.env.CODEX_CLI_PATH = savedCodex;
    if (savedClaude === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = savedClaude;
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
}

describe("platformMcpArgs", () => {
  const chrome = {
    type: "stdio" as const,
    command: "npx",
    args: ["-y", "chrome-devtools-mcp@latest", "--isolated"],
  };

  it("keeps Chrome headed on macOS", () => {
    expect(platformMcpArgs(chrome, "darwin")).toEqual(["-y", "chrome-devtools-mcp@latest", "--isolated"]);
  });

  it("forces Chrome headless off macOS", () => {
    expect(platformMcpArgs(chrome, "linux")).toEqual(["-y", "chrome-devtools-mcp@latest", "--isolated", "--headless"]);
  });

  it("does not duplicate an explicit --headless", () => {
    const headed = { ...chrome, args: [...chrome.args, "--headless"] };
    expect(platformMcpArgs(headed, "linux")).toEqual(["-y", "chrome-devtools-mcp@latest", "--isolated", "--headless"]);
  });

  it("leaves non-Chrome servers alone", () => {
    const other = { type: "stdio" as const, command: "npx", args: ["-y", "something-else"] };
    expect(platformMcpArgs(other, "linux")).toEqual(["-y", "something-else"]);
  });

  it("returns no args for remote servers", () => {
    expect(platformMcpArgs({ type: "remote", url: "https://example.com/mcp" }, "linux")).toEqual([]);
  });
});

describe("mcpAddTimedOut", () => {
  it("detects spawn timeouts", () => {
    expect(mcpAddTimedOut(timeoutResult())).toBe(true);
  });

  it("ignores ordinary failures", () => {
    const failed = {
      pid: 0, output: [], stdout: "", stderr: "boom",
      status: 1, signal: null, error: undefined,
    };
    expect(mcpAddTimedOut(failed)).toBe(false);
  });

  it("timeout is two minutes", () => {
    expect(MCP_ADD_TIMEOUT_MS).toBe(120_000);
  });
});

describe("mcp add timeout", () => {
  function mockTimeout(): void {
    vi.mocked(spawnSync).mockReturnValue(timeoutResult());
  }

  it("codex remote add fails loudly with manual auth steps", () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((msg: string) => {
      errors.push(String(msg));
    });
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit:1");
    });
    mockTimeout();
    expect(() => installCodexRemoteMcp("/fake/codex", "linear", "https://mcp.linear.app/mcp")).toThrow("process.exit:1");
    expect(errors.join("\n")).toContain("timed out");
    expect(errors.join("\n")).toContain("codex mcp login linear");
  });

  it("claude remote add fails loudly with manual auth steps", () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((msg: string) => {
      errors.push(String(msg));
    });
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit:1");
    });
    mockTimeout();
    expect(() => installClaudeRemoteMcp("/fake/claude", "linear", "https://mcp.linear.app/mcp")).toThrow("process.exit:1");
    expect(errors.join("\n")).toContain("timed out");
    expect(errors.join("\n")).toContain("/mcp");
  });
});

describe("APM_SKIP_MCP=1", () => {
  function withSkipMcp(fn: () => void): void {
    const saved = process.env.APM_SKIP_MCP;
    process.env.APM_SKIP_MCP = "1";
    try {
      fn();
    } finally {
      if (saved === undefined) delete process.env.APM_SKIP_MCP;
      else process.env.APM_SKIP_MCP = saved;
    }
  }

  it("installMcp skips instead of spawning", () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: string) => {
      logs.push(String(msg));
    });
    withSkipMcp(() => {
      expect(() => installMcp(root)).not.toThrow();
    });
    expect(logs.join("\n")).toContain("APM_SKIP_MCP");
    expect(vi.mocked(spawnSync)).not.toHaveBeenCalled();
  });

  it("checkMcp skips instead of failing", () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: string) => {
      logs.push(String(msg));
    });
    withSkipMcp(() => {
      expect(() => checkMcp(root)).not.toThrow();
    });
    expect(logs.join("\n")).toContain("APM_SKIP_MCP");
  });
});

describe("mcp without codex or claude", () => {
  it("installMcp skips instead of failing", () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: string) => {
      logs.push(String(msg));
    });
    withoutTools(() => {
      expect(() => installMcp(root)).not.toThrow();
    });
    expect(logs.join("\n")).toContain("skip");
  });

  it("checkMcp skips instead of failing", () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: string) => {
      logs.push(String(msg));
    });
    withoutTools(() => {
      expect(() => checkMcp(root)).not.toThrow();
    });
    expect(logs.join("\n")).toContain("skip");
  });
});
