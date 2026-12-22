#!/bin/sh
p=$$
while [ "$p" -gt 1 ]; do
  if tr '\0' ' ' < /proc/$p/cmdline 2>/dev/null | grep -q 'server/index.ts' && tr '\0' '\n' < /proc/$p/environ 2>/dev/null | grep -qx 'FABS_PORT=5252'; then
    kill -KILL "$p"
    exit 0
  fi
  p=$(awk '{print $4}' /proc/$p/stat)
done
echo "no Fabs Bot server above me"
