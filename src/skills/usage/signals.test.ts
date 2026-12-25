import { describe, expect, it } from "vitest";
import { anonymiseSnippet, isCorrection } from "./signals.js";

describe("isCorrection", () => {
  it.each([
    "No, keep the original spacing",
    "that's not what I asked for",
    "why did you add a new dependency?",
    "use the token map instead",
    "too verbose, cut it down",
  ])("flags %s", (text) => {
    expect(isCorrection(text)).toBe(true);
  });

  it.each(["looks good, ship it", "now do the settings page", "nothing else needed"])("does not flag %s", (text) => {
    expect(isCorrection(text)).toBe(false);
  });
});

describe("anonymiseSnippet", () => {
  it("removes credentials, addresses, and paths", () => {
    // Built at runtime so secret scanners do not flag the fixture itself.
    const fakeKey = ["fake", "x".repeat(8), "0".repeat(8)].join("-");
    const out = anonymiseSnippet(
      `no, API_KEY=${fakeKey} and Bearer ${fakeKey}.y at https://app.example.com/x from /home/u/Work/app/.env mail a@b.io 10.0.0.1`,
    );
    expect(out).not.toMatch(/fake-|example\.com|\/home|a@b\.io|10\.0\.0\.1/);
    expect(out).toContain("API_KEY=<redacted>");
    expect(out).toContain("<url>");
    expect(out).toContain("<path>");
  });

  it("collapses whitespace and truncates", () => {
    const out = anonymiseSnippet(`no\n\n${"word ".repeat(60)}`);
    expect(out).not.toContain("\n");
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.endsWith("…")).toBe(true);
  });
});
