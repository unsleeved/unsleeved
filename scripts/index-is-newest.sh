#!/bin/bash
# Says whether a new index release should become the repository's "latest" release.
#
# Usage: gh release list --json tagName --jq '.[].tagName' | scripts/index-is-newest.sh index-YYYYMM
#
# Reads the existing release tags on stdin and prints "true" when the new tag is the same month as
# or newer than every index-YYYYMM tag there, otherwise "false". The apps download
# releases/latest/download/codes.sqlite, so a hand-run for an older month must not become latest.
set -euo pipefail

TAG="${1:-}"
[[ "$TAG" =~ ^index-[0-9]{6}$ ]] || { echo "Usage: $0 index-YYYYMM (existing tags on stdin)" >&2; exit 2; }

NEWEST=""
while IFS= read -r t; do
  [[ "$t" =~ ^index-[0-9]{6}$ ]] || continue
  if [[ -z "$NEWEST" || "$t" > "$NEWEST" ]]; then NEWEST="$t"; fi
done

# YYYYMM sorts the same as text, so a plain string comparison is enough.
if [[ -z "$NEWEST" || ! "$NEWEST" > "$TAG" ]]; then echo true; else echo false; fi
