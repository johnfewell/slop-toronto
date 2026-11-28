#!/bin/bash
# tools/still-pair.sh <root A> <root B> <port>: the stills of tools/shots/<list>.json (default load-stills.json: the downtown street and High Park's woods,
# 12 s after ready, and after the late build when the page has one) for two built sites back to back. Through gpu2-local.
# e.g. gpu2-local <name> -- bash tools/still-pair.sh .load/base dist 8871
set -e
A=$1; B=$2; PORT=$3; LIST=${4:-tools/shots/load-stills.json}
for arm in A B; do
  root=$A; [ "$arm" = B ] && root=$B
  env CAPTURE_ROOT="$root" CAPTURE_PORT="$PORT" CAPTURE_CDN_CACHE=1 CAPTURE_TAG="$arm-" 'CAPTURE_QUERY=?liveDate=2026-11-26&liveClock=2026-11-26T17:00:00Z' node tools/capture.mjs "$LIST"
done
