#!/bin/bash
# tools/late-frame-pair.sh <phone|desktop> <round> <port> <arm name=built folder>...: the frame intervals of the first 60 s after ready (and the
# time to ready) of each built site, one after the other, so a round is back to back on one machine (jf-lo4, docs/start-up-load.md). The shot is
# tools/shots/late-frame-times.json (the frame-times shot with the late build's longest steps and the frames they were in); the build is not waited
# for (CAPTURE_NO_LATE_WAIT=1). The phone profile is the 412x915 touch viewport at 4x CPU throttle on the low tier, as the README's frame-time recipe.
# FT_SECONDS=150 records longer (to see where the build ends).
# e.g. gpu2-local <name> -- bash tools/late-frame-pair.sh phone 1 8861 main=.load/main new=dist
# The metrics land in $GPU2_OUT as <profile>-r<round>-<arm>-late-frame-times.json (and the capture's console in ...-console.log); tools/frame-time-chart.mjs draws them.
set -e
P=$1; R=$2; PORT=$3; shift 3
OUT=${GPU2_OUT:-capture-out}
mkdir -p "$OUT"
for armspec in "$@"; do
  arm=${armspec%%=*}; root=${armspec#*=}
  tag="$P-r$R-$arm"
  if [ "$P" = phone ]; then
    env CAPTURE_ROOT="$root" CAPTURE_PORT="$PORT" CAPTURE_CDN_CACHE=1 CAPTURE_UNCAPPED=1 CAPTURE_NO_LATE_WAIT=1 CAPTURE_NAVIGATION_TIMEOUT_MS=180000 CAPTURE_READY_TIMEOUT_MS=400000 \
      CAPTURE_TAG="$tag" CAPTURE_FT_SECONDS=${FT_SECONDS:-60} CAPTURE_VIEWPORT=412x915 CAPTURE_DPR=2.625 CAPTURE_MOBILE=1 CAPTURE_CPU_THROTTLE=4 \
      'CAPTURE_QUERY=?quality=low&autoscale=0&time=midday' node tools/capture.mjs tools/shots/late-frame-times.json | tee "$OUT/$tag-capture.log" | grep -E "ready after|fps" || true
  else
    env CAPTURE_ROOT="$root" CAPTURE_PORT="$PORT" CAPTURE_CDN_CACHE=1 CAPTURE_UNCAPPED=1 CAPTURE_NO_LATE_WAIT=1 CAPTURE_NAVIGATION_TIMEOUT_MS=180000 CAPTURE_READY_TIMEOUT_MS=400000 \
      CAPTURE_TAG="$tag" CAPTURE_FT_SECONDS=${FT_SECONDS:-60} 'CAPTURE_QUERY=?time=midday' node tools/capture.mjs tools/shots/late-frame-times.json | tee "$OUT/$tag-capture.log" | grep -E "ready after|fps" || true
  fi
done
