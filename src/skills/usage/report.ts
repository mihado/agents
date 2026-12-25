import type { Catalog } from "./catalog.js";
import type { History, HumanTurn, LoadChannel, SkillLoad } from "./history.js";
import { anonymiseSnippet, isCorrection } from "./signals.js";

export interface UsageOptions {
  since?: number;
  snippetsPerSkill?: number;
}

export interface SkillUsage {
  skill: string;
  category: string;
  userInvokedOnly: boolean;
  loads: number;
  byChannel: Record<LoadChannel, number>;
  mandatedByAgent: number;
  inSubagentSessions: number;
  sessions: number;
  agents: Record<string, number>;
  repos: Record<string, number>;
  firstSeen: string;
  lastSeen: string;
  followedByHumanTurn: number;
  followedByCorrection: number;
  snippets: string[];
}

export interface UsageReport {
  schema: History["schema"];
  range: { from: string; to: string } | null;
  totals: { rootSessions: number; subagentSessions: number; humanTurns: number; loads: number };
  baseline: { followUpTurns: number; corrections: number };
  byMonth: { month: string; humanTurns: number; loadsByCategory: Record<string, number> }[];
  skills: SkillUsage[];
  neverLoaded: { skill: string; category: string; userInvokedOnly: boolean }[];
  commands: { command: string; uses: number; skills: string[] }[];
}

const day = (t: number): string => new Date(t).toISOString().slice(0, 10);
const month = (t: number): string => new Date(t).toISOString().slice(0, 7);
const bump = (record: Record<string, number>, key: string, by = 1): void => {
  record[key] = (record[key] ?? 0) + by;
};

export function monthRange(months: string[]): string[] {
  if (months.length === 0) return [];
  const sorted = [...months].sort();
  const out: string[] = [];
  const cursor = new Date(`${sorted[0]}-01T00:00:00Z`);
  const last = sorted[sorted.length - 1];
  for (let m = sorted[0]; m <= last; m = cursor.toISOString().slice(0, 7)) {
    out.push(m);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return out;
}

export function rootOf(history: History, sessionId: string): string {
  let current = sessionId;
  const seen = new Set<string>();
  for (;;) {
    const parent = history.sessions.get(current)?.parentId;
    if (!parent || seen.has(parent) || !history.sessions.has(parent)) return current;
    seen.add(current);
    current = parent;
  }
}

export function buildUsageReport(history: History, catalog: Catalog, opts: UsageOptions = {}): UsageReport {
  const since = opts.since ?? 0;
  const isRoot = (sessionId: string): boolean => !history.sessions.get(sessionId)?.parentId;
  const loads = history.loads.filter((l) => l.time >= since);
  const humanTurns = history.humanTurns.filter((t) => t.time >= since && isRoot(t.sessionId));

  const turnsBySession = new Map<string, HumanTurn[]>();
  for (const turn of humanTurns) {
    const list = turnsBySession.get(turn.sessionId) ?? [];
    list.push(turn);
    turnsBySession.set(turn.sessionId, list);
  }
  for (const list of turnsBySession.values()) list.sort((a, b) => a.time - b.time);

  // The first turn of a session states the task; only later turns can steer.
  let followUpTurns = 0;
  let corrections = 0;
  for (const list of turnsBySession.values()) {
    for (const turn of list.slice(1)) {
      followUpTurns++;
      if (isCorrection(turn.text)) corrections++;
    }
  }

  const nextHumanTurn = (load: SkillLoad): HumanTurn | undefined =>
    turnsBySession.get(rootOf(history, load.sessionId))?.find((t) => t.time > load.time);

  const usage = new Map<string, SkillUsage>();
  const sessionSets = new Map<string, Set<string>>();
  const repliedTurns = new Map<string, Set<HumanTurn>>();
  for (const load of loads) {
    const known = catalog.skills.get(load.skill);
    let entry = usage.get(load.skill);
    if (!entry) {
      entry = {
        skill: load.skill,
        category: known?.category ?? "not-in-catalog",
        userInvokedOnly: known?.userInvokedOnly ?? false,
        loads: 0,
        byChannel: { tool: 0, read: 0, user: 0 },
        mandatedByAgent: 0,
        inSubagentSessions: 0,
        sessions: 0,
        agents: {},
        repos: {},
        firstSeen: day(load.time),
        lastSeen: day(load.time),
        followedByHumanTurn: 0,
        followedByCorrection: 0,
        snippets: [],
      };
      usage.set(load.skill, entry);
      sessionSets.set(load.skill, new Set());
      repliedTurns.set(load.skill, new Set());
    }
    entry.loads++;
    entry.byChannel[load.channel]++;
    if (catalog.agentSkills.get(load.agent)?.has(load.skill)) entry.mandatedByAgent++;
    if (!isRoot(load.sessionId)) entry.inSubagentSessions++;
    sessionSets.get(load.skill)!.add(load.sessionId);
    bump(entry.agents, load.agent);
    bump(entry.repos, history.sessions.get(load.sessionId)?.repo ?? "(unknown)");
    if (day(load.time) < entry.firstSeen) entry.firstSeen = day(load.time);
    if (day(load.time) > entry.lastSeen) entry.lastSeen = day(load.time);
    const next = nextHumanTurn(load);
    // Several loads before one reply share that reply; count it once per skill.
    const replied = repliedTurns.get(load.skill)!;
    if (next && !replied.has(next)) {
      replied.add(next);
      entry.followedByHumanTurn++;
      if (isCorrection(next.text)) {
        entry.followedByCorrection++;
        if (entry.snippets.length < (opts.snippetsPerSkill ?? 0)) entry.snippets.push(anonymiseSnippet(next.text));
      }
    }
  }

  const byMonthMap = new Map<string, { humanTurns: number; loadsByCategory: Record<string, number> }>();
  const monthEntry = (m: string) => {
    let entry = byMonthMap.get(m);
    if (!entry) byMonthMap.set(m, (entry = { humanTurns: 0, loadsByCategory: {} }));
    return entry;
  };
  for (const turn of humanTurns) monthEntry(month(turn.time)).humanTurns++;
  for (const load of loads) {
    bump(monthEntry(month(load.time)).loadsByCategory, catalog.skills.get(load.skill)?.category ?? "not-in-catalog");
  }

  const commandUses = catalog.commands.map((command) => ({
    command: command.name,
    skills: command.skills,
    uses: humanTurns.filter((t) => t.text.includes(command.fingerprint)).length,
  }));

  const sessionsInScope = new Set([...loads.map((l) => l.sessionId), ...humanTurns.map((t) => t.sessionId)]);
  const times = [...loads.map((l) => l.time), ...humanTurns.map((t) => t.time)];
  const skills = [...usage.values()]
    .map((s) => ({ ...s, sessions: sessionSets.get(s.skill)!.size }))
    .sort((a, b) => b.loads - a.loads || a.skill.localeCompare(b.skill));

  return {
    schema: history.schema,
    range: times.length ? { from: day(Math.min(...times)), to: day(Math.max(...times)) } : null,
    totals: {
      rootSessions: [...history.sessions.values()].filter((s) => !s.parentId && (since === 0 || sessionsInScope.has(s.id))).length,
      subagentSessions: [...history.sessions.values()].filter((s) => s.parentId && (since === 0 || sessionsInScope.has(s.id))).length,
      humanTurns: humanTurns.length,
      loads: loads.length,
    },
    baseline: { followUpTurns, corrections },
    byMonth: monthRange([...byMonthMap.keys()]).map((m) => ({ month: m, ...(byMonthMap.get(m) ?? { humanTurns: 0, loadsByCategory: {} }) })),
    skills,
    neverLoaded: [...catalog.skills.values()]
      .filter((s) => !usage.has(s.name))
      .map((s) => ({ skill: s.name, category: s.category, userInvokedOnly: s.userInvokedOnly }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.skill.localeCompare(b.skill)),
    commands: commandUses.sort((a, b) => b.uses - a.uses || a.command.localeCompare(b.command)),
  };
}

const pct = (n: number, d: number): string => (d === 0 ? "–" : `${Math.round((100 * n) / d)}%`);
const top = (record: Record<string, number>, n = 3): string =>
  Object.entries(record)
    .sort(([ak, av], [bk, bv]) => bv - av || ak.localeCompare(bk))
    .slice(0, n)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");

export function renderUsageMarkdown(report: UsageReport): string {
  const lines: string[] = [];
  const { totals, baseline } = report;
  lines.push("## Skill usage audit", "");
  lines.push(
    `Source: OpenCode session history (${report.schema} schema), ${report.range ? `${report.range.from} to ${report.range.to}` : "no activity"}.`,
    `Sessions: ${totals.rootSessions} top-level, ${totals.subagentSessions} subagent. Human turns: ${totals.humanTurns}. Skill loads: ${totals.loads}.`,
    `Baseline: ${pct(baseline.corrections, baseline.followUpTurns)} of follow-up human turns (${baseline.corrections}/${baseline.followUpTurns}) match the correction heuristic.`,
    "",
  );

  const categories = [...new Set(report.byMonth.flatMap((m) => Object.keys(m.loadsByCategory)))].sort();
  lines.push("### Loads by month and category", "");
  lines.push(`| Month | Human turns | ${categories.join(" | ")} |`, `| --- | ---: | ${categories.map(() => "---:").join(" | ")} |`);
  for (const m of report.byMonth) {
    lines.push(`| ${m.month} | ${m.humanTurns} | ${categories.map((c) => m.loadsByCategory[c] ?? 0).join(" | ")} |`);
  }
  lines.push("");

  lines.push("### Loaded skills", "");
  lines.push(
    "Channels: `tool` = skill tool call, `read` = SKILL.md read directly, `user` = user-invoked. Mandated = loaded by an agent whose own definition names the skill (configuration, not a model choice). Follow-up = the next human turn in the top-level session; correction = that turn matches the heuristic.",
    "",
    "| Skill | Category | Loads | tool/read/user | Mandated | In subagents | Sessions | Agents | Repos | First – last | Follow-ups | Corrections |",
    "| --- | --- | ---: | --- | ---: | ---: | ---: | --- | --- | --- | ---: | ---: |",
  );
  for (const s of report.skills) {
    lines.push(
      `| ${s.skill}${s.userInvokedOnly ? " ¹" : ""} | ${s.category} | ${s.loads} | ${s.byChannel.tool}/${s.byChannel.read}/${s.byChannel.user} | ${s.mandatedByAgent} | ${s.inSubagentSessions} | ${s.sessions} | ${top(s.agents)} | ${top(s.repos)} | ${s.firstSeen} – ${s.lastSeen} | ${s.followedByHumanTurn} | ${s.followedByCorrection} (${pct(s.followedByCorrection, s.followedByHumanTurn)}) |`,
    );
  }
  lines.push("", "¹ user-invoked only (`disable-model-invocation: true`).", "");

  lines.push(`### Never loaded (${report.neverLoaded.length})`, "");
  const byCategory = new Map<string, string[]>();
  for (const s of report.neverLoaded) {
    const list = byCategory.get(s.category) ?? [];
    list.push(`${s.skill}${s.userInvokedOnly ? " ¹" : ""}`);
    byCategory.set(s.category, list);
  }
  for (const [category, names] of byCategory) lines.push(`- **${category}** (${names.length}): ${names.join(", ")}`);
  lines.push("");

  lines.push("### Slash commands", "", "| Command | Uses | Skills named in template |", "| --- | ---: | --- |");
  for (const c of report.commands) lines.push(`| /${c.command} | ${c.uses} | ${c.skills.join(", ") || "–"} |`);
  lines.push("");

  const withSnippets = report.skills.filter((s) => s.snippets.length > 0);
  if (withSnippets.length > 0) {
    lines.push("### Anonymised correction snippets", "");
    for (const s of withSnippets) {
      lines.push(`- **${s.skill}**`);
      for (const snippet of s.snippets) lines.push(`  - "${snippet}"`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
