# Goal: Bot-Crew von Grund auf neu (bandit-craft)

Repo `bandit-craft`. Halte dich an `AGENTS.md`/`CLAUDE.md`. Antworte mir auf Deutsch, kurz; Code und Kommentare englisch.

## Ziel
Eine Crew, die **Ziele** bekommt statt Befehle („Sorter bei X“, „Straße Basis → Mine“), daraus selbst plant, Material beschafft, baut, Wege anlegt und pflegt, und dabei sicher bleibt. Der bestehende Bot-Code (`mcbots/app`, `mcagents`) wurde ohne festes Ziel gewachsen und wird **nicht weiterentwickelt, sondern komplett neu geschrieben**. Er dient nur als Nachschlagewerk für gelöste Minecraft-Probleme. Die alte Crew läuft auf dem Server weiter, bis die neue sie nachweislich schlägt.

## Prinzipien (statt vieler Einzelregeln)
1. **Ein Ziel, eine Architektur.** Jede Datei gehört zu genau einer Schicht unten. Keine Datei über ~400 Zeilen.
2. **Sicherheit an einer Stelle.** Nacht, Kampf, Schutzbereiche, Budgets, Freigaben: nur in der Safety-Schicht, nie verstreut in Skills.
3. **Daten statt Sonderfälle.** Bedarfe, Rezepte, Baupläne, Wegstile sind Daten. Neues Verhalten = neue Daten, möglichst kein neuer Code-Pfad.
4. **Alles Gebaute ist nachverfolgbar.** Jeder gesetzte Block landet im Block-Register; Temporäres (Gerüst, Notunterkunft) wird zuverlässig zurückgebaut, auch nach Tod oder Disconnect.
5. **Gemessen, nicht vermutet.** Jede Fähigkeit hat Unit-Tests und ein Szenario; Fortschritt wird gegen eine Baseline pro Stunde gemessen.
6. **Fragen statt raten** bei Spielregeln, Weltgestaltung, Freigabe-Schwellen.

Betrieb: nachts kein Push; `main` deployt erst nach Bump in bandit-nix. Sandbox-Server nur über `systemd-run --user --unit=mcbots-sandbox`, genau ein Server, genau ein Runner.

## Architektur
| Schicht | Verantwortung |
|---|---|
| **Adapter** | einzige Stelle, die mineflayer berührt: Verbindung, Events, Inventar-, Welt- und Bewegungs-Primitive |
| **Weltmodell** | was die Crew weiß: Orte, Lager und Inhalte, Block-Register, gelernte Wege, Gefahrenzonen |
| **Skills** | kleine, deterministische Fähigkeiten mit klaren Vor-/Nachbedingungen: gehen, graben, platzieren, craften, schmelzen, kämpfen, Kiste nutzen |
| **Planer** | Ziel → Bedarf (Daten) → Plan-Baum: Inventar? Lager? craftbar? sonst beschaffen. Erzeugt Aufgaben |
| **Safety** | prüft jede Aufgabe und jeden Tick: Gesundheit, Nahrung, Licht/Nacht, Gegnerlage, Schutzbereiche, Budgets, Freigaben; darf unterbrechen, Rückzug/Unterschlupf anordnen |
| **Crew** | verteilt Aufgaben auf Bots nach Priorität (Sicherheit > Nahrung > Projekte > Wartung > Verschönern), Tagesrhythmus |
| **Schnittstelle** | Hub/Dashboard/API und Owner-Befehle im Spiel: gleiche Endpunkte wie heute, damit bandit-nix und das Dashboard nicht brechen |

## Phase A – Wissen sichern (vor jeder Zeile neuem Code)
1. **Erfahrungskatalog** `docs/bots/lessons.md`: alle Vorfälle und Grenzfälle aus Code-Kommentaren, Tests, Handoffs und Runbooks extrahieren (z. B. Gerüst-Hitbox, Wasser beim Rückzug, Lava, Kisten-Timing, Rüstung wird nicht angezogen, Mob-Horden nachts, `NIGHT`-Namenskollision). Je Eintrag: Situation, was schiefging, was half, Quelle.
2. **Verhaltens-Spezifikation:** aus dem Katalog ein Satz Szenarien, die jede Crew bestehen muss. Sie testen Verhalten, nicht Code, und laufen gegen alt **und** neu.
3. **Realistische Sandbox:** Overworld-Gelände (Gras/Erde/Stein, Wasser, Bäume, unebener Boden), normales Licht und Spawnregeln, Schwierigkeit wie Produktion, mehrere Bots, Startkiste. Reset-fähig, innerhalb der `BOX`.
4. **Baseline der alten Crew:** 2 h Tag + 2 h Nacht. Metriken pro Stunde: Tode, Hänger, erledigte Aufgaben, verwaiste Blöcke, gescheiterte Wege.
DoD: Katalog + Szenarien + Baseline vorhanden, von mir abgenommen.

## Phase B – Design
Kurzes Design-Dokument `docs/bots/design.md`: Schichten, Schnittstellen, Datenformate (Bedarf, Rezept, Bauplan, Aufgabe, Register-Eintrag), Fehler- und Abbruchmodell, Persistenz. Neue Codebasis als eigenes Paket (z. B. `crew/`), Alt-Code unangetastet.
DoD: **stopp, ich nehme das Design ab.**

## Phase C – Kern
Adapter, Weltmodell, Block-Register, Safety, Basis-Skills (gehen, graben, platzieren, Kiste, essen, kämpfen, Unterschlupf), Planer mit Bedarfstabelle, Crew mit einem Bot. Jeder Skill: Unit-Tests ohne Server (Fake-Adapter) + Szenario.
DoD: Basis-Szenarien aus Phase A grün; nachts Tode pro Stunde klar unter Baseline.

## Phase D – Selbstversorgung und Projekte
Craften/Schmelzen-Ketten, Beschaffung (abbauen, fällen, farmen), Lagerverwaltung. Projekte aus Bauplänen: Stückliste → Plan → Beschaffung → Bau. **Erstes Projekt: Item-Sorter** (Standort frage ich), inkl. Funktionstest. Bauten über einem Schwellwert brauchen meine Freigabe im Spiel.
DoD: Sorter in der Sandbox von leerer Kiste bis funktionierend ohne Eingreifen.

## Phase E – Wege
Bewegungen aggregiert aufzeichnen → häufige Verbindungen erkennen → Route berechnen (Höhe, Wasser, Abbau als Kosten) → nach Freigabe bauen → Pathfinder bevorzugt Wege → verschönern (Belag, Licht alle 8–10 Blöcke, Geländer, Brücken; Stile als Daten) → Wartung.
DoD: Wegzeit sinkt messbar; Nacht-Tode auf beleuchteten Wegen ≈ 0.

## Phase F – Umstieg
Neue Crew im Sandbox-Dauerlauf gegen Baseline; dann auf dem Server mit einem Bot parallel zur alten Crew, danach schrittweise alle. Alter Code wird gelöscht, sobald nichts mehr von ihm abhängt; bandit-nix-Checks (`lab-mcbots`) entsprechend angepasst (dort mit mir abstimmen).
DoD: neue Crew mindestens eine Woche auf dem Server, Kennzahlen besser als alt; Alt-Code entfernt.

## Arbeitsweise
- Nach **jeder Phase stoppen**, Ergebnis + Messung (vorher/nachher pro Stunde) + offene Risiken berichten, auf mein Go warten.
- Ein Handoff-Dokument `docs/bots/handoff.md`, fortlaufend gepflegt; keine neuen Log-Dateien pro Session.
- Am Ende jedes Arbeitsblocks klar trennen: geprüft (Unit/Szenario/Soak), nur vermutet, offen.
