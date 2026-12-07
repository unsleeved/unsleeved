import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { REPO_URL, VERSION } from "../src/shared/app";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("the page shell", () => {
  test("starts with a skip link to the crate", () => {
    expect(read("web/page/index.html")).toMatch(/<body>\s*<a class="skip" href="#crate">/);
  });
});

describe("one version, one address", () => {
  test("VERSION is web/package.json's version", () => {
    expect(VERSION).toBe(JSON.parse(read("web/package.json")).version);
  });
  test("every place agrees with project.yml", () => {
    const m = read("project.yml").match(/MARKETING_VERSION:\s*"?([\d.]+)"?/);
    expect(m?.[1]).toBe(VERSION);
    expect(read("distill/stage1_stream.py")).toContain(`VERSION = "${VERSION}"`);
    expect(read("Sources/Core/Discogs.swift")).toContain(`repoURLString = "${REPO_URL}"`);
    // Command-line tools and tests have no app Info.plist, so they use this fallback.
    expect(read("Sources/Core/Discogs.swift")).toContain(`?? "${VERSION}"`);
    expect(read("distill/stage1_stream.py")).toContain(`REPO_URL = "${REPO_URL}"`);
  });
  test("the page footer links to the same repository", () => {
    const html = read("web/page/index.html");
    const links = [...html.matchAll(/href="(https:\/\/github\.com\/[^"]+)"/g)].map((x) => x[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(l.startsWith(REPO_URL)).toBe(true);
  });
});
