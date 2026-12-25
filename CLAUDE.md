# ModbusTools – notes for contributors and agents

- Custom Home Assistant integration, domain `modbus_tools`, installed via HACS.
  A sidebar panel to read and scan devices on the Modbus links Home Assistant
  uses. No entities, one config entry without settings.
- **Read only.** No write function code may ever be sent; scans run over
  registers of heating systems. `tests/test_integration.py::
  test_only_reading_functions_reach_the_device` guards this.
- `core/engine.py` is pure Python (no Home Assistant imports): walking a range,
  splitting refused blocks, giving up on silent devices.
- `buses.py`: the three kinds of bus. Shared links use
  `modbus.async_get_temporary_unit`; their exact parameters come from the modbus
  integration's internal registry (`DATA_MODBUS_CONNECTIONS`), because joining
  needs equal parameters. YAML hubs are read through the hub's own client and
  lock (private attributes). Check both when Home Assistant changes `modbus`.
- Never call `require_timeout` or `set_message_spacing` on a shared unit: they
  would overwrite what the integration on that unit asked for. Our timeout is an
  `asyncio.timeout` around the request.
- `monitor.py`: listening to other integrations. It wraps two private methods on
  their classes, `ModbusConnection._unit_client` and
  `ModbusHub.low_level_pb_call`, only while a bus is watched. It must never
  change a result, an exception or the timing, and never send anything; if a
  method is gone, only listening fails. Our own requests are marked with
  `OWN_REQUEST` and left out. `core/recorder.py` keeps what was heard, bounded.
- `jobs.py`: scans run in the background and are followed over
  `modbus_tools/scan_subscribe` (snapshot, then deltas).
- The panel in `frontend/` is plain ES modules without a build step, styled only
  with HA theme variables, looks like ClimateMesh. `decode.js` and
  `heard.js` have no DOM.
- Code, comments and commits in English; texts in `strings.json`,
  `translations/`, and `frontend/i18n.js` in German and English.
- Checks: `ruff check .`, `ruff format --check .`, `pytest`,
  `node --test tests/js/*.test.mjs`, and `tests/ui/shot.js` (see its header).
  `python -m tests.fake_device 5020` is a device to scan by hand.
- A push to main with a new version in `manifest.json` creates a release.
