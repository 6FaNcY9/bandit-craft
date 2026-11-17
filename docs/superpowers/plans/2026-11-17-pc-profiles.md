# PC Profiles and Darker Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-click profiles Voll/Normal/Leise/Aus, an active-profile line, a cluster indicator, a calmer monitor and a dark page for the Windows PC manager on albert and slayer.

**Architecture:** A new `preset` POST action in `tools/winpc/agent.ps1` writes the existing three control files from a fixed table; the active profile is derived from those files on every status read inside the Andy probe worker. The page (`ui.html`) gets four buttons, a profile line, one GPU table, a merged log and `color-scheme: dark`. The watcher (`tools/slayer`) is not touched.

**Tech Stack:** Windows PowerShell 5.1 (agent, tests), plain HTML + one inline script (page), base64 payloads in `install-agent.ps1`.

**Spec:** `docs/specs/2026-11-17-pc-profiles.md`

## Global Constraints

- Preset names, case-sensitive: `voll`, `normal`, `leise`, `aus`. Table: voll = share 100, profile file deleted, flag removed; normal = share 50, profile deleted, flag removed; leise = share 50, profile `{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50}`, flag removed; aus = flag created, share and profile untouched.
- Write order for voll/normal/leise: `batch-share.txt`, `gpu-profile.json`, `pause.flag` (removed last).
- A missing or unreadable share counts as 50 (watcher `BatchCap`).
- Audit action text: `preset:<name>`. Body still has exactly one key. Roles `self`, `operator`, `owner`.
- Only `pause.flag`, `batch-share.txt`, `gpu-profile.json` are ever written; no process is started or stopped by the agent.
- CSP stays unchanged; the page keeps exactly one inline `<script>`, `textContent` only, no `innerHTML`, no `http(s)://`.
- Status reads of control files go through `Assert-NoReparse` and `Read-BoundedText`.
- The `/slots` call text `/slots' -TimeoutSec 2 -MaximumRedirection 0` stays byte-identical (test-agent.ps1 asserts it).
- `agent.ps1`, `ui.html`, `diag.ps1`, `test-agent.ps1` stay pure ASCII (today 0 non-ASCII bytes each): `test-install-agent.ps1:41` reads the source with `Get-Content -Raw` (ANSI in PS 5.1) and compares it with the UTF-8 decoded payload, so one umlaut makes the payload "stale" and stops the rollout. Umlauts in the page script as JS escapes (`'Cluster läuft'`; the DOM still shows "läuft"); BOMs in tests as `[char]0xFEFF` or byte arrays. Check: `LC_ALL=C grep -c -P '[^\x00-\x7F]' <file>` gives 0.
- German UI copy: "Profil", "Eigene Werte", "Cluster läuft", "Andy pausiert", "Feineinstellung"; existing labels stay.
- `diag.ps1:24` dot-sources a fixed function list for `diag andy`; it must gain `Get-Presets` and `Get-PresetName`, and its payload is regenerated too.
- albert stays quiet: nothing in this change sets a profile on a PC; the owner clicks it after install (slayer Voll, albert Leise).

## Review Focus

- Hand-edited control files (UTF-8 BOM, CRLF, invalid JSON, extra or missing fields) must give the right name or "Eigene Werte" and never break the Andy section. Pinned in Task 2.
- `test-agent.ps1` runs on the real PC, which may be paused for the cluster: no test may depend on the real `C:\bandit-ai\control` or on real processes. Pinned in Task 2 (the slots test gets a temp control folder and a CIM mock).
- Clicking Voll/Normal/Leise while the cluster runs lets Andy take port 8081 when the cluster stops: the page must say so. Pinned in Task 3 (render fixture).
- An old page still open in a browser posts `{"pause":...}`, `{"share":...}`, `{"profile":...}` after the update: these stay accepted. Pinned by the unchanged existing tests in Task 1.
- The Andy probe worker only gets the functions Start-Agent hands it: a missing helper breaks the live page only. Pinned in Task 2 (worker test in a child `powershell.exe`).

## Local check before the Windows run

The real tests need Windows PowerShell 5.1 (P/Invoke in `Read-BoundedText`) and run on a PC only with the owner's fingerprint, once, at the end (Task 5). For red/green while building, use a scratchpad harness (not committed) under `nix shell nixpkgs#powershell -c pwsh`: dot-source every function of `agent.ps1` from its AST (as `test-agent.ps1:8-12` does), then override `Read-BoundedText` with `Get-Content -Raw -LiteralPath` and `Assert-NoReparse` with a no-op, and run the new preset cases from Tasks 1-2 against a temp folder. Also parse-check every changed `.ps1`: `[Management.Automation.Language.Parser]::ParseFile($p,[ref]$null,[ref]$e)`; `$e.Count` must be 0.

---

### Task 1: Preset action writes the control files

**Files:**
- Modify: `tools/winpc/agent.ps1:192-215` (Get-AndyAction), after `:232` (new Write-Change), `:386` (handler)
- Add functions: `Get-Presets`, `Write-Change` in `tools/winpc/agent.ps1`
- Test: `tools/winpc/test-agent.ps1:103-124`

**Interfaces:**
- Produces: `Get-Presets` → `[ordered]@{ voll = @{ share = 100; heat = $null }; normal = @{ share = 50; heat = $null }; leise = @{ share = 50; heat = [ordered]@{ packetMinutes = 15; quietFan = 30; maxTemp = 75; resumeTemp = 50 } } }` (no `aus` entry).
- Produces: `Get-AndyAction` for `{"preset":"<name>"}` → `@{ action = 'preset:<name>'; writes = @(@{ target; delete; text }, ...) }`; other actions unchanged (single `@{ action; target; delete; text }`).
- Produces: `Write-Change($Change, [string]$Control = 'C:\bandit-ai\control')`: calls `Write-Control` for each entry of `$Change.writes` in order, or once for `$Change` when it has no `writes`.

- [ ] **Step 1: Write the failing tests** in `test-agent.ps1`
  - Add to the invalid-body list at `:106`: `'{"preset":"x"}','{"preset":"Voll"}','{"preset":null}','{"preset":1}','{"preset":["voll"]}','{"preset":"voll","pause":true}'`.
  - After the role loop at `:103-105`: for each role `self`,`operator`,`owner`, `(Get-AndyAction ('{"preset":"aus"}' | ConvertFrom-Json) $role).action -ceq 'preset:aus'`.
  - Order: `((Get-AndyAction ('{"preset":"voll"}' | ConvertFrom-Json) 'owner').writes.target -join ',') -ceq 'batch-share.txt,gpu-profile.json,pause.flag'`.
  - In the temp-folder block after `:121`, named `'PASS: presets write the control files in order'`: start with `pause.flag`, share `20`, profile `{"packetMinutes":5,"quietFan":40,"maxTemp":80,"resumeTemp":60}`; `Write-Change (Get-AndyAction voll) $temp` → share `100`, no profile file, no flag; normal → share `50`, no profile, no flag; leise → share `50`, profile parses to 15/30/75/50, no flag; aus → flag exists, share still `50`, profile still maxTemp 75; no `*.tmp` left.
  - Old actions through `Write-Change`: `{"share":70}` → share `70` (single-action path).
  - Dispatcher (after `test-agent.ps1:210`, where `Invoke-AgentRequest` runs with a mocked `Write-Control` that today asserts `pause.flag`): make the mock collect targets; a POST body `{"preset":"leise"}` gives audit action `preset:leise` and the targets `batch-share.txt,gpu-profile.json,pause.flag` in that order; the existing `{"pause":...}` case still passes.

- [ ] **Step 2: Run the harness, expect FAIL** (`Unknown Andy action` / `Write-Change` not found).

- [ ] **Step 3: Implement** `Get-Presets`, the `'preset'` case in `Get-AndyAction` (`$Body.preset -is [string] -and $Body.preset -cin @('voll','normal','leise','aus')`, else throw `'Unknown preset'`; profile text = `ConvertTo-Json -Compress` of the table's heat), `Write-Change`, and replace `Write-Control $change` at `:386` with `Write-Change $change`.

- [ ] **Step 4: Run the harness, expect PASS**; parse-check `agent.ps1` and `test-agent.ps1`.

- [ ] **Step 5: Commit** `feat(winpc): preset action writes share, heat profile and pause in one step`

### Task 2: Status reports the active profile and the cluster

**Files:**
- Modify: `tools/winpc/agent.ps1:249-265` (Get-AndyStatus), `:433-437` (Start-Agent probe functions)
- Add functions: `Get-PresetName`, `Get-ProbeFunctions` in `tools/winpc/agent.ps1`
- Test: `tools/winpc/test-agent.ps1:232-238` (existing slots test) and new cases after it

**Interfaces:**
- Consumes: `Get-Presets` (Task 1).
- Produces: `Get-PresetName([string]$Control = 'C:\bandit-ai\control')` → `@{ preset = 'aus'|'voll'|'normal'|'leise'|'custom'; share = [int]; heat = $null | <object with the four numbers> | 'invalid' }`. Share: `Test-Path` first (missing → 50); first line only (as `watch.ps1:84`), a leading U+FEFF and surrounding whitespace removed, `^\d{1,3}$` and `<= 100`, else 50. Heat: `Test-Path` first (missing → `$null`); text with a leading U+FEFF removed (the watcher's `Get-Content -Raw` drops it, `Read-BoundedText` keeps it); a read error, a JSON error, or not exactly the four fields each of type int/long/double/decimal (not bool; checked inline, `Test-Number` is not in the worker) → `'invalid'`. Name: flag present → `aus`; else the first table entry whose share equals and whose heat equals (both `$null`, or all four numbers equal as `[double]`); else `custom`.
- Produces: `Get-AndyStatus([string]$Control = 'C:\bandit-ai\control')` → today's keys plus `preset`, `share`, `heat`, `cluster` (`[bool]`); `slots = @{ skipped = $true }` when paused or `cluster`, and `/slots` is not called then. `pause.flag` is read from `$Control`. Cluster = any `Get-CimInstance Win32_Process -Filter "Name='ggml-rpc-server.exe'" -OperationTimeoutSec 2` row with `$_.ExecutablePath -and $_.ExecutablePath.StartsWith('C:\bandit-ai\llama\', [StringComparison]::OrdinalIgnoreCase)` (the same guard as `agent.ps1:250`).
- Produces: `diag.ps1:24` function list gains `Get-Presets` and `Get-PresetName`.
- Produces: `Get-ProbeFunctions($Ast, [string]$Part)` → the joined function text for `Assert-NoReparse`, `Read-BoundedText`, `Invoke-Program`, `Get-${Part}Status`, plus `Get-Presets` and `Get-PresetName` when `$Part -eq 'Andy'`. Start-Agent uses it instead of its inline loop.

- [ ] **Step 1: Write the failing tests** in `test-agent.ps1`
  - `'PASS: active profile from hand-edited control files'` (temp folder): empty → `normal`/50/`$null`; share `100` → `voll`; share `"100`r`n"` → `voll`; share `"100`r`n7"` → `voll` (first line only); share with BOM bytes `EF BB BF` + `100` → `voll`; quiet profile written with BOM bytes `EF BB BF` + JSON, share 50 → `leise`; profile `{"packetMinutes":true,"quietFan":30,"maxTemp":75,"resumeTemp":50}` → `custom` with heat `'invalid'`; share `abc` → `normal` (50); share `20` → `custom`; quiet profile file + share 50 → `leise`; quiet file + share 100 → `custom`; profile `{bad` → `custom` with heat `'invalid'`, no throw; profile 15/30/75/60 → `custom`; profile with a fifth field → `custom`; flag + quiet file → `aus` with share 50 and heat maxTemp 75.
  - Rewrite the slots test at `:232-238`: mock `function Get-CimInstance { param($ClassName, $Filter, $OperationTimeoutSec) $script:cim[$Filter] }` (no `@()`: it would add a `$null` row) and count `Invoke-RestMethod` calls; call `Get-AndyStatus $temp` with an empty temp control folder → slots JSON array as today (`'"slots":\[\{"id":0'`), one call; with `pause.flag` in it → `slots.skipped`, no call, `preset` `aus`; no flag and a row `[pscustomobject]@{ ExecutablePath = 'C:\bandit-ai\llama\ggml-rpc-server.exe' }` under `"Name='ggml-rpc-server.exe'"` → `cluster` true, `slots.skipped`, no call; the same row with `C:\temp\ggml-rpc-server.exe` → `cluster` false. Remove both mocks afterwards.
  - `'PASS: the Andy probe worker has every function it calls'`: build `(Get-ProbeFunctions $ast 'Andy') + "`nConvertTo-Json -Compress -InputObject (Get-PresetName '<temp with quiet file, share 50>')"`, run it with `& powershell.exe -NoProfile -NonInteractive -EncodedCommand` (UTF-16LE base64; not `Invoke-Program`, which earlier tests mock), assert the output parses with `preset` `leise`.
  - `'PASS: diag andy has the preset helpers'`: `$diagText -match "'Get-Presets'" -and $diagText -match "'Get-PresetName'"` (`$diagText` = `diag.ps1` read as text).

- [ ] **Step 2: Run the harness, expect FAIL** (functions missing). The worker test runs only on Windows.

- [ ] **Step 3: Implement** `Get-PresetName`, the `Get-AndyStatus` changes, `Get-ProbeFunctions`, use it in Start-Agent, and add `Get-Presets`, `Get-PresetName` to the list in `diag.ps1:24`.

- [ ] **Step 4: Run the harness, expect PASS** (all but the worker test); parse-check both files.

- [ ] **Step 5: Commit** `feat(winpc): status shows the active profile and a running GPU cluster; no slots probe while paused`

### Task 3: Dark page with profile buttons, one GPU table and a merged log

**Files:**
- Modify: `tools/winpc/ui.html`
- Test: `tools/winpc/test-agent.ps1:240-245` (page asserts)

**Interfaces:**
- Consumes: `andy.preset`, `andy.share`, `andy.heat`, `andy.cluster`, `andy.paused`, `andy.slots.skipped` (Task 2); POST `{"preset":"<name>"}` (Task 1).

- [ ] **Step 1: Write the failing page asserts:** `$ui -match '<meta name="color-scheme" content="dark">'`; for each name `$ui -match "preset: '$name'"`; `$ui -notmatch 'Leises Albert-Profil|Standardprofil|Fortsetzen'`; `$ui -notmatch '(?i)<style|\sstyle='`; the existing single-script/textContent/no-URL asserts stay.

- [ ] **Step 2: Implement the page**
  - `<meta name="color-scheme" content="dark">` in `<head>`; no `<style>`, no `style=` attributes.
  - Andy section order: a new head div (profile line `h3` "Profil: <Label>", hint line), then `controls` (the four buttons `Voll`, `Normal`, `Leise`, `Aus`, each `post({preset: '<name>'})`; then "Feineinstellung: GPU-Anteil bei PC-Nutzung (0-100 %)" with the existing input and save button), then `andyView` (slots, log).
  - The buttons are created once at load; `render` only changes their `textContent` (active one `[Voll]`). Rebuilding them every 3 s poll would drop focus and clicks, and `post()` (`ui.html:34,45`) would not disable new nodes.
  - After a successful post, call `poll()` at once.
  - The share input takes `a.share` on each render unless it has focus; otherwise "Anteil speichern" would silently write 50 over Voll.
  - Label: `voll`→Voll, `normal`→Normal, `leise`→Leise, `aus`→Aus, `aus` with `cluster`→"Aus (Cluster läuft)", `custom`→"Eigene Werte (Anteil N %, Hitze <the four numbers as packetMinutes/quietFan/maxTemp/resumeTemp, "Standard" for `null`, "ungültig" for `'invalid'`>)".
  - Hint, only when `cluster` is true: "GPU-Cluster läuft: auf Aus lassen, sonst nimmt Andy den Port, sobald der Cluster stoppt."
  - Slots: when `slots.skipped`, one line "Andy pausiert" (or "Cluster läuft" when `cluster`) instead of the table.
  - Log: `collapseLog(lines)`: split each line at its first space into stamp and text; consecutive equal texts become one line `<last stamp> <text> (x N)` when N > 1.
  - GPU: one table, columns Temperatur (C), Luefter (%), GPU-Last (%), VRAM (MB) as `used / total`, Andy-Anteil, Andere (%), Ruhephase, Inaktiv (s); values from `sensors` and `published`; an error in one source shows "Fehler: …" above the table and leaves its columns `unbekannt`.

- [ ] **Step 3: Render check** (scratchpad, not committed): folder with `index.html` = `ui.html` and `api/status` = fixture JSON; serve with `nix shell nixpkgs#python3 -c python3 -m http.server 8765 --bind 127.0.0.1`; `chromium --headless --password-store=basic --virtual-time-budget=5000 --dump-dom http://127.0.0.1:8765/`.
  - Fixture A (paused, cluster, log with three equal lines): DOM contains `Profil: Aus (Cluster läuft)`, `[Aus]`, `(x 3)`, `GPU-Cluster läuft`, `Cluster läuft` in slots.
  - Fixture B (`voll`, not paused, slots array): `Profil: Voll`, `[Voll]`, no hint, one `<table>` in the GPU section.
  - Fixture C (`custom`, share 20): `Eigene Werte (Anteil 20 %`.
  - Then `--screenshot` of A for the owner.

- [ ] **Step 4: Commit** `feat(winpc): dark page with Voll/Normal/Leise/Aus, profile line, one GPU table and a merged log`

### Task 4: Installer payloads and docs

**Files:**
- Modify: `tools/winpc/install-agent.ps1:29-31` (the `'agent.ps1'`, `'ui.html'` and `'diag.ps1'` entries), `tools/winpc/README.md:42-57`, `docs/specs/2026-10-12-windows-pc-manager.md` (action list)

- [ ] **Step 1: Regenerate all three payloads** from the committed files: `b=$(base64 -w0 agent.ps1)` and `perl -pi -e "s|^(\s*'agent.ps1' = ')[^']+(')|\${1}$b\${2}|" install-agent.ps1`, the same for `ui.html` and `diag.ps1`.

- [ ] **Step 2: Parity and ASCII check on Linux:** `perl -ne "print \$1 if /^\s*'agent.ps1' = '([^']+)'/" install-agent.ps1 | base64 -d | cmp - agent.ps1` → no output; same for `ui.html` and `diag.ps1`; `LC_ALL=C grep -c -P '[^\x00-\x7F]'` gives 0 for `agent.ps1`, `ui.html`, `diag.ps1`, `test-agent.ps1`.

- [ ] **Step 3: Docs:** README: the `preset` action and its table, the new status fields, the dark page, "the GPU cluster is not paced by the heat profile". Spec 2026-10-12: add `preset` to the action list. AGENTS.md unchanged.

- [ ] **Step 4: Commit** `chore(winpc): installer payloads and docs for the PC profiles`

### Task 5: Review, Windows test run, rollout

- [ ] **Step 1:** Parse-check every changed `.ps1` (local harness); `git diff origin/main --stat` shows only `tools/winpc/*`, `docs/specs/*`, `docs/superpowers/plans/*`.
- [ ] **Step 2:** Whole-branch review by `architect` (Fable, effort low): correctness against the spec, security constraints, Review Focus items. Fix findings, recommit, regenerate payloads if a payload file changed.
- [ ] **Step 3:** Owner script `~/pc-profiles.sh` (short lines, `set -e`): `cd ~/src/bandit-craft-pcprofiles`, then for `slayer` then `albert`: `pc-admin run <pc> tools/winpc test-agent.ps1` (must end with all PASS lines, else stop), `pc-admin run <pc> tools/winpc test-install-agent.ps1`, `pc-admin run <pc> tools/winpc install-agent.ps1`; finally `curl` both pages for 200.
- [ ] **Step 4:** After the owner's run: read both pages (`/api/status`) and check `preset` is present and the Andy section has no error; on albert the profile stays as the owner sets it (Leise, or Aus during cluster runs).
