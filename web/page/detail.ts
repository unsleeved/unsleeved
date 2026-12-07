/** The record panel, in DetailView.swift's order and words. Roon filing, own rips and Downloads stay in the Mac app. */
import { REPO_URL } from "../src/shared/app";
import { cleanLabel, isExpired } from "../src/shared/detector";
import { contribution, contributionKind, isNews, missedByDiscogs, normaliseAddress, noteFor } from "../src/shared/marks";
import { SPOT_HINT, SPOT_LABEL, type Detection, type RecordState, type Spot, type Verdict, type VinylRecord } from "../src/shared/types";
import { copyFailed, contributeCard, exportCorrections, selectNote } from "./contributions";
import { markFound, releaseURL, setRedeemAt, setSpot, stateOf, subtitle, toggleRedeemed, type Ctx } from "./model";
import { confetti, coverArt, coverColor, lookOf, stamp, THEME, ticket, vinylDisc } from "./pieces";
import { csvSignInFlag } from "./signedout";
import { indexSaidOf, verdictOf } from "./store";
import { act, button, el, httpURL, icon, outLink, rich, today, type IconName } from "./ui";

const SPOTS: Spot[] = ["card", "sticker", "innerSleeve", "printed", "obi", "backCover", "gatefold", "booklet"];

/** Typed addresses survive a redraw (a mark elsewhere on the panel). */
const drafts = new Map<number, string>();
const hostCache = new Map<string, Promise<{ host: string; releases: number; url: string }[]>>();
let celebrate: number | null = null;

/** What the panel shows; when this is unchanged the panel is left alone. */
export function detailKey(ctx: Ctx, id: number): string {
  return JSON.stringify([verdictOf(ctx.crate, id), indexSaidOf(ctx.crate, id), stateOf(ctx.crate, id), ctx.crate.meta?.dump, copyFailed.has(id), ctx.signedIn(), ctx.signInOn(), ctx.kept()]);
}

export function renderDetail(ctx: Ctx, r: VinylRecord, into: HTMLElement): void {
  const v = verdictOf(ctx.crate, r.id);
  const s = stateOf(ctx.crate, r.id);
  const tint = coverColor(r.id);
  into.style.setProperty("--tint", tint);

  const close = act(button("close", [icon("close")], () => ctx.select(null)), "close");
  close.setAttribute("aria-label", "Close");
  const hero = el("div", "hero", vinylDisc(lookOf(r), tint, r.coverURL?.startsWith("https://") ? r.coverURL : null), el("div", "hero-cover", coverArt(r), s.redeemed ? stamp() : null));
  const head = el("div", "who",
    el("h2", null, r.title),
    el("p", "artist", r.artist),
    el("p", "meta", [subtitle(r), r.labels[0]?.catno, r.formatSummary].filter((x) => x).join(" · ")),
    el("p", "credit", discogsLink(r.id, "link", "Data provided by Discogs")));

  const blocks: (HTMLElement | null)[] = [el("div", "detail-top", close), hero, head, verdictBlock(ctx, r, v, s)];
  if (v.type === "confirmed") blocks.push(whereBlock(v.detection), redeemBlock(ctx, r, v.detection));
  if (v.type === "likely") blocks.push(likelyTips());
  if (v.type === "confirmed" || v.type === "likely") {
    blocks.push(act(button(s.redeemed ? "big undo" : "big unsleeve", [icon(s.redeemed ? "undo" : "seal"), s.redeemed ? "Unsleeved! Undo" : "Mark as unsleeved"], () => {
      if (toggleRedeemed(ctx.crate, r.id, today())) celebrate = r.id;
      ctx.changed(r.id);
    }), "unsleeve"));
  }
  blocks.push(crowdBlock(ctx, r, s, into));
  blocks.push(el("p", "roon", "Filing into Roon is in the Mac app. ", outLink(REPO_URL, "link", "Get it on GitHub")));
  into.replaceChildren(el("div", "detail-body", ...blocks.filter((b): b is HTMLElement => b != null)));
  selectNote(into);

  if (celebrate === r.id) {
    celebrate = null;
    requestAnimationFrame(() => confetti(into, [tint, THEME.ticket, THEME.tomato, THEME.teal]));
  }
}

function verdictBlock(ctx: Ctx, r: VinylRecord, v: Verdict, s: RecordState): HTMLElement {
  const box = el("div", "verdict");
  const tag = (t: string, i: IconName) => el("span", "tag", icon(i), t);
  box.append(el("div", "verdict-tag",
    v.type === "confirmed" ? ticket("CODE CONFIRMED")
    : v.type === "likely" ? ticket("CODE LIKELY", true)
    : v.type === "noSign" ? tag("No sign of a code", "minus")
    : tag("Not checked yet", "clock")));
  switch (v.type) {
    case "confirmed": {
      const d = v.detection;
      const quote = el("blockquote", "evidence", el("p", "snippet", `“${d.snippet}”`));
      if (d.kind === "collector") {
        quote.append(el("p", "source", indexSaidOf(ctx.crate, r.id).type === "confirmed"
          ? "Reported by a collector. It isn't in the Discogs notes yet."
          : "Discogs didn't know. Your mark goes in your corrections (Contribute → Export Corrections)."));
      } else {
        quote.append(discogsLink(r.id, "source link", icon("outSquare"),
          d.kind === "notes" ? "From the release notes · Data provided by Discogs" : "From the release formats · Data provided by Discogs"));
      }
      box.append(quote);
      break;
    }
    case "likely":
      box.append(el("p", null, v.reason), discogsLink(r.id, "link", "Check this pressing on Discogs ↗"));
      break;
    case "noSign": {
      if (s.foundIt === false) { box.append(el("p", "soft", "You marked your copy as having no code.")); break; }
      box.append(el("p", "soft", "Nothing on Discogs says this pressing came with a download. Plenty of labels slip a card in without anyone writing it down, so a quick look in the sleeve is worth it."));
      const n = ctx.crate.indexVerdicts[r.id]?.labelCoded ?? 0;
      const l = r.labels[0];
      if (n > 0 && l) {
        box.append(el("p", "hint", icon("bulb"), el("span", null,
          `Discogs notes mention a code on ${n} other ${cleanLabel(l.name)} vinyl release${n === 1 ? "" : "s"}.`)));
      }
      break;
    }
    case "unknown":
      box.append(unknownLine(ctx, v.reason));
      break;
  }
  return box;
}

/** Live checks need sign-in: Discogs answers only signed release lookups. */
function unknownLine(ctx: Ctx, reason: string): HTMLElement {
  if (ctx.signedIn()) return el("p", "soft", `${reason}. It gets a live check from Discogs while this page is open.`);
  if (!ctx.signInOn()) return el("p", "soft", `${reason}. Sign-in isn’t switched on here.`);
  const a = el("a", "link", "Sign in with Discogs");
  a.href = "/auth/start";
  if (ctx.crate.source !== "csv") return el("p", "soft", `${reason}. `, a, " to check it.");
  // From a CSV crate: on the way back the collection is read from Discogs, marks kept (main.ts boot).
  a.addEventListener("click", () => csvSignInFlag.set(true));
  // Only a browser that keeps the crate still has the marks when the visitor comes back.
  // Marks that came from a Discogs account come along only when that account signs in.
  if (!ctx.kept()) return el("p", "soft", `${reason}. `, a, " to check it.");
  const whose = ctx.crate.marksOf ? ` when you sign in as ${ctx.crate.marksOf}` : "";
  return el("p", "soft", `${reason}. `, a, ` to check it. Your marks come with you${whose}.`);
}

/**
 * A link to the release's own Discogs page. Discogs asks for "Data provided by Discogs" next to its data,
 * linked to the page that holds it, with nothing like rel="nofollow" on it.
 */
export function discogsLink(id: number, cls: string | null, ...children: (Node | string)[]): HTMLElement {
  const a = el("a", cls, ...children);
  a.href = releaseURL(id);
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}

const section = (n: string, title: string) => el("h3", "step", el("span", "num", n), title);

function spotRow(spot: Spot, tone: "tomato" | "teal"): HTMLElement {
  return el("div", "spot", icon(spot, `icon ${tone}`), el("div", null, el("b", null, SPOT_LABEL[spot]), el("p", null, SPOT_HINT[spot])));
}

function whereBlock(d: Detection): HTMLElement {
  const spots: Spot[] = d.spots.length ? d.spots : ["card", "innerSleeve"];
  const box = el("section", "block", section("1", "Find the code"), ...spots.map((s) => spotRow(s, "tomato")));
  box.dataset.part = "where";
  if (!d.spots.length) box.append(el("p", "fine", "The notes don't say where, so these are the usual hiding places."));
  return box;
}

function likelyTips(): HTMLElement {
  return el("section", "block", section("1", "Have a look"), ...(["card", "sticker", "innerSleeve"] as Spot[]).map((s) => spotRow(s, "teal")));
}

function redeemBlock(ctx: Ctx, r: VinylRecord, d: Detection): HTMLElement {
  const box = el("section", "block", section("2", "Redeem it"));
  box.dataset.part = "redeem";
  if (d.expiry) {
    const gone = isExpired(d.expiry);
    box.append(el("p", gone ? "expiry gone" : "expiry", icon(gone ? "warning" : "calendar"), el("span", null, gone
      ? `The notes say it was valid until ${d.expiry}. Try anyway, then email the label with a photo of the card.`
      : `Valid until ${d.expiry}, says the card.`)));
  }
  const url = httpURL(d.redeemURL);
  if (url && d.redeemURL) {
    const path = url.pathname.length > 1 ? url.pathname : "";
    box.append(act(outLink(url.href, "redeem", icon("ticket"), el("span", null, `Redeem at ${url.hostname.replace("www.", "")}${path}`), icon("out")), "redeem"));
    const said = indexSaidOf(ctx.crate, r.id);
    const s = stateOf(ctx.crate, r.id);
    const own = s.redeemAt && s.redeemAt.trim() !== "" ? s.redeemAt : null;
    const saidURL = said.type === "confirmed" ? said.detection.redeemURL : null;
    if (saidURL == null && own != null && own === d.redeemURL) {
      box.append(el("p", "fine", "From your card. ", act(button("link", "Change", () => {
        drafts.set(r.id, own);
        setRedeemAt(ctx.crate, r.id, "");
        ctx.changed(r.id);
      }), "change")));
    }
  } else {
    box.append(el("p", "soft", "The notes don't give an address. It's printed on the card, next to the code."));
    const l = r.labels[0];
    if (l) box.append(labelHosts(ctx, l.id, l.name));
    box.append(el("p", "fine", "The card has the final say: older addresses can be gone. Card says Bandcamp? That's bandcamp.com/yum."));
    box.append(addressForm(ctx, r));
  }
  box.append(el("p", "flac", rich("If it lets you choose, pick **FLAC** (lossless). Plenty of cards only give MP3, which still beats nothing.")));
  const said = indexSaidOf(ctx.crate, r.id), s = stateOf(ctx.crate, r.id);
  const c = contribution(said, s);
  if (contributionKind(said, s) === "address" && c) box.append(contributeCard(ctx, r, c, "address"));
  return box;
}

/** Where other codes on this label were redeemed, filled in when the Worker answers. */
function labelHosts(ctx: Ctx, id: number | null, name: string): HTMLElement {
  const slot = el("div", "hosts");
  const key = `${id ?? ""}|${name}`;
  let p = hostCache.get(key);
  if (!p) {
    p = ctx.host.labelHosts(id, name).catch(() => []);
    hostCache.set(key, p);
  }
  void p.then((hosts) => {
    if (!hosts.length) return;
    const row = el("div", "host-row");
    for (const h of hosts) {
      const a = outLink(h.url, "chip-link", icon("out"), `${h.host} (${h.releases})`);
      a.title = `${h.url} · named in ${h.releases} release note${h.releases === 1 ? "" : "s"}`;
      row.append(a);
    }
    slot.replaceChildren(el("p", "fine strong", `Where other ${cleanLabel(name)} codes were redeemed, per Discogs notes:`), row);
  });
  return slot;
}

function addressForm(ctx: Ctx, r: VinylRecord): HTMLElement {
  const input = el("input");
  input.type = "text";
  input.inputMode = "url";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "the address printed on the card";
  input.setAttribute("aria-label", "Got the card? Add its address");
  input.value = drafts.get(r.id) ?? "";
  act(input, "address");
  const add = act(button("quiet", "Add", () => save()), "address-add");
  const sync = () => { drafts.set(r.id, input.value); add.disabled = input.value.trim() === ""; };
  const save = () => {
    const t = normaliseAddress(input.value);
    if (!t) return;
    drafts.delete(r.id);
    setRedeemAt(ctx.crate, r.id, t);
    ctx.changed(r.id);
  };
  input.addEventListener("input", sync);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  sync();
  return el("div", "address",
    el("b", null, "Got the card? Add its address"),
    el("div", "field", input, add),
    el("p", "fine", "It becomes your redeem button, and you can pass it on to Discogs."));
}

/** Your copy beats the index: mark it, say where the code was, and it becomes a correction you can share. */
function crowdBlock(ctx: Ctx, r: VinylRecord, s: RecordState, panel: HTMLElement): HTMLElement {
  const said = indexSaidOf(ctx.crate, r.id);
  const found = act(button(s.foundIt === true ? "quiet on-teal" : "quiet", [icon("thumbUp"), "Found a code"], () => { markFound(ctx.crate, r.id, true); ctx.changed(r.id); }), "found");
  const none = act(button(s.foundIt === false ? "quiet on-tomato" : "quiet", [icon("thumbDown"), "No code in mine"], () => { markFound(ctx.crate, r.id, false); ctx.changed(r.id); }), "none");
  found.setAttribute("aria-pressed", String(s.foundIt === true));
  none.setAttribute("aria-pressed", String(s.foundIt === false));
  const box = el("section", "crowd", el("div", "your-copy", el("span", "soft", "Your copy:"), found, none));

  if (missedByDiscogs(said, s) && s.sentToDiscogs == null) {
    // Both fields save as they change without redrawing the panel, so arrow keys in the picker,
    // and a click right after typing, land where the collector meant.
    const pick = act(el("select"), "spot");
    pick.setAttribute("aria-label", "Where was it?");
    pick.append(Object.assign(el("option", null, "Not sure"), { value: "" }));
    for (const spot of SPOTS) pick.append(Object.assign(el("option", null, SPOT_LABEL[spot]), { value: spot, selected: s.spot === spot }));
    pick.addEventListener("change", () => { setSpot(ctx.crate, r.id, (pick.value || null) as Spot | null); quiet(ctx, r, panel); });
    const addr = act(el("input"), "crowd-address");
    addr.type = "text";
    addr.inputMode = "url";
    addr.autocomplete = "off";
    addr.spellcheck = false;
    addr.placeholder = "the address printed on the card";
    addr.setAttribute("aria-label", "Redeem address on the card (optional)");
    addr.value = s.redeemAt ?? "";
    addr.addEventListener("input", () => { setRedeemAt(ctx.crate, r.id, normaliseAddress(addr.value)); quiet(ctx, r, panel); });
    box.append(el("div", "where-card",
      el("b", null, "Where was it?"), pick,
      el("b", null, "Redeem address on the card (optional)"), addr));
  }
  const c = contribution(said, s);
  if (contributionKind(said, s) === "code" && c) box.append(contributeCard(ctx, r, c, "code"));
  else if (!c && isNews(s, said)) {
    box.append(act(button("link small", [icon("export"), "Saved as a correction. Export it so the next index knows"], () => exportCorrections(ctx.crate)), "export"));
  }
  return box;
}

/**
 * A field changed (spot or typed address): save, and refresh only the parts that read it (where to look,
 * the redeem step and the note lines), never the part holding focus.
 */
function quiet(ctx: Ctx, r: VinylRecord, panel: HTMLElement): void {
  ctx.quiet(r.id);
  const v = verdictOf(ctx.crate, r.id);
  const focus = document.activeElement;
  const swap = (part: string, make: () => HTMLElement) => {
    const old = panel.querySelector(`[data-part="${part}"]`);
    if (old && !old.contains(focus)) old.replaceWith(make());
  };
  if (v.type === "confirmed") {
    swap("where", () => whereBlock(v.detection));
    swap("redeem", () => redeemBlock(ctx, r, v.detection));
  }
  const note = noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id));
  for (const line of panel.querySelectorAll(".note-line")) line.textContent = note;
}
