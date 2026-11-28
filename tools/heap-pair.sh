#!/bin/bash
# tools/heap-pair.sh <arm A folder> <arm B folder> <port> <rounds> [<shot list>]: the frame-time shots (tools/shots/load-frame-times.json: stills of the downtown street and High Park, then 20 s of
# frame intervals at each) of two built folders, interleaved A B A B ..., on the Mac mini (run it through gpu2-local, from the worktree). Files: <tag>-m-downtown.png and
# <tag>-frame-times-downtown.json etc. in $GPU2_OUT, with tag pair-<round>-<A|B>; draw a pair with tools/frame-time-chart.mjs --overlay.
A=$1; B=$2; PORT=$3; ROUNDS=${4:-1}; SHOTS=${5:-tools/shots/load-frame-times.json}
for r in $(seq 1 "$ROUNDS"); do
  for arm in A B; do
    root=$A; [ "$arm" = B ] && root=$B
    env CAPTURE_ROOT=$root CAPTURE_PORT=$PORT CAPTURE_CDN_CACHE=1 CAPTURE_NAVIGATION_TIMEOUT_MS=180000 CAPTURE_TAG=pair-$r-$arm \
      "CAPTURE_QUERY=?liveDate=2026-11-26&liveClock=2026-11-26T17:00:00Z&autoscale=0" node tools/capture.mjs "$SHOTS" 2>&1 | grep -E "rror|exit" | grep -v 404
  done
done
