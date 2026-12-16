# Terminal workflow: one conductor, visible crew

Status: loose thinking, not a decision. Collected while building a UI rebuild with one conductor session and many subagents.

## The setup today

- Rex on the Mac connects to a Rex server on the dev VM. Inside it, a Herdr session runs the agents. Both CLIs are on the VM: `rex` and `herdr`, and an agent can tell it is inside them from `REX_BLOCK`, `REX_SERVER`, `HERDR_ENV`, `HERDR_PANE_ID` and `HERDR_SOCKET_PATH`.
- One conductor session talks to the human. It starts subagents (planners, builders, reviewers) through the harness's subagent tool. They run headless; the human sees them only as child sessions in the harness UI.
- A shared headless Chrome (base-browser) shows apps to the human through its dashboard.
- Dev servers and preview servers are started with `setsid … &` and logged to temp files.

## How the human works

- One Rex tab, two panes, each pane attached to a Herdr session running on the VM: `side` on the left (system monitor, a shell) and `main` on the right (the conductor's tab, a spare tab, and other long-lived agents such as a base-browser maintainer). That is the main view.
- Further Rex tabs and panes hold things touched rarely (package upgrades, git housekeeping).
- Herdr runs on the VM inside Rex, which keeps the connection steady; a remote Herdr session started from the workstation was jankier.

Conventions that fit this:
- **Peek in a new Herdr tab, not a split.** Splitting the conductor's pane shrinks the main view. A tab in `main` labelled `peek: <name>`, running `opencode -s <id>` in the session's directory, leaves the layout alone; close it when done.
- **Talk to a visible agent through Herdr.** When an agent already runs in a Herdr tab, use `herdr agent prompt <target> --wait`, so the message lands in the session the human can see. `opencode run --session` starts a second, headless process on the same session, which the open TUI may not show and which can interleave with the human's typing. `herdr agent list` also maps each tab to its OpenCode session id and directory, so nothing has to be guessed from titles.
- **Servers in `side`.** A `servers` tab in the left session, one pane per long-running server, labelled.

## What hurts

- The crew is invisible. To see what a subagent is doing, the human opens it in the harness UI or asks the conductor.
- Sessions in other projects are found by `opencode session list` in that directory and picked by title.
- Long-running servers are hidden processes: their logs are files, and nobody notices when one dies.
- "Is CI done?" and "Has the build finished?" are relayed by the conductor, or polled.
- Reviewing a running app from the Mac goes through the base-browser dashboard or a LAN hostname, and the LAN hostname is not an origin the app trusts for sign-in.

## Ideas

1. **Peek on request.** "Show me the S3b builder" → the conductor splits a pane next to the human's and runs the harness TUI on that session (`opencode -s <id>` in the right directory). Closing the pane stops nothing, because sessions live on disk. Works in Herdr (`herdr pane split`, `herdr pane run`) or Rex (`rex split`, `rex run`). Pick whichever feels better.
2. **Named long-lived sessions.** Give sessions that last (a base-browser maintainer, a reviewer with history) a clear title, and a Herdr agent label (`herdr agent rename`), so finding one is never a guess.
3. **Crew in tabs, like firstmate.** For long jobs, run the worker as its own agent in a Herdr tab instead of a hidden subagent. Herdr reads each agent's state (idle, working, blocked), rolls it up to the sidebar, and `herdr agent wait` lets the conductor wait without polling or spending tokens. Trade-off: subagent calls return structured results to the conductor; tab agents need their result read back (`herdr pane read`, or a file they write). A hybrid is likely: subagents by default, a tab when the human wants to watch or step in.
4. **Servers in named panes.** Run `pnpm dev`, preview servers and mock servers in their own named panes instead of `setsid`. The logs are visible, a crash is visible, restarting is a keystroke, and Rex restores them after a reboot.
5. **Open on the Mac, from the VM.** `rex fwd` forwards a VM port to the client, and `rex open` opens a URL on the client's machine. The conductor could forward the app's port and open `http://localhost:<port>` in the human's own browser. That is an origin the app already trusts, so sign-in works without a LAN hostname.
6. **Notify instead of relay.** When something long finishes (CI, a bootstrap, a fresh-runner check, a builder), notify the human through Herdr notifications or Rex's program status, so the phone or the Mac shows it, instead of the conductor relaying it later.
7. **Isolated browsers per environment.** One shared browser profile holds every login, and any agent can read its cookies over CDP. Keep a separate base-browser profile (and port, and dashboard) per environment, and never sign into UAT or production in the dev one.

## Questions

- Herdr or Rex as the primary layer, or Rex for the client and Herdr for agents (today's split)?
- Which jobs should move from hidden subagents to visible tabs: only long builders, or reviewers too?
- Does the conductor need a small skill for this ("peek", "open on my Mac", "server pane"), or is the Rex and Herdr agent skill enough?

## References

- Rex: https://www.superlogical.com/rex/docs/what-is-rex (sessions survive restarts, program status, CLI and agent skill, `open` and `fwd`).
- Herdr agents: https://herdr.dev/tui/docs/agents/ (agent state detection, rollups, `agent wait`, `agent attach`, labels).
- firstmate: https://github.com/kunchenguid/firstmate (one conversation, a crew in tmux or Herdr tabs with one worktree each, a watcher that wakes the first mate only when needed, state on disk).
