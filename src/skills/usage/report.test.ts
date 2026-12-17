import { describe, expect, it } from "vitest";
import { parseCommandTemplate, type Catalog, type CatalogSkill } from "./catalog.js";
import type { History } from "./history.js";
import { buildUsageReport, monthRange, renderUsageMarkdown } from "./report.js";

const t = (iso: string): number => Date.parse(iso);

function catalog(): Catalog {
  const skills = new Map<string, CatalogSkill>([
    ["wf-review", { name: "wf-review", category: "workflow", userInvokedOnly: false }],
    ["impeccable", { name: "impeccable", category: "design", userInvokedOnly: false }],
    ["hallmark", { name: "hallmark", category: "design", userInvokedOnly: false }],
    ["thermos", { name: "thermos", category: "engineering", userInvokedOnly: true }],
  ]);
  return {
    skills,
    commands: [{ name: "thermos", fingerprint: "Use the `thermos` skill for this request.", skills: ["thermos"] }],
    agentSkills: new Map([["reviewer", new Set(["wf-review"])]]),
  };
}

function history(): History {
  return {
    schema: "v2",
    sessions: new Map([
      ["root", { id: "root", parentId: null, repo: "app" }],
      ["child", { id: "child", parentId: "root", repo: "app" }],
    ]),
    loads: [
      { sessionId: "root", time: t("2026-09-01T10:00:00Z"), skill: "impeccable", agent: "build", channel: "tool" },
      { sessionId: "root", time: t("2026-09-01T10:01:00Z"), skill: "impeccable", agent: "build", channel: "read" },
      { sessionId: "child", time: t("2026-09-01T10:02:00Z"), skill: "wf-review", agent: "reviewer", channel: "tool" },
      { sessionId: "root", time: t("2026-11-02T10:00:00Z"), skill: "unknown-skill", agent: "build", channel: "read" },
    ],
    humanTurns: [
      { sessionId: "root", time: t("2026-09-01T09:00:00Z"), text: "build the page" },
      { sessionId: "child", time: t("2026-09-01T10:01:30Z"), text: "dispatch prompt" },
      { sessionId: "root", time: t("2026-09-01T10:05:00Z"), text: "no, that's not the reference spacing" },
      { sessionId: "root", time: t("2026-09-01T10:06:00Z"), text: "Use the `thermos` skill for this request.\n\nScope: x" },
    ],
  };
}

describe("buildUsageReport", () => {
  const report = buildUsageReport(history(), catalog(), { snippetsPerSkill: 1 });
  const bySkill = (name: string) => report.skills.find((s) => s.skill === name)!;

  it("counts one follow-up per skill per human reply, from the top-level session", () => {
    expect(bySkill("impeccable")).toMatchObject({ loads: 2, followedByHumanTurn: 1, followedByCorrection: 1, sessions: 1 });
    expect(bySkill("wf-review")).toMatchObject({ followedByHumanTurn: 1, followedByCorrection: 1, inSubagentSessions: 1 });
    expect(bySkill("impeccable").snippets).toEqual(["no, that's not the reference spacing"]);
  });

  it("marks loads that an agent definition mandates", () => {
    expect(bySkill("wf-review").mandatedByAgent).toBe(1);
    expect(bySkill("impeccable").mandatedByAgent).toBe(0);
  });

  it("excludes subagent dispatch prompts from human turns and the baseline", () => {
    expect(report.totals.humanTurns).toBe(3);
    expect(report.baseline).toEqual({ followUpTurns: 2, corrections: 1 });
  });

  it("lists never-loaded skills, unknown skills, and command uses", () => {
    expect(report.neverLoaded.map((s) => s.skill)).toEqual(["hallmark", "thermos"]);
    expect(bySkill("unknown-skill").category).toBe("not-in-catalog");
    expect(report.commands).toEqual([{ command: "thermos", skills: ["thermos"], uses: 1 }]);
  });

  it("fills empty months and renders without snippets unless asked", () => {
    expect(report.byMonth.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    const quiet = renderUsageMarkdown(buildUsageReport(history(), catalog()));
    expect(quiet).not.toContain("reference spacing");
    expect(quiet).toContain("| impeccable | design | 2 | 1/1/0 | 0 |");
  });

  it("applies --since to loads and turns", () => {
    const late = buildUsageReport(history(), catalog(), { since: t("2026-10-01T00:00:00Z") });
    expect(late.totals).toMatchObject({ loads: 1, humanTurns: 0 });
  });
});

describe("helpers", () => {
  it("builds a contiguous month range", () => {
    expect(monthRange(["2026-12", "2026-10"])).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(monthRange([])).toEqual([]);
  });

  it("fingerprints command templates before $ARGUMENTS", () => {
    const skills = catalog().skills;
    const parsed = parseCommandTemplate("x", "---\ndescription: d\n---\n\nUse the `thermos` skill for this request.\n\nScope: `$ARGUMENTS`\n", skills);
    expect(parsed).toEqual({ name: "x", fingerprint: "Use the `thermos` skill for this request.", skills: ["thermos"] });
    expect(parseCommandTemplate("y", "---\n---\nRun `$ARGUMENTS`", skills)).toBeNull();
  });
});
