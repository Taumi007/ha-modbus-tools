# Changelog

## 0.1.0-beta.1

Erste Version.

- **Explorer:** Bereich lesen (Holding, Input, Coils, Discrete), als Hex-Raster oder Liste, auf Wunsch wiederholt mit Markierung geänderter Werte. Der Inspektor zeigt das gewählte Register in allen Formaten, auch über 2 und 4 Register und in allen vier Byte-Reihenfolgen.
- **Wert suchen:** Einen bekannten Wert vom Display eingeben und sehen, in welchem Register, Format und Faktor er steckt.
- **Scanner:** Adressbereich von–bis oder Geräte-IDs am Bus. Abgelehnte Blöcke werden bis aufs einzelne Register zerlegt. Läuft im Hintergrund, Export als CSV.
- **Busse:** Gemeinsam genutzte Verbindungen und Hubs aus configuration.yaml erscheinen von selbst, weitere lassen sich anlegen.
