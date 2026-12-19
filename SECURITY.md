# Sicherheit

## Sicherheitslücke melden

Bitte melde Sicherheitslücken **nicht** als öffentliches Issue.

Nutze stattdessen die private Meldung von GitHub: Reiter **Security** → **Report a vulnerability**. Die Meldung sehen nur die Betreuer:innen des Repositorys.

Hilfreich sind: betroffene Version (steht oben im `CHANGELOG.md`), was passiert, und wie man es nachstellt.

## Hinweise zum Betrieb

Thekenwerk ist für den **lokalen** Betrieb im Stand-Netz gedacht (Laptop oder Raspberry Pi). Wer es über das Internet erreichbar macht, folgt [docs/INTERNET.md](docs/INTERNET.md) (WireGuard und Caddy). Die ersten Passwörter erzeugt der Server beim Start und zeigt sie einmalig an; sie sind in der Administration zu ersetzen.
