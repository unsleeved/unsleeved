export interface WelcomeOptions {
  codeCount: number | null;
  signInNote: string | null;
  notice: string | null;
  onCSV(file: File): void;
}

export const WELCOME = {
  title: "Unsleeved",
  lead: "Your records came with free downloads.\nLet’s go find them.",
  steps: (n: number | null) => [
    "Reads your Discogs collection",
    `Checks every release against ${n != null ? n.toLocaleString("en") : "the"} known download codes`,
    "Shows where the code hides and where to redeem it",
  ],
  privacy: "Your crate stays in this browser.",
  signIn: "Sign in with Discogs",
  csv: "Drop your CSV",
  csvHelp: "Or export it from Discogs under Collection, Export, and drop the file here.",
};

export const LOADING = {
  dig: "Digging through your crates…",
  hello: "Saying hi to Discogs…",
  user: (u: string) => `Digging through ${u}’s crates…`,
  progress: (u: string, done: number, total: number) => `Digging through ${u}’s crates… ${done} of ${total}`,
  checking: (n: number) => `Checking ${n} brand-new releases live…`,
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function renderWelcome(root: HTMLElement, o: WelcomeOptions): void {
  root.replaceChildren();
  const wrap = el("section", "welcome");
  wrap.id = "crate"; // where the skip link lands
  wrap.tabIndex = -1;
  wrap.append(el("h1", undefined, WELCOME.title), el("p", "lead", WELCOME.lead));
  const ol = el("ol", "steps");
  for (const s of WELCOME.steps(o.codeCount)) ol.append(el("li", undefined, s));
  wrap.append(ol);

  const buttons = el("div", "buttons");
  // When sign-in isn't switched on it stays on the page, reachable by keyboard and screen reader,
  // says it is unavailable, and does nothing (a link with no address can't be focused or explained).
  let signIn: HTMLElement;
  if (o.signInNote) {
    const b = el("button", "primary", WELCOME.signIn);
    b.type = "button";
    b.setAttribute("aria-disabled", "true");
    b.setAttribute("aria-describedby", "sign-in-note");
    b.title = o.signInNote;
    b.addEventListener("click", (e) => e.preventDefault());
    signIn = b;
  } else {
    const a = el("a", "primary", WELCOME.signIn);
    a.href = "/auth/start";
    signIn = a;
  }
  const pick = el("button", "secondary", WELCOME.csv);
  pick.type = "button";
  const input = el("input");
  input.type = "file";
  input.accept = ".csv,text/csv,text/plain";
  input.hidden = true;
  input.addEventListener("change", () => input.files?.[0] && o.onCSV(input.files[0]));
  pick.addEventListener("click", () => input.click());
  buttons.append(signIn, pick, input);
  wrap.append(buttons);
  if (o.signInNote) {
    const note = el("p", "note", o.signInNote);
    note.id = "sign-in-note";
    wrap.append(note);
  }
  wrap.append(el("p", "help", WELCOME.csvHelp), el("p", "privacy", WELCOME.privacy));
  if (o.notice) wrap.append(el("p", "notice", o.notice));

  for (const ev of ["dragover", "dragenter"] as const)
    wrap.addEventListener(ev, (e) => { e.preventDefault(); wrap.classList.add("drop"); });
  wrap.addEventListener("dragleave", () => wrap.classList.remove("drop"));
  wrap.addEventListener("drop", (e) => {
    e.preventDefault();
    wrap.classList.remove("drop");
    const f = e.dataTransfer?.files?.[0];
    if (f) o.onCSV(f);
  });
  root.append(wrap);
}

export function renderLoading(root: HTMLElement, text: string, progress: number): void {
  let box = root.querySelector<HTMLElement>(".loading");
  if (!box) {
    root.replaceChildren();
    box = el("section", "loading");
    box.id = "crate";
    box.tabIndex = -1;
    box.append(el("p", "text"), Object.assign(el("progress"), { max: 1 }));
    box.querySelector("progress")!.setAttribute("aria-label", "How far along");
    root.append(box);
  }
  box.querySelector(".text")!.textContent = text;
  box.querySelector("progress")!.value = progress;
}
