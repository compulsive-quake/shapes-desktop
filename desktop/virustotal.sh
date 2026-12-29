#!/usr/bin/env bash
# Uploads files to VirusTotal and prints a markdown line with the scan link of each. Needs VT_API_KEY, curl and jq.
#   virustotal.sh [--wait] <file>...      --wait: until the scans are done; what was found goes to stderr
set -euo pipefail
wait=; [ "$1" = --wait ] && { wait=1; shift; }
api=https://www.virustotal.com/api/v3
vt() { curl -sSf --retry 3 --retry-delay 20 -H "x-apikey: $VT_API_KEY" "$@"; }
for f in "$@"; do
  url=$api/files
  if [ "$(stat -c %s "$f")" -gt 32000000 ]; then url=$(vt "$api/files/upload_url" | jq -er .data); fi   # over 32 MB: a one-time upload address
  id=$(vt -F "file=@$f" "$url" | jq -er .data.id)
  if [ -n "$wait" ]; then
    for i in $(seq 60); do
      sleep 20   # the free API allows 4 requests a minute
      scan=$(vt "$api/analyses/$id")
      [ "$(jq -r .data.attributes.status <<< "$scan")" = completed ] && break
      [ "$i" = 60 ] && { echo "::error::The scan of $f did not finish in time" >&2; exit 1; }
    done
    { echo "$f"; jq -c .data.attributes.stats <<< "$scan"
      jq -r '.data.attributes.results[] | select(.category == "malicious" or .category == "suspicious") | "  " + .engine_name + ": " + (.result // "")' <<< "$scan"; } >&2
  fi
  echo "- \`$f\`: https://www.virustotal.com/gui/file/$(sha256sum "$f" | cut -d' ' -f1)"
done
