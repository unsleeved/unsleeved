import type { VinylRecord } from "../src/shared/types";
import type { IndexVerdict } from "./store";

export type Reply<T> = { kind: "ok"; data: T } | { kind: "signIn" } | { kind: "error"; status: number };

export interface CollectionPage {
  records: VinylRecord[];
  verdicts: { [id: number]: IndexVerdict };
  page: number;
  pages: number;
  items: number;
  /** Whose collection this is: the signed-in session's Discogs username. */
  user: string;
}
export interface Meta { maxReleaseID: number; dump: string; codes: number; builtOn: string }

async function get<T>(path: string): Promise<Reply<T>> {
  try {
    const res = await fetch(path, { credentials: "same-origin" });
    if (res.status === 401) return { kind: "signIn" };
    if (!res.ok) return { kind: "error", status: res.status };
    return { kind: "ok", data: (await res.json()) as T };
  } catch {
    return { kind: "error", status: 0 };
  }
}

export const fetchMe = () => get<{ user: string }>("/api/me");
export const fetchMeta = () => get<Meta>("/api/meta");
export const fetchCollectionPage = (n: number) => get<CollectionPage>(`/api/collection?page=${n}`);

/** Only what the index lookup needs: ids, labels and year. No titles, artists or dates. */
export const minimal = (r: VinylRecord) => ({
  id: r.id,
  masterID: r.masterID,
  year: r.year,
  labels: r.labels.map((l) => ({ id: l.id, name: l.name })),
});

export async function postVerdicts(records: VinylRecord[]): Promise<Reply<{ verdicts: { [id: number]: IndexVerdict } }>> {
  try {
    const res = await fetch("/api/verdicts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ records: records.map(minimal) }),
    });
    if (!res.ok) return { kind: "error", status: res.status };
    return { kind: "ok", data: await res.json() };
  } catch {
    return { kind: "error", status: 0 };
  }
}

export async function signOut(): Promise<void> {
  try { await fetch("/auth/out", { method: "POST" }); } catch { /* the cookie lapses on its own */ }
}

/** True when the server has Discogs sign-in configured. */
export async function signInAvailable(): Promise<boolean> {
  const r = await get<{ signIn: boolean }>("/api/config");
  return r.kind === "ok" ? r.data.signIn : true;
}

/** Where other codes on a label were redeemed, per the index. Empty when the Worker can't say. */
export async function fetchLabelHosts(labelID: number | null, name: string): Promise<{ host: string; releases: number; url: string }[]> {
  const q = new URLSearchParams();
  if (labelID != null && labelID > 0) q.set("label_id", String(labelID));
  q.set("name", name);
  const r = await get<{ hosts: { host: string; releases: number; url: string }[] }>(`/api/label-hosts?${q}`);
  return r.kind === "ok" ? r.data.hosts : [];
}
