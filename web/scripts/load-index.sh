#!/bin/sh
# Load the code index (../out/codes.sqlite) into D1, plus the extra indexes in INDEX_SQL
# (src/worker/verdicts.ts, the one copy the worker tests seed with too).
#
# 1. Drop leftovers of an earlier run (<table>_old, <table>_new).
# 2. Load every row into side tables (codes_new, label_year_new, ...), in chunks.
# 3. Swap, in one last file: live tables to <table>_old, <table>_new to live, drop the old
#    tables' indexes, add the INDEX_SQL indexes to the new ones, drop <table>_old.
# A failure in 1 or 2 leaves the live index as it was. Step 3 is one file:
# - --local: wrangler runs a file as one D1 batch, which is one transaction, so a failure inside
#   the swap rolls the whole file back (tried with a failure injected between the renames).
# - --remote: wrangler sends the file through D1's import API and prints "if the execution fails
#   to complete, your DB will return to its original state". D1's docs don't promise this; we
#   have not tried a failing remote swap. If one is ever left half done, the data is in
#   <table>_old or <table>_new: rerun this script.
#
# Usage: scripts/load-index.sh --local|--remote [more `wrangler d1 execute` flags]
#   INDEX=path/to/codes.sqlite scripts/load-index.sh --local   loads another file
#   scripts/load-index.sh --local --persist-to /tmp/d1         loads into a scratch local database
set -eu
cd "$(dirname "$0")/.."
MODE="${1:-}"
case "$MODE" in
  --local|--remote) ;;
  *) echo "Usage: scripts/load-index.sh --local|--remote [more wrangler d1 execute flags]" >&2; exit 1 ;;
esac
shift
SRC="${INDEX:-../out/codes.sqlite}"
[ -f "$SRC" ] || { echo "no index at $SRC" >&2; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

d1() {
  f="$1"; shift
  npx wrangler d1 execute DB "$MODE" --yes --file "$f" "$@" >/dev/null
}

# The extra indexes, from the worker's own source.
node --import tsx --input-type=module \
  -e 'const { INDEX_SQL } = await import("./src/worker/verdicts.ts"); process.stdout.write(INDEX_SQL + "\n");' \
  > "$TMP/indexes.sql"

# Equivalent of .dump for the four tables, renamed to <table>_new, with every row on one line and
# control characters written as char(n): newer sqlite3 dumps emit unistr(), which D1 rejects.
python3 -I - "$SRC" "$TMP" <<'PY'
import re, sqlite3, sys
src, out = sys.argv[1], sys.argv[2]
TABLES = ("codes", "label_year", "master_codes", "meta")
INDEX_SQL = open(out + "/indexes.sql").read().strip()
INDEX_NAMES = re.findall(r"CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)", INDEX_SQL, re.I)
if not INDEX_NAMES: sys.exit("INDEX_SQL names no indexes")
db = sqlite3.connect(src)
def lit(v):
    if v is None: return "NULL"
    if isinstance(v, (int, float)): return repr(v)
    s = str(v).replace("'", "''")
    parts = re.split(r"([\x00-\x1f])", s)
    out = []
    for p in parts:
        if len(p) == 1 and ord(p) < 32: out.append("char(%d)" % ord(p))
        elif p: out.append("'" + p + "'")
    return "||".join(out) if out else "''"
with open(out + "/schema.sql", "w") as schema, open(out + "/rows.sql", "w") as rows:
    for t in TABLES:
        row = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone()
        if row is None: sys.exit("index has no table " + t)
        ddl = " ".join(row[0].split())
        name = r'^CREATE TABLE\s+"?%s"?' % t
        new_ddl, n = re.subn(name, "CREATE TABLE %s_new" % t, ddl)
        if n != 1: sys.exit("unexpected schema for " + t)
        live_ddl = re.sub(name, "CREATE TABLE IF NOT EXISTS %s" % t, ddl)
        # Leftovers first; an empty live table on a first load, so the swap's renames always apply.
        schema.write("DROP TABLE IF EXISTS %s_old;\nDROP TABLE IF EXISTS %s_new;\n%s;\n%s;\n" % (t, t, live_ddl, new_ddl))
        for r in db.execute("SELECT * FROM " + t):
            rows.write("INSERT INTO %s_new VALUES(%s);\n" % (t, ",".join(lit(v) for v in r)))
    swap = (["ALTER TABLE %s RENAME TO %s_old;" % (t, t) for t in TABLES]
        + ["ALTER TABLE %s_new RENAME TO %s;" % (t, t) for t in TABLES]
        # The old tables took their indexes, and the index names, with them.
        + ["DROP INDEX IF EXISTS %s;" % n for n in INDEX_NAMES]
        + [INDEX_SQL]
        + ["DROP TABLE %s_old;" % t for t in TABLES])
    open(out + "/swap.sql", "w").write("\n".join(swap) + "\n")
PY

# Leftovers out and side tables in, then rows in chunks of 5000 lines to stay under D1 file limits.
d1 "$TMP/schema.sql" "$@"
mkdir "$TMP/parts"
split -l 5000 "$TMP/rows.sql" "$TMP/parts/rows-"
for f in "$TMP"/parts/rows-*; do
  d1 "$f" "$@"
done

# Swap.
d1 "$TMP/swap.sql" "$@"
echo "loaded"
