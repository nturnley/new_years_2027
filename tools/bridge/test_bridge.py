"""python test_bridge.py - exercises the bridge against a fake controller on loopback. No real devices are touched."""
import asyncio, json, os, socket, sys, tempfile
from pathlib import Path
from aiohttp import ClientSession, web

O = {"Origin": "http://localhost:5173"}


def free(kind=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET, kind) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def main():
    http, udp, port, songs = free(), free(socket.SOCK_DGRAM), free(), free()
    got = []

    class P(asyncio.DatagramProtocol):
        def datagram_received(self, d, _): got.append(d)

    await asyncio.get_running_loop().create_datagram_endpoint(P, local_addr=("127.0.0.1", udp))
    app = web.Application()
    async def info(_): return web.json_response({"name": "Fake", "leds": {"count": 600}})
    app.router.add_get("/json/info", info)
    r = web.AppRunner(app); await r.setup(); await web.TCPSite(r, "127.0.0.1", http).start()
    cfg = Path(tempfile.mkdtemp()) / "c.json"; cfg.write_text(json.dumps({"speaker_ips": ["192.168.77.5"]}))
    env = {**os.environ, "GARAGE_TEST": "1", "GARAGE_TEST_HTTP": str(http), "GARAGE_TEST_UDP": str(udp), "GARAGE_BRIDGE_PORT": str(port), "GARAGE_SONG_PORT": str(songs), "GARAGE_CONFIG": str(cfg)}
    p = await asyncio.create_subprocess_exec(sys.executable, str(Path(__file__).with_name("bridge.py")), env=env, stdout=asyncio.subprocess.PIPE)
    try:
        await asyncio.wait_for(p.stdout.readline(), 10)
        B = f"http://127.0.0.1:{port}"
        async with ClientSession() as s:
            async def post(path, body, h=O):
                async with s.post(B + path, json=body, headers=h) as x: return x.status, await x.json()
            assert (await post("/app/wled", {}, {"Origin": "https://evil.example"}))[0] == 403
            assert (await post("/app/wled", {}, {}))[0] == 403
            async with s.options(B + "/app/wled", headers=O) as x: assert x.status == 204 and x.headers["Access-Control-Allow-Private-Network"] == "true"
            assert (await post("/app/wled", {"ip": "127.0.0.1", "path": "/json/info"}))[1]["result"]["leds"]["count"] == 600
            assert "error" in (await post("/app/wled", {"ip": "8.8.8.8", "path": "/json/info"}))[1]
            assert "error" in (await post("/app/wled", {"ip": "127.0.0.1", "path": "/json/cfg"}))[1]
            assert "error" in (await post("/app/cast", {"op": "connect", "ip": "192.168.77.9", "port": 8009}))[1]
            assert "no speakers" in (await post("/app/cast", {"op": "play"}))[1]["error"]
            async with s.ws_connect(B + "/stream", headers=O) as ws:
                await ws.send_json({"ip": "127.0.0.1"}); assert (await ws.receive_json())["ready"]
                frame = bytes(i % 251 for i in range(1800)); await ws.send_bytes(frame)
                assert (await ws.receive_json())["frames"] == 1
            await asyncio.sleep(.1)
            assert len(got) == 2 and b"".join(g[10:] for g in got) == frame and [g[0] for g in got] == [0x40, 0x41] and int.from_bytes(got[1][4:8], "big") == 1440
            async with s.post(B + "/app/song", data=b"x" * 5000, headers={**O, "Content-Type": "audio/mpeg"}) as x: name = (await x.json())["result"]
            async with s.get(f"http://127.0.0.1:{songs}/{name}", headers={"Range": "bytes=10-19"}) as x: assert x.status == 206 and len(await x.read()) == 10
            async with s.get(f"http://127.0.0.1:{songs}/{'0' * 32}.mp3") as x: assert x.status == 404
            async with s.post(B + "/app/song", data=b"x", headers={**O, "Content-Type": "text/html"}) as x: assert "error" in await x.json()
        print("bridge: all checks passed")
    finally:
        p.terminate(); await p.wait(); await r.cleanup()

asyncio.run(main())
