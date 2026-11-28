#!/bin/bash
# tools/frame-pair.sh <root A> <root B> <port> [round]: the frame-time shots of tools/shots/load-frame-times.json (the downtown street and High Park's
# woods, 20 s of frame intervals each, uncapped) for two built sites, one after the other, so the pair is back to back on the same mini.
# Run it through gpu2-local; the metrics land in $GPU2_OUT as <tag>-frame-times-*.json for tools/frame-time-chart.mjs.
# e.g. gpu2-local <name> -- bash tools/frame-pair.sh .load/base dist 8851 1
set -e
A=$1; B=$2; PORT=$3; R=${4:-1}
for arm in A B; do
  root=$A; [ "$arm" = B ] && root=$B
  env CAPTURE_ROOT="$root" CAPTURE_PORT="$PORT" CAPTURE_CDN_CACHE=1 CAPTURE_UNCAPPED=1 CAPTURE_TAG="r$R-$arm-" CAPTURE_FT_SECONDS=20 \
    'CAPTURE_QUERY=?liveDate=2026-11-26&liveClock=2026-11-26T17:00:00Z' node tools/capture.mjs tools/shots/load-frame-times.json
done
