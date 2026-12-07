/** The Mac app's drawn pieces (Pieces.swift, Theme.swift): vinyl, cover art, the golden ticket, the stamp, confetti. */
import type { VinylRecord } from "../src/shared/types";
import { el, icon, reduceMotion } from "./ui";

export const THEME = {
  paper: "#F5EEE2", paperDeep: "#EADFCC", card: "#FBF7F0", ink: "#231C18",
  ticket: "#F2BE2E", ticketDeep: "#D99A12", tomato: "#E4563B", teal: "#2E7C77", vinyl: "#17130F",
};

/** CoverColor.fallback: the page can't read a cover's pixels (Discogs sends no CORS headers), so every record gets this. */
export function coverColor(id: number): string {
  const palette = ["#E4563B", "#2E7C77", "#F2BE2E", "#6B4E9B", "#3A6EA5", "#C0507A", "#5E8C4A"];
  return palette[Math.abs(id) % palette.length];
}

/** SeededRandom from Theme.swift, the same 64-bit LCG so the same record splatters the same way. */
export function seeded(seed: number): () => number {
  const M = 6364136223846793005n, C = 1442695040888963407n;
  let state = BigInt.asUintN(64, BigInt(seed) * M + C);
  return () => {
    state = BigInt.asUintN(64, state * M + C);
    return Number((state >> 33n) & 0xffffffn) / 0xffffff;
  };
}

export interface VinylLook {
  kind: "solid" | "marble" | "splatter" | "split" | "picture";
  colors: string[];
  translucent: boolean;
  satin: boolean;
  neon: boolean;
  seed: number;
}

const BLACK: VinylLook = { kind: "solid", colors: [THEME.vinyl], translucent: false, satin: false, neon: false, seed: 1 };
const CLEAR = "#E9EEF0";

const PALETTE: [string, string][] = [
  ["salmon", "#F4A08A"], ["bone", "#EFE6D2"], ["cream", "#F3E7C9"], ["white", "#F7F5F0"], ["milky", "#F2EFE8"],
  ["clear", CLEAR], ["coke bottle", "#8FB8A2"], ["grey", "#8E9196"], ["gray", "#8E9196"], ["silver", "#C5C9CE"],
  ["gold", "#D9A93A"], ["yellow", "#F3C83A"], ["mustard", "#D2A232"], ["orange", "#EE7D2F"], ["tangerine", "#F2873A"],
  ["red", "#D1362F"], ["burgundy", "#7A1E2C"], ["maroon", "#6E1F28"], ["oxblood", "#5E1A1F"], ["pink", "#F08DB0"],
  ["magenta", "#C2307F"], ["plum", "#7B3F73"], ["purple", "#7A4BB0"], ["violet", "#7F55C4"], ["lilac", "#BFA3DA"],
  ["lavender", "#B9A8E0"], ["blue", "#2F6FD0"], ["navy", "#1F2F5E"], ["aqua", "#5ED1D0"], ["turquoise", "#2FB6B0"],
  ["teal", "#2E8C86"], ["cyan", "#41BCE0"], ["mint", "#9FE0C0"], ["green", "#3D9A52"], ["olive", "#7D8238"],
  ["brown", "#7A4E2E"], ["tan", "#C79C6E"], ["beige", "#D8C6A2"], ["black", THEME.vinyl],
];

/** VinylLook.parse: reads one format's free text ("Red Translucent", "Black/White Splatter"). */
export function parseLook(text: string | null, descriptions: string[] = [], seed = 1): VinylLook {
  const look: VinylLook = { ...BLACK, colors: [], seed: Math.abs(seed) + 1 };
  if (descriptions.some((d) => d.toLowerCase().includes("picture disc"))) return { ...look, kind: "picture" };
  if (!text) return BLACK;
  const t = text.toLowerCase().replace(/\b[a-z]+\s+(spaceship\s+)?labels?\b|sunburst\s+labels?/g, " ");
  const found: [number, string][] = [];
  for (const [name, hex] of PALETTE) {
    for (const m of t.matchAll(new RegExp(`\\b${name}`, "g"))) {
      if (!found.some(([at]) => at === m.index)) found.push([m.index!, hex]);
    }
  }
  look.colors = found.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  look.translucent = /clear|transparent|translucent|see.through|crystal|coke bottle/.test(t);
  look.satin = t.includes("satin") || t.includes("matte");
  look.neon = t.includes("neon");
  if (/splatter|splattered|speckle|confetti/.test(t)) look.kind = "splatter";
  else if (/marble|swirl|mixed|cloudy|smoke|galaxy|haze|mist|vortex|tie.?dye|ripple/.test(t)) look.kind = "marble";
  else if (/half|split|side a\/|a.side/.test(t) && look.colors.length > 1) look.kind = "split";
  if (!look.colors.length) {
    if (look.translucent) look.colors = [CLEAR];
    else if (look.kind === "solid") return BLACK;
    else look.colors = [THEME.vinyl];
  }
  if (look.colors.length > 1 && look.colors[0] === CLEAR) look.colors.shift();
  return look;
}

export function lookOf(r: VinylRecord): VinylLook {
  const vinyl = r.formats.find((f) => f.name === "Vinyl");
  return parseLook(vinyl?.text ?? null, vinyl?.descriptions ?? [], r.id);
}

export const isColoured = (l: VinylLook) => l.kind !== "solid" || l.translucent || (l.colors[0] ?? THEME.vinyl) !== THEME.vinyl;

const SVG = "http://www.w3.org/2000/svg";
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

let uid = 0;

/** VinylDisc: grooves, a label in the cover's colour, a spindle hole; the body drawn as the pressing really is. */
export function vinylDisc(look: VinylLook, labelColor: string, picture: string | null = null): SVGSVGElement {
  const id = `v${++uid}`;
  const svg = s("svg", { viewBox: "0 0 100 100", class: "disc", "aria-hidden": "true" });
  const defs = s("defs", {});
  const clip = s("clipPath", { id: `${id}c` });
  clip.append(s("circle", { cx: 50, cy: 50, r: 50 }));
  defs.append(clip);
  svg.append(defs);
  const light = (look.colors[0] ?? THEME.vinyl) !== THEME.vinyl;
  const base = look.colors[0] ?? THEME.vinyl;
  const second = look.colors[1] ?? (look.kind === "marble" ? "rgba(255,255,255,.55)" : "#ffffff");
  const body = s("g", { "clip-path": `url(#${id}c)`, opacity: look.translucent ? 0.78 : 1 });
  body.append(s("circle", { cx: 50, cy: 50, r: 50, fill: base }));
  const rnd = seeded(look.seed);
  if (look.kind === "picture" && picture) {
    body.append(s("image", { href: picture, x: 0, y: 0, width: 100, height: 100, preserveAspectRatio: "xMidYMid slice" }));
  } else if (look.kind === "split") {
    body.append(s("path", { d: "M50 0 A50 50 0 0 0 50 100 Z", fill: second }));
  } else if (look.kind === "marble") {
    const blur = s("filter", { id: `${id}b` });
    blur.append(s("feGaussianBlur", { stdDeviation: 5 }));
    defs.append(blur);
    const g = s("g", { filter: `url(#${id}b)`, opacity: 0.75 });
    for (let i = 0; i < 9; i++) {
      const r = 100 * (0.18 + rnd() * 0.3), cx = rnd() * 100, cy = rnd() * 100;
      g.append(s("ellipse", { cx, cy, rx: r, ry: r * 0.6, fill: second }));
    }
    body.append(g);
  } else if (look.kind === "splatter") {
    const colors = look.colors.length > 1 ? look.colors.slice(1) : ["#ffffff", THEME.ink];
    for (let i = 0; i < 70; i++) {
      const d = 100 * (0.012 + rnd() * 0.05), x = rnd() * 100, y = rnd() * 100, h = d * (0.6 + rnd() * 0.6);
      body.append(s("ellipse", { cx: x + d / 2, cy: y + h / 2, rx: d / 2, ry: h / 2, fill: colors[i % colors.length], opacity: 0.9 }));
    }
  }
  if (look.translucent) {
    const g = s("radialGradient", { id: `${id}t` });
    g.append(s("stop", { offset: "40%", "stop-color": "#fff", "stop-opacity": 0 }),
      s("stop", { offset: "75%", "stop-color": "#fff", "stop-opacity": 0.18 }),
      s("stop", { offset: "100%", "stop-color": "#fff", "stop-opacity": 0.35 }));
    defs.append(g);
    body.append(s("circle", { cx: 50, cy: 50, r: 50, fill: `url(#${id}t)` }));
  }
  svg.append(body);
  const groove = light ? "#000" : "#fff";
  for (let i = 0; i < 14; i++) {
    svg.append(s("circle", {
      cx: 50, cy: 50, r: 50 - 100 * (0.04 + i * 0.022), fill: "none",
      stroke: groove, "stroke-opacity": i % 3 === 0 ? 0.08 : 0.04, "stroke-width": 0.4,
    }));
  }
  // A highlight sweep so the spin reads as a spin; satin pressings get less shine.
  const shine = look.satin ? 0.05 : 0.14;
  svg.append(s("path", { d: "M50 50 L50 0 A50 50 0 0 1 85.4 14.6 Z", fill: "#fff", opacity: shine }),
    s("path", { d: "M50 50 L50 100 A50 50 0 0 1 14.6 85.4 Z", fill: "#fff", opacity: shine * 0.7 }));
  if (look.neon) svg.append(s("circle", { cx: 50, cy: 50, r: 49, fill: "none", stroke: base, "stroke-width": 2, opacity: 0.9 }));
  if (look.kind !== "picture") {
    svg.append(s("circle", { cx: 50, cy: 50, r: 18, fill: labelColor, stroke: "rgba(0,0,0,.15)", "stroke-width": 0.5 }));
    const word = s("text", {
      x: 50, y: 42, "text-anchor": "middle", "font-size": 3.2, "font-weight": 800, fill: "#fff", "fill-opacity": 0.75,
      "font-family": "ui-rounded, 'SF Pro Rounded', system-ui, sans-serif", "letter-spacing": 0.2,
    });
    word.textContent = "UNSLEEVED";
    svg.append(word);
  }
  svg.append(s("circle", { cx: 50, cy: 50, r: 1.75, fill: THEME.paper }));
  return svg;
}

/** CoverArt: the Discogs cover, or a printed-sleeve stand-in when there is none (CSV imports) or it won't load. */
export function coverArt(r: VinylRecord): HTMLElement {
  const box = el("div", "cover");
  const standIn = () => {
    const c = coverColor(r.id);
    const sleeve = el("div", "standin", el("span", "halo"), el("span", "who", r.artist), el("span", "what", r.title));
    sleeve.style.setProperty("--c", c);
    return sleeve;
  };
  const url = r.coverURL && /^https:\/\//.test(r.coverURL) ? r.coverURL : null;
  if (!url) { box.append(standIn()); return box; }
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.src = url;
  img.addEventListener("error", () => img.replaceWith(standIn()), { once: true });
  box.append(img);
  return box;
}

/** The golden ticket. */
export function ticket(text: string, outline = false): HTMLElement {
  return el("span", outline ? "ticket outline" : "ticket", outline ? icon("question", "icon tiny") : null, text);
}

export function stamp(): HTMLElement {
  return el("span", "stamp", "UNSLEEVED ✓");
}

/** ConfettiBurst: 120 pieces in the cover's colour plus ticket gold, 2.4 seconds, then gone. */
export function confetti(host: HTMLElement, colors: string[], duration = 2.4): void {
  if (reduceMotion()) return;
  const canvas = el("canvas", "confetti");
  // Over the visible part of the panel, whatever its scroll.
  const rect = host.getBoundingClientRect();
  const top = Math.max(0, rect.top);
  const w = rect.width || 440, h = Math.max(200, Math.min(rect.bottom, window.innerHeight || 800) - top);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  Object.assign(canvas.style, { left: `${rect.left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) { canvas.remove(); return; }
  const start = performance.now();
  const frame = (now: number) => {
    const t = (now - start) / 1000;
    if (t >= duration) { canvas.remove(); return; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const rnd = seeded(42);
    for (let i = 0; i < 120; i++) {
      const angle = rnd() * Math.PI * 2, speed = 260 + rnd() * 420;
      const x = w / 2 + Math.cos(angle) * speed * t;
      const y = h * 0.42 + Math.sin(angle) * speed * t * 0.8 + 520 * t * t;
      const rot = ((rnd() * 360 + t * 540) * Math.PI) / 180;
      const pw = 5 + rnd() * 6, ph = 3 + rnd() * 5;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalAlpha = Math.max(0, 1 - t / duration);
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
