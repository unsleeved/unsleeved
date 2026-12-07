import { INDEX_SQL } from "../src/worker/verdicts";

/** Split a SQL dump into statements, respecting single-quoted strings. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    cur += c;
    if (c === "'") inQ = !inQ;
    else if (c === ";" && !inQ) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export async function seedIndex(db: D1Database, subsetSql: string): Promise<void> {
  const stmts = [...splitSql(subsetSql), ...splitSql(INDEX_SQL)];
  for (let i = 0; i < stmts.length; i += 50) {
    await db.batch(stmts.slice(i, i + 50).map((s) => db.prepare(s)));
  }
}
