# Hinweise für Codex in diesem Repository

Die allgemeinen Regeln für dieses Repository stehen in `CLAUDE.md` und gelten für Codex genauso (Deutsch, Node.js ≥ 20, keine npm-Abhängigkeiten, kein Build-Schritt, Tests mit `npm test`).

## Übergaben mit Claude

Claude und Codex tauschen Aufträge und Antworten über einen festen Ordner aus:

`data/uebergaben/` (vom Repository per `.gitignore` ausgenommen; Konvention in `data/uebergaben/README.md`)

Wenn du einen Auftrag aus diesem Ordner bekommst:

1. Lies `data/uebergaben/<ordner>/auftrag.md` vollständig, dazu `data/uebergaben/README.md`.
2. Liegt im Ordner ein Unterordner `app/`, ist das ein Git-Worktree mit dem Code-Stand des Auftrags. Lies und prüfe den Code dort, nicht im Hauptordner.
3. Halte dich an den Auftrag. Ein Prüfauftrag heißt: nichts am Code ändern, nichts committen, nichts pushen, den Server unter `data/` nicht anfassen (`data/db.sqlite`, Backups, Medien).
4. Schreib deine Antwort nach `data/uebergaben/<ordner>/antwort.md`, auf Deutsch, in der Form, die der Auftrag verlangt. Leg die Datei erst an, wenn die Antwort fertig ist; Claude wertet ihr Erscheinen als „erledigt“.
5. Ist der Auftrag unklar oder fehlt etwas, schreib die Frage nach `rueckfrage.md` im selben Ordner und brich ab, statt zu raten.
6. Ändere `auftrag.md` nicht. Ein Nachtrag zu einer Antwort kommt als `antwort-2.md`.
7. Kennzeichne Vermutungen als Vermutung und nenne bei Befunden Datei und Zeile.
