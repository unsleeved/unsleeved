/** Contributing back: the "Add it to Discogs" card, the contributions sheet and the corrections export (DetailView.swift, AppModel.swift). */
import { correction, correctionsJSONL, isNews, noteFor, type Contribution } from "../src/shared/marks";
import type { Correction } from "../src/shared/notes";
import type { VinylRecord } from "../src/shared/types";
import { contributionsOf, markSent, stateOf, subtitle, unsend, type Ctx } from "./model";
import { makeInert, trapTab } from "./focus";
import { coverArt } from "./pieces";
import { indexSaidOf, type Crate } from "./store";
import { act, button, el, icon, outLink, rebuild, rich, shortDate, toast, today } from "./ui";

/** AppModel.corrections: marks that tell the index something new. */
export function correctionsFor(c: Crate, on: string): Correction[] {
  const out: Correction[] = [];
  for (const r of c.records) {
    const s = c.states[r.id];
    if (!s) continue;
    const said = indexSaidOf(c, r.id);
    if (isNews(s, said)) out.push(correction(r, s, said, on));
  }
  return out;
}

export function exportCorrections(c: Crate): void {
  const day = today();
  const list = correctionsFor(c, day);
  if (!list.length) return toast("No corrections yet. Mark a record “Found a code” or “No code in mine” first.");
  const blob = new Blob([correctionsJSONL(list)], { type: "application/x-ndjson" });
  const a = el("a");
  a.href = URL.createObjectURL(blob);
  a.download = `unsleeved-corrections-${day}.jsonl`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  toast(`${list.length} correction${list.length === 1 ? "" : "s"}. Release data only, no username.`);
}

/** Records whose last copy failed: their card keeps the line on show, selectable, until a copy works. */
export const copyFailed = new Set<number>();
const COPY_FAILED = "Couldn’t copy the line. Select it above and paste it into Notes on the edit page.";

/**
 * Copies the note line and opens the release's edit page. Discogs keeps the history and its voters check it.
 * Only a copy that worked marks it sent; otherwise the line stays on the card for the collector to copy.
 */
export function sendToDiscogs(ctx: Ctx, r: VinylRecord): void {
  const note = noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id));
  const failed = () => { copyFailed.add(r.id); ctx.changed(r.id); };
  // The copy starts first, while the click still counts as the collector's own action. Opening the
  // edit page first can take the page's focus away and the browser then refuses the copy.
  let copying: Promise<void> | undefined;
  try { copying = navigator.clipboard?.writeText(note); } catch { copying = undefined; }
  // Opened in the click itself, so no popup blocker gets in between.
  window.open(`https://www.discogs.com/release/edit/${r.id}`, "_blank", "noopener,noreferrer");
  if (!copying) return failed();
  copying.then(() => {
    copyFailed.delete(r.id);
    if (stateOf(ctx.crate, r.id).sentToDiscogs == null) markSent(ctx.crate, r.id, today());
    ctx.changed(r.id);
  }, failed);
}

/** Copy only: the line goes on the clipboard, nothing is marked sent. The button says so for a moment. */
export function copyNote(ctx: Ctx, r: VinylRecord, b: HTMLButtonElement): void {
  const note = noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id));
  const say = (t: string) => { const l = b.querySelector("span:last-child") ?? b; l.textContent = t; setTimeout(() => { l.textContent = "Copy"; }, 1600); };
  let copying: Promise<void> | undefined;
  try { copying = navigator.clipboard?.writeText(note); } catch { copying = undefined; }
  if (!copying) return say("Select and copy");
  copying.then(() => say("Copied"), () => say("Select and copy"));
}

/** Undo "added to Discogs": forgets the date, and any copy trouble from the last try. */
export function undoSent(ctx: Ctx, id: number): void {
  unsend(ctx.crate, id);
  copyFailed.delete(id);
  ctx.changed(id);
}

/** The note line, selected so a copy is one keystroke away. */
export function selectNote(region: HTMLElement): void {
  const line = region.querySelector(".copy-failed .note-line");
  const sel = typeof getSelection === "function" ? getSelection() : null;
  if (!line || !sel) return;
  const range = document.createRange();
  range.selectNodeContents(line);
  sel.removeAllRanges();
  sel.addRange(range);
}

const CARD = {
  toAdd: { title: "Help the next collector", icon: "pencil", tint: "soft" },
  sent: { title: "Added to Discogs", icon: "clockCheck", tint: "gold" },
  live: { title: "Live for everyone", icon: "seal", tint: "teal" },
} as const;

/** ContributeCard: one line to paste, one button, then where it stands. */
export function contributeCard(ctx: Ctx, r: VinylRecord, status: Contribution, kind: "code" | "address"): HTMLElement {
  const look = CARD[status.status];
  const failedCopy = copyFailed.has(r.id) && status.status !== "live";
  const box = el("div", failedCopy ? "contribute-card copy-failed" : "contribute-card", el("div", `cc-title ${look.tint}`, icon(look.icon), el("span", null, look.title)));
  if (status.status === "toAdd") {
    box.append(
      el("p", null, kind === "address"
        ? "Discogs knows about this code but not where it redeems. Add one line to the release notes and every collector gets the address with the next monthly index."
        : "Discogs doesn't mention this code. Add one line to the release notes and every collector gets it with the next monthly index."),
      el("div", "note-row",
        el("code", "note-line", noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id))),
        act(button("quiet small", [el("span", null, "Copy")], (e) => copyNote(ctx, r, (e.currentTarget as HTMLButtonElement))), "copy-note")),
      ...(failedCopy ? [el("p", "copy-hint", COPY_FAILED)] : []),
      act(button("quiet", [icon("pencil"), "Add it to Discogs"], () => sendToDiscogs(ctx, r)), "send"),
      el("p", "fine", rich("Copies the line and opens the release's edit page. Paste it at the end of **Notes**, add a short submission note, save. Discogs keeps the history and its voters check it.")),
    );
  } else if (status.status === "sent") {
    box.append(
      el("p", null, `Added on ${shortDate(status.on)}. It reaches everyone with the next monthly index, early next month.`),
      ...(failedCopy ? [el("code", "note-line", noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id))), el("p", "copy-hint", COPY_FAILED)] : []),
      el("div", "links",
        act(button("link", "Open the edit page again", () => sendToDiscogs(ctx, r)), "send"),
        act(button("link", "Didn't save it? Undo", () => undoSent(ctx, r.id)), "unsend")),
    );
  } else {
    const dump = ctx.crate.meta?.dump ?? "latest";
    box.append(el("p", null, `The ${dump} index reads your note from Discogs. Every collector with this pressing sees the code now.`));
  }
  return box;
}

const STATUS_LABEL = { toAdd: "Not on Discogs yet", sent: "Goes live with next month’s index", live: "Live for everyone" } as const;

let open: { backdrop: HTMLElement; sheet: HTMLElement; draw(): void; back: Element | null; release(): void } | null = null;

const closedListeners = new Set<() => void>();
/** Called after the sheet has closed and focus went back to where it came from. */
export const onSheetClosed = (f: () => void): void => void closedListeners.add(f);

export const contributionsOpen = (): boolean => open != null;

function onKey(e: KeyboardEvent): void {
  if (!open) return;
  if (e.key === "Escape") { e.preventDefault(); closeContributions(); }
  else trapTab(open.sheet, e);
}

export function closeContributions(): void {
  if (!open) return;
  document.removeEventListener("keydown", onKey);
  open.backdrop.remove();
  open.release();
  document.documentElement.classList.remove("sheet-open");
  (open.back as HTMLElement | null)?.focus?.();
  open = null;
  for (const f of closedListeners) f();
}

/** Redraw the sheet if it is open (after a mark changed somewhere). */
export function redrawContributions(): void { open?.draw(); }

/** ContributionsSheet: every fix this collector made, and where each one stands. */
export function openContributions(ctx: Ctx): void {
  closeContributions();
  const sheet = el("div", "sheet");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "contrib-title");
  sheet.tabIndex = -1;
  const backdrop = el("div", "backdrop", sheet);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeContributions(); });

  const draw = () => rebuild(sheet, () => {
    const list = contributionsOf(ctx.crate);
    const n = (k: Contribution["status"]) => list.filter((x) => x.status.status === k).length;
    const title = el("h2", null, "Your contributions");
    title.id = "contrib-title";
    const done = act(button("quiet", "Done", closeContributions), "done");
    const stat = (v: number, label: string, cls: string) => el("div", `stat ${cls}`, el("b", null, String(v)), el("span", null, label));
    const body: HTMLElement[] = [
      el("div", "sheet-head", title, done),
      el("div", "stats", stat(n("toAdd"), "to add", "tomato"), stat(n("sent"), "waiting", "gold"), stat(n("live"), "live for everyone", "teal")),
    ];
    if (!list.length) {
      body.push(el("div", "sheet-empty", icon("pencil", "icon big"), el("p", null, "Found a code Discogs doesn't mention? Open the record and press “Found a code”.")));
    } else {
      const rows = el("ul", "rows");
      for (const { record: r, status, kind } of list) {
        const openRow = button("row-main", [
          coverArt(r),
          el("span", "row-text", el("b", null, r.title),
            el("span", null, `${kind === "address" ? "Redeem address" : "Missing code"} · ${r.artist} · ${subtitle(r)}`)),
        ], () => { closeContributions(); ctx.select(r.id); });
        act(openRow, `open:${r.id}`);
        let side: HTMLElement;
        if (status.status === "toAdd") side = act(button("quiet small", [icon("pencil"), "Add it to Discogs"], () => sendToDiscogs(ctx, r)), `send:${r.id}`);
        else if (status.status === "sent") {
          side = el("div", "row-side", el("span", "gold", STATUS_LABEL.sent),
            act(button("link small", "Undo", () => undoSent(ctx, r.id)), `unsend:${r.id}`));
        } else side = el("span", "row-side teal", icon("seal"), STATUS_LABEL.live);
        const li = el("li", "row", openRow, side);
        if (status.status !== "live" && copyFailed.has(r.id)) {
          li.classList.add("copy-failed");
          li.append(el("code", "note-line", noteFor(indexSaidOf(ctx.crate, r.id), stateOf(ctx.crate, r.id))), el("p", "copy-hint", COPY_FAILED));
        }
        rows.append(li);
      }
      body.push(rows);
    }
    const foot = el("div", "sheet-foot");
    if (ctx.signedIn() && ctx.crate.user) {
      foot.append(outLink(`https://www.discogs.com/contributions?user=${encodeURIComponent(ctx.crate.user)}`, "link", "Your contributions on Discogs ↗"));
    }
    foot.append(el("span", "spacer"), act(button("quiet", [icon("export"), "Export Corrections"], () => exportCorrections(ctx.crate)), "export"));
    body.push(foot);
    sheet.replaceChildren(...body);
    selectNote(sheet);
  });

  draw();
  const behind = [...document.body.children].filter((n) => !n.classList.contains("toast"));
  open = { backdrop, sheet, draw, back: document.activeElement, release: makeInert(behind) };
  document.body.append(backdrop);
  document.documentElement.classList.add("sheet-open");
  document.addEventListener("keydown", onKey);
  sheet.querySelector<HTMLButtonElement>(".sheet-head button")?.focus();
}
