---
name: base-browser
description: Drives the shared headless Chrome on a base-browser machine through agent-browser. Use for any browser work — checking a UI change, debugging a page (console, network, performance, React), or handing a page to the human for review — on a machine where `base-browser status` answers. Replaces the Chrome DevTools MCP route there.
---

# base-browser

[base-browser](https://github.com/mihado/base-browser) runs one long-lived headless Chrome per machine. Agents drive it with `agent-browser`, which is preconfigured to attach to it with one pinned tab per session; the human watches and takes over from a dashboard. Every agent on the machine shares this one Chrome and its profile, so most rules below exist to keep sessions out of each other's way.

Start with `base-browser status`. It exits 0 when Chrome, the dashboard and the tabs page are up. When it fails, report its output; the browser belongs to base-browser, so leave Chrome, Playwright browsers and `playwright-cli` alone.

## Sessions and tabs

- Pass `--session <name>` on **every** command, `tab list` included: a command without it starts the default session, which opens a tab of its own. Names: `main` for your own work, `review` for a page handed to the human, `sub-<task>` per subagent. A name keeps its tab across runs.
- Lifecycle: start every session with `open <url>`: a session whose first command is anything else gets a blank tab that later becomes an orphan. `close` to finish (keeps the tab for the name's next run). When a session is done for good (finished subagent, one-off comparison), `tab close` first, then `close`, and do not reuse that name: its next `open` fails with `tab_gone`.
- `tab_gone` means the bound tab disappeared (Chrome restarted, the human tidied). Stop at the first one: run nothing else in that session until `agent-browser --session <name> tab new <url>` has rebound it, then carry on. Chain commands with `&&`, never `;`: buffer commands such as `console --clear` and `errors --clear` succeed with no tab, so a `;` chain hides the failure and runs on. A "New tab … opened in the background" notice in that state names another session's tab, not one you opened: never switch to it.
- Touch only your own session's tab. `base-browser tabs` shows every tab's owning session, orphans, and tabs moved outside their session; clearing orphans is the human's call (`base-browser tidy`). When you report, name the orphans and tab-gone sessions your own sessions left there, so the human knows what `tidy` will remove. `close --all` and `tab <ref>` onto another session's tab end other agents' work.
- `review` is the human's while handed off: see the handoff recipe.

## Origins and sign-in

- Open the app at the origin it trusts, usually `http://localhost:<port>`, and stay on that one origin. Apps that check the request origin reject `127.0.0.1`, and a login cookie belongs to its host, so a login at `localhost` is invisible at `127.0.0.1`.
- Cookies are per host, not per port: a second dev server on another `localhost` port shares the login, but origin checks may refuse its writes. Use it for reading and comparing.
- The human signs in once through the dashboard; the login persists in the shared profile (after about 30 seconds). Given a dev account, fill credentials from shell variables and keep them out of output. Read cookie **names** only: `agent-browser cookies` prints values, session tokens included.

## Refs

Refs (`@e4`) are valid only for the render they came from. Take a fresh `snapshot -i` immediately before filling or clicking whenever the page may have re-rendered or navigated; a fill against a stale ref can silently do nothing.

## Shared-Chrome caveats

- `trace` and `profiler` use Chrome's browser-wide tracing: one at a time across all agents. On `Tracing has already been started`, wait and retry; always run the matching `stop`.
- `network route`, `set media`, `set viewport` and `set device` apply to your session only. Undo them when done (`network unroute`, `set media light`, `set viewport 1280 800`, which also ends `set device`).
- Your tab is rarely the one in front: other sessions' `open` and `tab new` take it. In a background tab, UI that opens on an animation frame (menus, popovers opened by pointer) lands late, up to about a second after the command, and fixed delays make checks flaky. Wait for the state with `wait --fn "<condition>"`, never a fixed delay; a wait that times out is a real failure. Keyboard focus is unaffected. For interaction checks also run `tab keep live` right after `open`: the page then reports itself visible and focused, which UI that reacts to focus or blur needs (menus that close on blur, focus-ring styling). It does not reliably remove the lag, so keep the waits, and run `tab keep throttled` when done: a live tab costs as much CPU as a front tab. Never bring your tab to the front: the front tab is shared, so that pushes another session's tab, or the human's `review`, into the background, and the next session takes it straight back.
- This Chrome reports a mouse: `(hover: hover)` and `(pointer: fine)` match in every tab, so hover-revealed UI is testable by default. For the touch layout, `set device "<name>"` (for example `"iPhone 14"`), then `reload`: your session's tab reports `hover: none` and `pointer: coarse`, other sessions keep the mouse. `set viewport 1280 800` returns it to the mouse. DevTools media emulation ignores hover and pointer features; use `set device`. If `matchMedia('(hover: hover)').matches` is false without `set device`, the running Chrome predates this setting: report hover reveal as untested and tell the human (`base-browser restart` applies it). If `hover <selector>` leaves `:hover` unmatched (seen with `:has()` rules), move the mouse to the element's centre instead (interaction recipe).
- `diff url` navigates your current tab: run it in a session of its own, never in `review`.
- `react …` commands need the session opened with `open --enable react-devtools <url>`.
- Test runners (Playwright Test, Vitest browser mode) launch their own browser; point them anywhere but the shared Chrome's CDP port.

## Reference

- Recipes, exact commands for UI change checks, style and box-model comparison, focus and hover states, interaction state checks, motion, first paint, debugging, review handoff, before/after with a second dev server: [references/recipes.md](references/recipes.md).
- DevTools panel → agent-browser command: [references/devtools-equivalents.md](references/devtools-equivalents.md).
- Full command list for the installed version: `agent-browser skills get core --ref commands`.
