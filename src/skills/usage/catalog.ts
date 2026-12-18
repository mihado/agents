import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listSkills } from "../inventory/discover.js";
import { getConfigHome } from "../../core/paths.js";

export interface CatalogSkill {
  name: string;
  category: string;
  userInvokedOnly: boolean;
}

export interface CommandTemplate {
  name: string;
  fingerprint: string;
  skills: string[];
}

export interface Catalog {
  skills: Map<string, CatalogSkill>;
  commands: CommandTemplate[];
  // Skills an agent's own definition tells it to load, so those loads are
  // configuration rather than a model choosing the skill.
  agentSkills: Map<string, Set<string>>;
}

function frontmatter(text: string): { meta: string; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  return match ? { meta: match[1], body: text.slice(match[0].length) } : { meta: "", body: text };
}

function isUserInvokedOnly(skillFile: string): boolean {
  return /^disable-model-invocation:\s*true\s*$/m.test(frontmatter(fs.readFileSync(skillFile, "utf8")).meta);
}

function externalSkillDirs(): string[] {
  const home = os.homedir();
  const config = getConfigHome();
  return [
    path.join(process.env.AGENTS_HOME || path.join(home, ".agents"), "skills"),
    path.join(process.env.CLAUDE_HOME || path.join(home, ".claude"), "skills"),
    path.join(config, "opencode", "skills"),
    path.join(config, "opencode", "skill"),
  ];
}

export function buildCatalog(root: string, extraSkillDirs: string[] = externalSkillDirs()): Catalog {
  const skills = new Map<string, CatalogSkill>();
  for (const entry of listSkills(root)) {
    const category = entry.relPath.split(path.sep)[2] ?? "(unknown)";
    skills.set(entry.name, { name: entry.name, category, userInvokedOnly: isUserInvokedOnly(path.join(entry.absPath, "SKILL.md")) });
  }
  for (const dir of extraSkillDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const skillFile = path.join(dir, name, "SKILL.md");
      if (skills.has(name) || !fs.existsSync(skillFile)) continue;
      skills.set(name, { name, category: "installed-elsewhere", userInvokedOnly: isUserInvokedOnly(skillFile) });
    }
  }

  const commandDirs = [
    path.join(root, "config", "providers", "opencode", "commands"),
    path.join(getConfigHome(), "opencode", "commands"),
    path.join(getConfigHome(), "opencode", "command"),
  ];
  const commands = new Map<string, CommandTemplate>();
  for (const dir of commandDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
      const name = file.replace(/\.md$/, "");
      if (commands.has(name)) continue;
      const template = parseCommandTemplate(name, fs.readFileSync(path.join(dir, file), "utf8"), skills);
      if (template) commands.set(name, template);
    }
  }
  const agentSkills = new Map<string, Set<string>>();
  for (const dir of [path.join(root, "config", "providers", "opencode", "agents"), path.join(getConfigHome(), "opencode", "agents")]) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const name = file.replace(/\.md$/, "");
      if (!agentSkills.has(name)) agentSkills.set(name, referencedSkills(fs.readFileSync(path.join(dir, file), "utf8"), skills));
    }
  }
  return { skills, commands: [...commands.values()], agentSkills };
}

export function referencedSkills(text: string, skills: Map<string, CatalogSkill>): Set<string> {
  return new Set([...text.matchAll(/`([\w.-]+)`/g)].map((m) => m[1]).filter((s) => skills.has(s)));
}

// A command is recognised in history by the first line of its expanded
// template, cut before any $ARGUMENTS placeholder.
export function parseCommandTemplate(name: string, text: string, skills: Map<string, CatalogSkill>): CommandTemplate | null {
  const { body } = frontmatter(text);
  const firstLine = body.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const fingerprint = firstLine.split("$ARGUMENTS")[0].replace(/[`:\s]+$/, "").trim();
  if (fingerprint.length < 12) return null;
  return { name, fingerprint, skills: [...referencedSkills(body, skills)].sort() };
}
