// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountCrate } from "../page/crate";
import { renderLoading, renderWelcome } from "../page/welcome";
import { fixtureCrate, host } from "./crate-fixture";
import type { Crate } from "../page/store";

const settle = () => new Promise((r) => setTimeout(r, 0));
const press = (key: string, init: KeyboardEventInit = {}) =>
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
const clipboard = (writeText: ((t: string) => Promise<void>) | undefined) =>
  Object.defineProperty(navigator, "clipboard", { value: writeText ? { writeText } : undefined, configurable: true });
const narrow = (on: boolean) =>
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (q: string) => ({ matches: on && q.includes("max-width: 899px"), media: q, addEventListener() {}, removeEventListener() {} }),
  });

describe("the page", () => {
  it("the crate, the welcome screen and the loading screen are all where the skip link lands", () => {
    const root = document.createElement("main");
    mountCrate(root, fixtureCrate(), host());
    expect(root.querySelector("#crate")).not.toBeNull();
    renderWelcome(root, { codeCount: 5, signInNote: null, notice: null, onCSV() {} });
    expect(root.querySelector("#crate")).not.toBeNull();
    renderLoading(root, "Digging", 0.5);
    expect(root.querySelector("#crate")).not.toBeNull();
  });
});

describe("the header", () => {
  let root: HTMLElement;
  let crate: Crate;
  beforeEach(() => { root = document.createElement("main"); document.body.append(root); crate = fixtureCrate(); });
  afterEach(() => { root.remove(); });

  it("every filter button has a name that includes its count, and says whether it is on", () => {
    mountCrate(root, crate, host());
    const chips = [...root.querySelectorAll<HTMLElement>(".chip")];
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Codes waiting, 14", "Likely, 24", "Unsleeved, 2", "Whole crate, 55",
    ]);
    expect(chips.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
  });

  it("every button on the crate screen has a name from its label or its visible text", () => {
    mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    const nameOf = (b: HTMLElement): string => {
      const label = b.getAttribute("aria-label")?.trim();
      if (label) return label;
      const by = b.getAttribute("aria-labelledby");
      if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      // Text a screen reader would read: the button's own text, with icons (aria-hidden svg) contributing nothing.
      const clone = b.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("svg, [aria-hidden=true], [hidden]").forEach((n) => n.remove());
      return clone.textContent?.trim() ?? "";
    };
    const unnamed = [...root.querySelectorAll<HTMLElement>("button, a[href], input, select, [role=button]")]
      .filter((b) => nameOf(b) === "").map((b) => b.outerHTML.slice(0, 100));
    expect(unnamed).toEqual([]);
  });

  it("the settings menu is a named button that opens a list, not a bare summary", () => {
    mountCrate(root, crate, host());
    expect(root.querySelector("details, summary")).toBeNull();
    const b = root.querySelector<HTMLButtonElement>(".menu-button")!;
    expect(b.getAttribute("aria-label")).toBe("Settings");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-controls")).toBe("crate-menu");
    expect(root.querySelector<HTMLElement>("#crate-menu")!.hidden).toBe(true);
    expect(root.querySelector("#crate-menu")!.getAttribute("role")).toBe("group");
    b.click();
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector<HTMLElement>("#crate-menu")!.hidden).toBe(false);
    const items = [...root.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent);
    expect(items).toEqual(["Read Collection Again", "Sign out", "Forget this crate"]);
  });

  it("a click elsewhere closes the menu, and Escape closes it and returns to the button", () => {
    mountCrate(root, crate, host());
    const b = root.querySelector<HTMLButtonElement>(".menu-button")!;
    b.click();
    document.body.click();
    expect(b.getAttribute("aria-expanded")).toBe("false");
    b.click();
    root.querySelector<HTMLElement>(".menu-item")!.focus();
    press("Escape");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(b);
  });

  it("mounting again adds no more listeners to the document", () => {
    mountCrate(root, crate, host());
    const spy = vi.spyOn(document, "addEventListener");
    mountCrate(root, crate, host());
    mountCrate(root, crate, host());
    expect(spy.mock.calls.filter(([type]) => ["click", "keydown"].includes(type as string))).toEqual([]);
    spy.mockRestore();
  });

  it("the menu of an older mount does not linger: one click outside closes only the one on show", () => {
    mountCrate(root, crate, host());
    const view = mountCrate(root, crate, host());
    const b = view.el.querySelector<HTMLButtonElement>(".menu-button")!;
    b.click();
    document.body.click();
    expect(b.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows when the collection was read from Discogs", () => {
    crate.readAt = Date.now() - 3 * 3600_000;
    mountCrate(root, crate, host());
    expect(root.querySelector(".read-line")!.textContent).toBe("Read from Discogs 3 hours ago");
    const csv = fixtureCrate();
    csv.source = "csv"; csv.user = null;
    const el = document.createElement("main");
    mountCrate(el, csv, host());
    expect(el.querySelector<HTMLElement>(".read-line")!.hidden).toBe(true);
  });
});

describe("signing out", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("main"); document.body.append(root); });
  afterEach(() => { root.remove(); document.querySelector(".backdrop")?.remove(); });

  it("says Signed out, not that Discogs asked again", () => {
    mountCrate(root, fixtureCrate(), host(), { signIn: true, reason: "signedOut" });
    expect(root.querySelector(".banner")!.textContent).toContain("Signed out. Your crate and marks are still here.");
    expect(root.querySelector(".banner")!.textContent).not.toContain("asked");
  });

  it("still says Discogs asked when the session lapsed", () => {
    mountCrate(root, fixtureCrate(), host(), { signIn: true });
    expect(root.querySelector(".banner")!.textContent).toContain("Discogs asked to sign in again");
  });

  it("the sheet links to your Discogs contributions only while signed in", () => {
    mountCrate(root, fixtureCrate(), host());
    root.querySelector<HTMLElement>(".contribute")!.click();
    expect(document.querySelector(".sheet-foot a")?.getAttribute("href")).toContain("discogs.com/contributions?user=digger");
    document.querySelector<HTMLElement>(".sheet-head button")!.click();
    const view = mountCrate(root, fixtureCrate(), host(), { signIn: true, reason: "signedOut" });
    view.el.querySelector<HTMLElement>(".contribute")!.click();
    expect(document.querySelector(".sheet-foot a")).toBeNull();
  });
});

describe("the sign-in button when sign-in is off", () => {
  it("stays on the page, can be reached, says why, and does nothing", () => {
    const root = document.createElement("main");
    document.body.append(root);
    renderWelcome(root, { codeCount: 5, signInNote: "Sign-in isn’t switched on here yet.", notice: null, onCSV() {} });
    const b = root.querySelector<HTMLButtonElement>(".primary")!;
    expect(b.tagName).toBe("BUTTON");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.disabled).toBe(false); // still focusable
    expect(b.tabIndex).toBe(0);
    expect(root.querySelector(`#${b.getAttribute("aria-describedby")}`)!.textContent).toContain("isn’t switched on");
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    b.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    root.remove();
  });

  it("is a normal link when sign-in is on", () => {
    const root = document.createElement("main");
    renderWelcome(root, { codeCount: 5, signInNote: null, notice: null, onCSV() {} });
    const a = root.querySelector<HTMLAnchorElement>("a.primary")!;
    expect(a.getAttribute("href")).toBe("/auth/start");
    expect(a.hasAttribute("aria-disabled")).toBe(false);
  });
});

describe("the detail panel and the sheet as dialogs", () => {
  let root: HTMLElement;
  let footer: HTMLElement;
  let crate: Crate;
  const inert = (e: Element | null) => !!e?.hasAttribute("inert");
  beforeEach(() => {
    footer = document.createElement("footer");
    footer.innerHTML = '<a href="https://example.test/">Source</a>';
    root = document.createElement("main");
    document.body.append(root, footer);
    crate = fixtureCrate();
  });
  afterEach(() => { root.remove(); footer.remove(); document.querySelector(".backdrop")?.remove(); narrow(false); });

  it("beside the grid the panel is not modal", () => {
    narrow(false);
    mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    expect(inert(root.querySelector(".crate-main"))).toBe(false);
    expect(root.querySelector("aside")!.hasAttribute("aria-modal")).toBe(false);
  });

  it("full screen it is a dialog: the page behind is inert, Tab stays inside, Esc closes and gives focus back", () => {
    narrow(true);
    mountCrate(root, crate, host());
    const tile = root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!;
    tile.focus();
    tile.click();
    const aside = root.querySelector<HTMLElement>("aside")!;
    expect(aside.getAttribute("role")).toBe("dialog");
    expect(aside.getAttribute("aria-modal")).toBe("true");
    expect(inert(root.querySelector(".crate-main"))).toBe(true);
    expect(inert(footer)).toBe(true);
    expect(inert(aside)).toBe(false);

    const all = [...aside.querySelectorAll<HTMLElement>("button, a[href], input, select")].filter((n) => !n.closest("[hidden]"));
    all[all.length - 1].focus();
    press("Tab");
    expect(document.activeElement).toBe(all[0]);
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(all[all.length - 1]);

    press("Escape");
    expect(inert(root.querySelector(".crate-main"))).toBe(false);
    expect(inert(footer)).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('.tile[data-id="6653190"]'));
  });

  it("leaving the crate screen while the panel is open puts the page back", () => {
    narrow(true);
    const view = mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    expect(inert(footer)).toBe(true);
    view.dispose();
    expect(inert(footer)).toBe(false);
  });

  it("narrowing with focus on a tile moves focus into the panel; widening lets the page back", () => {
    narrow(false);
    mountCrate(root, crate, host());
    const tile = root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!;
    tile.focus();
    tile.click();
    narrow(true);
    tile.focus(); // focus is back in the grid, as after a rotation
    window.dispatchEvent(new Event("resize"));
    expect(inert(root.querySelector(".crate-main"))).toBe(true);
    expect(root.querySelector("aside")!.contains(document.activeElement)).toBe(true);
    narrow(false);
    window.dispatchEvent(new Event("resize"));
    expect(inert(root.querySelector(".crate-main"))).toBe(false);
    expect(inert(footer)).toBe(false);
    expect(root.querySelector("aside")!.hasAttribute("aria-modal")).toBe(false);
  });

  const resize = (on: boolean) => { narrow(on); window.dispatchEvent(new Event("resize")); };

  it("a sheet over the full-screen panel keeps the footer inert when the window widens, until it closes", () => {
    resize(true);
    mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    root.querySelector<HTMLElement>(".contribute")!.click();
    expect(inert(footer)).toBe(true);
    resize(false); // the panel lets go, the sheet still holds the page
    expect(inert(footer)).toBe(true);
    expect(inert(root)).toBe(true);
    press("Escape");
    expect(document.querySelector(".sheet")).toBeNull();
    expect(inert(footer)).toBe(false);
    expect(inert(root)).toBe(false);
    expect(inert(root.querySelector(".crate-main"))).toBe(false);
  });

  it("a sheet opened wide, then the window narrows: closing the sheet leaves the panel's hold in place", () => {
    resize(false);
    mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    root.querySelector<HTMLElement>(".contribute")!.click();
    resize(true);
    expect(inert(footer)).toBe(true);
    press("Escape"); // closes the sheet
    expect(document.querySelector(".sheet")).toBeNull();
    expect(inert(footer)).toBe(true);
    expect(inert(root.querySelector(".crate-main"))).toBe(true);
    expect(inert(root)).toBe(false);
    press("Escape"); // now the panel
    expect(inert(footer)).toBe(false);
    expect(inert(root.querySelector(".crate-main"))).toBe(false);
  });

  it("sheet open wide over the panel, window narrows, sheet closes: focus lands in the panel, not on the page", () => {
    resize(false);
    mountCrate(root, crate, host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    const open = root.querySelector<HTMLElement>(".contribute")!;
    open.focus();
    open.click();
    resize(true);
    expect(document.activeElement!.closest(".sheet")).not.toBeNull(); // narrowing didn't pull focus out of the sheet
    press("Escape");
    expect(document.querySelector(".sheet")).toBeNull();
    expect(document.activeElement).toBe(root.querySelector("aside"));
  });

  it("the sheet makes the page inert, traps Tab, and Done gives focus back to Contribute", () => {
    mountCrate(root, crate, host());
    const open = root.querySelector<HTMLElement>(".contribute")!;
    open.focus();
    open.click();
    const sheet = document.querySelector<HTMLElement>(".sheet")!;
    expect(inert(root)).toBe(true);
    expect(inert(footer)).toBe(true);
    expect(inert(document.querySelector(".backdrop"))).toBe(false);
    const all = [...sheet.querySelectorAll<HTMLElement>("button, a[href]")];
    all[all.length - 1].focus();
    press("Tab");
    expect(document.activeElement).toBe(all[0]);
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(all[all.length - 1]);
    press("Escape");
    expect(document.querySelector(".sheet")).toBeNull();
    expect(inert(root)).toBe(false);
    expect(inert(footer)).toBe(false);
    expect(document.activeElement).toBe(open);
  });
});

describe("saving on the way out", () => {
  it("a change typed a moment ago is saved when the page is hidden, once", () => {
    vi.useFakeTimers();
    const root = document.createElement("main");
    document.body.append(root);
    let saves = 0;
    mountCrate(root, fixtureCrate(), host({ save() { saves++; } }));
    root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
    const addr = root.querySelector<HTMLInputElement>('[data-act="crowd-address"]')!;
    addr.value = "bandcamp.com/yum";
    addr.dispatchEvent(new Event("input"));
    expect(saves).toBe(0);
    window.dispatchEvent(new Event("pagehide"));
    expect(saves).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(saves).toBe(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(saves).toBe(1); // nothing waiting
    vi.useRealTimers();
    root.remove();
  });
});

describe("Data provided by Discogs", () => {
  it("sits under every record's title, links to its release page, and carries no nofollow", () => {
    const root = document.createElement("main");
    mountCrate(root, fixtureCrate(), host());
    for (const id of [6653190, 575780]) {
      root.querySelector<HTMLElement>(`.tile[data-id="${id}"]`)!.click();
      const a = root.querySelector<HTMLAnchorElement>(".who .credit a")!;
      expect(a.textContent).toBe("Data provided by Discogs");
      expect(a.getAttribute("href")).toBe(`https://www.discogs.com/release/${id}`);
      expect(a.getAttribute("rel")).toBe("noopener");
    }
  });

  it("the evidence line from the notes links to the same page, also without nofollow", () => {
    const root = document.createElement("main");
    mountCrate(root, fixtureCrate(), host());
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    const a = root.querySelector<HTMLAnchorElement>(".evidence a.source")!;
    expect(a.textContent).toContain("Data provided by Discogs");
    expect(a.getAttribute("href")).toBe("https://www.discogs.com/release/6653190");
    expect(a.getAttribute("rel") ?? "").not.toMatch(/nofollow/);
  });
});

describe("sending to Discogs", () => {
  let root: HTMLElement;
  let crate: Crate;
  let open: ReturnType<typeof vi.spyOn>;
  const panel = () => root.querySelector<HTMLElement>("aside.detail")!;
  const byAct = (a: string) => panel().querySelector<HTMLElement>(`[data-act="${a}"]`)!;
  beforeEach(() => {
    root = document.createElement("main");
    document.body.append(root);
    crate = fixtureCrate();
    mountCrate(root, crate, host());
    open = vi.spyOn(window, "open").mockImplementation(() => null);
    root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
  });
  afterEach(() => { root.remove(); open.mockRestore(); });

  it("starts the copy before it opens the edit page", async () => {
    const write = vi.fn(async () => {});
    clipboard(write);
    byAct("send").click();
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
  });

  it("a copy that fails on a card already sent shows the line again, and Undo clears that", async () => {
    clipboard(async () => {});
    byAct("send").click();
    await settle();
    expect(panel().textContent).toContain("Added to Discogs");
    clipboard(async () => { throw new Error("no"); });
    byAct("send").click();
    await settle();
    const card = panel().querySelector(".contribute-card.copy-failed")!;
    expect(card.querySelector(".note-line")!.textContent).toBe("Includes a download card.");
    expect(card.querySelector(".copy-hint")!.textContent).toContain("Couldn’t copy the line.");
    expect(crate.states[575780].sentToDiscogs).not.toBeNull(); // stays sent

    byAct("unsend").click();
    expect(crate.states[575780].sentToDiscogs).toBeNull();
    expect(panel().querySelector(".copy-failed")).toBeNull();
    expect(panel().querySelector(".copy-hint")).toBeNull();
    expect(panel().textContent).toContain("Help the next collector");
  });

  it("a sent card keeps its first date when the edit page is opened again", async () => {
    clipboard(async () => {});
    byAct("send").click();
    await settle();
    crate.states[575780] = { ...crate.states[575780], sentToDiscogs: "2026-11-01" };
    byAct("send").click();
    await settle();
    expect(crate.states[575780].sentToDiscogs).toBe("2026-11-01");
  });
});
