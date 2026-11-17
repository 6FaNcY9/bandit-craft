# PC profiles and a darker page (albert + slayer)

Date 2026-11-17. Approved by the owner in the brainstorming session (screens: profiles, page mockup,
dark variant). Builds on `docs/specs/2026-10-12-windows-pc-manager.md`.

## Why

The owner wants the gaming PCs used more fully: slayer may now run at 100 % GPU with loud fans, also
while someone sits at it. albert stays quiet (people watch YouTube next to it; owner, 2026-11-17: "albert
soll noch leise bleiben"), so albert keeps the quiet profile; both PCs get the same page and buttons. The
PC manager page has only a pause switch, a share input and two heat buttons, and it does not say which
setting is active. The owner wants more profiles, a better monitor, a retro and lightweight page that
is darker for the eyes, and it must work reliably.

## Goals

- Four one-click profiles on the page: **Voll**, **Normal**, **Leise**, **Aus**.
- The page shows the active profile in large text; values that match no profile show "Eigene Werte";
  a paused PC whose GPU cluster server runs shows "Aus (Cluster läuft)".
- Monitor: one GPU table, repeated watcher-log lines merged, no slots probe while Andy is paused.
- A dark page.

## Non-goals

- No watcher change (`tools/slayer` untouched): a game still moves Andy to the CPU (`shared`), the heat
  guard stays as it is.
- The page starts and stops no process: no cluster button, no new port or tunnel (a dedicated RPC
  tunnel is a separate bandit-nix task).
- No new route, role or privilege.

## Anti-goals

- Any weaker security (CSP, whois, audit, reparse checks) for convenience.
- A profile change that stops the cluster's `ggml-rpc-server.exe`. (Checked: the watcher only ever stops
  `llama-server.exe`, `tools/slayer/watch.ps1:56-66`; but a non-paused watcher starts Andy on 8081 as
  soon as the cluster server is gone, so cluster runs need **Aus**.)

## Approaches

- (a) The page posts the existing `share`, `profile` and `pause` actions one after another, the agent
  matches the files. Rejected: not atomic, three audit lines, the preset table lives in the page.
- **(b) chosen:** a new agent action `{"preset":"<name>"}` with a fixed table in `agent.ps1`; the active
  name is derived from the control files on every status read, never stored. One audit line, the
  existing one-key rule and target allowlist stay.
- (c) Presets inside the watcher. Rejected: a watcher reinstall on both PCs for no gain.

## Preset table

| Preset | `batch-share.txt` | `gpu-profile.json` | `pause.flag` |
|---|---|---|---|
| `voll` | `100` | deleted (watcher default: no packets, fans free, rest 90 °C until 80 °C) | removed |
| `normal` | `50` | deleted | removed |
| `leise` | `50` | `{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50}` | removed |
| `aus` | untouched | untouched | created |

- Write order for `voll`, `normal`, `leise`: share, then profile, then remove `pause.flag` last, so the
  watcher never runs Andy on half-written values. `aus` writes only the flag.
- A missing or invalid share file counts as 50, as the watcher reads it (`watch.ps1` `BatchCap`).

## Active profile

Derived inside `Get-AndyStatus` (it runs in the killable probe worker, which only has
`Assert-NoReparse`, `Read-BoundedText`, `Invoke-Program` and the probe function itself):

1. `pause.flag` present: `aus`.
2. Otherwise share and heat profile are compared with the table: share as the watcher reads it, the
   profile file absent means "default", present means its four numbers. A match gives the name.
3. Otherwise `custom` ("Eigene Werte"), and the page shows the raw share and profile.

Control files are read with `Assert-NoReparse` and `Read-BoundedText`, like every other read.

## API

- `POST /api/andy` `{"preset":"voll"|"normal"|"leise"|"aus"}`: case-sensitive allowlist, the body has
  exactly one key (rule unchanged), roles `self`, `operator`, `owner` as today. Audit action
  `preset:<name>`. Only the three control files are written, through `Write-Control`, in the order above.
- The existing `pause`, `share` and `profile` actions stay (the share input stays on the page as
  "Feineinstellung").
- `GET /api/status`: `andy` gains `preset` (name or `custom`), `share` (integer as read), `heat` (the
  profile object or `null`) and `cluster` (boolean).

## Cluster detection

`Get-AndyStatus` counts `Win32_Process` entries named `ggml-rpc-server.exe` whose `ExecutablePath`
starts with `C:\bandit-ai\llama\` (the same CIM pattern as for `llama-server.exe`). Read-only, no new
privilege. The `/slots` probe is skipped while paused or while the cluster server runs: it would hit
the cluster server on 8081 and time out ("Das Zeitlimit für diesen Vorgang wurde überschritten" on
albert today). The probe's call text stays as it is (a test asserts it).

## Page

- `<meta name="color-scheme" content="dark">`: dark browser defaults with no stylesheet. The CSP has
  `style-src 'self'` and allows no inline styles; it stays unchanged.
- Top of the Andy section: "Profil: <Name>" in a heading, then the four buttons; the active one reads
  `[Voll]`. Pause/Fortsetzen and the two old heat buttons go (Aus pauses, any other profile resumes).
- The share input and its save button stay below the buttons as "Feineinstellung".
- One GPU table: temperature, fan, GPU load, VRAM used/total from `sensors`; Andy share, other programs,
  resting and idle seconds from `published`.
- Watcher log: consecutive lines with the same text after the timestamp are merged into one line with
  the last timestamp and "(x N)".
- Slots: when skipped, one line "Andy pausiert" instead of an error.
- Still exactly one inline script, `textContent` rendering only, no external requests (tests assert it).
- The source files stay pure ASCII (the installer parity test reads them as ANSI): umlauts in the page
  script are written as JS escapes (`ä`).

## Docs

- `tools/winpc/README.md`: the preset action, the new status fields, the dark page.
- `docs/specs/2026-10-12-windows-pc-manager.md`: the action list gains `preset`.
- `AGENTS.md`: the rule "albert must stay quiet" stays as it is (confirmed by the owner 2026-11-17).
- The albert comment in `watch.ps1:43-48` stays.

## Tests

- `tools/winpc/test-agent.ps1`: preset refusals (`{"preset":"x"}`, `{"preset":"Voll"}`, `{"preset":null}`,
  `{"preset":1}`, `{"preset":"voll","pause":true}`); the writes of each preset including the order and
  `aus` leaving share and profile alone; the active name (no share file gives `normal`, the quiet file
  gives `leise`, other values give `custom`, the flag gives `aus`); the cluster flag; the slots probe
  skipped while paused. The existing page asserts stay.
- `tools/winpc/test-install-agent.ps1`: the payload parity passes after regenerating both payloads.
- The tests need Windows PowerShell 5.1; they run on a PC through `pc-admin run <pc> tools/winpc
  test-agent.ps1` (owner fingerprint).

## Rollout

On the laptop, with the owner's fingerprint: `pc-admin run slayer tools/winpc install-agent.ps1`, then
the same for albert, then `test-agent.ps1` on each. The installer reuses the saved parameters. No
watcher reinstall, no bandit-nix change. Then slayer gets **Voll** and albert **Leise**. While the
cluster tests run both PCs stay on **Aus**.

Note: the heat profile governs Andy only. The GPU cluster server is not paced by it, so a cluster run on
albert can make albert loud whatever its profile says.
