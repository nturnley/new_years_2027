# New Year 2027 garage

A 3D model of a 3-car garage whose ceiling LEDs dance to the music, count down to midnight and set off fireworks.
Live page: <https://nturnley.github.io/new_years_2027/> (Chrome or Edge on a computer). Without any hardware it is a full preview.

## Real lights

1. Start the bridge on the same computer: `./tools/bridge/start.sh` (needs [uv](https://docs.astral.sh/uv/)).
2. **Connect** tab: enter the WLED controller's address, press Connect, then switch on "Send to the real lights".
3. **Garage** tab: enter the real size. **Lights** tab: enter how many LEDs are on each run, in wiring order.
4. **Lights > Scan the ceiling**: every LED blinks its own number in binary while a phone on the floor films it. Open the film,
   click four known ceiling spots, done. Overlapping scans line themselves up, and any missed LED is placed between its neighbours.

## Music

Add your own files in the **Music** tab. They stay in the browser; the beat is worked out once per song. Play through the computer,
or through Google Cast speakers via the bridge. For the speakers, list them in `~/.garage-party.json`:

    {"speaker_ips": ["192.168.1.20"], "speaker_names": ["Garage speaker 1"]}

The speakers fetch the song from this computer on port 8791. If the bridge runs in WSL, allow that once with
`tools/bridge/allow_speakers_firewall.ps1`.

## Develop

    cd web && npm ci && npm run dev && npm test
    tools/bridge/.venv/bin/python tools/bridge/test_bridge.py
    PLAYWRIGHT=/path/to/node_modules/playwright node tools/e2e/e2e.cjs     # whole app, real bridge, fake controller

Pushing to `main` tests, builds and deploys the page.
