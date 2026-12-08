# Hinweise für die Arbeit an diesem Repository

- Sprache der Oberfläche, Texte und Doku: Deutsch. Node.js ≥ 20, keine npm-Abhängigkeiten, kein Build-Schritt.
- Tests: `npm test`. Browser-Tests: `node test/e2e*.browser.js` (Playwright).

## Jede Funktionsänderung pflegt Hilfe und Änderungsprotokoll im selben Commit
1. `CHANGELOG.md`: Eintrag unter einer neuen obersten Version (oder der laufenden, solange sie nicht ausgeliefert ist).
2. `public/js/help-content.js`: betroffenes Hilfethema anpassen und `version` auf die oberste CHANGELOG-Version setzen.
3. Neuer Bereich in der Administration → Thema mit `sections` ergänzen. Neue Einstellung `settings.<name>` → in `covers` eines Themas eintragen und im Text erklären.
4. `test/hilfe.test.js` prüft Version, Bereiche und Einstellungen. Schlägt er fehl, fehlt Hilfe, nicht der Test ist falsch.
5. README, docs/ANNAHMEN.md und docs/BETRIEB.md nachziehen, wenn Bedienung, Entscheidungen oder Betrieb betroffen sind.
