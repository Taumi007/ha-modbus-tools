# Changelog

## 0.1.0-beta.2

- **Mitlesen:** Neuer Tab. Zeigt je Bus und Gerät, welche Adressen andere Integrationen lesen oder schreiben, wie oft, mit welchen Fehlern und mit welchem letzten Wert – im Hex-Raster und in allen Formaten. ModbusTools hört dabei nur zu und schickt nichts. Für gemeinsam genutzte Verbindungen und Hubs aus configuration.yaml.
- **Explorer und Scanner** unterstreichen Adressen, die eine Integration laut Mitlesen schon abfragt.

## 0.1.0-beta.1

Erste Version.

- **Explorer:** Bereich lesen (Holding, Input, Coils, Discrete), als Hex-Raster oder Liste, auf Wunsch wiederholt mit Markierung geänderter Werte. Der Inspektor zeigt das gewählte Register in allen Formaten, auch über 2 und 4 Register und in allen vier Byte-Reihenfolgen.
- **Wert suchen:** Einen bekannten Wert vom Display eingeben und sehen, in welchem Register, Format und Faktor er steckt.
- **Scanner:** Adressbereich von–bis oder Geräte-IDs am Bus. Abgelehnte Blöcke werden bis aufs einzelne Register zerlegt. Läuft im Hintergrund, Export als CSV.
- **Busse:** Gemeinsam genutzte Verbindungen und Hubs aus configuration.yaml erscheinen von selbst, weitere lassen sich anlegen.
