import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type LoadChannel = "tool" | "read" | "user";

export interface SessionRecord {
  id: string;
  parentId: string | null;
  repo: string;
}

export interface SkillLoad {
  sessionId: string;
  time: number;
  skill: string;
  agent: string;
  channel: LoadChannel;
}

export interface HumanTurn {
  sessionId: string;
  time: number;
  text: string;
}

export interface History {
  schema: "v2" | "v1";
  sessions: Map<string, SessionRecord>;
  loads: SkillLoad[];
  humanTurns: HumanTurn[];
}

export function defaultDbPath(): string {
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(dataHome, "opencode", "opencode.db");
}

const SKILL_FILE = /skills\/(?:[\w.-]+\/)*?([\w.-]+)\/SKILL\.md/g;
const SKILL_CONTENT = /<skill_content name="([\w.-]+)"/g;
const READ_TOOLS = new Set(["read", "bash", "shell"]);
const SKILL_TOOL = "skill";

// Only session, project, message, and part tables are queried. Credential,
// account, and secret tables in the same database are never touched.
export function readHistory(dbPath: string): History {
  if (!fs.existsSync(dbPath)) throw new Error(`OpenCode database not found: ${dbPath}`);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name),
    );
    if (tables.has("session_v2") && tables.has("session_message")) return readV2(db, tables);
    if (tables.has("session") && tables.has("message") && tables.has("part")) return readV1(db);
    throw new Error("Unrecognised OpenCode database schema: no session tables found");
  } finally {
    db.close();
  }
}

function repoLabels(db: DatabaseSync): Map<string, string> {
  const labels = new Map<string, string>();
  for (const row of db.prepare("SELECT id, worktree FROM project").all() as { id: string; worktree: string }[]) {
    const base = path.basename(row.worktree || "");
    if (base && row.worktree !== "/") labels.set(row.id, base);
  }
  return labels;
}

function sessionRepo(labels: Map<string, string>, projectId: string, directory: string): string {
  return labels.get(projectId) || path.basename(directory || "") || "(none)";
}

interface ToolItem {
  name?: string;
  tool?: string;
  time?: { created?: number; start?: number };
  state?: { input?: Record<string, unknown>; time?: { start?: number } };
}

export function loadsFromToolItem(item: ToolItem, sessionId: string, agent: string, fallbackTime: number): SkillLoad[] {
  const name = item.name ?? item.tool;
  const input = item.state?.input ?? {};
  const time = item.time?.created ?? item.state?.time?.start ?? fallbackTime;
  if (name === SKILL_TOOL) {
    const skill = typeof input.name === "string" ? input.name : typeof input.id === "string" ? input.id : null;
    return skill ? [{ sessionId, time, skill, agent, channel: "tool" }] : [];
  }
  if (name && READ_TOOLS.has(name)) {
    const target = [input.filePath, input.path, input.command].filter((v) => typeof v === "string").join(" ");
    if (!target.includes("SKILL.md")) return [];
    const skills = new Set([...target.matchAll(SKILL_FILE)].map((m) => m[1]));
    return [...skills].map((skill) => ({ sessionId, time, skill, agent, channel: "read" as const }));
  }
  return [];
}

export function loadsFromUserText(text: string, sessionId: string, time: number): SkillLoad[] {
  const skills = new Set([...text.matchAll(SKILL_CONTENT)].map((m) => m[1]));
  return [...skills].map((skill) => ({ sessionId, time, skill, agent: "user", channel: "user" as const }));
}

// Injected harness blocks (<system-reminder>, <background-result>, ...) arrive
// as user-role messages but were not typed by the human.
export function isHumanText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.length > 0 && !trimmed.startsWith("<");
}

function readV2(db: DatabaseSync, tables: Set<string>): History {
  const labels = repoLabels(db);
  const sessions = new Map<string, SessionRecord>();
  for (const row of db.prepare("SELECT id, parent_id, project_id, directory FROM session_v2").all() as {
    id: string; parent_id: string | null; project_id: string; directory: string;
  }[]) {
    sessions.set(row.id, { id: row.id, parentId: row.parent_id, repo: sessionRepo(labels, row.project_id, row.directory) });
  }

  const loads: SkillLoad[] = [];
  const humanTurns: HumanTurn[] = [];
  const agentByMessage = new Map<string, string>();
  const seenCalls = new Set<string>();

  const messages = db.prepare(
    "SELECT id, session_id, type, time_created, data FROM session_message WHERE type IN ('assistant', 'user', 'synthetic')",
  );
  for (const row of messages.iterate() as Iterable<{ id: string; session_id: string; type: string; time_created: number; data: string }>) {
    const data = JSON.parse(row.data) as { agent?: string; text?: string; content?: (ToolItem & { type?: string; id?: string })[] };
    if (row.type === "assistant") {
      const agent = data.agent || "(unknown)";
      agentByMessage.set(row.id, agent);
      for (const item of data.content ?? []) {
        if (item.type !== "tool") continue;
        if (item.id) seenCalls.add(item.id);
        loads.push(...loadsFromToolItem(item, row.session_id, agent, row.time_created));
      }
      continue;
    }
    const text = data.text ?? "";
    loads.push(...loadsFromUserText(text, row.session_id, row.time_created));
    if (row.type === "user" && isHumanText(text)) {
      humanTurns.push({ sessionId: row.session_id, time: row.time_created, text });
    }
  }

  if (tables.has("session_part")) {
    const parts = db.prepare("SELECT message_id, session_id, time_created, data FROM session_part WHERE type = 'tool'");
    for (const row of parts.iterate() as Iterable<{ message_id: string; session_id: string; time_created: number; data: string }>) {
      const item = JSON.parse(row.data) as ToolItem & { id?: string };
      if (item.id && seenCalls.has(item.id)) continue;
      const agent = agentByMessage.get(row.message_id) || "(unknown)";
      loads.push(...loadsFromToolItem(item, row.session_id, agent, row.time_created));
    }
  }

  return { schema: "v2", sessions, loads, humanTurns };
}

function readV1(db: DatabaseSync): History {
  const labels = repoLabels(db);
  const sessions = new Map<string, SessionRecord>();
  for (const row of db.prepare("SELECT id, parent_id, project_id, directory FROM session").all() as {
    id: string; parent_id: string | null; project_id: string; directory: string;
  }[]) {
    sessions.set(row.id, { id: row.id, parentId: row.parent_id, repo: sessionRepo(labels, row.project_id, row.directory) });
  }

  const loads: SkillLoad[] = [];
  const humanTurns: HumanTurn[] = [];
  const parts = db.prepare(
    `SELECT p.session_id, p.time_created, p.data AS part, m.data AS message
     FROM part p JOIN message m ON m.id = p.message_id
     WHERE json_extract(p.data, '$.type') IN ('tool', 'text')`,
  );
  for (const row of parts.iterate() as Iterable<{ session_id: string; time_created: number; part: string; message: string }>) {
    const part = JSON.parse(row.part) as ToolItem & { type?: string; text?: string; synthetic?: boolean };
    const message = JSON.parse(row.message) as { role?: string; agent?: string };
    if (part.type === "tool") {
      loads.push(...loadsFromToolItem(part, row.session_id, message.agent || "(unknown)", row.time_created));
    } else if (message.role === "user") {
      const text = part.text ?? "";
      loads.push(...loadsFromUserText(text, row.session_id, row.time_created));
      if (!part.synthetic && isHumanText(text)) humanTurns.push({ sessionId: row.session_id, time: row.time_created, text });
    }
  }
  return { schema: "v1", sessions, loads, humanTurns };
}
