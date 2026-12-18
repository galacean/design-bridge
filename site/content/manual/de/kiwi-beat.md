# Animationen mit KiwiBeat erstellen

[KiwiBeat](https://galacean.github.io/kiwi-beat) ist ein KI-Agent, der aus Text, Bildern oder einzelnen Ebenen
bearbeitbare DSL erzeugt. Mit Design Bridge prüft er die DSL und exportiert über Animation IR Lottie-JSON und Szenen
für Galacean Effects (GE).

## Eine Geschenkbox in vier Sekunden animieren

Die Box federt beim Aufprall leicht zurück. Dahinter fällt Konfetti, davor funkeln Sterne. Zum Schluss springt eine
Schaltfläche ins Bild. Folgen Sie der Installationsanleitung im
[KiwiBeat-Repository](https://github.com/galacean/kiwi-beat) und starten Sie unter den
[Partikelbeispielen](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md) das Beispiel
`celebration-gift`.

Im Beispiel liest `prepare` vier Bildebenen ein. Das Skript `make_raw.py` erstellt den Entwurf ohne Modellschlüssel.
Nach der Prüfung schreibt `check` die Datei `final.json`. Wenn Sie stattdessen `generate` verwenden, können Sie auch
die erzeugte Datei `dsl.json` an `convert` übergeben.

## Die Landung abfedern

Kopieren Sie die geprüfte DSL. Suchen Sie in der Ebene `gift` unter `scale.animation` die beiden Abschnitte, die bei
0,53 Sekunden aneinandergrenzen. Ändern Sie `end` im ersten und `start` im zweiten Abschnitt jeweils von
`[1.08, 0.92, 1]` auf `[1.04, 0.96, 1]`. Prüfen und exportieren Sie mit dem ursprünglichen Kontext erneut. Achten Sie
darauf, wie stark die Box beim Aufprall gestaucht wird.

## Exporte vergleichen

Öffnen Sie `preview/index.html` und wechseln Sie den Player. Sowohl `lottie.json` als auch `ge.json` zeigen die Box
und die Schaltfläche. Nur GE stellt Konfetti und Funken als Partikel dar. Fehlt die GE-Datei, prüfen Sie unter
`skipped.ge` und `particles.unbound`, welchen Partikelebenen eine Quelle fehlt.

Prüfen Sie in Ihrer Anwendung die Struktur mit [validateDSL](../../api/dsl-ir/current/validateDSL/) und erzeugen Sie
die IR mit [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/). Normale Ebenen exportieren Sie mit
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) oder
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). GE-Partikel benötigen zusätzlich Quellszenen und
Ebenenzuordnungen. Siehe [Leitfaden zur DSL-Bearbeitung](../dsl-editing/).

Melden Sie Probleme bei der Erstellung oder Vorschau an [KiwiBeat](https://github.com/galacean/kiwi-beat/issues). Bei
Konvertierungsfehlern, die sich mit der öffentlichen API reproduzieren lassen, senden Sie
[Design Bridge](https://github.com/galacean/design-bridge/issues) ein minimales DSL-Beispiel, Paketversionen und
Diagnosedaten.
