# base-browser recipes

Exact commands, run with agent-browser 0.45.1 against a base-browser Chrome (the second-dev-server steps depend on the repo). `S` is your session; set it once per shell:

```bash
S="agent-browser --session main"     # or sub-<task>; review only for handoff
```

For JavaScript longer than one expression, pipe it to `eval --stdin` with a quoted heredoc (`<<'EOF'`) so the shell leaves it alone. Wrap it in a function (`(() => { …; return … })()`): top-level `const` stays declared on the page, so a second run of the same script fails with `Identifier '…' has already been declared`.

Chain commands with `&&`, never `;`, and stop at the first `tab_gone` (see SKILL.md).

## UI change check

```bash
$S open http://localhost:<port>/<page>
$S snapshot -i                         # baseline for diff snapshot
$S screenshot before.png
# ... make the change, let HMR reload ...
$S diff snapshot                       # report this summary: what was added, removed, renamed
$S screenshot after.png
$S set media dark && $S screenshot after-dark.png && $S set media light
$S set viewport 390 844 && $S screenshot after-mobile.png && $S set viewport 1280 800
```

`diff snapshot` compares against the previous snapshot on the tab. `diff screenshot --baseline before.png` confirms a visual change, but a layout shift inflates its percentage; it answers "did anything move", not "what changed".

## Compare computed styles and box model

Run the same script in two sessions (two apps, or before/after) and compare the output:

```bash
cat <<'EOF' | $S eval --stdin
(() => {
  const el = document.querySelector('<selector>');
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  return JSON.stringify({ font: cs.font, color: cs.color, bg: cs.backgroundColor, padding: cs.padding,
    radius: cs.borderRadius, gap: cs.gap, x: r.x, y: r.y, w: r.width, h: r.height });
})()
EOF
```

`$S get box <selector>` gives the box alone; `$S get styles <selector>` dumps every computed property, too much to compare by eye.

## Focus and hover states

Check a focus ring with real keyboard focus. Whether a script's `el.focus()` (even with `focusVisible: true`) or `$S focus` makes `:focus-visible` match depends on Chrome's focus heuristics and on the page's focus library: it matched on a plain page and showed the resting styles on a real app. Click something non-interactive just before the control, press Tab, wait out the transition, then read the focused element:

```bash
$S click '<non-interactive element just before the control>' && $S press Tab && $S wait 250
cat <<'EOF' | $S eval --stdin
(() => {
  const el = document.activeElement, cs = getComputedStyle(el);
  return JSON.stringify({ tag: el.tagName, id: el.id, label: el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 40),
    focusVisible: el.matches(':focus-visible'), outline: cs.outline, boxShadow: cs.boxShadow, border: cs.border, bg: cs.backgroundColor });
})()
EOF
```

Trust the styles only when `focusVisible` is `true` and the element is the one you meant; if Tab landed elsewhere, press it again. Read after the transition (about 200 ms, or the element's `transition-duration`): read straight after Tab, a 3px ring came back as 2.2px at 73% opacity. For hover, `$S hover <selector> && $S wait 250`, then read that element the same way, checking `el.matches(':hover')`.

## Interaction state check

Check an interactive control (row action, menu trigger, popover) as a sequence of states, reading its computed state after every step; a screenshot of one state misses what goes wrong between them. Keep the tab live for the check, so the page reports itself visible and focused, and wait for each state with a condition, never a fixed delay: in a background tab, UI that opens on an animation frame can still land up to a second late (see SKILL.md). A wait that times out is the finding: read `state` once to report what you saw, then stop. First check whether hover can be tested at all:

```bash
$S tab keep live
$S eval 'matchMedia("(hover: hover)").matches'   # true: a mouse; false: see the touch note below
state() {  # $1 names the step
  echo "== $1"
  cat <<'EOF' | $S eval --stdin
(() => {
  const el = document.querySelector('<target>');
  let opacity = 1;
  for (let n = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  return JSON.stringify({
    shown: opacity > 0 && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0, opacity,
    focused: document.activeElement === el, focusVisible: el.matches(':focus-visible'),
    outline: cs.outlineStyle, boxShadow: cs.boxShadow,
    popup: !!document.querySelector('<popup selector>'),
    nestedIn: el.parentElement?.closest('a[href],button')?.tagName ?? null,
  });
})()
EOF
}
# the centre of an element, for mouse move: hover by coordinates works where `hover <selector>` may not (`:has()` rules)
at() { $S eval "(() => { const r = document.querySelector('$1').getBoundingClientRect(); return Math.round(r.x + r.width / 2) + ' ' + Math.round(r.y + r.height / 2); })()" | tr -d '"'; }
# the target's transitions have finished
settled() { $S wait --fn '!document.querySelector("<target>").getAnimations().length' --timeout 3000; }
popup() { $S wait --fn "${1}document.querySelector('<popup selector>')" --timeout 3000; }   # popup: open; popup '!': closed

$S mouse move 0 0 && settled && state rest
$S mouse move $(at '<container>') && settled && state hover
$S click '<target>' && popup && settled && state open
$S mouse move <x> <y> && $S mouse down left && $S mouse up left && popup '!' && settled && state 'outside click'   # an empty spot
$S mouse move 0 0 && settled && state 'moved away'
$S focus '<focusable element before the target>' && $S press Tab && settled && state 'keyboard focus'
$S press Enter && popup && state enter
$S press Escape && popup '!' && settled && state escape
$S tab keep throttled
```

What the steps catch:

| Step | Expect | Common bug |
| --- | --- | --- |
| outside click, moved away | `popup: false`, `shown` as at rest | The action stays shown after a pointer close (focus left on the trigger keeps it revealed) |
| keyboard focus | `focused: true`, `focusVisible: true`, the app's ring in `outline`/`boxShadow` | `outline: "auto"`: the user-agent ring instead of the app's |
| enter | `popup: true` | Opens only by pointer |
| escape | `popup: false`, `focused: true` | Escape closes but leaves focus on `<body>` |
| any | `nestedIn: null` | A button or link nested inside another link or button |

Then run the sequence again on the touch layout, where hover-revealed actions are usually always shown and the hover step changes nothing:

```bash
$S set device "iPhone 14" && $S reload && $S wait --load load
# ... the same steps, skipping hover ...
$S set viewport 1280 800 && $S reload      # back to the mouse
```

If `(hover: hover)` is false before any `set device`, the running Chrome cannot report a mouse: run only the touch pass and report hover reveal as untested.

## Motion check

Trigger, sample and return in one async script, so the frames cover the whole transition:

```bash
cat <<'EOF' | $S eval --stdin
(async () => {
  const el = document.querySelector('<animated selector>'), out = [], t0 = performance.now();
  document.querySelector('<trigger selector>').click();
  await new Promise((done) => (function tick(t) {
    const r = el.getBoundingClientRect();
    out.push([Math.round(t - t0), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]);
    t - t0 < 600 ? requestAnimationFrame(tick) : done();
  })(t0));
  const running = document.getAnimations().map((a) => ({ prop: a.transitionProperty ?? a.animationName,
    duration: a.effect.getTiming().duration, easing: a.effect.getTiming().easing, state: a.playState }));
  return JSON.stringify({ running, frames: out });
})()
EOF
```

`frames` is `[ms, x, y, w, h]` per animation frame: check the curve settles where expected without jumps. Read `running` while the animation is in flight (the script reads it at the end; move it up for short ones). For a full timeline, wrap the interaction in `$S trace start` / `$S trace stop trace.json` (browser-wide; see the caveat in SKILL.md).

## First-paint proof

Show what renders before a script runs by stubbing it, then restore:

```bash
$S network route '**/<script>.js' --body '/* stubbed */'
$S open http://localhost:<port>/<page>
$S screenshot first-paint.png
$S network unroute
```

`network route '*' --abort --resource-type script` blocks every script instead. Routes apply to your session's tab only.

## Debugging after an interaction

```bash
$S console --clear && $S errors --clear
$S click @e3                              # fresh snapshot -i first
$S console                                # logs since the clear
$S errors                                 # uncaught errors with stack
$S network requests --filter api          # requests seen by this session
$S network request <requestId>            # one request with bodies
$S network har start                     # then interact
$S network har stop run.har
$S vitals                                 # LCP/CLS/TTFB/FCP/INP
$S a11y                                   # axe-core violations
```

React re-renders (the session must open with the hook installed):

```bash
$S open --enable react-devtools http://localhost:<port>/<page>
$S react renders start                   # then interact
$S react renders stop
$S react tree | head -40
$S react inspect <fiberId>
```

## Review handoff

```bash
R="agent-browser --session review"
$R open http://localhost:<port>/<page>     # then navigate to the exact state
$R tab keep live                           # if it must keep running hidden (HMR, polling, animation)
base-browser url                           # dashboard link and tabs page link
```

Report both links, the page and state, and what changed (the `diff snapshot` summary). Then leave `review` alone until the human says to resume: no navigation, reload or input there. The tabs page lists `review` first and flags it if it leaves the parked page.

## Before/after with a second dev server

Compare the current branch with the base branch side by side:

```bash
git worktree add ../<repo>-before <base-branch>
# start its dev server on a free port, per the repo's own dev command
B="agent-browser --session sub-before"; A="agent-browser --session sub-after"
$B open http://localhost:<before-port>/<page>
$A open http://localhost:<port>/<page>
# run the same snapshot / style / motion recipe in both and compare
$B tab close && $B close
$A tab close && $A close
# stop the second dev server; git worktree remove ../<repo>-before
```

Same host, so the login carries over; origin checks may refuse writes from the second port, so compare by reading.
