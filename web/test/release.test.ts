import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// Checks on the repository's release plumbing: the workflows, scripts/release.sh and what git ignores.
const root = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

/** Runs scripts/index-is-newest.sh with the existing release tags on stdin. */
function newest(tag: string, existing: string[]) {
  const r = spawnSync("bash", [new URL("scripts/index-is-newest.sh", root).pathname, tag], { input: existing.join("\n") + "\n", encoding: "utf8" });
  return { out: r.stdout.trim(), status: r.status };
}

describe("an index release is latest only when it is the newest month", () => {
  test("the first index ever is latest", () => {
    expect(newest("index-202612", [])).toEqual({ out: "true", status: 0 });
  });
  test("a newer month is latest", () => {
    expect(newest("index-202612", ["index-202611", "index-202610", "v1.0.0"])).toEqual({ out: "true", status: 0 });
  });
  test("the same month, rebuilt, stays latest", () => {
    expect(newest("index-202612", ["index-202612", "index-202611"])).toEqual({ out: "true", status: 0 });
  });
  test("an older month, run by hand, is not latest", () => {
    expect(newest("index-202609", ["index-202611", "index-202612", "v1.2.0"])).toEqual({ out: "false", status: 0 });
  });
  test("app tags and odd tags are ignored", () => {
    expect(newest("index-202612", ["v9.9.9", "index-2027", "index-209912-old", "nightly"])).toEqual({ out: "true", status: 0 });
  });
  test("a malformed tag is refused", () => {
    expect(newest("index-2026", []).status).toBe(2);
    expect(newest("v1.0.0", []).status).toBe(2);
  });
});

describe("the monthly index workflow", () => {
  const yml = read(".github/workflows/index.yml");
  test("never forces --latest: it passes the script's answer", () => {
    expect(yml).not.toMatch(/--latest\s*$/m);
    expect(yml).toContain("scripts/index-is-newest.sh");
    expect(yml).toMatch(/--latest="\$LATEST"/);
  });
  test("fails closed: a failed release list stops the run instead of answering \"latest\"", () => {
    // Pipes into the script would hide gh's failure; the list is captured and checked first.
    expect(yml).not.toMatch(/gh release list[^\n]*\|\s*scripts\/index-is-newest\.sh/);
    expect(yml).toMatch(/TAGS=\$\(gh release list[^\n]*\) \|\| \{[^\n]*exit 1; \}/);
    expect(yml).toMatch(/scripts\/index-is-newest\.sh "\$TAG" <<< "\$TAGS"/);
  });
  test("still attaches the newest app to every index release", () => {
    expect(yml).toMatch(/FILES\+=\(out\/app\/Unsleeved\.dmg out\/app\/Unsleeved\.dmg\.sha256\)/);
  });
});

describe("the workflows hand the token only to the steps that need it", () => {
  for (const f of ["ci.yml", "index.yml", "release.yml"]) {
    test(`${f}: every checkout drops its credentials`, () => {
      const yml = read(`.github/workflows/${f}`);
      const checkouts = yml.split("\n").filter((l) => l.includes("uses: actions/checkout@")).length;
      expect(checkouts).toBeGreaterThan(0);
      expect(yml.match(/persist-credentials: false/g)?.length).toBe(checkouts);
    });
  }
  for (const f of ["index.yml", "release.yml"]) {
    test(`${f}: every step that runs gh gets GH_TOKEN and the repository`, () => {
      const steps = read(`.github/workflows/${f}`).split(/\n\s+- (?=name:|uses:)/);
      const gh = steps.filter((s) => /\bgh (release|api)\b/.test(s));
      expect(gh.length).toBeGreaterThan(0);
      for (const s of gh) {
        expect(s).toContain("GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
        expect(s).toContain("GH_REPO: ${{ github.repository }}");
      }
    });
  }
});

describe("every step's shell stops on a failed pipe", () => {
  for (const f of ["index.yml", "release.yml"]) {
    test(`${f} runs its steps with bash -eo pipefail`, () => {
      // GitHub's default run shell is plain "bash -e"; naming bash adds -o pipefail.
      expect(read(`.github/workflows/${f}`)).toMatch(/\ndefaults:\n  run:\n    shell: bash\n/);
    });
  }
});

describe("the release workflow tests before it builds", () => {
  const yml = read(".github/workflows/release.yml");
  const at = (s: string) => { const i = yml.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
  test("Mac tests and the version check run before the disk image", () => {
    const build = at("scripts/release.sh");
    expect(at("-destination 'platform=macOS' test")).toBeLessThan(build);
    expect(at("test/app.test.ts")).toBeLessThan(build);
  });
});

describe("scripts/release.sh", () => {
  test("cleans up only its own folders, never the contributor's build/dd-debug", () => {
    const sh = read("scripts/release.sh").split("\n").filter((l) => !l.trim().startsWith("#"));
    const trap = sh.find((l) => l.startsWith("trap "));
    expect(trap).toBeDefined();
    expect(sh.join("\n")).not.toContain("dd-debug");
    // Everything the trap deletes is a folder this script fills itself.
    for (const dir of trap!.match(/build\/[\w.-]+/g)!) expect(sh.filter((l) => l !== trap).join("\n")).toContain(dir);
  });
});

describe("what git ignores in web/", () => {
  test("a self-hoster's wrangler.production.jsonc stays out of git", () => {
    expect(read("web/.gitignore").split("\n")).toContain("wrangler.production.jsonc");
    expect(read("web/README.md")).toContain("wrangler.production.jsonc");
  });
});
