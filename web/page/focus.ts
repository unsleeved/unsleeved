/** Keyboard focus helpers for the sheet and the full-screen detail panel: a Tab trap, and `inert` for the page behind. */

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/** What Tab can reach inside a region, in order. */
export function focusables(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) =>
    !n.closest("[hidden]") && !n.closest("[inert]") && n.tabIndex >= 0 && !(n as HTMLButtonElement).disabled
    && !(n instanceof HTMLInputElement && n.type === "hidden"));
}

/** Keeps Tab and Shift+Tab inside the region. Returns true when it moved focus itself. */
export function trapTab(region: HTMLElement, e: KeyboardEvent): boolean {
  if (e.key !== "Tab") return false;
  const list = focusables(region);
  const active = document.activeElement as HTMLElement | null;
  if (!list.length) { e.preventDefault(); region.focus({ preventScroll: true }); return true; }
  const first = list[0], last = list[list.length - 1];
  const outside = !active || !region.contains(active) || active === region;
  if (e.shiftKey && (outside || active === first)) { e.preventDefault(); last.focus(); return true; }
  if (!e.shiftKey && (outside || active === last)) { e.preventDefault(); first.focus(); return true; }
  return false;
}

/**
 * Makes everything in `nodes` unreachable (no focus, no clicks, hidden from screen readers) until the
 * returned function is called. Layers stack: a node stays inert until every layer that holds it lets go.
 */
export function makeInert(nodes: Element[]): () => void {
  const mine = [...new Set(nodes)];
  for (const n of mine) {
    holds.set(n, (holds.get(n) ?? 0) + 1);
    n.setAttribute("inert", "");
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const n of mine) {
      const left = (holds.get(n) ?? 1) - 1;
      if (left <= 0) { holds.delete(n); n.removeAttribute("inert"); } else holds.set(n, left);
    }
  };
}

/** How many layers (sheet, full-screen panel) currently hold each node inert; it comes back when the last lets go. */
const holds = new WeakMap<Element, number>();
