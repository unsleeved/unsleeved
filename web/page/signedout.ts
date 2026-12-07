/** One-bit memories in localStorage that outlive a reload (and the trip to Discogs and back). */
function flag(key: string) {
  return {
    get(storage: Pick<Storage, "getItem"> | undefined = safe()): boolean {
      try { return storage?.getItem(key) === "1"; } catch { return false; }
    },
    set(on: boolean, storage: Pick<Storage, "setItem" | "removeItem"> | undefined = safe()): void {
      try { if (on) storage?.setItem(key, "1"); else storage?.removeItem(key); } catch { /* private mode: we fall back to the plain behaviour */ }
    },
  };
}

/** The collector signed out on purpose, so the next visit says "Signed out" and not "Discogs asked again". */
export const signedOutFlag = flag("unsleeved.signedOut");

/**
 * The collector left a CSV crate through "Sign in with Discogs to check it". Read once on the way back:
 * signed in, the collection is read from Discogs with the marks kept; otherwise the CSV crate stays.
 */
export const csvSignInFlag = flag("unsleeved.csvSignIn");

function safe(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}
