import { describe, expect, it } from "vitest";
import { signedOutFlag } from "../page/signedout";

describe("signedOutFlag", () => {
  it("remembers a deliberate sign-out across a reload, until it is cleared", () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(signedOutFlag.get(storage)).toBe(false);
    signedOutFlag.set(true, storage);
    expect(signedOutFlag.get(storage)).toBe(true);
    signedOutFlag.set(false, storage);
    expect(signedOutFlag.get(storage)).toBe(false);
  });
  it("falls back quietly when storage is refused", () => {
    const broken = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
    expect(signedOutFlag.get(broken)).toBe(false);
    expect(() => signedOutFlag.set(true, broken)).not.toThrow();
  });
});
