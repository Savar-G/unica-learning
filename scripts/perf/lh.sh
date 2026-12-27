#!/usr/bin/env bash
set -euo pipefail

url=${1:?Pass the URL of a production build}
out=${2:-.lh}
mkdir -p "$out"

for device in mobile desktop; do
  flags=()
  if [[ $device == desktop ]]; then flags+=(--preset=desktop); fi
  for run in 1 2 3; do
    npx -y lighthouse@latest "$url" --only-categories=performance --quiet \
      --chrome-flags="--headless=new" --output=json \
      --output-path="$out/$device-$run.json" "${flags[@]}"
  done
  jq -s -e -r --arg device "$device" '
    map(.categories.performance.score | numbers | . * 100 | round) |
    if length != 3 then error("Missing performance score")
    else "\($device) \(.) median \(sort[1])" end
  ' "$out/$device-"{1,2,3}.json
done

jq -r '
  [.audits[] | select(.score != null and .score < 1 and .metricSavings != null)]
  | sort_by(-(.metricSavings.LCP // 0) - (.metricSavings.FCP // 0) - (.metricSavings.TBT // 0))
  | .[] | "\(.id) \(.metricSavings) \(.title)"
' "$out/mobile-3.json"
