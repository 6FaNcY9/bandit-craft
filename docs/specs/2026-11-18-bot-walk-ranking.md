# Bots laufen zu viel – Rangliste (2026-11-18 02:35)

Beweis-Grundlage: Recorder-Messung 02:05–02:15 (`samples.jsonl`, 2 s Takt), Code auf `feat/bot-walk` 83e6819
(main 0a64593: bots.js-Zeilen ca. +6). Pfad: `hosts/bandit-lab/services/mcbots/app/`.
bot19 lief 1141 Blöcke in 10 Min, davon **982 vor dem ersten Abbau**. Aufgeteilt nach dem Weg:
1 Rüstkammer 482 · 2 zurück zur Basis 268 · 3 Abstieg 98 · 4 Such-Sprung 134 · 5 Abbau 106 · 6 Abliefern 53.

## Stand 2026-11-18 03:10 (Zweig feat/bot-walk, auf main 10b5aa1, unsigniert, Nix-Check mcbots-tests grün)
- Umgesetzt: 1 (13232b7), 2 (ccda725 + Test-Fix 4772b2f), 3 (2b149bb), 5 (45d054b), 6 geändert (381becb, s. u.).
- 0 Recorder: `rec.sh`/`analyze.js` im Scratchpad dieser Sitzung (liest jetzt `.activity`). Die Gründe stehen dauerhaft
  in `/api/archive/events.jsonl` (übersteht Neustarts).
- 4 verworfen, 7 offen (nur wenn der Recorder leere Rüstkammer-Gänge zeigt).
- Archiv bestätigt: Abschnitt 1 war `ensureGear` (Eisen-Spitzhacke fehlte: „made an iron_pickaxe“ an der Rüstkammer),
  Abschnitt 4 war ein Such-Sprung („sucht weiter Richtung Süden (96 Blöcke)“). Die Basis-Kiste hat 64 Barren (Quote).
- Nächster Schritt: ausliefern, dann dieselbe 10-Min-Messung mit dem neuen Recorder.

## 0. Recorder zuerst: er sieht keinen Grund (Voraussetzung für alles unten)
- Problem: `/api/debug` hat kein `doing`, nur den Ziel-Typ. Die Hub-Ereignisse sind seit dem Neustart 02:24 weg.
  Darum ist das Warum von Abschnitt 1 und 4 nur aus Weg und Code geschlossen.
- Lösung: `rec.sh` liest zusätzlich `/api/state` `.activity` pro Bot und `/api/events?since=` in `events.jsonl`.
  `analyze.js` zählt die gelaufenen Blöcke pro Tätigkeit (Zahlen weg) und „Weg vor dem 1. Fortschritt“.
- Aufwand: ca. 8 Zeilen, nur Lesen. Beweis: jede Zeile unten bekommt eine Zahl pro Bot-Stunde.

## 1. Ausrüstung von der nächsten Kiste holen, nicht immer aus der Rüstkammer
- Problem: bot19 stand bei -194 -2 -209 und lief 482 Blöcke zur Rüstkammer (-322 105 -26, hielt 4 s genau dort an),
  danach 268 zurück zur Basis. Für jeden Nicht-Gast-Bot gibt `gearPoint` immer zuerst die Rüstkammer zurück
  (`gearRange` = null, server.js:394, hubclient.js:341). Sie liegt 195 Blöcke von der Basis-Kiste weg.
- Lösung: `gearSources` nach Entfernung zum Bot sortieren (waagrecht, wie schon der Rüst-Gang nach dem Tod), die nächste
  zuerst, die andere bleibt Reserve. Ohne Position wie bisher die Rüstkammer zuerst. Vom Owner freigegeben 2026-11-18.
- Code: bots.js:1297-1312 (`gearPoint`, `gearSources`, `rearmUntil`), dazu `ensureGear` 2431 (`gearPoint(r) === r.gearChest`), Nacht 1347.
- Ersparnis: ca. 600 Blöcke bei diesem einen Gang (zur Basis-Kiste ~150 statt 482+268). Jeder Basis-Bot, jeder Gang.
- Aufwand: klein (5 Zeilen + 1 Test). Weicht vom Rüstkammer-Plan 2026-11-15 ab: Burg-Bots holen weiter dort.
- Recorder-Beweis: Blöcke unter „fetching … from Armoury“ für Basis-Bots pro Stunde → fast 0.

## 2. „get“ zählt, was der Bot schon hat (neustart-sicher)
- Problem: bot19 hatte 212 Fliesen, ein neues „get 128“ machte trotzdem 128 neu (`job.target = held() + count`, bots.js:3412).
  (Korrektur: ein laufendes get wird beim Neustart gar nicht gespeichert, `KEEP` hat kein get; darum wurde es neu gegeben.)
- Lösung (umgesetzt): `get` mit `total: true` = „so viele insgesamt“ (Gehaltenes zählt). Der Keeper schickt es bei seinen
  Liefer-Ketten. Ein normales get (Menü „Besorgen“) bleibt „N mehr“. get nicht in `KEEP` aufgenommen: der Keeper merkt
  sich seine Ketten nur im Speicher und gäbe dieselbe Quote nach einem Neustart doppelt aus.
- Ersparnis: hier die ganzen Abschnitte 1-5 (~1090 Blöcke, ~9 Min, 128 Steine). Bei jedem Neustart mitten in einem get.
- Aufwand: klein bis mittel (3 Stellen + Test mit „hält 212, will 128 → 0 Schritte“).
- Recorder-Beweis: nach einem Neustart steht der Fortschritt sofort auf gehalten/Ziel, Weg vor dem 1. Abbau = 0.

## 3. Nach einem Umweg zurück an die alte Arbeitsstelle statt neu absteigen
- Problem: nach der Rüstkammer stieg bot19 an der Basis neu ab (98) und sprang dann 134 weiter, weil `descentStart`
  nur neben der Basis absteigen lässt (bots.js:2876-2881, Aufruf 2956-2960). Die alte Stelle (-194 -2 -209) hatte schon Treppen.
- Lösung: vor dem Abstieg: liegt `job.t.area` im Band und ≤ 160 Blöcke weg → `goNear(area)` (geht über die alte Treppe).
- Ersparnis: ca. 350 Blöcke pro Umweg (~500 → ~150). Gilt auch nach Punkt 1 (Umweg endet dann an der Basis).
- Aufwand: klein (6 Zeilen + Test).
- Recorder-Beweis: „walking to the base to dig down“ nach einem Umweg → 0, „digging down“ pro Auftrag sinkt.

## 4. Tiefer Stein: erst kurz suchen, dann weit springen — VERWORFEN
- Grund: unter der Erde dreht `explore` die Richtung bei jedem Schritt (Ost, Süd, West, Nord) und steht nach 4 Schritten
  wieder am Start. In einer leeren oder gesperrten Gegend wären das bis 192 Blöcke im Quadrat und danach doch der Sprung.
- Problem: Abschnitt 4 (134 Blöcke, XZ-Ziel auf Y≈2, nach Norden) passt zum Such-Sprung: `deepslate` ist weder Erz
  noch Holz, darum fällt die 32er-Suche weg (`(ore || wood)`, bots.js:3013) und es kommt gleich ein 96er-Sprung (farsearch.js:6).
- Lösung: `(ore || wood || deep)` → erst 32 Blöcke tunneln, der weite Sprung erst danach.
- Ersparnis: bis 64 Blöcke pro leere Stelle. Aufwand: 1 Wort + Test.
- Recorder-Beweis: „far search“ bei deepslate → fast 0, dafür „tunnelling“.

## 5. Keeper: den nächsten freien Bot nehmen
- Problem: `free()` nimmt den ersten freien Bot in Listen-Reihenfolge, egal wo er steht (keeper.js:197-198).
  bot20 (Burg, 230 weg) käme vor bot21 (55 weg). Im Messfenster nur 1 Keeper-Auftrag: Häufigkeit nicht gemessen.
- Lösung: freie Bots nach Entfernung zur Kiste/Arbeitsstelle sortieren (`snaps` haben `pos`), den nächsten nehmen.
- Ersparnis: bis ca. 350 Blöcke pro falsch gewähltem Auftrag. Aufwand: 2 Zeilen + Test.
- Recorder-Beweis: pro Keeper-Auftrag Abstand gewählter Bot vs. nächster freier Bot → immer gleich.

## 6. Keeper: volle Fahrten statt 64er-Häppchen
- Problem: `MAX_JOB = 64` (keeper.js:22, 225). Log 02:17: „cobblestone 56/128, fetching 64“ → danach eine 2. Fahrt für 8 Stück.
  Jede Fahrt = raus aus dem 48er-Ring, graben, zurück (≥ 100 Blöcke).
- Lösung: Nachfüll-Punkt (s, S): erst holen, wenn unter der Hälfte; dann bis voll in einer Fahrt, begrenzt durch freie Plätze × 64.
- Umgesetzt (geändert): erst ab einem Viertel Fehlbestand (Ziel ≤ 4: jedes Stück), für Basis-Kiste und Rüstkammer.
  Ketten bleiben bei 64: die Schmelz- und Herstell-Pläne sind auf 64 ausgelegt, mehr wäre ein Risiko ohne Messung.
- Ersparnis: eine ganze Fahrt pro vermiedener Kleinfahrt. Aufwand: klein (Rechnung in einer Zeile + Test).
- Recorder-Beweis: Keeper-Fahrten pro Stunde und Stück pro Fahrt (Ereignis-Text „fetching N“).

## 7. Rüstkammer nicht anlaufen, wenn dort nichts liegt
- Problem: `ensureGear` versucht es alle 5 Min, solange ein Teil fehlt; die 30-Min-Pause gilt nur ohne Roheisen
  (bots.js:2422, 2467). bot2 fehlen gerade 3 Rüstungsteile. Ob das leere Gänge macht: nicht gemessen.
- Lösung: nur hingehen, wenn der Keeper-Zähler der Rüstkammer das fehlende Teil oder Eisen zeigt, sonst 30 Min Pause.
- Ersparnis: ca. 400 Blöcke pro leerem Gang. Aufwand: klein. Recorder-Beweis: Rüstkammer-Besuche ohne Inventar-Zuwachs.

## Reihenfolge
0 Recorder → 1 → 2 → 3 → 4 (je ein Commit, je ein Test) → 5+6 zusammen (nur keeper.js) → 7 nur, wenn der Recorder leere Gänge zeigt.
bots.js-Änderungen vorher mit der Bot-Sitzung (src-3b) abstimmen. Nach 1-4 dieselbe 10-Min-Messung wiederholen.

## Was ich bewusst NICHT mache
- Kein großer Optimierer (Hungarian, TSP, Tourenplanung): 2-3 Bots arbeiten, der Keeper nimmt max. 2 (`MAX_BOTS`); „nächster zuerst“ reicht.
- Weizenfeld nicht anfassen: schon „nächster zuerst“ (wheatfarm.js:113-117), bot3 lief nur 137 Blöcke in 10 Min.
- Die 17 Burg-Kisten nicht umsortieren: sie stehen alle bei -303..-299 110 6, wenige Blöcke auseinander.
- Nicht unter der Basis oder Schutzzonen graben (Höhe in `insideAreas`): die Basis war schon ausgehöhlt, Bots fielen rein (2026-10-19).
- Die Basis-Regel von `descentStart` für weit entfernte Bots nicht streichen (Sortierer-Redstone); Punkt 3 nutzt die alte Stelle.
- Schmelzen nicht beschleunigen (bot1: 64 Kohle à 10 s = Zeit, kein Laufen).

## Stand 2026-11-18 04:20
- Nachmessung 03:53–04:03 (`after.jsonl`): bot19 790 Blöcke (Basis 215, Such-Sprung 134, raus 73, runter 66), bot1 549
  (Keeper-Brot zur Rüstkammer 279, Brot holen 221), bot3 222. Fix 3 griff nicht: neuer Auftrag ohne alte Stelle.
- Neu 8 (d9eacc0): gemeinsame Abbaustellen für Tiefenschiefer/Tuff (`dig:<block>:x,y,z`), nur unten im Band vor dem
  blinden Sprung, 49–192 Blöcke weit. Nicht von der Oberfläche: eine Treppe von der Burg könnte den Sortierer treffen.
- 9 gebaut anders (88a04ce): keine Ersatz-Spitzhacke (er hatte schon eine aus Stein), sondern die kaputte Eisen-Spitzhacke wartet, bis eine Kiste ≤ 48 nah ist.
