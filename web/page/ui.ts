/** Small DOM helpers. Data from Discogs, the CSV or the user only ever goes in through textContent or attributes. */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, cls?: string | null, ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c != null && c !== false) e.append(c);
  return e;
}

export function button(cls: string | null, label: (Node | string)[] | string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const b = el("button", cls, ...(typeof label === "string" ? [label] : label));
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** A link that opens outside the page. Anything that isn't http(s) stays plain text. */
export function outLink(url: string, cls: string | null, ...children: (Node | string)[]): HTMLElement {
  const safe = httpURL(url);
  if (!safe) return el("span", cls, ...children);
  const a = el("a", cls, ...children);
  a.href = safe.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

export function httpURL(u: string | null | undefined): URL | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** Text with **bold** runs, as the Mac's Markdown strings. */
export function rich(text: string): DocumentFragment {
  const f = document.createDocumentFragment();
  text.split(/\*\*(.+?)\*\*/).forEach((part, i) => f.append(i % 2 ? el("strong", null, part) : part));
  return f;
}

/** Today as YYYY-MM-DD in the visitor's own time zone. */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "2026-12-07" → "7 Dec 2026" in the visitor's locale. */
export function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** One quiet line at the bottom of the screen. */
export function toast(text: string): void {
  let t = document.querySelector<HTMLElement>(".toast");
  if (!t) {
    t = el("div", "toast");
    t.setAttribute("role", "status");
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t!.classList.remove("on"), 3200);
}

export const reduceMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// Icons: fixed markup written here, never data. 24×24, stroked with currentColor.
const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  out: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  outSquare: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 14l5-5"/><path d="M11 9h4v4"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2z" /><path d="M8 9h8v6H8z"/>',
  question: '<path d="M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .9-1 1.7V15"/><circle cx="12" cy="18.5" r=".6" fill="currentColor"/>',
  thumbUp: '<path d="M7 11v9H4v-9z"/><path d="M7 11l4-7c1.5 0 2.5 1 2.2 2.6L12.6 10H18a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 17 20H7"/>',
  thumbDown: '<path d="M7 13V4H4v9z"/><path d="M7 13l4 7c1.5 0 2.5-1 2.2-2.6l-.6-3.4H18a2 2 0 0 0 2-2.3l-1-6A2 2 0 0 0 17 4H7"/>',
  seal: '<path d="M12 2.5l2.4 1.8 3 .1.9 2.9 2.3 1.9-1 2.8 1 2.8-2.3 1.9-.9 2.9-3 .1L12 21.5l-2.4-1.8-3-.1-.9-2.9-2.3-1.9 1-2.8-1-2.8 2.3-1.9.9-2.9 3-.1z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  pencil: '<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  warning: '<path d="M12 3 2 20h20z"/><path d="M12 10v4"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  clockCheck: '<circle cx="11" cy="12" r="8"/><path d="M11 8v4l2.5 1.5"/><path d="m16 19 2 2 4-4"/>',
  export: '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  signOut: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5"/><path d="M5 12h11"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
  // Where codes hide (stand-ins for the Mac's SF Symbols).
  card: '<rect x="8" y="3" width="11" height="15" rx="1.5"/><path d="M5 6.5V19a2 2 0 0 0 2 2h9"/>',
  sticker: '<path d="M12 3 14.6 8.3 20.5 9.2 16.2 13.3 17.3 19.2 12 16.4 6.7 19.2 7.8 13.3 3.5 9.2 9.4 8.3z"/>',
  innerSleeve: '<rect x="5" y="7" width="14" height="13" rx="1.5"/><path d="M7 4h10"/><path d="M6 5.5h12"/>',
  printed: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  obi: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M5 12h14"/>',
  backCover: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 15h8M8 18h5"/>',
  gatefold: '<path d="M12 6c-2-1.5-5-2-8-1.5v14c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5v-14c-3-.5-6 0-8 1.5z"/><path d="M12 6v14"/>',
  booklet: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, cls = "icon"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  svg.innerHTML = PATHS[name]; // constant markup above, no data
  return svg;
}

/** Where focus goes when the control that had it is gone after a redraw: the action that replaced it. */
const ALT: Record<string, string> = { send: "unsend", unsend: "send", "address-add": "change", address: "change", change: "address" };

function alt(act: string): string | null {
  const [k, id] = act.split(":");
  return ALT[k] ? ALT[k] + (id ? `:${id}` : "") : null;
}

/**
 * Rebuilds a region and puts keyboard focus back where it was: on the control with the same
 * data-act, else its counterpart (Add ↔ Undo), else the region itself. Focus outside is left alone.
 */
export function rebuild(region: HTMLElement, build: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  const inside = !!active && active !== region && region.contains(active);
  const act = inside ? active!.closest<HTMLElement>("[data-act]")?.dataset.act ?? null : null;
  build();
  if (!inside || region.contains(active)) return;
  const find = (a: string | null) => (a ? region.querySelector<HTMLElement>(`[data-act="${a}"]`) : null);
  (find(act) ?? find(act && alt(act)) ?? region).focus({ preventScroll: true });
}

/** Tags a control so focus can find its replacement after a redraw. */
export function act<T extends HTMLElement>(e: T, name: string): T {
  e.dataset.act = name;
  return e;
}
