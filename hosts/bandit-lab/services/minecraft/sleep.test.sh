#!/usr/bin/env bash
# Test for sleep.sh with fake systemctl/mcrcon/curl/date: parsing, the idle clock, stop order, wake, fail-safe.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/sleep.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/prom"
stub() { printf '#!%s\n%s\n' "$BASH" "$2" >"$tmp/bin/$1" && chmod +x "$tmp/bin/$1"; }
# ACTIVE: the units that are up; systemctl stop/start edit it like systemd would
stub systemctl 'echo "systemctl $*" >>"$LOG"
case $1 in
  is-active) grep -qx "${!#}" "$ACTIVE" ;;
  stop) shift; for u in "$@"; do grep -vx "$u" "$ACTIVE" >"$ACTIVE.n" || true; mv "$ACTIVE.n" "$ACTIVE"; done ;;
  start) shift; printf "%s\n" "$@" >>"$ACTIVE" ;;
esac'
stub mcrcon '[ -n "${MCRCON_PASS:-}" ] || exit 9; [ "$RCON_FAIL" = 1 ] && exit 1; [ "$*" = "${*/25576/}" ] && echo "$PAPER_LIST" || echo "$SANDBOX_LIST"'
stub curl 'for a; do case $a in @*) cat "${a#@}" >/dev/null ;; esac; done; [ "$HUB_FAIL" = 1 ] && exit 22; echo "$FLEET"'
stub date 'echo "$NOW"'
stub sleep ':'
echo pw >"$tmp/pw"
export PATH="$tmp/bin:$PATH" LOG="$tmp/log" ACTIVE="$tmp/active" MC_SLEEP_STATE="$tmp/state" MC_SLEEP_LOCK="$tmp/lock" MC_WAKE_DIR="$tmp/wake" \
  MC_SLEEP_PROM="$tmp/prom/minecraft_sleep.prom" MC_SLEEP_WORKERS="docker-mcbots-worker-2 docker-mcbots-worker-3" \
  MC_SLEEP_RCON_PASSWORD_FILE="$tmp/pw" MC_SLEEP_SANDBOX_PASSWORD_FILE="$tmp/pw" MC_SLEEP_HUB_TOKEN_FILE="$tmp/pw" \
  RCON_FAIL=0 HUB_FAIL=0 SANDBOX_LIST='There are 0 of a max of 20 players online: '
run() { bash "$script" "$@"; }
up() { printf '%s\n' minecraft-server-velocity minecraft-server-paper docker-mcbots docker-mcbots-worker-2 docker-mcbots-worker-3 >"$ACTIVE"; }
idle='{"bots":[{"name":"bot1","job":"guard -271 66 -212 16","queued":0},{"name":"bot3","job":"wheatfarm at -1 2 3","queued":0},{"name":"MisaBot","job":null,"queued":0}]}'

# parsing
[ "$(echo 'There are 3 of a max of 16 players online: bot1, fancy8869, MisaBot' | run real-players)" = fancy8869 ]
[ -z "$(echo 'There are 2 of a max of 16 players online: bot12, EM_Trader' | run real-players)" ]
[ -z "$(echo 'There are 0 of a max of 16 players online: ' | run real-players)" ]
[ "$(echo 'There are 1 of a max of 16 players online: §abot123' | run real-players)" = bot123 ] # three digits are no bot
[ -z "$(echo 'There are 2 of a max of 16 players online: [Arbeiter·Bergbau] bot20, §6[Agent·Sammler] §fbot1' | run real-players)" ] # team prefixes
[ "$(echo 'There are 1 of a max of 16 players online: [Owner] fancy8869' | run real-players)" = fancy8869 ]
[ "$(echo "$idle" | run busy-bots)" = 0 ]
[ "$(echo '{"bots":[{"name":"bot1","job":"mine iron_ore 64","queued":0}]}' | run busy-bots)" = 1 ]
[ "$(echo '{"bots":[{"name":"bot1","job":"guard 1 2 3","queued":2}]}' | run busy-bots)" = 1 ]

# first idle check only starts the clock; 19 min later still awake
up
export PAPER_LIST='There are 1 of a max of 16 players online: bot1' FLEET="$idle" NOW=1000
run check
[ "$(cat "$tmp/state/last-active")" = 1000 ]
NOW=$((1000 + 19 * 60)) run check
[ ! -e "$tmp/state/asleep" ]
grep -q 'minecraft_sleeping 0' "$tmp/prom/minecraft_sleep.prom"

# a real player or a finite job resets the clock
PAPER_LIST='There are 1 of a max of 16 players online: fancy8869' NOW=2000 run check
[ "$(cat "$tmp/state/last-active")" = 2000 ]
FLEET='{"bots":[{"name":"bot2","job":"build at 1 2 3","queued":0}]}' NOW=2100 run check
[ "$(cat "$tmp/state/last-active")" = 2100 ]
# RCON or hub not answering counts as activity
RCON_FAIL=1 NOW=9000 run check
HUB_FAIL=1 NOW=9100 run check
[ "$(cat "$tmp/state/last-active")" = 9100 ]

# a running backup snapshot holds the lock: no sleep yet
: >"$LOG"
NOW=$((9100 + 20 * 60)) flock "$tmp/lock" bash "$script" check | grep -q "backup snapshot runs"
[ ! -e "$tmp/state/asleep" ]
if grep -q 'systemctl stop' "$LOG"; then exit 1; fi

# 20 idle minutes: bots stop first, then the servers; Velocity stays
: >"$LOG"
NOW=$((9100 + 20 * 60)) run check
[ -e "$tmp/state/asleep" ]
grep -q 'minecraft_sleeping 1' "$tmp/prom/minecraft_sleep.prom"
[ "$(grep 'systemctl stop' "$LOG")" = $'systemctl stop docker-mcbots-worker-2 docker-mcbots-worker-3 docker-mcbots\nsystemctl stop minecraft-server-sandbox minecraft-server-paper' ]
[ "$(cat "$ACTIVE")" = minecraft-server-velocity ]
[ "$(cat "$tmp/state/units")" = $'docker-mcbots-worker-2\ndocker-mcbots-worker-3\ndocker-mcbots\nminecraft-server-paper' ]
NOW=99999 run check # asleep: nothing happens
[ "$(cat "$ACTIVE")" = minecraft-server-velocity ]

# wake starts what ran (not the sandbox that was off), servers before bots, and empties the wake dir
mkdir -p "$tmp/wake" && touch "$tmp/wake/velocity"
: >"$LOG"
run wake
[ ! -e "$tmp/state/asleep" ]
[ ! -e "$tmp/wake/velocity" ]
grep -q 'minecraft_sleeping 0' "$tmp/prom/minecraft_sleep.prom"
[ "$(grep 'systemctl start' "$LOG")" = $'systemctl start minecraft-server-paper\nsystemctl start docker-mcbots-worker-2 docker-mcbots-worker-3 docker-mcbots' ]
# a second wake (not asleep) starts nothing
: >"$LOG"
run wake | grep -q 'not asleep'
if grep -q 'systemctl start' "$LOG"; then exit 1; fi

# Paper started by something else while asleep: awake again, clock restarted
touch "$tmp/state/asleep"
NOW=50000 run check
[ ! -e "$tmp/state/asleep" ]
[ "$(cat "$tmp/state/last-active")" = 50000 ]

# Paper stopped by hand (no marker): left alone, clock cleared
printf 'minecraft-server-velocity\n' >"$ACTIVE"
: >"$LOG"
NOW=60000 run check
[ ! -e "$tmp/state/last-active" ]
if grep -q 'systemctl st' "$LOG"; then exit 1; fi

echo "sleep tests passed"
