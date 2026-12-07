/** The crate: header, filter chips, the grid of sleeves and the detail panel (CrateView.swift). */
import { closeContributions, contributionsOpen, onSheetClosed, openContributions, redrawContributions } from "./contributions";
import { detailKey, renderDetail } from "./detail";
import { trapTab, makeInert } from "./focus";
import { buildHeader } from "./header";
import { counts, shown, stateOf, subtitle, type CrateHost, type CrateOptions, type Ctx, type Filter } from "./model";
import { coverArt, coverColor, isColoured, lookOf, stamp, ticket, vinylDisc } from "./pieces";
import { verdictOf, type Crate } from "./store";
import { button, el, icon, rebuild } from "./ui";

export { counts, shown, toAddCount, type CrateHost, type CrateOptions, type Counts, type Filter } from "./model";

/** What a collector has open, kept across a remount (the crate read again while the page is open). */
export interface ViewState {
  selected: number | null;
  filter: Filter;
  search: string;
  /** The page's and the panel's scroll positions. */
  scrollY: number;
  panelScroll: number;
  /** Keyboard focus was in the panel. */
  focusInPanel: boolean;
}

export interface CrateView {
  /** What is open now, to give back to mountCrate after the crate is replaced. */
  state(): ViewState;
  readonly crate: Crate;
  readonly el: HTMLElement;
  /** Let go of the page behind the panel (when the crate screen is replaced). */
  dispose(): void;
  /** Redraw on the next frame (live results, marks). Unchanged tiles are kept. */
  refresh(): void;
  /** Draw now (tests, and before a screenshot). */
  flush(): void;
  update(o: Partial<CrateOptions>): void;
}

/** CrateView.empty: the Mac's line for a filter with nothing in it. */
function emptyLine(filter: Filter, confirmed: number): string {
  if (filter === "redeemed") return "Nothing unsleeved yet. Redeem your first code and it lands here.";
  if (filter === "confirmed") return confirmed > 0 ? "No codes waiting. Every confirmed code is redeemed!" : "No confirmed codes in this collection. Have a look at the likely ones.";
  if (filter === "likely") return "No likely codes. Your crate is either very vintage or very tidy.";
  return "Nothing here.";
}

/** A tile's look: when this is unchanged the tile is kept as it is. */
const tileKey = (c: Crate, id: number) => `${verdictOf(c, id).type}|${stateOf(c, id).redeemed}`;

/**
 * The screen on show. One set of listeners on the document serves whichever crate is mounted,
 * so mounting again never stacks them up.
 */
let current: {
  escape(): boolean;
  tab(e: KeyboardEvent): boolean;
  outside(target: Node): void;
  flush(): void;
  syncModal(): void;
  refocus(): void;
  dispose(): void;
} | null = null;
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && current?.escape()) e.preventDefault();
    else if (e.key === "Tab" && !contributionsOpen()) current?.tab(e);
  });
  document.addEventListener("click", (e) => current?.outside(e.target as Node));
  // A change typed a moment ago is saved when the page goes away, not lost to the 300 ms wait.
  window.addEventListener("pagehide", () => current?.flush());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") current?.flush(); });
  window.addEventListener("resize", () => current?.syncModal());
  onSheetClosed(() => current?.refocus());
}

/** The detail panel covers the page on narrow screens; then it is modal. Beside the grid it is not. */
const overlay = (): boolean => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

export function mountCrate(root: HTMLElement, crate: Crate, host: CrateHost, opts: Partial<CrateOptions> = {}, restore?: ViewState): CrateView {
  current?.dispose();
  const o: CrateOptions = { signIn: false, reason: "lapsed", notice: null, summary: null, signInOn: true, kept: true, ...opts };
  let filter: Filter = restore?.filter ?? "confirmed";
  let search = restore?.search ?? "";
  let selected: number | null = restore?.selected != null && crate.records.some((r) => r.id === restore.selected) ? restore.selected : null;
  let frame = 0;
  const tiles = new Map<number, { node: HTMLElement; key: string }>();
  let order: number[] = [];
  let detailShown: { id: number; key: string } | null = null;
  const byId = new Map(crate.records.map((r) => [r.id, r]));

  let saveSoon: ReturnType<typeof setTimeout> | undefined;
  let savePending = false;
  let releaseInert: (() => void) | null = null;
  const drawn = { empty: "" };

  const ctx: Ctx = {
    crate, host,
    changed() { clearTimeout(saveSoon); savePending = false; host.save(); draw(); redrawContributions(); },
    quiet(id) {
      clearTimeout(saveSoon);
      savePending = true;
      saveSoon = setTimeout(() => { savePending = false; host.save(); }, 300);
      if (detailShown?.id === id) detailShown.key = detailKey(ctx, id);
      draw();
    },
    select(id) {
      const was = selected;
      const hadFocus = aside.contains(document.activeElement) || document.activeElement === document.body;
      selected = id;
      draw();
      if (id != null) aside.focus({ preventScroll: true });
      else if (was != null && hadFocus) {
        const back = tiles.get(was)?.node;
        (back?.isConnected ? back : header.searchBox).focus({ preventScroll: true });
      }
    },
    openContributions: () => openContributions(ctx),
    signedIn: () => crate.source === "discogs" && !!crate.user && !o.signIn,
    signInOn: () => o.signInOn,
    kept: () => o.kept,
  };

  // Header, built once so the search keeps its focus; draw() only sets numbers.
  const header = buildHeader({
    crate, host,
    onFilter(f) { filter = f; draw(); },
    onSearch(q) { search = q; draw(); },
    openContributions: () => openContributions(ctx),
  });
  const head = header.el;

  const empty = el("div", "empty");
  const grid = el("div", "grid");
  grid.id = "crate"; // where the skip link lands
  grid.tabIndex = -1;
  const main = el("div", "crate-main", head, empty, grid);
  const aside = el("aside", "detail");
  aside.tabIndex = -1;
  aside.setAttribute("aria-label", "Record");
  const screen = el("div", "crate-screen", main, aside);
  root.replaceChildren(screen);
  const mine = {
    escape() {
      if (contributionsOpen() || !screen.isConnected) return false;
      if (header.menuOpen()) { header.setMenu(false, true); return true; }
      if (selected == null) return false;
      ctx.select(null);
      return true;
    },
    tab: (e: KeyboardEvent) => !!releaseInert && screen.isConnected && trapTab(aside, e),
    outside(target: Node) { if (header.menuOpen() && !header.menu.contains(target)) header.setMenu(false); },
    flush() { if (savePending) { clearTimeout(saveSoon); savePending = false; host.save(); } },
    syncModal,
    /** The sheet closed and its opener sits behind the full-screen panel: focus would drop to the page. */
    refocus() {
      const a = document.activeElement;
      if (releaseInert && (!a || a === document.body || a.closest("[inert]"))) aside.focus({ preventScroll: true });
    },
    dispose() { releaseInert?.(); releaseInert = null; },
  };
  current = mine;
  listen();

  /** Narrow screens: the open panel is a dialog, and the page behind it is out of reach. */
  function syncModal(): void {
    const want = selected != null && overlay() && screen.isConnected;
    if (want && !releaseInert) {
      releaseInert = makeInert([main, ...document.querySelectorAll("footer, .skip")]);
      aside.setAttribute("role", "dialog");
      aside.setAttribute("aria-modal", "true");
      // Narrowing with focus in the grid would drop it to the page: bring it into the panel.
      if (!contributionsOpen() && !aside.contains(document.activeElement)) aside.focus({ preventScroll: true });
    } else if (!want && releaseInert) {
      releaseInert();
      releaseInert = null;
      aside.removeAttribute("role");
      aside.removeAttribute("aria-modal");
    }
  }

  /** Built again only when its line or button would change. */
  function drawEmpty(list: number): void {
    const searching = search.trim() !== "";
    const key = crate.records.length === 0 ? `none|${crate.source}|${crate.user}|${o.signIn}`
      : list > 0 ? "" : `${filter}|${searching}|${emptyLine(filter, counts(crate).confirmed)}`;
    if (drawn.empty === key && (key !== "" || empty.hidden)) return;
    drawn.empty = key;
    empty.replaceChildren();
    empty.hidden = true;
    if (crate.records.length === 0) {
      empty.hidden = false;
      empty.append(icon("ticket", "icon big gold"), el("p", null, "Nothing in this crate yet."));
      if (crate.source === "discogs" && crate.user && !o.signIn) {
        empty.append(button("primary", "Read Collection Again", () => host.readAgain()));
      } else if (crate.source === "discogs") {
        const a = el("a", "primary", "Sign in with Discogs");
        a.href = "/auth/start";
        empty.append(a);
      } else {
        const input = el("input");
        input.type = "file";
        input.accept = ".csv,text/csv,text/plain";
        input.hidden = true;
        input.addEventListener("change", () => input.files?.[0] && host.pickCSV(input.files[0]));
        empty.append(button("primary", "Drop your CSV", () => input.click()), input);
      }
      return;
    }
    if (list > 0) return;
    empty.hidden = false;
    const back = filter === "redeemed" && !searching;
    empty.append(
      icon(searching ? "search" : "ticket", "icon big gold"),
      el("p", null, searching ? "Nothing here." : emptyLine(filter, counts(crate).confirmed)),
      button("primary", back ? "Show codes waiting" : "Show the whole crate", () => {
        filter = back ? "confirmed" : "all";
        if (searching) { search = ""; header.clearSearch(); }
        draw();
      }),
    );
  }

  /** Whether a tile shows a ticket: a code or a likely one, not yet redeemed, in the whole crate. */
  function ticketed(id: number): boolean {
    const v = verdictOf(crate, id);
    return filter === "all" && (v.type === "confirmed" || v.type === "likely") && !stateOf(crate, id).redeemed;
  }

  function tile(id: number): HTMLElement {
    const r = byId.get(id)!;
    const v = verdictOf(crate, id), s = stateOf(crate, id);
    const look = lookOf(r);
    const sleeve = el("div", "sleeve");
    sleeve.append(vinylDisc(look, coverColor(id), null));
    // Only in the whole crate: in a filtered view every tile would carry the same ticket, which says nothing.
    if (ticketed(id)) {
      sleeve.append(ticket(v.type === "confirmed" ? "CODE INSIDE" : "MAYBE A CODE", v.type === "likely"));
    }
    sleeve.append(coverArt(r));
    if (s.redeemed) sleeve.append(stamp());
    if (isColoured(look)) sleeve.classList.add("coloured");
    const t = el("div", "tile", sleeve, el("div", "caption", el("b", null, r.title), el("span", null, r.artist), el("small", null, subtitle(r))));
    t.dataset.id = String(id);
    t.tabIndex = 0;
    t.setAttribute("role", "button");
    const said = { confirmed: "Code confirmed", likely: "Code likely", noSign: "No sign of a code", unknown: "Not checked yet" }[v.type];
    t.setAttribute("aria-label", `${r.title}, ${r.artist}. ${s.redeemed ? "Unsleeved" : said}`);
    t.title = said;
    return t;
  }

  grid.addEventListener("click", (e) => {
    const t = (e.target as Element).closest<HTMLElement>(".tile");
    if (t) ctx.select(Number(t.dataset.id));
  });
  grid.addEventListener("keydown", (e) => {
    const t = (e.target as Element).closest<HTMLElement>(".tile");
    if (t && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); ctx.select(Number(t.dataset.id)); }
  });

  function drawGrid(ids: number[]): void {
    const sameOrder = order.length === ids.length && order.every((id, i) => id === ids[i]);
    const nodes = ids.map((id) => {
      const key = `${tileKey(crate, id)}|${ticketed(id)}`; // tickets show in the whole crate only
      const old = tiles.get(id);
      if (old && old.key === key) return old.node;
      const node = tile(id);
      if (sameOrder && old?.node.parentNode === grid) old.node.replaceWith(node);
      tiles.set(id, { node, key });
      return node;
    });
    for (const [i, n] of nodes.entries()) n.classList.toggle("selected", ids[i] === selected);
    if (!sameOrder || nodes.some((n) => n.parentNode !== grid)) grid.replaceChildren(...nodes);
    order = ids;
  }

  function drawDetail(): void {
    const r = selected != null ? byId.get(selected) : undefined;
    if (!r) {
      if (detailShown) { aside.replaceChildren(); detailShown = null; }
      screen.classList.remove("has-detail");
      document.documentElement.classList.remove("detail-open");
      syncModal();
      return;
    }
    screen.classList.add("has-detail");
    document.documentElement.classList.add("detail-open");
    syncModal();
    const key = detailKey(ctx, r.id);
    if (detailShown && detailShown.id === r.id && detailShown.key === key) return;
    const keep = detailShown?.id === r.id ? aside.scrollTop : 0;
    rebuild(aside, () => renderDetail(ctx, r, aside));
    aside.scrollTop = keep;
    detailShown = { id: r.id, key };
  }

  function draw(): void {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    header.draw(filter, o);
    const list = shown(crate, filter, search);
    drawEmpty(list.length);
    drawGrid(list.map((r) => r.id));
    drawDetail();
  }

  header.searchBox.value = search;
  draw();
  closeContributions();
  if (restore) {
    // Put the collector back where they were; focus moves only if it was in the panel.
    if (selected != null && restore.focusInPanel) aside.focus({ preventScroll: true });
    aside.scrollTop = selected != null ? restore.panelScroll : 0;
    if (typeof window.scrollTo === "function") window.scrollTo(0, restore.scrollY);
  }

  return {
    crate,
    el: screen,
    state: () => ({
      selected, filter, search, scrollY: window.scrollY, panelScroll: aside.scrollTop,
      focusInPanel: aside.contains(document.activeElement),
    }),
    dispose: mine.dispose,
    refresh() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); },
    flush: draw,
    update(next) { Object.assign(o, next); draw(); },
  };
}
