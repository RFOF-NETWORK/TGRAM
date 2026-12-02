# TGRAM

## Telegram Stars: Zahlungsjournal

Optional kann PostgreSQL eingehende XTR-Rechnungszahlungen und Erstattungen dauerhaft erfassen. Vor dem Aktivieren `DATABASE_URL` und `TELEGRAM_BOT_TOKEN` sicher in der Ausführungsumgebung setzen und einmal `node scripts/sync-star-history.js` ausführen. Das Script erstellt die Tabelle und gleicht auch ältere Telegram-Buchungen ab; es kann erneut ausgeführt werden. Danach für den Webhook `DATABASE_URL` und `TELEGRAM_WEBHOOK_SECRET` konfigurieren und denselben Secret-Token bei Telegram als Webhook-Secret hinterlegen. Zugangsdaten nicht einchecken.

Das Journal ist noch nicht mit dem Creditsaldo oder einer Nutzeranmeldung verbunden. Es zahlt keine Stars an Nutzer aus. Der bisherige Creditsaldo und kostenlose KI-Zugang bleiben unverändert; für belastbare Guthaben und Ausgaben sind Identitätsprüfung, Abgleich und dauerhafte Abbuchungen erforderlich.