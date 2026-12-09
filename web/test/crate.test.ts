// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import verdicts from "../../fixtures/verdicts.json";
import { correctionsFor } from "../page/contributions";
import { counts, mountCrate, shown, toAddCount, type CrateHost } from "../page/crate";
import { verdictOf, type Crate } from "../page/store";
import { blank, fixtureCrate, host, mark } from "./crate-fixture";
import { today } from "../page/ui";
import { csvSignInFlag } from "../page/signedout";
import type { RecordState, Verdict, VinylRecord } from "../src/shared/types";

const RANK: Record<Verdict["type"], number> = { confirmed: 0, likely: 1, unknown: 2, noSign: 3 };
const ids = (rs: VinylRecord[]) => rs.map((r) => r.id);

describe("shown", () => {
  let crate: Crate;
  beforeEach(() => { crate = fixtureCrate(); });

  it("codes waiting leaves out unsleeved records", () => {
    const list = shown(crate, "confirmed", "");
    expect(list).toHaveLength(14);
    expect(ids(list)).not.toContain(319375);
    expect(ids(list)).not.toContain(1022035);
    expect(ids(list)).not.toContain(3406620);
    expect(ids(list)).toContain(575780);
    for (const r of list) expect(verdictOf(crate, r.id).type).toBe("confirmed");
  });

  it("unsleeved shows only redeemed records", () => {
    expect(ids(shown(crate, "redeemed", ""))).toEqual([1022035, 319375]); // both confirmed now; newer first
  });

  it("likely leaves out redeemed and confirmed", () => {
    const list = shown(crate, "likely", "");
    expect(list).toHaveLength(24);
    for (const r of list) expect(verdictOf(crate, r.id).type).toBe("likely");
  });

  it("sorts by verdict rank, then newest added first, undated last", () => {
    const list = shown(crate, "all", "");
    expect(list).toHaveLength(55);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const ra = RANK[verdictOf(crate, a.id).type], rb = RANK[verdictOf(crate, b.id).type];
      expect(ra).toBeLessThanOrEqual(rb);
      if (ra === rb) expect((a.dateAdded ?? "") >= (b.dateAdded ?? "")).toBe(true);
    }
    const likely = shown(crate, "likely", "");
    expect(likely.at(-1)!.id).toBe(4376015);
  });

  it("search matches title, artist or main label, any case, trimmed", () => {
    expect(ids(shown(crate, "all", "WILCO"))).toEqual([8995675]); // artist
    expect(ids(shown(crate, "all", "  neon BIBLE "))).toEqual([1022035]); // title
    expect(ids(shown(crate, "all", "\n\u00a0neon BIBLE\r\n"))).toEqual([1022035]); // any whitespace
    expect(ids(shown(crate, "all", "dagored"))).toEqual([319375]); // label
    expect(shown(crate, "confirmed", "dagored")).toEqual([]); // the filter still applies
    expect(shown(crate, "all", "nothing like this")).toEqual([]);
  });
});

describe("counts", () => {
  it("matches a hand count", () => {
    expect(counts(fixtureCrate())).toEqual({ confirmed: 16, waiting: 14, likely: 24, redeemed: 2, total: 55 });
  });

  it("an empty crate counts nothing", () => {
    const c = counts({ ...fixtureCrate(), records: [], indexVerdicts: {}, states: {} });
    expect(c.total).toBe(0);
    expect(c.waiting).toBe(0);
  });

  it("the Contribute badge counts codes still to add", () => {
    const crate = fixtureCrate();
    expect(toAddCount(crate)).toBe(2); // 1022035 and 575780: found where Discogs said nothing
    crate.states[575780] = mark({ foundIt: true, sentToDiscogs: "2026-12-07", sentWhat: "code" });
    expect(toAddCount(crate)).toBe(1);
  });
});

describe("export", () => {
  it("keeps only marks that tell the index something new", () => {
    const list = correctionsFor(fixtureCrate(), "2026-12-07");
    expect(list.map((c) => c.release_id).sort((a, b) => a - b)).toEqual([575780, 1022035, 3406620]);
    expect(list.every((c) => c.reported_on === "2026-12-07")).toBe(true);
  });
});

describe("render", () => {
  const empty = (source: Crate["source"]): Crate => ({
    source, user: source === "discogs" ? "digger" : null, records: [], indexVerdicts: {}, live: {}, states: {}, meta: null,
  });
  const buttons = (root: HTMLElement) => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());

  it("an empty signed-in crate offers Read Collection Again", () => {
    const root = document.createElement("main");
    let read = 0;
    mountCrate(root, empty("discogs"), host({ readAgain: () => { read++; } }));
    expect(root.textContent).toContain("Nothing in this crate yet.");
    const b = [...root.querySelectorAll<HTMLButtonElement>(".empty button.primary")];
    expect(b.map((x) => x.textContent)).toEqual(["Read Collection Again"]);
    b[0].click();
    expect(read).toBe(1);
    expect(root.querySelector(".grid")?.children.length ?? 0).toBe(0);
  });

  it("an empty CSV crate offers Drop your CSV", () => {
    const root = document.createElement("main");
    mountCrate(root, empty("csv"), host());
    expect(root.textContent).toContain("Nothing in this crate yet.");
    expect(buttons(root.querySelector(".empty")!)).toContain("Drop your CSV");
  });

  it("an empty filter says the Mac's line and offers the whole crate", () => {
    const root = document.createElement("main");
    const crate = fixtureCrate();
    crate.states = {};
    for (const id of Object.keys(crate.indexVerdicts)) crate.indexVerdicts[+id] = { verdict: { type: "noSign" }, labelCoded: 0 };
    const view = mountCrate(root, crate, host());
    expect(root.textContent).toContain("No confirmed codes in this collection. Have a look at the likely ones.");
    const whole = [...root.querySelectorAll<HTMLButtonElement>(".empty button")].find((b) => b.textContent === "Show the whole crate")!;
    whole.click();
    view.flush();
    expect(root.querySelectorAll(".grid .tile")).toHaveLength(55);
  });

  it("tickets show in the whole crate only, where they tell records apart", () => {
    const root = document.createElement("main");
    const view = mountCrate(root, fixtureCrate(), host());
    expect(root.querySelectorAll(".grid .tile").length).toBeGreaterThan(0);
    expect(root.querySelectorAll(".grid .ticket")).toHaveLength(0); // Codes waiting: every tile would carry one
    root.querySelector<HTMLElement>(".chip:last-child")!.click(); // Whole crate
    view.flush();
    const tickets = [...root.querySelectorAll(".grid .ticket")].map((t) => t.textContent);
    expect(tickets).toContain("CODE INSIDE");
    expect(tickets).toContain("MAYBE A CODE");
    expect(root.querySelectorAll(".grid .ticket:not(.outline) svg")).toHaveLength(0); // no decoration on the ticket
    expect(root.querySelector(".crate-head .ring")).toBeNull(); // the count says it; no unlabelled percent
  });

  it("a live result adds its tile and keeps the others as they are", () => {
    const root = document.createElement("main");
    const crate = fixtureCrate();
    const view = mountCrate(root, crate, host());
    const before = [...root.querySelectorAll<HTMLElement>(".grid .tile")];
    expect(before).toHaveLength(14);
    crate.live[39200812] = { type: "confirmed", detection: { kind: "notes", snippet: "Includes download card.", spots: ["card"], redeemURL: null, expiry: null, bandcamp: false } };
    view.refresh();
    view.flush();
    const after = [...root.querySelectorAll<HTMLElement>(".grid .tile")];
    expect(after).toHaveLength(15);
    expect(before.every((t) => after.includes(t))).toBe(true);
  });

  it("a mark redraws only that record's tile", () => {
    const root = document.createElement("main");
    const crate = fixtureCrate();
    const view = mountCrate(root, crate, host());
    const tileOf = (id: number) => root.querySelector<HTMLElement>(`.tile[data-id="${id}"]`)!;
    const other = tileOf(4582915), marked = tileOf(6653190);
    crate.states[6653190] = mark({ redeemed: true, foundIt: true });
    view.update({ notice: null });
    expect(tileOf(4582915)).toBe(other);
    expect(tileOf(6653190)).toBeNull(); // unsleeved now, so it leaves "Codes waiting"
    expect(marked.isConnected).toBe(false);
  });

  it("the detail panel walks a record from code to unsleeved", async () => {
    const root = document.createElement("main");
    document.body.append(root);
    const crate = fixtureCrate();
    let saved = 0;
    const asked: string[] = [];
    mountCrate(root, crate, host({
      save: () => { saved++; },
      labelHosts: async (id, name) => { asked.push(`${id}|${name}`); return [{ host: "bandcamp.com", releases: 2, url: "https://bandcamp.com/yum" }]; },
    }));
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    const panel = root.querySelector<HTMLElement>("aside.detail")!;
    expect(panel.textContent).toContain("Redeem it");
    expect(panel.textContent).toContain("Got the card? Add its address");
    expect(panel.textContent).toContain("Filing into Roon is in the Mac app.");
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toHaveLength(1);
    expect(panel.querySelector(".hosts")!.textContent).toContain("bandcamp.com (2)");

    const input = panel.querySelector<HTMLInputElement>(".address input")!;
    input.value = "bandcamp.com/yum";
    input.dispatchEvent(new Event("input"));
    panel.querySelector<HTMLButtonElement>(".address button")!.click();
    expect(crate.states[6653190].redeemAt).toBe("https://bandcamp.com/yum");
    expect(panel.textContent).toContain("Redeem at bandcamp.com/yum");
    expect(panel.textContent).toContain("From your card.");
    expect(panel.textContent).toContain("Help the next collector");

    const unsleeve = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Mark as unsleeved")!;
    unsleeve.click();
    expect(crate.states[6653190].redeemed).toBe(true);
    expect(crate.states[6653190].foundIt).toBe(true);
    expect(saved).toBe(2);
    expect([...panel.querySelectorAll("button")].some((b) => b.textContent === "Unsleeved! Undo")).toBe(true);
    root.remove();
  });

  it("a record with no sign names how often its label had codes", () => {
    const root = document.createElement("main");
    const crate = fixtureCrate();
    const view = mountCrate(root, crate, host());
    root.querySelectorAll<HTMLButtonElement>(".chip")[3].click();
    view.flush();
    const id = verdicts.cases.find((c) => c.expected.verdict.type === "noSign" && c.expected.labelCoded > 0 && c.record.id !== 575780)!.record.id;
    root.querySelector<HTMLElement>(`.tile[data-id="${id}"]`)!.click();
    expect(root.querySelector("aside.detail")!.textContent).toMatch(/Discogs notes mention a code on \d+ other .+ vinyl releases?\./);
  });
});

describe("focus and clicks survive a redraw", () => {
  let root: HTMLElement;
  let crate: Crate;
  let view: ReturnType<typeof mountCrate>;
  const copied: string[] = [];
  let open: ReturnType<typeof vi.spyOn>;
  const press = (key: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  const panel = () => root.querySelector<HTMLElement>("aside.detail")!;
  const byAct = (a: string) => panel().querySelector<HTMLElement>(`[data-act="${a}"]`)!;
  const clipboard = (writeText: ((t: string) => Promise<void>) | undefined) =>
    Object.defineProperty(navigator, "clipboard", { value: writeText ? { writeText } : undefined, configurable: true });
  const settle = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    root = document.createElement("main");
    document.body.append(root);
    crate = fixtureCrate();
    view = mountCrate(root, crate, host());
    copied.length = 0;
    clipboard(async (t) => { copied.push(t); });
    open = vi.spyOn(window, "open").mockImplementation(() => null);
  });
  afterEach(() => { root.remove(); open.mockRestore(); });

  it("a mark keeps focus on the redrawn control, Esc still closes, focus goes back to the tile", () => {
    const tile = root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!;
    tile.focus();
    tile.click();
    const found = byAct("found");
    found.focus();
    found.click();
    expect(crate.states[6653190].foundIt).toBe(true);
    const now = document.activeElement as HTMLElement;
    expect(now).not.toBe(found); // the panel was rebuilt…
    expect(now.isConnected).toBe(true);
    expect(now.dataset.act).toBe("found"); // …and focus is on the new button
    press("Escape");
    expect(root.querySelector(".crate-screen.has-detail")).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.tile[data-id="6653190"]'));
  });

  it("Mark as unsleeved keeps focus on its Undo", () => {
    root.querySelector<HTMLElement>('.tile[data-id="6653190"]')!.click();
    const b = byAct("unsleeve");
    b.focus();
    b.click();
    expect((document.activeElement as HTMLElement).textContent).toBe("Unsleeved! Undo");
  });

  it("arrowing through the spot picker saves each step without rebuilding it", () => {
    root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
    const pick = byAct("spot") as HTMLSelectElement;
    pick.focus();
    for (const spot of ["sticker", "obi"]) {
      pick.value = spot;
      pick.dispatchEvent(new Event("change"));
      expect(pick.isConnected).toBe(true);
      expect(document.activeElement).toBe(pick);
    }
    expect(crate.states[575780].spot).toBe("obi");
    expect(panel().querySelector(".note-line")!.textContent).toBe("Download code printed on the obi.");
  });

  it("typing an address, then clicking Add it to Discogs, sends on the first click", async () => {
    root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
    const addr = byAct("crowd-address") as HTMLInputElement;
    const send = byAct("send");
    addr.focus();
    addr.value = "bandcamp.com/yum";
    addr.dispatchEvent(new Event("input"));
    addr.dispatchEvent(new Event("change")); // the blur from pressing the button
    addr.blur();
    expect(send.isConnected).toBe(true); // nothing was rebuilt under the pointer
    send.click();
    expect(open).toHaveBeenCalledWith("https://www.discogs.com/release/edit/575780", "_blank", "noopener,noreferrer");
    await settle();
    expect(copied).toEqual(["Includes a download card. Redeem at https://bandcamp.com/yum."]);
    expect(crate.states[575780]).toMatchObject({ redeemAt: "https://bandcamp.com/yum", sentToDiscogs: today(), sentWhat: "code" });
    expect(panel().textContent).toContain("Added to Discogs");
  });

  it("Copy puts the line on the clipboard without marking it sent", async () => {
    root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
    byAct("copy-note").click();
    await settle();
    expect(copied).toEqual(["Includes a download card."]);
    expect(open).not.toHaveBeenCalled();
    expect(crate.states[575780].sentToDiscogs ?? null).toBeNull();
    expect(byAct("copy-note").textContent).toContain("Copied");
  });

  for (const how of ["refused", "missing"] as const) {
    it(`a copy that is ${how} keeps the card and shows the line to copy`, async () => {
      clipboard(how === "refused" ? async () => { throw new Error("no"); } : undefined);
      root.querySelector<HTMLElement>('.tile[data-id="575780"]')!.click();
      byAct("send").click();
      await settle();
      expect(open).toHaveBeenCalledTimes(1);
      expect(crate.states[575780].sentToDiscogs).toBeNull();
      const card = panel().querySelector(".contribute-card.copy-failed")!;
      expect(card.textContent).toContain("Help the next collector");
      expect(card.querySelector(".note-line")!.textContent).toBe("Includes a download card.");
      expect(card.querySelector(".copy-hint")!.textContent).toContain("Couldn’t copy the line.");
      clipboard(async (t) => { copied.push(t); });
      byAct("send").click();
      await settle();
      expect(crate.states[575780].sentToDiscogs).toBe(today());
      expect(panel().querySelector(".copy-failed")).toBeNull();
    });
  }

  it("a live run leaves the open menu, and focus in it, alone", () => {
    const menu = root.querySelector<HTMLElement>(".menu")!;
    const toggle = menu.querySelector<HTMLButtonElement>(".menu-button")!;
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const forget = [...menu.querySelectorAll<HTMLElement>(".menu-item")].find((b) => b.textContent === "Forget this crate")!;
    forget.focus();
    crate.live[39200812] = { type: "noSign" };
    view.refresh();
    view.flush();
    expect(forget.isConnected).toBe(true);
    expect(document.activeElement).toBe(forget);
    press("Escape");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(menu.querySelector<HTMLElement>(".menu-pop")!.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it("Esc closes the sheet first, even after a redraw inside it", async () => {
    root.querySelector<HTMLElement>(".contribute")!.click();
    const sheet = document.querySelector<HTMLElement>(".sheet")!;
    const send = sheet.querySelector<HTMLElement>('[data-act="send:575780"]')!;
    send.focus();
    send.click();
    await settle();
    expect((document.activeElement as HTMLElement).dataset.act).toBe("unsend:575780");
    press("Escape");
    expect(document.querySelector(".sheet")).toBeNull();
  });
});

describe("a record newer than the index", () => {
  const AFTER = "Added to Discogs after the December 2026 index";
  const newer = (source: Crate["source"]): Crate => {
    const c = fixtureCrate();
    const r = { ...c.records[0], id: 39000001, title: "Brand New" };
    c.source = source;
    c.user = source === "discogs" ? "digger" : null;
    c.records = [r];
    c.states = {};
    c.indexVerdicts = { [r.id]: { verdict: { type: "unknown", reason: AFTER }, labelCoded: 0 } };
    return c;
  };
  const open = (c: Crate, opts: Parameters<typeof mountCrate>[3]) => {
    const root = document.createElement("main");
    document.body.append(root);
    const view = mountCrate(root, c, host(), { ...opts });
    root.querySelector<HTMLElement>(".chip:last-child")!.click(); // Whole crate
    view.flush();
    root.querySelector<HTMLElement>(".tile")!.click();
    view.flush();
    const text = root.querySelector(".verdict")!.textContent!;
    return { root, text, view };
  };
  afterEach(() => { document.body.innerHTML = ""; });

  it("signed in: says it gets a live check", () => {
    const { text } = open(newer("discogs"), {});
    expect(text).toContain(`${AFTER}. It gets a live check from Discogs while this page is open.`);
  });

  it("a CSV crate: asks to sign in, with a link that brings the marks along", () => {
    const { root, text } = open(newer("csv"), {});
    expect(text).toContain(`${AFTER}.`);
    expect(text).toContain("Sign in with Discogs to check it. Your marks come with you.");
    expect(text).not.toContain("live check");
    const a = root.querySelector<HTMLAnchorElement>(".verdict a")!;
    expect(a.getAttribute("href")).toBe("/auth/start");
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    vi.stubGlobal("localStorage", storage);
    try {
      a.addEventListener("click", (e) => e.preventDefault()); // happy-dom would navigate
      a.click();
      expect(csvSignInFlag.get()).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("a CSV whose marks came from a Discogs account: says which account keeps them", () => {
    const c = newer("csv");
    c.marksOf = "digger";
    const { text } = open(c, {});
    expect(text).toContain("Sign in with Discogs to check it. Your marks come with you when you sign in as digger.");
  });

  it("a CSV crate in a browser that won't keep it: no promise about the marks", () => {
    const { text } = open(newer("csv"), { kept: false });
    expect(text).toContain("Sign in with Discogs to check it.");
    expect(text).not.toContain("Your marks come with you.");
  });

  it("signed out: asks to sign in too", () => {
    const { text } = open(newer("discogs"), { signIn: true });
    expect(text).toContain("Sign in with Discogs to check it.");
  });

  it("sign-in switched off here: says so, with no link", () => {
    const { root, text } = open(newer("csv"), { signInOn: false });
    expect(text).toContain("Sign-in isn’t switched on here.");
    expect(root.querySelector(".verdict a")).toBeNull();
  });

  it("the panel follows when sign-in turns out to be off", () => {
    const { root, view } = open(newer("csv"), {});
    view.update({ signInOn: false });
    expect(root.querySelector(".verdict")!.textContent).toContain("Sign-in isn’t switched on here.");
  });
});
