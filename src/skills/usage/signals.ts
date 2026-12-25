// Rough lexical signal for a human turn that corrects or redirects the agent.
// It over-counts polite redirects and misses corrections phrased as plain new
// instructions; compare a skill's rate against the all-turn baseline, never in isolation.
const CORRECTION = new RegExp(
  [
    String.raw`^\s*(no|nope|nah|wait|hmm|stop)\b`,
    String.raw`\b(don'?t|do not|wrong|incorrect|instead|actually|revert|undo|roll ?back|ignore)\b`,
    String.raw`\bnot (what|how|right|correct|quite)\b`,
    String.raw`\bwhy (did|are|is|would|do) (you|it|this)\b`,
    String.raw`\byou (should|shouldn'?t|didn'?t|missed|forgot|keep)\b`,
    String.raw`\bshould(n'?t)? have\b`,
    String.raw`\bi (said|asked|meant|told you)\b`,
    String.raw`\bthat'?s not\b`,
    String.raw`\btoo (much|many|long|verbose|complex|heavy|generic)\b`,
    String.raw`\bover-?engineer`,
  ].join("|"),
  "i",
);

export function isCorrection(text: string): boolean {
  return CORRECTION.test(text.slice(0, 600));
}

const SNIPPET_LIMIT = 100;

const REDACTIONS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, "<redacted>"],
  [/\b(bearer|basic)\s+\S+/gi, "$1 <redacted>"],
  [/\b([\w-]*(key|token|secret|password|passwd|cookie|session|auth|credential)[\w-]*)\s*[:=]\s*\S+/gi, "$1=<redacted>"],
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>"],
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, "<email>"],
  [/(^|[\s("'`=])(~|\.{1,2})?\/[\w.@~-]+(\/[\w.@~-]*)*/g, "$1<path>"],
  [/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>"],
  [/\b(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-zA-Z])[\w+/=-]{20,}\b/g, "<redacted>"],
  [/\b[0-9a-f]{16,}\b/gi, "<redacted>"],
];

// Snippets are opt-in, single-line, truncated, and scrubbed of anything that
// looks like a credential, address, path, or identifier.
export function anonymiseSnippet(text: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  return out.length > SNIPPET_LIMIT ? `${out.slice(0, SNIPPET_LIMIT - 1)}…` : out;
}
