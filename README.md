# TGRAM

## Telegram Stars: Zahlungsjournal

Optional kann PostgreSQL eingehende XTR-Rechnungszahlungen und Erstattungen dauerhaft erfassen. Vor dem Aktivieren `DATABASE_URL` und `TELEGRAM_BOT_TOKEN` sicher in der Ausführungsumgebung setzen und einmal `node scripts/sync-star-history.js` ausführen. Das Script erstellt die Tabelle und gleicht auch ältere Telegram-Buchungen ab; es kann erneut ausgeführt werden. Danach für den Webhook `DATABASE_URL` und `TELEGRAM_WEBHOOK_SECRET` konfigurieren und denselben Secret-Token bei Telegram als Webhook-Secret hinterlegen. Zugangsdaten nicht einchecken.

Das Journal ist noch nicht mit dem Creditsaldo oder einer Nutzeranmeldung verbunden. Es zahlt keine Stars an Nutzer aus. Der bisherige Creditsaldo und kostenlose KI-Zugang bleiben unverändert; für belastbare Guthaben und Ausgaben sind Identitätsprüfung, Abgleich und dauerhafte Abbuchungen erforderlich.
## RFOF-Kabel-Box

TGRAM ist die Box mit den Steckdosen, [rfof-mining-blockchain](https://github.com/RFOF-NETWORK/rfof-mining-blockchain)
ist das Kabel. Die Mini-App (Tab **RFOF**) zeigt alle **16 Steckdosen**
(ABI v1.1.0) mit LED-Status; Aufraeufe laufen ueber die Vercel-Funktionen:

- `api/_rfof.js` — Steckdosen-Registry, Timeout (`RFOF_NODE_TIMEOUT_MS`,
  Standard 8000), Body-Cap 32 KiB, Rate-Limit 30 Calls/min/IP,
  Session-Passthrough (nur auth-Dosen).
- `api/rfof.js` — `GET` = Dosen-Liste + Verbindungsstatus,
  `POST {action:"call", socket, params, body, session}` = Durchstecken.

Ohne `RFOF_NODE_URL` bleibt die Box unbesteckt und TGRAM bleibt voll
funktionsfaehig (Serverless parallel, wie gehabt). Config siehe
`.env.example` (append-only).

### Session-Kopplung (RFOF Connect)

1. Nach dem Supabase-Login steckt die Login-Seite das Kabel automatisch ein:
   Maske `tg<hex12>` (SHA-256 der User-ID, nie Klartext), Geraete-Passwort
   32 Byte CSPRNG (nur lokal), ueber die Box (`/api/rfof`, Socket
   `register`/`login`) entsteht ein RFOF-Account und eine `X-RFOF-Session`
   (24 h), lokal unter `rfof.connect.v1` gespeichert.
2. Die Kabel-Box haengt die Session automatisch an Dosen an, die Auth
   brauchen (`accountMe`, `accountLogout`, `transfer`).
3. Abmelden raeumt auf beiden Seiten auf: `accountLogout`, dann Supabase.
4. Es wird nie ein Passwort wiederverwendet und kein Secret im Repo
   abgelegt.

### rApp Center (geteilt)

Die Kabel-Box-View zeigt zusaetzlich das **Unified rApp Center**: dieselbe
Registry wie die Wallet-UI und das PRAI-MTK-NEC-rApp-Center —
`https://rfof-network.github.io/rfof-mining-blockchain/web/apps/rapp-registry.json`.
Fremde Deployments erscheinen erst nach dem Voting (3 Stimmen); bis dahin
existieren sie nur als Repo im Profil (lokal/global, privat/oeffentlich).
Denselben Katalog laedt auch **Browser-Pane 3** (`loadBrowserRegistry`):
gleiche rApps, gleiche Menge, gleiche Reihenfolge, darunter der eigene
Quellcode-Block der sechs Repos.

## Ökosystem-Grundsatz: verbinden statt ersetzen

Dieses Repo ist Teil des RFOF-NETWORK-Ökosystems (Zentrum:
[rfof-mining-blockchain](https://github.com/RFOF-NETWORK/rfof-mining-blockchain)).
Alles, was hier bereits existiert, bleibt: neue Fähigkeiten werden
**parallel zum Bestehenden** angeschlossen — Serverless ∥ Serverfull,
RFOF Connect ∥ bestehende Logins, Box ∥ direkte Node. Nichts wird ersetzt
oder abgeschaltet; fällt ein Bein aus, tragen die anderen weiter. So entsteht
stetig mehr, und das Netz wird mit jedem Anschluss stabiler.

Rolle in dieser Ordnung: die **Steckdosen-Box** (Telegram Mini App +
Vercel-Serverless) — Entwickler-Grad 4: Kabel-Box und vereinheitlichte
Session sind bereits angeschlossen.


## Ökosystem-Matrix (identisch in allen READMEs)

Diese Matrix steht **wortgleich in allen Repos** — egal von wo aus man
sie liest, das Bild ist dasselbe: sieben Knoten, ein Netz, eine Ordnung
(**verbinden statt ersetzen**). Bestehendes bleibt, Neues wird parallel
angeschlossen; so entsteht stetig mehr und das Netz wird stabiler.

| # | Repo | Rolle im Netz | Connect-Punkt | Session | Grad |
|---|------|---------------|---------------|---------|------|
| 1 | [rfof-mining-blockchain](https://github.com/RFOF-NETWORK/rfof-mining-blockchain) | Zentrum: PoWS-Kette (Go), Wallet-UI, SDK/ABI, Unified rApp Center | Quelle des RFOF-Connect-Steckers + rApp-Registry (`web/apps/rapp-registry.json`) | `rfof.connect.v1` (Quelle) + on-chain `X-RFOF-Session` | 5 |
| 2 | [TGRAM](https://github.com/RFOF-NETWORK/TGRAM) | Telegram Mini App: Trading, Launchpad, Mining, Stars, KI-Gateway | Kabel-Box (16 Steckdosen, `api/_rfof.js`) | `rfof.connect.v1` via Box + Supabase + Telegram initData | 5 |
| 3 | [TON-Coin](https://github.com/RFOF-NETWORK/TON-Coin) | TON-dApp-Fundament: TonConnect, Swap, Launchpad, Global Profile API | TonConnect + ton_proof (TABU — korrekt) + Stecker-Anschluss vorbereitet | Telegram initData + GitHub Device-Flow | 5 |
| 4 | [rfof-network.github.ton](https://github.com/RFOF-NETWORK/rfof-network.github.ton) | PRAI-Hub: Auth, BIP39, KI-Chat, RBAC, Contracts | Stecker gekoppelt (`_rfofPlug`/`_rfofUnplug` in auth.js) | Hub-Session (15 min, CSRF, Lockout) + `rfof.connect.v1` | 4 |
| 5 | [PRAI-MTK-NEC](https://github.com/RFOF-NETWORK/PRAI-MTK-NEC) | AI-Studio-App + rApp-Center (Banking-rApp) + Alchemy-Demo | rApp in der Unified-Registry + Stecker-Anschluss | offen | 1 |
| 6 | [RFOF-NETWORK-CORE](https://github.com/RFOF-NETWORK/RFOF-NETWORK-CORE) | Android-Basis-App + frontend + contracts | Stecker anschließbar | Skeleton | 1 |
| 7 | [MajoranaQubitBytes-](https://github.com/RFOF-NETWORK/MajoranaQubitBytes-) | Quantum-Android-Skeleton | Stecker anschließbar | Skeleton | 1 |
| 8 | [RFOF-NETWORK.github.io](https://github.com/RFOF-NETWORK/RFOF-NETWORK.github.io) | **Ebene über allem**: reine Domain-Oberseite, keine Entwicklung | — | statisch | TABU |

Grad-Legende: **1** statisch + CI/Pages + Hygiene · **2** + Auth (eigen oder
fremd, CSRF/Lockout) · **3** + Settings/Profil mit Maske · **4** +
vereinheitlichte Session (`rfof.connect.v1`) · **5** + Kettendaten live
(Node/ABI-Sockets, Cells, Transfers). Grad 1 → 4 schafft der eine
RFOF-Connect-Stecker, ohne Design oder Theming anzutasten — jede Website
behält ihr Gesicht, alle sprechen dieselbe Session-Sprache.

Zeile 8 ist **TABU**: `RFOF-NETWORK.github.io` ist die Ebene über allem —
dieses Repo wird niemals von uns bzw. der KI angefasst oder
weiterentwickelt; es bleibt dauerhaft unberührt.
