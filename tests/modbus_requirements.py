"""Print the requirements the installed Home Assistant pins for modbus."""

import json
from importlib.util import find_spec
from pathlib import Path

core = Path(find_spec("homeassistant").origin).parent
manifest = json.loads((core / "components/modbus/manifest.json").read_text())
print("\n".join(manifest["requirements"]))
