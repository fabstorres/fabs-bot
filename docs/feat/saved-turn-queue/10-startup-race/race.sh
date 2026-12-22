S=${SCRATCH:?set SCRATCH to an empty folder}
U=http://127.0.0.1:5254
rboot() { # $1 source dir, $2 run dir
  ( cd $1 || exit; env -i HOME=$HOME USER=$USER PATH=$S/slowts:$HOME/.bun/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin SHELL=/bin/bash LANG=C.UTF-8 XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR TMPDIR=/tmp CLAUDE_CONFIG_DIR=$S/claude-config FABS_PORT=5254 FABS_DATA_DIR=$2/data FABS_WORK_ROOT=$2/work setsid bun server/index.ts >> $2/server.log 2>&1 < /dev/null & )
  for i in $(seq 400); do curl -sf -o /dev/null $U/api/bots && { ss -ltnp | grep '127.0.0.1:5254 ' | sed 's/.*pid=\([0-9]*\).*/\1/' > $2/pid; return; }; sleep 0.02; done; echo "failed to start"; tail -5 $2/server.log
}
rstop() { local p=$(cat $1/pid); [ "$(ps -o pgid= -p $p | tr -d ' ')" = "$p" ] || { echo "pgid mismatch"; return 1; }; kill -TERM $p; while kill -0 $p 2>/dev/null; do sleep 0.05; done; sleep 0.3; kill -KILL -$p 2>/dev/null; }
jpost() { curl -s -X POST -H 'content-type: application/json' -d "$2" $U$1; }
rmsgs() { curl -s $U/api/threads/$1/messages | python3 -c "
import json,sys
for m in json.load(sys.stdin): print(m['seq'], m['author'], m['status'], ' | '.join((p.get('text') or '['+p['type']+']')[:90].replace(chr(10),' / ') for p in m['parts']))"; }
race() { # $1 label, $2 source dir
  local R=$S/race-$1; rm -rf $R; mkdir -p $R; : > $S/slowts/calls.log
  echo "## $1"
  rboot $2 $R
  local BOT=$(jpost /api/bots '{"name":"Pinger","role":"Test","provider":"claude","model":"claude-haiku-5-5","autonomy":"full"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
  local T=$(jpost /api/bots/$BOT/direct '{}' | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
  local RID=$(jpost /api/routines "{\"botId\":\"$BOT\",\"name\":\"Ping\",\"cron\":\"0 0 1 1 *\",\"threadId\":\"$T\",\"prompt\":\"Run the bash command sleep 8, then reply with just: pong. This always needs the user's attention, so never stay quiet.\"}" | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
  rstop $R
  rboot $2 $R
  jpost /api/routines/$RID/run '{}' >/dev/null; echo "Run now sent $(python3 -c "import time;print(time.time())")"
  sleep 3.5; echo "listening addresses:"; grep -o "listening on .*" $R/server.log | sort -u
  for i in $(seq 60); do sleep 1; rmsgs $T | grep -q "bot streaming" || { [ $i -gt 8 ] && break; }; done
  sleep 3; rmsgs $T; echo "pong replies: $(rmsgs $T | grep -cE ' bot done .*pong$')"
  echo "tailscale stand-in calls:"; cut -d' ' -f2- $S/slowts/calls.log | sort | uniq -c
  rstop $R
}
