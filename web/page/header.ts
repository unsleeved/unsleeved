/** The crate's header: title, search, settings menu, the counts, the filter chips and the banner (CrateView.swift's header). */
import { readFromLine } from "./fresh";
import { counts, toAddCount, type CrateHost, type CrateOptions, type Filter } from "./model";
import type { Crate } from "./store";
import { button, el, icon } from "./ui";

const CHIPS: { f: Filter; long: string; short: string; tint: string }[] = [
  { f: "confirmed", long: "Codes waiting", short: "Waiting", tint: "ink" },
  { f: "likely", long: "Likely", short: "Likely", tint: "teal" },
  { f: "redeemed", long: "Unsleeved", short: "Done", tint: "tomato" },
  { f: "all", long: "Whole crate", short: "All", tint: "ink" },
];

export interface HeaderDeps {
  crate: Crate;
  host: CrateHost;
  onFilter(f: Filter): void;
  onSearch(q: string): void;
  openContributions(): void;
}

export interface Header {
  readonly el: HTMLElement;
  readonly searchBox: HTMLInputElement;
  readonly menu: HTMLElement;
  readonly menuButton: HTMLButtonElement;
  readonly contribute: HTMLButtonElement;
  draw(filter: Filter, o: CrateOptions): void;
  menuOpen(): boolean;
  setMenu(open: boolean, refocus?: boolean): void;
  clearSearch(): void;
}

export function buildHeader(d: HeaderDeps): Header {
  const { crate, host } = d;
  let drawn = { menu: "", banner: "" };

  const title = el("h1", null, "Unsleeved");
  const searchBox = el("input", "search");
  searchBox.type = "search";
  searchBox.placeholder = "Search artist, album, label";
  searchBox.setAttribute("aria-label", "Search artist, album, label");
  searchBox.addEventListener("input", () => d.onSearch(searchBox.value));

  // A button that shows and hides its list (not a <details>, which screen readers only call a "summary").
  const menu = el("div", "menu");
  const menuButton = el("button", "menu-button", icon("more"));
  menuButton.type = "button";
  menuButton.setAttribute("aria-label", "Settings");
  menuButton.setAttribute("aria-expanded", "false");
  menuButton.setAttribute("aria-controls", "crate-menu");
  menuButton.title = "Settings";
  const menuPop = el("div", "menu-pop");
  menuPop.id = "crate-menu";
  menuPop.hidden = true;
  menuPop.setAttribute("role", "group");
  menuPop.setAttribute("aria-label", "Settings");
  menu.append(menuButton, menuPop);
  const menuOpen = () => !menuPop.hidden;
  const setMenu = (open: boolean, refocus = false) => {
    menuPop.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
    menu.classList.toggle("open", open);
    if (!open && refocus) menuButton.focus();
  };
  menuButton.addEventListener("click", () => setMenu(!menuOpen()));
  // Tabbing out of the open list closes it.
  menu.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !menu.contains(to)) setMenu(false);
  });

  const stat = (cls: string, long: string, short: string) => {
    const n = el("b");
    return { n, node: el("div", `stat ${cls}`, n, el("span", "long", long), el("span", "short", short)) };
  };
  const sWaiting = stat("gold", "codes waiting", "waiting");
  const sLikely = stat("teal", "likely", "likely");
  const sDone = stat("tomato", "unsleeved", "done");
  const ofTotal = el("span", "of-total");
  const badge = el("span", "badge");
  const contribute = button("quiet contribute", [icon("pencil"), el("span", "long", "Contribute"), badge], () => d.openContributions());

  // Both the long and the short word sit inside the button and one is hidden by the layout,
  // so the name is set outright: it reads the same at every width.
  const chips = CHIPS.map((c) => {
    const count = el("span", "count");
    const b = button(`chip ${c.tint}`, [el("span", "long", c.long), el("span", "short", c.short), count], () => d.onFilter(c.f));
    return { ...c, b, count };
  });
  const filters = el("div", "chips", ...chips.map((c) => c.b));
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Show");
  const summaryLine = el("span", "summary");
  const readLine = el("p", "read-line");
  const banner = el("div", "banner");
  banner.setAttribute("role", "status");

  const root = el("header", "crate-head",
    el("div", "row1", title, searchBox, menu),
    el("div", "row2", sWaiting.node, sLikely.node, sDone.node, ofTotal, el("span", "spacer"), contribute),
    el("div", "row3", filters, summaryLine),
    readLine,
    banner);

  /** Built again only when what it offers changes, so focus in an open menu survives live results. */
  function drawMenu(o: CrateOptions): void {
    const key = `${crate.source}|${crate.user}|${o.signIn}`;
    if (drawn.menu === key) return;
    drawn.menu = key;
    const items: HTMLElement[] = [];
    const signedIn = crate.source === "discogs" && !!crate.user && !o.signIn;
    if (signedIn) {
      items.push(button("menu-item", [icon("refresh"), "Read Collection Again"], () => { setMenu(false, true); host.readAgain(); }));
      items.push(button("menu-item", [icon("signOut"), "Sign out"], () => { setMenu(false, true); void host.signOut(); }));
    } else if (crate.source === "discogs") {
      const a = el("a", "menu-item", icon("refresh"), "Sign in with Discogs");
      a.href = "/auth/start";
      items.push(a);
    }
    items.push(button("menu-item danger", [icon("trash"), "Forget this crate"], () => {
      setMenu(false, true);
      if (confirm("Forget this crate? Your marks in this browser go with it.")) void host.forget();
    }));
    menuPop.replaceChildren(...items);
  }

  function drawBanner(o: CrateOptions): void {
    const key = `${o.signIn}|${o.reason}|${o.notice ?? ""}`;
    if (drawn.banner === key) return;
    drawn.banner = key;
    banner.replaceChildren();
    if (o.signIn) {
      const a = el("a", "primary small", "Sign in with Discogs");
      a.href = "/auth/start";
      banner.append(el("span", null, o.reason === "signedOut"
        ? "Signed out. Your crate and marks are still here."
        : "Discogs asked to sign in again. Your crate and marks are still here."), a);
    }
    if (o.notice) banner.append(el("span", "notice", o.notice));
    banner.hidden = !banner.childNodes.length;
  }

  return {
    el: root, searchBox, menu, menuButton, contribute,
    menuOpen, setMenu,
    clearSearch() { searchBox.value = ""; },
    draw(filter, o) {
      const c = counts(crate);
      sWaiting.n.textContent = String(c.waiting);
      sLikely.n.textContent = String(c.likely);
      sDone.n.textContent = String(c.redeemed);
      ofTotal.textContent = `of ${c.total} records in your crates`;
      const toAdd = toAddCount(crate);
      badge.textContent = toAdd > 0 ? String(toAdd) : "";
      badge.hidden = toAdd === 0;
      contribute.title = toAdd > 0 ? `${toAdd} code${toAdd === 1 ? "" : "s"} you found that Discogs doesn't mention` : "Your contributions to Discogs";
      contribute.setAttribute("aria-label", toAdd > 0 ? `Contribute, ${toAdd} to add` : "Contribute");
      const n: Record<Filter, number> = { confirmed: c.waiting, likely: c.likely, redeemed: c.redeemed, all: c.total };
      for (const ch of chips) {
        ch.count.textContent = String(n[ch.f]);
        ch.b.classList.toggle("on", filter === ch.f);
        ch.b.setAttribute("aria-pressed", String(filter === ch.f));
        ch.b.setAttribute("aria-label", `${ch.long}, ${n[ch.f]}`);
      }
      summaryLine.textContent = o.summary ?? "";
      readLine.textContent = crate.source === "discogs" && crate.readAt != null ? readFromLine(crate.readAt) : "";
      readLine.hidden = readLine.textContent === "";
      drawMenu(o);
      drawBanner(o);
    },
  };
}
