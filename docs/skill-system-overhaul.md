# Skill System Overhaul

Status: planning. Step 1 (usage audit) is in place; everything after it waits for audit results from the machine where most work happens.

## Goal

Get the agent behaviour that direct user steering produces today, without the user having to steer every session. Do it with less skill text, not more.

The evidence so far points to concrete, project-owned material doing the work that generic skills were meant to do. During a week-long UI rebuild in base-stack, almost no skills loaded. What carried quality was a running reference app, measured numbers (token values, box models, frame timings), the user's corrections, and artifacts that persist in the repository (DESIGN.md, a token mapping, a motion map, an alignment check, a guard test). The working delivery pattern (brief, models by role, each agent commits only its own hunks, conductor verifies evidence) lives in conversation, not in any skill.

## Directions to test

These are hypotheses. The audit and a short trial decide them; none is settled.

1. **Fewer skills, sharper triggers.** Merge or drop overlapping skills, starting with design (18 skills, heavy overlap: hallmark, impeccable, refactoring-ui, design-artifact, web-typography, microinteractions, the html family). Keep skills that bring tools or data rather than advice, such as inspo and base-browser.
2. **Routing in the repository, not in descriptions.** Each repository's AGENTS.md says "before X, load Y", in the style of [opencode's AGENTS.md](https://github.com/anomalyco/opencode/blob/dev/AGENTS.md), instead of relying on the model to match skill descriptions.
3. **Taste lives in the project.** DESIGN.md, reference apps, and guard tests hold conventions. Each recurring user correction becomes a rule or a test in the project where it occurred.
4. **One short conductor guide replaces the `wf-*` machinery.** It covers a brief template, models by role, review roles (break-and-leak versus thorough), the commit-own-hunks rule, the evidence to check, and when to escalate.

## Step 1: usage audit

`apm skills usage` reads OpenCode session history and reports which skills were loaded, how often, by which agent, in which repositories, which were never loaded, and how often the next human turn looks like a correction.

### Run it

```bash
make build
./apm skills usage > skill-usage.md                # Markdown report
./apm skills usage --since 2026-10-01              # recent activity only
./apm skills usage --json > skill-usage.json       # structured output
./apm skills usage --snippets 2                    # add anonymised correction snippets (review before sharing)
./apm skills usage --db /path/to/opencode.db       # another history file
```

The default database is `$XDG_DATA_HOME/opencode/opencode.db` (`~/.local/share/opencode/opencode.db`). The command opens it read-only and writes nothing. It needs Node.js 22.13 or later for the built-in `node:sqlite` module; CI uses Node 24.

### What it reads

- Session, project, message, and tool-call records only. Credential, account, and secret tables in the same database are never queried.
- Both history layouts: the current `session_v2` / `session_message` / `session_part` tables and the legacy `session` / `message` / `part` tables, used only when the current ones are absent.
- The skill catalog from this repository's `.agents/skills/` plus any other installed skill directories (`~/.agents/skills`, `~/.claude/skills`, `~/.config/opencode/skills`), and command and agent definitions from `config/providers/opencode/` and `~/.config/opencode/`.

### What it counts

| Signal | Source |
| --- | --- |
| Load, `tool` channel | A `skill` tool call. |
| Load, `read` channel | A `read` or shell call whose arguments name `skills/<name>/SKILL.md`. Includes maintenance reads, such as auditing skills. |
| Load, `user` channel | A `<skill_content name="…">` block in a user message (a user-invoked skill). |
| Mandated | The loading agent's own definition names the skill (for example `reviewer` → `wf-review`). These loads measure how often an agent ran, not whether a model chose the skill. |
| Human turn | A user message in a top-level session that does not start with an injected harness block (`<system-reminder>`, `<background-result>`, …). Subagent sessions are excluded because their user messages are dispatch prompts. |
| Follow-up | The first human turn in the top-level session after the load. A load inside a subagent maps to its top-level session. Several loads before one reply share that reply. |
| Correction | The follow-up matches a lexical heuristic (`no`, `don't`, `instead`, `why did you`, `I said`, `too verbose`, …). |
| Slash command use | A human turn containing the first line of a command template. |

### Reading the results

- Compare each skill's correction rate with the baseline rate across all follow-up human turns. A rate near the baseline carries no signal; small counts carry none either.
- The heuristic over-counts: answers to numbered questions ("2: don't care about compat") match, and pasted reports or code count as human turns. It also under-counts corrections phrased as plain new instructions.
- History covers only this machine and only what OpenCode kept. Run the audit where most work happens before deciding anything.
- Claude Code and Codex history are not read.
- Snippets are opt-in, single-line, truncated to 100 characters, and scrubbed of URLs, emails, paths, IP addresses, key-value secrets, bearer tokens, and long identifiers. Scrubbing is pattern-based: read every snippet before sharing it, and never commit reports that contain them.

## Step 2: review skill trial

[review-skill-eval.md](review-skill-eval.md) replays real review rounds with and without the review skills, and with other quality models, scored by a blinded judge. The skills changed at most one fixed-issue catch; the quality model changed it from 0 of 5 to 3 of 5.

## Next steps

1. Run the audit on the main work VM and add its results to the pull request.
2. Decide the open questions in the pull request.
3. Trial directions 2 and 3 in one repository (base-stack) and direction 4 on one piece of work, then compare against the audit baseline.
4. Cut the catalog and the `wf-*` skills only after the trial, through the existing `apm skills remove` path.
