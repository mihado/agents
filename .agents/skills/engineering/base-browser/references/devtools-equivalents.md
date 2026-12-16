# DevTools → agent-browser

For agents used to Chrome DevTools (or the chrome-devtools MCP). Every command takes `--session <name>`. Checked against the agent-browser 0.45.1 command reference; the ones the recipes use were run on a base-browser Chrome.

| DevTools | agent-browser |
| --- | --- |
| Elements: inspect a node | `snapshot -i` (refs), `get styles <sel>`, `get box <sel>`, `highlight <sel>` |
| Console | `console`, `console --clear`; uncaught errors: `errors` |
| Console: run JS | `eval '<expr>'`; longer: `eval --stdin` with a quoted heredoc |
| Network | `network requests [--filter <text>]`, `network request <id>` |
| Network: block, mock | `network route <url> --abort`, `network route <url> --body '<json>'`, `network unroute` |
| Network: export HAR | `network har start` … `network har stop <file.har>` |
| Performance recording | `trace start` … `trace stop <file.json>` (browser-wide, one at a time) |
| JS profiler | `profiler start` … `profiler stop <file.json>` (browser-wide, one at a time) |
| Lighthouse vitals | `vitals` |
| Lighthouse accessibility | `a11y [--selector <sel>]` |
| React DevTools | `open --enable react-devtools <url>`, then `react tree`, `react inspect <id>`, `react renders start/stop` |
| Application: cookies | `cookies` (prints values: read names only, e.g. via `--json`) |
| Application: storage | `storage local`, `storage session` |
| Rendering: dark mode, reduced motion | `set media dark`, `set media light reduced-motion` |
| Device toolbar | `set viewport <w> <h>`, `set device "<name>"` |
| Animations panel | `eval` with `document.getAnimations()`; frame sampling in the motion recipe |
| Screenshot | `screenshot <file>`, `screenshot --full` |
| Recorder / screencast | `record start <file.webm>` … `record stop` (needs ffmpeg) |
| Open real DevTools | `inspect` prints a loopback DevTools URL: for a human with a tunnel, not for agents |
