import { applyMarks } from "../src/shared/marks";
import type { RecordState, Verdict, VinylRecord } from "../src/shared/types";

export interface IndexVerdict { verdict: Verdict; labelCoded: number }

export interface Crate {
  source: "discogs" | "csv";
  user: string | null;
  records: VinylRecord[];
  indexVerdicts: { [id: number]: IndexVerdict };
  live: { [id: number]: Verdict };
  states: { [id: number]: RecordState };
  /** When the collection was read from Discogs (ms since 1970). Missing on crates saved before it was kept. */
  readAt?: number | null;
  /** When each live-checked note was fetched from Discogs (ms since 1970). */
  liveAt?: { [id: number]: number };
  /**
   * A CSV crate only: the Discogs account its marks came from, carried over from the crate before it.
   * null or missing when they belong to no account. Signing in as another account leaves them behind.
   */
  marksOf?: string | null;
  /** null when /api/meta was unreachable; filled in on the next load. */
  meta: { dump: string; maxReleaseID: number } | null;
}

export interface Store {
  load(): Promise<Crate | null>;
  save(c: Crate): Promise<void>;
  forget(): Promise<void>;
  persistent: boolean;
}

/** What the index (or the live check) said, before the collector's marks. */
export const indexSaidOf = (c: Crate, id: number): Verdict =>
  c.live[id] ?? c.indexVerdicts[id]?.verdict ?? { type: "unknown", reason: "Not checked yet" };

export function verdictOf(crate: Crate, id: number): Verdict {
  return applyMarks(indexSaidOf(crate, id), crate.states[id] ?? null);
}

function memoryStore(): Store {
  let held: Crate | null = null;
  return {
    persistent: false,
    async load() { return held; },
    async save(c) { held = c; },
    async forget() { held = null; },
  };
}

const DB = "unsleeved";
const STORE = "crate";
const KEY = "current";

const wrap = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
}

/** IndexedDB when the browser allows it, otherwise a store that lasts only for this visit. */
export async function openStore(): Promise<Store> {
  try {
    if (typeof indexedDB === "undefined" || !indexedDB) return memoryStore();
    const db = await openDB();
    // Private modes can open a database that then refuses writes; prove it with a round trip.
    const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);
    await wrap(tx("readonly").get(KEY));
    return {
      persistent: true,
      async load() { return ((await wrap(tx("readonly").get(KEY))) as Crate | undefined) ?? null; },
      async save(c) { await wrap(tx("readwrite").put(c, KEY)); },
      async forget() { await wrap(tx("readwrite").delete(KEY)); },
    };
  } catch {
    return memoryStore();
  }
}
