# mc-sleep check|wake|real-players|busy-bots
#
# Deep sleep for the Minecraft stack (the lab overheats). `check` (timer, every 5 min): when no real player is on
# Paper or the sandbox and no bot works on a finite job for MC_SLEEP_IDLE_S (20 min), stop the bots, then the
# sandbox and Paper (their stop saves the worlds). Velocity stays up as the waker. `wake` (mc-wake.path, a file in
# /run/mc-wake from BotGate or `botchef wake`) starts what was running. Sleeping is marked by $state/asleep and the
# node-exporter metric minecraft_sleeping, which keeps the minecraft-down alert quiet. Anything uncertain (RCON or
# hub not answering) counts as activity: the stack never sleeps on a guess.
set -euo pipefail

state=${MC_SLEEP_STATE:-/run/mc-sleep}
wake_dir=${MC_WAKE_DIR:-/run/mc-wake}
prom=${MC_SLEEP_PROM:-/var/lib/node-exporter-textfile/minecraft_sleep.prom}
idle_after=${MC_SLEEP_IDLE_S:-1200}
paper=minecraft-server-paper
sandbox=minecraft-server-sandbox
hub=docker-mcbots
read -r -a workers <<<"${MC_SLEEP_WORKERS:-}" # docker-mcbots-worker-N, from the module
bot_re='^(bot[0-9]{1,2}|MisaBot|EM_Trader)$'  # BotGate.java BOT
# Orders that run "until stopped" (mcbots VALIDATE) are a bot's resting state, not work that should keep the lab awake.
standing_re='^(guard|trade|shift|treefarm|wheatfarm|cropfarm|animalfarm)$'

# stdin: an RCON `list` reply ("There are 2 of a max of 16 players online: bot1, fancy8869"); prints the real players.
real_players() {
  # Entries are display names with team prefixes ("[Arbeiter·Bergbau] bot20"); names have no spaces, so keep the last word.
  sed -e 's/§.//g' | sed -n 's/^.*players online: *//p' | tr ',' '\n' | sed -e 's/^ *//' -e 's/ *$//' -e 's/.* //' | { grep -v -E -e "$bot_re" -e '^$' || true; }
}

# stdin: the hub's /api/remote/fleet; prints how many bots have a finite job running or anything queued.
busy_bots() {
  jq --arg s "$standing_re" '[.bots[] | select(.queued > 0 or ((.job // "" | split(" ")[0] // "") as $t | $t != "" and ($t | test($s) | not)))] | length'
}

metric() {
  [ -d "${prom%/*}" ] || return 0
  printf '# HELP minecraft_sleeping 1 while mc-sleep has put the Minecraft stack to sleep on purpose\n# TYPE minecraft_sleeping gauge\nminecraft_sleeping %s\n' "$1" >"$prom.tmp"
  mv "$prom.tmp" "$prom"
}

rcon() { # rcon PORT PASSWORD_FILE COMMAND; the password goes through the environment, never the command line
  MCRCON_PASS=$(tr -d '\n' <"$2") timeout 20 mcrcon -c -H 127.0.0.1 -P "$1" "$3"
}

# True when anyone is (or might be) playing or working.
active() {
  local out n
  out=$(rcon 25575 "$MC_SLEEP_RCON_PASSWORD_FILE" list) || return 0
  [ -n "$(real_players <<<"$out")" ] && return 0
  if systemctl is-active -q "$sandbox"; then
    out=$(rcon 25576 "$MC_SLEEP_SANDBOX_PASSWORD_FILE" list) || return 0
    [ -n "$(real_players <<<"$out")" ] && return 0
  fi
  if systemctl is-active -q "$hub"; then
    # printf is a builtin: the token never shows up in a process list
    out=$(curl -fsS -m 15 -H @<(printf 'Authorization: Bearer %s\n' "$(cat "$MC_SLEEP_HUB_TOKEN_FILE")") http://127.0.0.1:8095/api/remote/fleet) || return 0
    n=$(busy_bots <<<"$out") || return 0
    [ "$n" -gt 0 ] && return 0
  fi
  return 1
}

check() {
  local now last up=()
  now=$(date +%s)
  mkdir -p "$state"
  if [ -e "$state/asleep" ]; then
    if systemctl is-active -q "$paper"; then
      # Something else started Paper (a deploy, Velocity's console socket, the owner): it is awake again.
      echo "Paper runs again: no longer asleep"
      rm -f "$state/asleep"
      echo "$now" >"$state/last-active"
    else
      metric 1
      return 0
    fi
  fi
  metric 0
  if ! systemctl is-active -q "$paper"; then
    rm -f "$state/last-active" # stopped by hand or still starting: not this script's business
    return 0
  fi
  if active; then
    echo "$now" >"$state/last-active"
    return 0
  fi
  last=$(cat "$state/last-active" 2>/dev/null || true)
  if [ -z "$last" ]; then
    echo "$now" >"$state/last-active"
    return 0
  fi
  [ $((now - last)) -ge "$idle_after" ] || return 0
  # Not during a backup snapshot (minecraft-snapshot holds this lock): its save-on would go to the console socket and
  # start Paper again. The snapshot waits for this lock and then copies the stopped world cold.
  exec 9>"${MC_SLEEP_LOCK:-/run/minecraft-snapshot.lock}"
  if ! flock -n 9; then
    echo "a backup snapshot runs: sleep later"
    return 0
  fi

  for u in "${workers[@]}" "$hub" "$sandbox" "$paper"; do
    if systemctl is-active -q "$u"; then up+=("$u"); fi
  done
  printf '%s\n' "${up[@]}" >"$state/units"
  touch "$state/asleep"
  metric 1 # before the stop: the alert must never see Paper down without it
  echo "idle for $(((now - last) / 60)) min: going to sleep (${up[*]})"
  systemctl stop "${workers[@]}" "$hub"
  systemctl stop "$sandbox" "$paper"
}

wake() {
  local units=() servers=() bots=() u
  find "$wake_dir" -mindepth 1 -delete 2>/dev/null || true
  if [ ! -e "$state/asleep" ]; then
    echo "not asleep: nothing to start"
    return 0
  fi
  [ -s "$state/units" ] && mapfile -t units <"$state/units"
  [ "${#units[@]}" -gt 0 ] || units=("$paper" "$hub" "${workers[@]}")
  for u in "${units[@]}"; do
    case $u in "$paper" | "$sandbox") servers+=("$u") ;; *) bots+=("$u") ;; esac
  done
  echo "waking: ${units[*]}"
  date +%s >"$state/last-active"
  # Awake from here on: a start that fails must reach the minecraft-down alert.
  rm -f "$state/asleep"
  metric 0
  [ "${#servers[@]}" -eq 0 ] || systemctl start "${servers[@]}"
  # The bots back off up to 5 min per failed join: start them once Paper answers.
  for _ in $(seq 60); do
    rcon 25575 "$MC_SLEEP_RCON_PASSWORD_FILE" list >/dev/null 2>&1 && break
    sleep 5
  done
  [ "${#bots[@]}" -eq 0 ] || systemctl start "${bots[@]}"
}

case ${1:-} in
  check) check ;;
  wake) wake ;;
  real-players) real_players ;;
  busy-bots) busy_bots ;;
  *)
    echo "usage: mc-sleep check|wake|real-players|busy-bots" >&2
    exit 2
    ;;
esac
