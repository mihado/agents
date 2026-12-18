# Review skill evaluation

Does loading a review skill make a reviewer subagent find more real problems? And which model should take the quality half of a review? This is the first trial behind direction 1 and open question 2 in [skill-system-overhaul.md](skill-system-overhaul.md).

The comparison was run on 2026-12-18 against **private repositories that are not reproduced here**. What is published is the method and the results. The pull requests, diffs, briefs, review reports, judge verdicts, file names and commit ids stay private. Findings are described by kind, not by code.

## Method

**Real review rounds, replayed.** Three pull requests from one private TypeScript monorepo had each been reviewed by a risk reviewer and a quality reviewer in October 2026. The trial reuses the original dispatch briefs and rewrites only their setup. Each run gets its own checkout at the exact reviewed commit, with only that commit's history and no later branches, so a reviewer cannot see the fixes that came afterwards. Network access, `gh`, installs, servers and databases are off.

**One change per pair.** Arm A is the brief with its skill line. Arm B is the same brief without it. Nothing else differs except the checkout and report paths.

| Role | Arm A | Arm B |
| --- | --- | --- |
| Risk | original brief plus "read `thermo-nuclear-review` and follow it" | original brief, as it ran in October |
| Quality | original brief: "load `clean-code` and `ponytail` and review through them" | that line removed |

Every run also loads `wf-review`, because the `reviewer` and `reviewer-adversarial` agent definitions mandate it. It is constant across arms. The session history confirms each arm loaded what it should and nothing else.

**Ground truth from what got fixed.** After the original reviews, five fixes were pushed to these PRs before merge: one on the first, one on the second (spread over three commits) and three on the third. A finding that matches one of them was real and worth acting on.

**A blinded judge.** For each PR, a judge from a third model family (Claude Opus) checks every finding against the code at the reviewed commit. It marks each finding real, partly real or false, gives its own severity, and maps the fix commits to findings. Report labels are shuffled. Model names, skill names and checkout paths are redacted from the reports first, because some reports named them. The second round's judge gets the first round's verified issue list, so findings are scored on the same basis.

## Round 1: original models, with and without skills

Risk is `gpt-6.1-sol` and quality is `gpt-6-luna`, both at the default effort they ran at originally.

| Reviewer | Fixed issues caught | Notes |
| --- | --- | --- |
| Risk, with `thermo-nuclear-review` | **5 of 5** | Same headline findings as without. One extra catch: a test-evidence gap it filed as a note, which the author fixed. Input tokens +27%. |
| Risk, without | **4 of 5** | Found every bug-level fix. |
| Quality, with `clean-code` + `ponytail` | 0 of 5 | One real P3 (stale header comments). Raised a false P2 on PR 3. Input tokens +23%. |
| Quality, without | 0 of 5 | The same false P2 on PR 3. |

The risk briefs list concrete failure modes to check, and that list, not the skill, is what finds the bugs. The quality reviewers ran for about a minute each, missed bugs sitting in the lines they cited, and both arms flagged a "violation" of a repository rule by quoting half of it.

## Round 2: other quality models

Same quality briefs, both arms, with `claude-haiku-5-5` and `deepseek-v4.1-flash`.

| Quality reviewer | Fixed caught | False findings | Severity within one level of the judge | Mean time |
| --- | --- | --- | --- | --- |
| DeepSeek V4.1 Flash, without skills | **3 of 5** | 1 | 27/27 | 6.6 min |
| DeepSeek V4.1 Flash, with skills | **2 of 5** | **0** | 20/20 | 8.7 min |
| Haiku 5.5, without skills | 0 of 5 | 2 | 17/24 | 2.2 min |
| Haiku 5.5, with skills | 0 of 5 | 3 | 22/24 | 1.9 min |
| Luna (round 1), either arm | 0 of 5 | 1 each | – | ~1 min |

- **DeepSeek V4.1 Flash is the only quality reviewer that caught fixed bugs.** The judge rated it the strongest report on two of the three PRs. On PR 3 it alone caught a race the author later fixed, proposed the fix that landed, and rejected the false rule violation the other models raised.
- **Haiku is broad and shallow.** It produced many real P3s and nits and no bug-level catch. On PR 2, the run with skills explicitly cleared the fixed bug as correct behaviour. On PR 3 it repeated the false rule violation as a P1.
- **No quality reviewer caught PR 1's regression.** Both DeepSeek runs flagged the changed code path, but for a side effect, and proposed a fix that would have kept the bug. Only the risk reviewers found it.
- **One DeepSeek run listed the PR 2 bug at P2 and still approved.** A verdict can contradict its own findings, so read the findings, not the verdict line.

## Results

- **Review skills don't move the result.** Across the four reviewer models, adding the skill line changed at most one fixed-issue catch, in either direction. It cost 23–27% more input tokens for Sol and Luna, and about 30% more time for DeepSeek. The repository-specific brief does the work: what the PR does, which failure modes to check, which rules and runbooks to read.
- **The model matters more than the skill.** For the quality half, the model changed 0 of 5 fixed issues caught to 3 of 5. The skill line never changed more than one.
- **The two roles now overlap.** DeepSeek in the quality role found the same bugs as the risk reviewer. Two independent model families reading for bugs is the useful property, whatever the roles are called.

This supports folding `clean-code`, `ponytail`, `code-simplification` and `code-review-and-quality` into a short reviewer prompt, and moving the quality reviewer from `gpt-6-luna` to `deepseek-v4.1-flash`. It doesn't decide whether to keep `thermo-nuclear-review`, which costs little and didn't hurt.

## Limits

- Three PRs, one run per arm, one judge model. The trial can show large differences, such as 0 against 3 fixed issues, and can't show small ones. A firmer answer needs about five more PRs with two runs per arm.
- Fixes pushed after review are a lower bound on real issues. Real findings the author deferred count as real in the judge's tally but not as caught fixes.
- The checkouts lack the build plan (it lived in another repository) and installed dependencies, so no reviewer could check plan conformance or run tests. All arms share that gap.
- Token figures for Haiku came back incomplete, so the table compares time instead.

## Defects found in the method

- **A wrong base commit.** The first run of PR 2 used the parent PR's head plus one commit, and that commit was this PR's first. It held the bug that was fixed later, so every reviewer was shown a diff without it. The base was found by matching commit subjects, and the subject had been reworded before merge. All four runs were repeated with the base taken from the original build brief. Check a replayed base against the brief, not against the merged history.
- **A skill the model can't load.** `thermo-nuclear-review` sets `disable-model-invocation: true`, so "load the skill" can fail silently. The risk arm points at the file instead, as the real briefs do.
- **Reports that leaked their arm.** Some reports named their model, their skills or their checkout path. These were redacted before judging.
- **Reports that weren't written.** Two quality reviewers read "read-only" as forbidding the report file and answered in their reply. The reply was used as the report.

## Reproducing

The private repositories are not here, so the briefs, reports and verdicts cannot be committed. The procedure is:

1. Pick review rounds whose dispatch brief names a single PR and a head commit that still exists, and whose PR had fixes pushed after the review.
2. Rebuild each checkout as a fresh repository that borrows the source repository's objects (`objects/info/alternates`) with one branch at the reviewed head, so later commits are not discoverable.
3. Rewrite only the brief's setup: the checkout path, `git diff <base>..HEAD`, and no fetch, `gh`, network, installs or databases. Remove or add the skill line for the other arm.
4. Run each brief through the original agent and model, then confirm from the session history which skills each run loaded.
5. Redact model, skill and path names from the reports, shuffle their labels, and give each PR's set to a judge from another model family along with the post-review fix commits.

`apm skills usage` ([skill-system-overhaul.md](skill-system-overhaul.md)) is what pointed at the review skills as the most-loaded ones that no agent definition mandates.
