# v0 Chat-Protokoll / Übergabe (Stand 01.12.2026)

Übergabe-Dokument für einen Folge-Chat, der an derselben App weiterarbeitet.
Alles hier ist geprüft (Kommandos, Browser, GitHub-API). Nichts ist geschätzt.

## 0. Grundregeln des Auftraggebers (verbindlich)

1. **Keine eigenen neuen Ideen.** TGRAM und PRAI-MTK-NEC dürfen nicht kaputtgemacht oder umgedeutet werden.
2. Nur herausfiltern: Was ist echt, was ist Fake, was blockiert. Danach **nur Fehler und Blockaden beseitigen**.
3. **Kein Google Play jetzt.** Die Android-Dateien bleiben unangetastet (für später). Ausgeliefert wird über **GitHub Pages** und als **TGRAM-Extension / rApp** (Telegram Mini App).
4. Die Workspace-Vorschauen **Primer** und **PRAI-MTK-NEC** sollen erhalten bleiben. **TGRAM** kam als dritte Ansicht dazu.
5. Arbeit läuft immer auf Feature-Branches mit PR. Kein direkter Push auf `main`.

## 1. Umgebung

| Was | Wert |
|---|---|
| v0-Team | `a-iagent` (team_35L5XchtCNtYC0nd7FTzv60C) |
| Chat-Primärrepo (Starter) | `a-iagent/v0-vercel-and-github-setup-pwi1y1whNW8`, Primer-Template, unverändert |
| GitHub-Org | `RFOF-NETWORK`, Vercel-CLI angemeldet als `rfof-network` |
| Telegram-Bot | `@toncoing_bot`, Mini App = `https://rfof-network.github.io/TGRAM/` |
| TGRAM-Backend | `https://tgram-tau.vercel.app/api/*` (Vercel Functions + Supabase-Tabelle `tg_user_data`) |

Workspace-Vorschauen (registrierte Services):

| Name | Port | Ordner | Kommando |
|---|---|---|---|
| Primer | 3000 | `/vercel/share/v0-project` | Next.js-Dev-Server |
| prai-mtk-nec | 4100 | `/vercel/share/projects/PRAI-MTK-NEC` | statischer Server |
| tgram-web | 4200 | `/vercel/share/projects/TGRAM` | `python3 -m http.server 4200 --bind 0.0.0.0` |

Schreibrechte der v0-GitHub-App:

| Repo | Lesen | Pushen | Settings/Pages |
|---|---|---|---|
| TGRAM | ja | ja | ja |
| PRAI-MTK-NEC | ja | ja | ja (nach Freigabe) |
| TON-Coin | ja | **nein (403)** | nein |
| rfof-network.github.ton | ja | **nein (403)** | nein |

## 2. Chronologie

1. **Vercel-Setup** nach vercel.com/get-started.md: Die CLI ist angemeldet. Plugin und MCP sind in v0 nicht nötig. Ein Vercel-Projekt wurde bewusst nicht angelegt.
2. **PRAI-MTK-NEC war zuerst nicht sichtbar** (privat, nicht für die v0-App freigegeben). Der Nutzer hat es freigegeben, danach wurde es öffentlich.
3. **Analyse PRAI-MTK-NEC** (nur gelesen, siehe Abschnitt 4). Die Web-App läuft als Vorschau auf Port 4100.
4. **GitHub Pages für PRAI-MTK-NEC** wurde nach Nutzerfreigabe per API eingeschaltet (`main`, `/`). Live: https://rfof-network.github.io/PRAI-MTK-NEC/ (200, keine Frame-Sperre).
5. **TGRAM PR #27** (Branch `v0/prai-mtk-nec-rapp`): https://github.com/RFOF-NETWORK/TGRAM/pull/27
   - `dbcba24`: Im Browser-Tab gibt es einen Umschalter **Browser | PRAI-MTK-NEC**. Die Seite wird erst bei Klick geladen (Lazy-iframe, Sandbox, "Extern öffnen"), nach dem Muster der vorhandenen TON-Coin- und PRAIAI-Einbettungen. Dazu kommt ein Eintrag in der Ökosystem-Liste.
   - `9a00fa7`: Bugfix. Der Button "MAJOR im DEX handeln" rief `showTab('trading')` auf, diese View gibt es nicht, deshalb landete man auf Home. Jetzt ruft er `showTab('dex')` auf.
   - CI: Lint/Test, CodeQL und Verify sind grün. "Workers Builds: tgram" (Cloudflare) schlägt fehl, **aber genauso auf `main`**. Der Fehler bestand schon vorher und kommt nicht vom PR.
   - Status: **OPEN, mergebar, nicht gemergt.**
6. **TGRAM als dritte Workspace-Ansicht** (Port 4200) registriert und geprüft.
7. **Gesamtprüfung TGRAM und Partner-Repos** (siehe Abschnitte 3 und 4).
8. **TON-Coin-Fix lokal** (Branch `v0/fix-tonconnect-manifest-path`, Commit `5210f41`): Push abgelehnt (403).

## 3. Prüfergebnis TGRAM (alle Views im Browser geöffnet)

- Die Views home, dex, launchpad, browser, staking, mining, tc, stars, docs, verlauf und profil rendern alle ohne JS-Fehler.
- Funktionen, die `Telegram.WebApp.initData` brauchen (KI-Trader, Profil, Launches, Paper-Trading, Extension-Settings), zeigen außerhalb von Telegram absichtlich "Nur in Telegram".
- **TON-Coin-dApp-Tab ist leer**, weil https://rfof-network.github.io/TON-Coin/ eine 404 liefert (siehe Abschnitt 4).
- Dependabot meldet in TGRAM 1 Schwachstelle mit Schweregrad "high": https://github.com/RFOF-NETWORK/TGRAM/security/dependabot/1

## 4. Login-Systeme und Fehler pro Repo

### TGRAM (Kern: Browser-Hub, einziges echtes Backend)
- **Telegram Mini App:** `api/extension.js → verifyInitData()` prüft die HMAC-Signatur (Schlüssel `WebAppData` + Bot-Token) und `auth_date`. Die **Telegram-ID ist der Kontoanker.**
- **GitHub, Google, Microsoft:** `api/profile.js`, über Supabase Auth. Eine Einmal-Nonce (`oauth_<nonce>`, 10 Minuten gültig) ist an die verifizierte tg_id gebunden. Das Ergebnis steht in `tg_user_data` unter dem Key `identities`. **Sauber gelöst.**
- **Lücke A, Telegram-Login-Widget im Web:** `auth-callback.html` legt die Widget-Parameter nur in `sessionStorage` ab und prüft sie **nicht auf dem Server**. Die API akzeptiert nur `initData`, deshalb haben Web-Besucher keine Server-Sitzung. Nötig: serverseitige Prüfung. Das Widget nutzt einen anderen Algorithmus als die Mini App: `secret = SHA256(bot_token)`, HMAC über den data-check-string. Danach wird ein eigenes Session-Token ausgestellt.
- **Lücke B, TON Connect:** Die Wallet ist nur im Client verbunden. Es fehlt die `ton_proof`-Prüfung auf dem Server, die die Wallet-Adresse an die tg_id bindet.
- TON-Connect-Manifest: `origin + "/TGRAM/tonconnect-manifest.json"`, für Pages korrekt.

### PRAI-MTK-NEC (Kern: Arena / rApp Center; Web = eine einzige `index.html`)
- Konten, Wallets, Guthaben und Buchungen liegen **nur im `localStorage`** (`registered_users`, `current_user`, `wallet_balances` …). Es gibt keinen Server, kein Telegram und kein TON Connect.
- Die Logins über Google, Microsoft, GitHub und Firebase sind nur Formulare: Eingaben werden ungeprüft übernommen. Mit `RFOF-NETWORK` oder `rfof236286@gmail.com` wird man sofort Admin.
- **Kritisch:** Das Admin-Standardpasswort `SatoramyAdmin2026!` steht im öffentlichen Code (ca. Zeile 1943) und gilt als kompromittiert. Auch die Master-Phrase steht im Klartext. **Noch nicht entfernt** (wartet auf Freigabe).
- Weitere Fake-Werte: Tx-Hashes und Notar-Nummern werden zufällig erzeugt, "VALIDATED_ON_CHAIN" ist fester Text, die Kurse sind fest eingetragen (Swap-Vorschau rechnet ETH mit 5250, die Ausführung mit 2850), Alchemy nutzt `DEMO_KEY`, und "APK herunterladen" führt zu 0 Releases.
- Echt: Navigation, 28 Kategorien, 8 Perspektiven, IBAN-Prüfung (Mod-97), SHA-256, Auslesen der MetaMask-Adresse (ohne Signaturprüfung).
- In der Einbettung sind einige Icons leere Kästchen. Das liegt an PRAI-MTK-NEC selbst (Icon-Schrift lädt nicht), nicht an TGRAM. Bewusst nicht geändert.
- Die Android-App (Kotlin/Compose, Play Services, Firebase) bleibt unangetastet.

### rfof-network.github.ton (Kern: fest eingebaute JSON/Cell-Logik, off-chain)
- `auth.js`: Registrierung und Login nur im Client (Passwort doppelt gehasht, im `localStorage`).
- Die GitHub-, Google- und Microsoft-Buttons sind laut `OAUTH2-SETUP.md` ein **Demo-Modus**, der Callback wird simuliert. Es gibt kein Backend für den Token-Tausch.
- Live-Daten kommen nur von CoinGecko (BTC/ETH).
- Letzter Commit 19.08.2026. Pages wurde am 28.11. neu gebaut.
- **PR #14** ("Stop inline module validation at its closing script tag") ist seit dem 08.11. mergebar. Die Copilot-Workflows stehen auf `action_required`. Ein Mensch muss "Approve and run workflows" klicken.

### TON-Coin (Kern: on-chain, TON Connect + STON.fi, Vite/React)
- **Pages 404:** `pages.yml` (Actions-Deploy) war am 22.11. erfolgreich, aber Settings → Pages → Source steht auf "Deploy from a branch" (legacy). **Fix (nur Admin):** Source auf **GitHub Actions** stellen und dann den Workflow neu starten.
- **Manifest-Bug:** `src/main.tsx` lud `origin + "/tonconnect-manifest.json"`, das ergibt auf Pages eine 404. Fix lokal: `` `${window.location.origin}${import.meta.env.BASE_URL}tonconnect-manifest.json` ``. Tests und Build sind grün, das Bundle referenziert `/TON-Coin/tonconnect-manifest.json`. **Nicht gepusht (403).**

## 5. Zielbild "eine Sitzung, egal aus welcher Richtung"

Anker ist das TGRAM-Backend (tg_id in Supabase `tg_user_data`).

| Einstieg | Status | Nächster Schritt |
|---|---|---|
| Telegram Mini App (initData) | fertig | – |
| GitHub, Google, Microsoft | fertig (Nonce-Bindung) | – |
| Telegram-Login-Widget (Web) | Lücke A | Serverprüfung, dann Session-Token ausstellen |
| TON Connect | Lücke B | `ton_proof` auf dem Server prüfen, Adresse an tg_id binden |
| PRAI-MTK-NEC, github.ton | getrennt (localStorage) | Login gegen die TGRAM-API statt localStorage. **Ändert diese Apps, nur mit Freigabe.** |

Lücke A und B lassen sich auf dem vorhandenen Nonce-Mechanismus aus `api/profile.js` aufbauen.

## 6. Fachliche Klarstellungen

- Gram ist der ursprüngliche Name von Toncoin, es ist dieselbe Blockchain und dieselbe Coin. 1 TON = 10^9 nanoTON. Eine Einheit "gramTON" gibt es nicht. "Cells" sind das Datenformat von TON, keine Währung.
- AXF ist ein Jetton (TEP-74) und auf dem DEX handelbar, sobald es einen Pool gibt. MTK in PRAI-MTK-NEC ist nur eine Zahl im localStorage und nicht on-chain. Damit "MTK über AXF" handelbar wird, braucht es eine Server-Buchung oder einen Mint-/Bridge-Vertrag.
- Ein "Letztes Update vor X Sekunden" entsteht nur durch echte, gemergte Commits. Leere Commits nur für das Datum wurden bewusst nicht gemacht.

## 6a. Nachtrag (01.12.2026, nach #28–#30)

- Gemergt wurden PR #28, #29 und #30. **PR #27 ist noch offen.**
- `main` wurde konfliktfrei in den PR-Branch übernommen (Commit `bb46341`). Damit ist der Vercel-Check des PRs grün, denn auf dem alten Stand gab es 13 statt 12 Functions.
- Im Browser geprüft: Der Umschalter zu PRAI-MTK-NEC funktioniert, und "MAJOR im DEX" ruft `showTab('dex')` auf.
- **"verify" schlägt fehl, auch auf `main` (`12e9d0f`).** Grund: PR #29 hat das gesperrte `api/settings.js` geändert, ohne `security/settings.lock.json` neu zu versiegeln. Die Behebung (`node scripts/settings-lock.js --write`) ist laut Skript nur in einer vom Owner freigegebenen Änderung erlaubt. Deshalb wurde sie **nicht** automatisch ausgeführt.
- Offen: PR #31 "Fix remaining DeepSec findings".

## 6b. Erledigt (01.12.2026)

| Was | Commit | Nachweis |
|---|---|---|
| PR #27 gemergt (PRAI-MTK-NEC-rApp-Tab, DEX-Button, Protokoll) | `b5879ab` | Pages mit `b5879ab` gebaut. Live im Browser: Umschalter vorhanden, iframe lädt `rfof-network.github.io/PRAI-MTK-NEC/`, keine JS-Fehler. |
| PR #32 gemergt (Settings-Lock v2, Owner-Freigabe) | `2bd79d3` | `verify` auf `main` grün. Nur der Hash von `api/settings.js` hat sich geändert (Ursache: `b2b266e`). Siegel `dc663ce…` → `c5949d4f…` |

Stand der Checks auf `main` (`2bd79d3`): verify, lint-test 3.11/3.12/3.13, CodeQL, build, Vercel und Pages sind grün. **Nur "Workers Builds: tgram" ist rot**, siehe Abschnitt 10.

## 10. Untersuchungsprotokoll: "Workers Builds: tgram" (Cloudflare)

Methode: Es wird nur ausgewertet, was im Repo und in den GitHub-Checks steht. Keine Annahmen über Einstellungen, die nicht einsehbar sind.

**10.1 Befund aus dem Repo**
- `wrangler.jsonc`: Worker `tgram`, `main: worker.js`, Assets aus `./app` (Binding `ASSETS`), `run_worker_first` für `/api/*`, `/verifier*` und `/health`.
- `worker.js` (28 Zeilen): leitet `/api/*` an `https://tgram-tau.vercel.app` weiter, leitet `/verifier*` per 302 auf `verifier.ton.org` um, beantwortet `/health` als JSON und liefert sonst die Assets mit `nosniff` und `Referrer-Policy` aus.
- `package.json` hat **kein Build-Skript**. Ein Build-Schritt ist nicht vorgesehen.
- Beide Dateien kamen mit Commit `b2770fc` (28.11. 07:22) und wurden seitdem nicht geändert.

**10.2 Reproduktion (sauberer Checkout von `origin/main`)**
- `npm ci`: erfolgreich.
- `npx wrangler@4 deploy --dry-run` (wrangler 4.169.1): **erfolgreich.** 10 Asset-Dateien gelesen, Binding `env.ASSETS` erkannt, kein Fehler.
- Ergebnis: Konfiguration und Code lassen sich ohne Fehler bauen und bündeln.

**10.3 Check-Verlauf (GitHub-Check-Runs der App `cloudflare-workers-and-pages`)**
- Erster Check-Run auf `868fb73` (27.11. 15:25). Vorher (z. B. `2467080`) gab es keinen Check-Run. Die Cloudflare-Verknüpfung entstand also am 27.11. gegen 15:25.
- **Jeder einzelne Check-Run seitdem ist `failure`**, von `868fb73` bis `2bd79d3`.
- Die ersten Fehler (27.11. 15:25 bis 28.11. 06:25) liegen **vor** `b2770fc`. Damals gab es weder `wrangler.jsonc` noch `worker.js`, deshalb mussten diese Builds fehlschlagen. Ab `b2770fc` ist die Konfiguration vorhanden und laut 10.2 baubar, trotzdem schlagen die Builds weiter fehl.
- Die Check-Ausgabe enthält nur die Build-ID und den Dashboard-Link, keinen Fehlertext. Das Log ist nur im Cloudflare-Dashboard mit Login einsehbar (Konto `f2ad23b54f74e39c0fbf27af8cc317cb`).

**10.4 Schlussfolgerung (logisch, nicht interpretiert)**
- Repo-Inhalt baut fehlerfrei. Trotzdem scheitert jeder Cloudflare-Build. Also liegt die Ursache **nicht im Repo**, sondern in den Build-Einstellungen des Workers `tgram` im Cloudflare-Dashboard. Diese Einstellungen sind von hier aus nicht einsehbar.
- Die Funktion von TGRAM ist davon nicht betroffen. Ausgeliefert wird über GitHub Pages (Frontend) und Vercel (`/api/*`), beide sind grün. Der Worker wäre ein zusätzlicher, paralleler Auslieferungsweg.

**10.5 Lösung (auf dem Vorhandenen aufbauend)**
Im Cloudflare-Dashboard → Workers & Pages → `tgram` → Settings → Build:
1. Das Log des letzten Builds öffnen (Link im Check, z. B. Build `dc8cc2d6-…`). Die erste Zeile mit `ERROR` nennt die genaue Ursache.
2. Die Einstellungen mit dem abgleichen, was das Repo verlangt:

| Einstellung | Wert laut Repo |
|---|---|
| Root directory | `/` (dort liegt `wrangler.jsonc`) |
| Build command | leer (es gibt kein Build-Skript) |
| Deploy command | `npx wrangler deploy` |
| Worker-Name | `tgram` (muss `name` in `wrangler.jsonc` entsprechen) |
| Production branch | `main` |

3. Danach "Retry build". Wenn Root, Build-Befehl und Name so gesetzt sind, entspricht der Build genau der erfolgreichen Reproduktion aus 10.2.
4. Alternative, falls der Cloudflare-Weg nicht gebraucht wird: In GitHub unter Settings → Integrations die Cloudflare-App für TGRAM trennen. Dann verschwindet der rote Check. `wrangler.jsonc` und `worker.js` bleiben für später im Repo.

## 11. PRAI-MTK-NEC: Klartext-Admin-Passwort und Master-Phrase (01.12.2026)

**Befund (`index.html`, Web-App/rApp):**
- Das Standard-Passwort für `Satoramy` und `RFOF-NETWORK` und die Master-Phrase standen im Klartext im öffentlichen Code. Ein Login damit ergab Rolle `ADMIN`.
- Die Master-Phrase wurde für eingeloggte Creator zusätzlich im Klartext im UI angezeigt.
- "Registrieren als Satoramy" überschrieb das Creator-Passwort jederzeit, also konnte jeder sich selbst zum ADMIN machen.
- Dasselbe Passwort steht auch in den Android-Dateien (`app/src/...`, u. a. `AuthDialog.kt`, `WalletRepository.kt`, `AuthManager.kt`, Tests). **Nach der Regel "Play-Store-Dateien unberührt" wurden sie nicht geändert.**

**Lösung (baut auf dem vorhandenen Ablauf "Registrieren → Satoramy" auf):**
- Beide Werte sind aus dem Code entfernt und gelten als widerrufen, weil sie in der Git-Historie sichtbar bleiben.
- Beim Laden werden gespeicherte Altwerte (`satoramy_pw_hash`, `registered_users`) über ihre Hashes erkannt und entfernt.
- Das Creator-Passwort kann nur noch **einmal** gesetzt werden, danach ist ein Überschreiben gesperrt.
- Login ohne gesetztes Passwort zeigt einen Hinweis.

**Browser-Test:** Altwerte entfernt. Alter PW-, Phrase- und RFOF-Login → `GUEST`. Registrierung → `ADMIN`. Überschreib-Versuch blockiert. Neues PW für Satoramy und RFOF-NETWORK → `ADMIN`. Angreifer-PW abgelehnt. Keine JS-Fehler.

**Stand:** Commit `8d96d5f` auf Branch `v0/remove-admin-secrets`, **nur lokal im v0-Workspace**. Der Push schlug fehl mit `403 Permission ... denied`. Die v0-GitHub-App hat aktuell keine Schreibrechte für PRAI-MTK-NEC. Sobald sie freigegeben ist, kann der Agent den Branch pushen und den PR eröffnen.

**Grenze:** Der Schutz bleibt rein clientseitig (localStorage). Echte Absicherung braucht die Server-Prüfung aus Lücke A/B.

## 7. Offene Punkte (in dieser Reihenfolge)

Der Nutzer muss:
1. ~~TGRAM PR #27 mergen~~ erledigt (`b5879ab`).
2. TON-Coin: Settings → Pages → Source auf **GitHub Actions** stellen.
3. Die v0-GitHub-App für **TON-Coin** und **rfof-network.github.ton** freigeben (github.com/apps/v0 → Configure).
4. github.ton PR #14: **"Approve and run workflows"** klicken und mergen.
5. Cloudflare: das Build-Log öffnen und die Einstellungen nach Abschnitt 10.5 setzen (oder die Integration trennen).
5a. Der v0-GitHub-App wieder **Schreibrechte für PRAI-MTK-NEC** geben (github.com/apps/v0 → Configure → Repository access).

Danach kann der Agent:
6. Den TON-Coin-Fix `5210f41` als PR pushen.
7. PRAI-MTK-NEC-Fix `8d96d5f` (Abschnitt 11) pushen und als PR öffnen. Code und Test sind fertig.
8. Lücke A (Web-Telegram-Login auf dem Server) schließen. Lücke B (`ton_proof`) ist erledigt (PR #34 `a73db96`, PR #31 `b7a9e3f`).
9. Den Dependabot-Alarm in TGRAM prüfen.
10. ~~PR #31 (restliche DeepSec-Fixes) prüfen~~ erledigt, gemergt als `b7a9e3f`.
11. ~~Settings-Lock neu versiegeln~~ erledigt (`2bd79d3`, erneut in PR #31).
12. ~~Cloudflare-Fehler "Workers Builds: tgram" untersuchen~~ erledigt, siehe Abschnitt 10. Die Einstellung muss der Nutzer setzen (Punkt 5).

## 8. Nachtrag: Wallet-Admin (Lücke B) und rApp Center

- **Admin = Wallet hinter `satoramy-on.ton`.** Diese Domain zeigt auf `0:e4fb51…7d2e` (= `UQDk-1Gq…Lli6`). TGRAM fragt beim Verbinden über TON Connect einen `ton_proof` an. Der Server (`api/_tonproof.js`, aufgerufen über `api/profile.js`, also keine neue Vercel-Function) prüft Domain, Zeit, das signierte Einmal-Payload, die stateInit gegen die Adresse und die Ed25519-Signatur. Erst dann gibt er eine signierte Sitzung zurück (12 h, HMAC aus `TELEGRAM_BOT_TOKEN`). Rolle `owner` gibt es nur, wenn die Adresse das ist, worauf `satoramy-on.ton` live auflöst.
- Bedienung: Profil → "Mit Wallet signieren (ton_proof)" → Wallet bestätigen → "OWNER · signiert".
- **rApp Center** im Browser-Tab: TGRAM, PRAI-MTK-NEC, rfof-network.github.ton (eingebettet), TON-Coin (Pages offline, Fix wartet), MajoranaQubitBytes- und RFOF-NETWORK-CORE (Kotlin/Android, nur Quellcode-Link). Die anderen Repos bleiben unverändert.
- Noch offen: PRAI-MTK-NEC soll die TGRAM-Owner-Sitzung übernehmen statt eines Passworts. Das braucht Schreibzugriff auf PRAI-MTK-NEC (aktuell 403), zusammen mit Commit `8d96d5f`.

## 9. Untersuchungs- und Lösungsprotokoll DeepSec (01.12.2026, PR #31)

Branch `v0/deepsec-fixes-2`, PR https://github.com/RFOF-NETWORK/TGRAM/pull/31. Grundlage sind die Regeln aus Abschnitt 0: nur echte Fehler und Blockaden beheben, keine neuen Funktionen, keine Umdeutung. Jede Lösung baut auf einem schon vorhandenen Mechanismus im Code auf. Die Spalte "Aufbau auf" nennt ihn.

### 9.1 Vorgabe des Auftraggebers
- Geprüfte Nutzer (Telegram-`initData`) bekommen **keine Anfrage-Limits**.
- Ungeprüfte Anfragen laufen in einer getrennten **Gast-Umgebung**: ohne bezahlte Schlüssel, ohne Bot-Wallet, ohne Zugriff auf fremde Konten.
- Umgesetzt in Commit `858cf47`. Feste Limits pro Nutzer wurden dort entfernt.

### 9.2 Runde 1: Befunde und Lösungen (Commits `79dc835`, `8e333f8`, `6e20897`)

| # | Befund (Datei) | Ursache | Lösung | Aufbau auf |
|---|---|---|---|---|
| 1 | Geschützte Profil-Keys über `/speichern` überschreibbar (`api/_botcmds.js`, `api/profile.js`). **High** | Keine Sperrliste für System-Keys | Reservierte Keys (`identities`, `ton_address`, …) werden abgelehnt | `tg_user_data` Key/Value |
| 2 | Credits mit fremder ID abbuchbar (`api/_economy.js`) | `subject` kam vom Client | `subject` = verifizierte tg_id | `verifyInitData()` |
| 3 | OAuth-Nonce nicht an den Aufrufer gebunden (`api/profile.js`) | Nonce ohne Prüfung der tg_id beim Einlösen | Die Nonce gilt nur für die tg_id, die sie erzeugt hat | vorhandene `oauth_<nonce>` |
| 4 | Gruppen: jeder konnte Befehle freigeben (`api/telegram.js`) | Keine Rollenprüfung | Nur Admins/Creator (`getChatMember`) | Telegram Bot API |
| 5 | Wallet-Adresse ohne Nachweis gesetzt (Lücke B) | `ton_address` kam ungeprüft vom Client | `ton_proof` wird auf dem Server geprüft (`api/_tonproof.js`, 15 Minuten gültig). DB-Trigger `tg_lock_ton_address`: nur `service_role` darf `ton_address` setzen | TON Connect, Supabase |
| 6 | Launchpad listete fremde Jettons (`api/launches.js`) | Kein Besitznachweis | Nur die nachgewiesene Admin-Wallet des Jettons | `get_jetton_data` + #5 |
| 7 | Bot-Wallet: parallele Transaktionen mit gleicher Seqno (`api/_botwallet.js`) | Keine Sperre | Sperre eingebaut (in Runde 2 verbessert, siehe 9.3 #3) | `rateHit` |
| 8 | Bezahlte Credits gingen bei älteren Zahlungen verloren (`api/_economy.js`) | Ledger nur im Speicher/Fenster | Tabelle `tg_paid_ledger` (PK `tx_hash, token`, RLS an) | Supabase |
| 9 | Referral-Reihenfolge, AXF-Abrechnung (Seitenabruf, Rückerstattung), Paper-Trade-Paare | Logikfehler | Korrigiert in `_economy.js`, `_axf.js`, `paper-trade.js` | vorhandene Funktionen |
| 10 | AXF-Minter: Admin-Übergabe in einem Schritt, Bounce senkte Supply nicht (`JettonMinter.tolk`) | Tippfehler sperrt Rechte; Supply falsch | Übergabe in zwei Schritten (der neue Admin bestätigt selbst); Bounce senkt `totalSupply` | TEP-74-Minter |
| 11 | Vault-Owner, Jetton-Allowlist, OAuth-Zustimmung, Admin per ID, `settings.js`-Muster | siehe Commit `79dc835` | Eingeschränkt auf die vorhandenen Werte | vorhandene Env-Namen |

Datenbank-Migration Runde 1: `deepsec_paid_ledger_and_wallet_lock` (Tabelle `tg_paid_ledger`, Trigger `tg_lock_ton_address`).

### 9.3 Runde 2: DeepSec auf dem gesamten Projekt (5 bestätigt, 0 verworfen), Commit `75077ee`

| # | Befund (Datei) | Ursache | Lösung | Aufbau auf |
|---|---|---|---|---|
| 1 | KI-Trader: unbegrenzte KI-Aufrufe (`api/ai-trader.js`). Medium | Folge von 9.1 (keine Limits) | **Kein Nutzerlimit.** Ein Signal pro Paar und Kerzenzeitraum wird zwischengespeichert. Gleiche Anfragen lösen keinen neuen KI-Aufruf aus | vorhandene Kerzendaten |
| 2 | Bot: unbegrenzte kostenlose KI-Antworten (`api/telegram.js`). Medium | Folge von 9.1 | **Kein Nutzerlimit.** Eine globale Bremse `AI_GLOBAL_PER_MIN` gilt für alle zusammen und greift nur bei Missbrauch | `rateHit("global", …)` |
| 3 | Seqno-Slot im festen Zeitfenster (`api/_botwallet.js`). Bug | Festes 15-Sekunden-Fenster: zwei Slots können Sekunden auseinander liegen | Atomare Lease in Postgres (`tg_take_lease` / `tg_release_lease`, Tabelle `tg_lease`, nur Server). Die Lease wird erst nach `findTx` freigegeben | Supabase RPC |
| 4 | Gruppen-Admin-Prüfung las HTTP-Status statt Rolle (`api/telegram.js`). Bug | `tg()` liefert die rohe `fetch`-Response | `.json()` lesen und `result.status` prüfen | Fix zu 9.2 #4 |
| 5 | Vault nimmt TON an, hat aber keine Auszahlung (`energy-storage-vault.tolk`). Bug | Kein ausgehender Handler, nicht upgradebar | `OP_WITHDRAW` (`0x57445257`), nur Owner, Mindestreserve bleibt im Vault. Unbekannte Op → `0xFFFF` | vorhandene Owner-Prüfung (401) |

Datenbank-Migration Runde 2: `botwallet_seqno_lease`.

### 9.4 Vault-Contract kompiliert und getestet (Commit `66d5dc5`)
- **Befund beim Kompilieren:** Der Kopf deklarierte `tolk 0.6`, der Code nutzt aber Tolk-1.x-Syntax (`struct`, `createMessage`). Außerdem verlangt Tolk 1.x `(flags & 1) != 0` statt `if (flags & 1)`.
- **Lösung:** Beides korrigiert. Kompiliert mit **Tolk 1.4.0**, demselben Compiler wie die AXF-Contracts.
- Code-Hash (im Manifest `contracts-manifest.json` → `energyVault.codeHash`): `BF54879AF31681B342E0D99A936511652F695A394A838E21F773996FD3F9CF32`
- Test in `@ton/sandbox` (lokale Emulation, kein echtes Geld): **13 bestanden, 0 fehlgeschlagen**.
  - Deploy; Bag-ID am Anfang 0; der Owner setzt Bag-ID und speichert Payload.
  - Ein Fremder bekommt bei Bag-ID, Payload und Auszahlung jeweils **401**.
  - Der Owner zahlt 0,5 TON aus (Vault 1,0997 → 0,6494 TON).
  - Eine Auszahlung unter die Reserve und eine Auszahlung von 0 ergeben **402**. Eine Auszahlung bis genau zur Reserve ist erlaubt.
  - Unbekannte Op ergibt **0xFFFF**. Eine leere Nachricht gilt als Aufladung, auch von Fremden.
- **Nicht deployt.** Ein Mainnet-Deploy kostet echte TON von der Bot-Wallet und lässt sich nicht rückgängig machen. Er braucht die ausdrückliche Freigabe des Owners.

### 9.5 Ergebnis der Prüfung beim Zusammenführen mit `main`
- `main` (mit PR #32 "Settings-Lock neu versiegeln (v2)") wurde konfliktfrei in den Branch übernommen.
- `node scripts/settings-lock.js` meldet danach: **`Locked settings changed: api/settings.js`**.
- **Ursache:** Commit `79dc835` in diesem PR hat in `api/settings.js` zwei Freigabemuster enger gefasst:
  - `TONCONNECT_MANIFEST_URL` → `TONCONNECT_MANIFEST_URL\d*(_\d+)*$`
  - `RFOF_EBENE\d_` → `RFOF_EBENE\d_(GITHUB_URL|MAIN_DOMAIN|SUBDOMAINS)$`
  - Damit werden nur noch die vorhandenen Env-Namen öffentlich angezeigt, keine beliebigen neuen.
- **Folge:** Der Check "verify" wird für PR #31 fehlschlagen, bis das Siegel erneuert ist.
- **Behoben nach Owner-Freigabe (01.12.2026):** `node scripts/settings-lock.js --write` ausgeführt (gleiches Vorgehen wie PR #32). Neues Siegel `bea8dc1a75e91796f8064da64039f2ab56e83f7e822c4194b8f22377f1774de1`; `--check` meldet "Settings lock intact".

### 9.6 Nicht getestet
- `ton_proof` mit einer echten Wallet (nur Syntax und Modulladen geprüft).
- DeepSec wurde nach den Fixes aus Runde 2 nicht erneut ausgeführt.

### 9.7 Offene Punkte aus diesem Abschnitt (ergänzen Abschnitt 7)
1. Erledigt: Siegel für `api/settings.js` nach Owner-Freigabe erneuert; PR #31 auf Owner-Anweisung gemergt.
2. Nutzer mit schon verbundener Wallet müssen sie **einmal neu verbinden**, damit ein `ton_proof` entsteht.
3. Owner: Mainnet-Deploy des Vaults (oder des AXF-Minters) ausdrücklich freigeben.
4. Punkt 7 aus Abschnitt 7 (Lücke B, `ton_proof`) ist mit PR #31 im Code erledigt. Lücke A (Web-Telegram-Login) bleibt offen.

### 9.8 Zusammenführung mit PR #34 (Wallet-Admin, Abschnitt 8)

- PR #34 (bereits live) und PR #31 haben `api/_tonproof.js` unabhängig gebaut. Grundlage ist die Live-Fassung aus PR #34 (Owner = Auflösung von `satoramy-on.ton`, signierte 12-h-Sitzung). Sie wurde nicht umgedeutet.
- Aus PR #31 nur ergänzt: `linkWallet` (speichert die bewiesene Wallet für den Telegram-Nutzer und das Supabase-Profil, der einzige Schreibweg für `ton_address`), `verifiedWallet` (für `api/launches.js`) und `handler` für `/api/tonproof` (`login.html`). Beide nutzen dieselbe `verifyProof` aus PR #34.
- `api/profile.js`: `oauth_peek` (PR #31) und `wallet_payload`/`wallet_verify`/`wallet_session` (PR #34) bleiben beide. `wallet_verify` verknüpft die Wallet zusätzlich, wenn `initData` mitkommt.
- `app/index.html`: Es gilt der Ablauf aus PR #34. Ergänzt ist nur, dass `initData` an `wallet_verify` mitgeht.
- Keine neue Vercel-Function (weiter 12/12).


## 10. Stand nach den Merges vom 01.12.2026

- TGRAM PR #34 (`a73db96`) und PR #31 (`b7a9e3f`) sind auf `main`, live auf Vercel und GitHub Pages. Live-Test: alle 11 Ansichten ohne JS-Fehler, Wächter alles OK, `wallet_payload` per CORS von github.io erreichbar, TON Connect bekommt den signierten `tonProof`-Code.
- PRAI-MTK-NEC PR #7 (`91a0004`): Admin-Passwort und Master-Phrase entfernt, Admin über die TGRAM-Owner-Sitzung (`tgram_owner_session`, gleicher Ursprung `rfof-network.github.io`, Prüfung per `wallet_session`). Live.
- TON-Coin PR #4 (`6bae3f8`): Manifest-Pfad gefixt. Der Workflow `pages.yml` baut erfolgreich, aber die Pages-Quelle steht auf „Deploy from a branch“ (legacy). Deshalb wird der rohe Vite-Quellcode ausgeliefert (leere Seite). Offen beim Besitzer: Settings → Pages → Source: „GitHub Actions“, danach `pages.yml` erneut starten. Die API dafür ist für die Vercel-App gesperrt (403).
- Cloudflare „Workers Builds: tgram“ schlägt bei jedem Commit fehl. Lokal laufen `npm ci`, `pip install -r requirements.txt` und `wrangler deploy --dry-run` fehlerfrei. Die Ursache liegt in den Build-Einstellungen bzw. dem Token im Cloudflare-Dashboard (Build-Log nur dort einsehbar). Für GitHub Pages und Vercel nicht nötig.
- DeepSec auf `api/_tonproof.js` und `api/profile.js`: 2 × Mittel, beide bestätigt, noch nicht behoben:
  1. `ton_proof`-Payload ist nicht einmalig (nur HMAC + 10 min TTL). Ein abgefangener Beweis kann innerhalb des Fensters erneut eingereicht werden. Lösung: Payload-ID beim Einlösen in `_userdb` verbrauchen.
  2. `oauth_finish` prüft nur Nonce + Supabase-Token, nicht den Telegram-Nutzer, der `oauth_start` aufgerufen hat (Konto-Verknüpfungs-CSRF). Lösung: `initData` in `oauth_finish` verlangen und mit `tg_id` der Nonce abgleichen.

## 11. Browser-Sitzung (Chrome/Safari) + DeepSec-Fixes

- **Problem:** Außerhalb von Telegram gab es keine signierte `initData`, daher zeigten Profil, DB-Daten, KI, Credits und Wallet nichts an.
- **Lösung (ohne Schema-Änderung):** „Mit Telegram anmelden“ im Browser → Bot-Link `t.me/toncoing_bot?start=web_<hash>` mit Vergleichscode → Bestätigung per Button im Bot (`weblogin_<hash>` in `tg_user_data`, 5 Min., einmalig). Der Browser fragt mit seinem geheimen Wert ab und erhält eine signierte Sitzung `tgw1.…` (30 Tage), die `verifyInitData` überall wie Telegram-initData akzeptiert. Die per ton_proof verknüpfte Wallet (`wallet_verified`) wird als „Sitzung aktiv“ angezeigt.
- **Parallele Startpunkte:** Dieselbe Sitzung ist über drei Wege erreichbar: (1) Telegram-initData, (2) Bot-Bestätigung, (3) „Mit Wallet-Sitzung fortsetzen“. Beim dritten Weg wird ein ton_proof der Wallet serverseitig geprüft. Ist genau diese Wallet in Telegram mit genau einem TGRAM-Account verknüpft (`wallet_verified`), erhält der Browser dieselbe `tgw1`-Sitzung. Damit sind die DB-Daten in der Settings-Ansicht auch in Chrome/Edge sichtbar. Ist eine Wallet mehrdeutig verknüpft, wird nichts fortgesetzt.
- **Settings-Lock** wurde für diese vom Owner freigegebene Änderung der Settings-Ansicht neu versiegelt.
- **TON-Coin Pages:** Die Quelle steht jetzt auf „GitHub Actions“ (`build_type: workflow`), „Deploy GitHub Pages“ ist grün. Damit ist der offene Punkt aus Abschnitt 10 erledigt.
- **Für Transaktionen im Browser** muss Tonkeeper zusätzlich in diesem Browser verbunden werden (TON Connect speichert pro Browser). Der Owner-Adminmodus bleibt bewusst an ton_proof gebunden.
- **DeepSec 1:** Jeder ton_proof-Payload ist jetzt nur einmal gültig (`tg_take_lease`, fail-closed).
- **DeepSec 2:** `oauth_finish` verlangt die Sitzung desselben TGRAM-Accounts, der die Verknüpfung gestartet hat (sonst `wrong_account`, die Nonce bleibt erhalten).
