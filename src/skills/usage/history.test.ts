import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { isHumanText, loadsFromToolItem, readHistory } from "./history.js";

const tempDirs: string[] = [];
function tempDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-history-"));
  tempDirs.push(dir);
  return path.join(dir, "opencode.db");
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function seedV2(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT);
    CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, directory TEXT);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE session_part (message_id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE credential (id TEXT, value TEXT);
  `);
  db.prepare("INSERT INTO project VALUES (?, ?)").run("p1", "/home/u/Repos/app");
  db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?)").run("root", "p1", null, "/home/u/Repos/app");
  db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?)").run("child", "p1", "root", "/home/u/Repos/app");
  const msg = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)");
  msg.run("m1", "root", "user", 1, JSON.stringify({ text: "build the page" }));
  msg.run("m2", "root", "synthetic", 2, JSON.stringify({ text: "<system-reminder>x</system-reminder>" }));
  msg.run("m3", "root", "assistant", 3, JSON.stringify({
    agent: "build",
    content: [
      { type: "tool", id: "c1", name: "skill", state: { input: { id: "impeccable" } }, time: { created: 3 } },
      { type: "tool", id: "c2", name: "shell", state: { input: { command: "for s in a b; do head $s/SKILL.md; done" } } },
      { type: "tool", id: "c3", name: "read", state: { input: { filePath: "/home/u/.agents/skills/design/hallmark/SKILL.md" } } },
      { type: "text", text: "done" },
    ],
  }));
  msg.run("m4", "child", "user", 4, JSON.stringify({ text: "dispatch prompt from parent" }));
  msg.run("m5", "child", "assistant", 5, JSON.stringify({ agent: "reviewer", content: [] }));
  msg.run("m6", "root", "user", 6, JSON.stringify({ text: '<skill_content name="show-me">body</skill_content>' }));
  const part = db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?)");
  part.run("m5", "child", "tool", 5, JSON.stringify({ id: "c4", name: "skill", state: { input: { id: "wf-review" } } }));
  part.run("m3", "root", "tool", 3, JSON.stringify({ id: "c1", name: "skill", state: { input: { id: "impeccable" } } }));
  db.close();
}

describe("readHistory v2", () => {
  it("collects skill loads from every channel without double counting", () => {
    const file = tempDb();
    seedV2(file);
    const history = readHistory(file);
    expect(history.schema).toBe("v2");
    expect(history.loads.map((l) => [l.skill, l.agent, l.channel, l.sessionId])).toEqual([
      ["impeccable", "build", "tool", "root"],
      ["hallmark", "build", "read", "root"],
      ["show-me", "user", "user", "root"],
      ["wf-review", "reviewer", "tool", "child"],
    ]);
  });

  it("keeps human turns and session ancestry, labelled by repository name", () => {
    const file = tempDb();
    seedV2(file);
    const history = readHistory(file);
    expect(history.humanTurns.map((t) => [t.sessionId, t.text])).toEqual([
      ["root", "build the page"],
      ["child", "dispatch prompt from parent"],
    ]);
    expect(history.sessions.get("child")).toEqual({ id: "child", parentId: "root", repo: "app" });
  });
});

describe("readHistory v1", () => {
  it("reads the legacy session, message, and part tables", () => {
    const file = tempDb();
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT);
      CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, directory TEXT);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    `);
    db.prepare("INSERT INTO project VALUES (?, ?)").run("p1", "/");
    db.prepare("INSERT INTO session VALUES (?, ?, ?, ?)").run("s1", "p1", null, "/home/u/Work/site");
    db.prepare("INSERT INTO message VALUES (?, ?, ?)").run("u1", "s1", JSON.stringify({ role: "user" }));
    db.prepare("INSERT INTO message VALUES (?, ?, ?)").run("a1", "s1", JSON.stringify({ role: "assistant", agent: "conductor" }));
    const part = db.prepare("INSERT INTO part VALUES (?, ?, ?, ?, ?)");
    part.run("x1", "u1", "s1", 1, JSON.stringify({ type: "text", text: "plan it" }));
    part.run("x2", "u1", "s1", 1, JSON.stringify({ type: "text", text: "injected", synthetic: true }));
    part.run("x3", "a1", "s1", 2, JSON.stringify({ type: "tool", tool: "skill", state: { input: { name: "wf-conductor" }, time: { start: 2 } } }));
    db.close();

    const history = readHistory(file);
    expect(history.schema).toBe("v1");
    expect(history.loads).toEqual([{ sessionId: "s1", time: 2, skill: "wf-conductor", agent: "conductor", channel: "tool" }]);
    expect(history.humanTurns.map((t) => t.text)).toEqual(["plan it"]);
    expect(history.sessions.get("s1")?.repo).toBe("site");
  });

  it("fails clearly when the database is missing", () => {
    expect(() => readHistory(path.join(os.tmpdir(), "missing-opencode.db"))).toThrow(/not found/);
  });
});

describe("history helpers", () => {
  it("treats harness-injected blocks as non-human", () => {
    expect(isHumanText("<background-result>done</background-result>")).toBe(false);
    expect(isHumanText("  ")).toBe(false);
    expect(isHumanText("no, use the token map")).toBe(true);
  });

  it("ignores SKILL.md paths outside a skills directory", () => {
    const item = { name: "bash", state: { input: { command: "cat ./SKILL.md docs/SKILL.md" } } };
    expect(loadsFromToolItem(item, "s", "build", 0)).toEqual([]);
  });
});
