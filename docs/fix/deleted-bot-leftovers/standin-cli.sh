#!/usr/bin/env bash
dir=$(dirname "$(readlink -f "$0")")
if [ "$1" = mcp ] && [ "$2" = list ] && [ "$3" != --json ]; then
  wait=$(cat "$dir/ctl/scan-sleep" 2>/dev/null || echo 0)
  echo "$(date +%T.%3N) pid=$$ mcp list start, sleeping ${wait}s" >> "$dir/ctl/calls.log"
  if [ "$wait" != 0 ]; then exec sleep "$wait"; fi
  if [ -f "$dir/ctl/scan-exit" ]; then exit "$(cat "$dir/ctl/scan-exit")"; fi
  echo "standin-docs: https://docs.example.invalid/mcp (HTTP) - ✓ Connected"
  exit 0
fi
exec bun "$dir/standin.ts" "$@"
