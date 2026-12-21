# Abrechnung

Rechnungen und Zahlungserinnerungen für Geschäftskunden.

## ABR-001: Rechnungsnummern sind fortlaufend

Jede ausgestellte Rechnung erhält die nächste Nummer ihres Nummernkreises, ohne Lücke und ohne
Wiederverwendung.

### Szenario: Zwei Rechnungen nacheinander

WENN eine Rechnung mit der Nummer `2026-0041` ausgestellt wird
UND eine zweite Rechnung im selben Nummernkreis ausgestellt wird
DANN trägt die zweite Rechnung die Nummer `2026-0042`

Tests: test/abrechnung/nummern.test.mjs

## ABR-002: Zahlungserinnerungen folgen dem Fälligkeitsdatum

Eine Erinnerung geht frühestens sieben Tage nach Fälligkeit hinaus.

### Szenario: Überfällige Rechnung

WENN eine Rechnung acht Tage überfällig ist
DANN wird genau eine Erinnerung eingeplant

## Ausgemustert

- ABR-000
