# ModbusTools

Modbus-Explorer als Panel in Home Assistant. ModbusTools hängt sich an die
Modbus-Verbindungen, die Home Assistant ohnehin offen hat, zeigt die Rohdaten
eines Geräts wie ein Hex-Editor und findet heraus, auf welche Adressen es
wirklich antwortet.

**ModbusTools liest nur.** Es gibt keine Schreibfunktion.

## Installation (HACS)

1. HACS → ⋮ → *Benutzerdefinierte Repositories* →
   `https://github.com/Taumi007/ha-modbus-tools`, Kategorie *Integration*.
2. *ModbusTools* herunterladen (Beta-Versionen einblenden), Home Assistant neu
   starten.
3. Einstellungen → Geräte & Dienste → *Integration hinzufügen* → *ModbusTools*.
   Das Panel erscheint in der Seitenleiste, nur für Administratoren.

Braucht Home Assistant 2026.10 oder neuer.

## Busse

| Art | Woher |
|---|---|
| Gemeinsam genutzt | Jede Integration, die ihre Verbindung über die Modbus-Integration von Home Assistant bezieht (`async_get_unit`). Erscheint von selbst. ModbusTools nutzt dieselbe Verbindung, die Anfragen reihen sich hintereinander ein. |
| configuration.yaml | Hubs unter `modbus:`. Erscheinen von selbst. |
| Selbst angelegt | Modbus TCP, RTU über TCP, UDP oder seriell, im Panel unter *Busse*. |

Integrationen mit eigener Verbindung (ohne die gemeinsame Funktion) sieht
ModbusTools nicht. Ihr Gerät lässt sich als eigener Bus anlegen; das öffnet eine
zweite Verbindung, die nicht jedes Gerät erlaubt.

## Mitlesen

Zeigt, was andere Integrationen auf einem Bus abfragen: Bus wählen, *Mitlesen
starten*, warten. Je Gerät und Registerart erscheinen

- **Werte:** die zuletzt gelesenen Werte im Hex-Raster, mit dem Inspektor in
  allen Formaten
- **Anfragen:** jede verschiedene Lese- und Schreibanfrage mit Häufigkeit,
  Zeitpunkt, Dauer und Fehlern

Explorer und Scanner unterstreichen diese Adressen ebenfalls. Nach einem Scan
sieht man so, was ein Gerät anbietet, aber keine Integration abfragt.

ModbusTools hört nur zu; auf dem Bus gibt es keine einzige Anfrage mehr. Zu
wissen:

- Angefragt heißt nicht verwendet: Viele Integrationen lesen ganze Blöcke samt
  Adressen, die sie nicht brauchen.
- Gemerkt wird ab dem Start und nur im Arbeitsspeicher. Ein Neustart von Home
  Assistant beendet das Mitlesen.
- Es geht bei gemeinsam genutzten Verbindungen und Hubs aus configuration.yaml,
  nicht bei Integrationen mit eigener Verbindung und nicht bei Geräten, die
  außerhalb von Home Assistant miteinander reden.
- Home Assistant bietet dafür keine offizielle Schnittstelle. Ändert ein Update
  die genutzten Stellen, meldet das Panel, dass Mitlesen nicht geht; die
  Integrationen arbeiten normal weiter.

## Explorer

Bus, Geräte-ID, Registerart, Adresse (dezimal oder `0x…`) und Anzahl eingeben,
*Lesen*. Ein Register antippen, und der Inspektor zeigt es als

- UINT16, INT16, Hex, Bytes, BCD, Bits
- UINT32, INT32, FLOAT32 (2 Register) und UINT64, INT64, FLOAT64 (4 Register),
  jeweils als ABCD, CDAB, BADC und DCBA
- Text über die ganze Auswahl und Unix-Zeit
- wahlweise mit Faktor 0,1 / 0,01 / 0,001

Mehrere Register: ziehen, Umschalt-Klick oder **+** im Inspektor.

**Wert suchen** geht den umgekehrten Weg: Zeigt die Wärmepumpe 48,5 °C an, gib
`48,5` ein – ModbusTools nennt jedes gelesene Register, das in irgendeinem Format
48,5 ergibt.

**Wiederholen** liest laufend neu und färbt geänderte Werte ein.

Viele Anleitungen zählen Adressen ab 1, das Protokoll ab 0. Passt alles um eins
verschoben nicht, unter *Erweitert* die Zählung umstellen.

## Scanner

- **Register:** Adresse von–bis. Gelesen wird in Blöcken; lehnt das Gerät einen
  ab, wird er bis aufs einzelne Register zerlegt. So fehlt keine Adresse, nur
  weil ihre Nachbarin nicht existiert.
- **Geräte-IDs:** Fragt jede ID nach einem Register. Auch eine Ablehnung beweist,
  dass dort ein Gerät sitzt.

Scans laufen im Hintergrund weiter. Die letzten zehn bleiben bis zum Neustart
abrufbar; Register-Scans gibt es als CSV.

Tipps:

- *Doppelregister prüfen*, wenn ein Gerät 32-Bit-Werte nur am Stück herausgibt.
- *Pause*, wenn andere Geräte am selben Bus während des Scans träge werden.
- Lücken dauern am längsten: Jede fehlende Adresse wird einzeln geprüft.
- Meldet das Gerät „Funktion nicht unterstützt“, die andere Registerart probieren.
