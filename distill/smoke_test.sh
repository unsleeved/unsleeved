#!/bin/bash
# Smoke test for the index distiller. Runs stage 1 (Python) on distill/testdata/sample-releases.xml.gz and checks
# the tables. If a built stage 2 tool is given (or UNSLEEVED_DISTILL is set), runs that too and checks codes.sqlite.
# Usage: distill/smoke_test.sh [path/to/unsleeved-distill]
set -euo pipefail
cd "$(dirname "$0")/.."
TOOL="${1:-${UNSLEEVED_DISTILL:-}}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/unsleeved-smoke.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "SMOKE TEST FAILED: $*" >&2; exit 1; }
q() { sqlite3 "$1" "$2"; }

python3 -I distill/stage1_stream.py distill/testdata/sample-releases.xml.gz "$WORK/stage1.sqlite" >/dev/null

[[ "$(q "$WORK/stage1.sqlite" "select count(*) from meta where k in ('releases_seen','vinyl','candidates')")" == 3 ]] || fail "stage 1 meta is missing keys"
[[ "$(q "$WORK/stage1.sqlite" "select json_extract(v,'$') from meta where k='releases_seen'")" == 9 ]] || fail "expected 9 releases seen"
[[ "$(q "$WORK/stage1.sqlite" "select json_extract(v,'$') from meta where k='vinyl'")" == 8 ]] || fail "expected 8 vinyl releases (the CD is skipped)"
# Candidates: the four with a download word in notes (1-4), the "does not include" one (6, stage 2 decides), and the format-text one (9).
[[ "$(q "$WORK/stage1.sqlite" "select group_concat(id) from (select id from candidates order by id)")" == "9000001,9000002,9000003,9000004,9000006,9000009" ]] || fail "unexpected stage 1 candidates"
[[ "$(q "$WORK/stage1.sqlite" "select count(*) from candidates where id in (9000005,9000007,9000008)")" == 0 ]] || fail "a plain or non-vinyl release became a candidate"
[[ "$(q "$WORK/stage1.sqlite" "select sum(vinyl) from label_year")" == 8 ]] || fail "label_year should count 8 vinyl releases"
echo "stage 1 ok: 9 seen, 8 vinyl, 6 candidates"

if [[ -z "$TOOL" ]]; then echo "stage 2 skipped (no built unsleeved-distill given)"; exit 0; fi
[[ -x "$TOOL" ]] || fail "stage 2 tool not found or not executable: $TOOL"
"$TOOL" "$WORK/stage1.sqlite" "$WORK/codes.sqlite" corrections >/dev/null

for t in codes label_year master_codes meta reports; do
  [[ "$(q "$WORK/codes.sqlite" "select count(*) from sqlite_master where name='$t'")" == 1 ]] || fail "codes.sqlite has no table $t"
done
N="$(q "$WORK/codes.sqlite" "select count(*) from codes")"
[[ "$N" -ge 4 ]] || fail "expected at least 4 coded releases, got $N"
for id in 9000001 9000002 9000003 9000004; do
  [[ "$(q "$WORK/codes.sqlite" "select count(*) from codes where id=$id")" == 1 ]] || fail "release $id should have a code"
done
[[ "$(q "$WORK/codes.sqlite" "select count(*) from codes where id in (9000005,9000006,9000007,9000008)")" == 0 ]] || fail "a release without a code was indexed"
[[ "$(q "$WORK/codes.sqlite" "select v from meta where k='codes'")" == "$(q "$WORK/codes.sqlite" "select count(*) from codes")" ]] || fail "meta codes count does not match the table"
echo "stage 2 ok: $N codes"
