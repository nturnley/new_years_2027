#!/usr/bin/env python3
"""Local helper for the garage light show.

A web page cannot send UDP, call plain-http devices, or talk to Google Cast speakers, so this program does it for the page:

  the page --(127.0.0.1:8766)--> bridge --DDP/UDP--> WLED controller
                                        --Cast-----> speaker group, which fetches the song from port 8791

Security: the control port listens on 127.0.0.1 and only answers pages from the allowed origins. The song port is open to
the network but only serves files the page just handed over, under random names, and only to the speakers in the config.
"""
import asyncio, contextlib, ipaddress, json, os, re, secrets, shutil, socket, struct, sys, tempfile, time, uuid
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, WSMsgType, web

PORT = int(os.environ.get("GARAGE_BRIDGE_PORT", 8766))
SONG_PORT = int(os.environ.get("GARAGE_SONG_PORT", 8791))
CONFIG = Path(os.environ.get("GARAGE_CONFIG", Path.home() / ".garage-party.json"))
ORIGINS = {"https://nturnley.github.io", *(f"http://{h}:{p}" for h in ("localhost", "127.0.0.1") for p in (5173, 4173))}
ORIGINS |= {o for o in os.environ.get("GARAGE_ORIGINS", "").split(",") if o}
# Tests only: lets 127.0.0.1 stand in for the controller, on these ports.
TEST = os.environ.get("GARAGE_TEST") == "1"
WLED_HTTP = int(os.environ.get("GARAGE_TEST_HTTP", 80)) if TEST else 80
DDP_PORT = int(os.environ.get("GARAGE_TEST_UDP", 4048)) if TEST else 4048
MAX_LEDS, MAX_SONG = 4000, 80_000_000


def lan_ip(ip) -> str:
    try:
        a = ipaddress.IPv4Address(ip)
    except ValueError:
        raise ValueError("that is not an IP address")
    if a.is_loopback and TEST:
        return str(a)
    if not any(a in ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("only addresses on your own network are allowed")
    return str(a)


def load_config() -> dict:
    try:
        c = json.loads(CONFIG.read_text())
    except FileNotFoundError:
        c = {}
    return {"speaker_ips": [lan_ip(i) for i in c.get("speaker_ips", [])], "speaker_names": c.get("speaker_names", [])}


def ddp_packets(frame: bytes, seq: int):
    """Split RGB data into DDP packets; the last one tells the controller to show the frame."""
    for off in range(0, len(frame), 1440):
        part = frame[off:off + 1440]
        yield struct.pack(">BBBBIH", 0x41 if off + 1440 >= len(frame) else 0x40, seq, 0, 1, off, len(part)) + part


# ---------------------------------------------------------------------------------------------- speakers
def find_groups(ips, seconds=4.0):
    """Ask each speaker directly (unicast mDNS, which crosses subnets) which Cast groups it leads."""
    q = struct.pack(">6H", 1, 0, 1, 0, 0, 0) + b"".join(bytes([len(p)]) + p for p in (b"_googlecast", b"_tcp", b"local")) + b"\0" + struct.pack(">2H", 12, 0x8001)

    def name(d, o):
        out, end = [], None
        for _ in range(128):
            n = d[o]
            if n == 0:
                return ".".join(out), (end or o + 1)
            if n & 0xC0:
                end = end or o + 2
                o = struct.unpack(">H", d[o:o + 2])[0] & 0x3FFF
            else:
                out.append(d[o + 1:o + 1 + n].decode(errors="replace"))
                o += n + 1
        raise ValueError("name loop")

    seen, end, nxt = {}, time.time() + seconds, 0.0
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(0.3)
        while time.time() < end:
            if time.time() > nxt:
                for ip in ips:
                    with contextlib.suppress(OSError):
                        s.sendto(q, (ip, 5353))
                nxt = time.time() + 1.5
            try:
                d, (src, _) = s.recvfrom(9000)
            except OSError:
                continue
            if src not in ips:
                continue
            with contextlib.suppress(ValueError, IndexError, struct.error):
                _, _, qd, an, ns, ar = struct.unpack(">6H", d[:12])
                o = 12
                for _ in range(qd):
                    o = name(d, o)[1] + 4
                for _ in range(an + ns + ar):
                    n, o = name(d, o)
                    t, _, _, size = struct.unpack(">HHIH", d[o:o + 10])
                    o += 10
                    r = seen.setdefault((src, n), {})
                    if t == 33:
                        r["port"] = struct.unpack(">H", d[o + 4:o + 6])[0]
                    if t == 16:
                        p = o
                        while p < o + size:
                            kv = d[p + 1:p + 1 + d[p]].decode(errors="replace")
                            p += d[p] + 1
                            if kv[:3] in ("fn=", "md="):
                                r[kv[:2]] = kv[3:]
                    o += size
    return [{"ip": src, "port": r["port"], "name": r.get("fn", "group")} for (src, _), r in sorted(seen.items()) if r.get("port") and (r["port"] != 8009 or "Group" in r.get("md", ""))]


class Speakers:
    """One Cast group. All calls block, so they run in a worker thread, one at a time."""

    def __init__(self):
        self.cc = None
        self.target = None
        self.members = []
        self.asked = 0.0

    def connect(self, ip, port, expect):
        import pychromecast
        from pychromecast.controllers.multizone import MultizoneController

        if self.cc and self.target == (ip, port) and self.cc.socket_client.is_connected:
            return
        self.close()
        cc = pychromecast.get_chromecast_from_host((ip, port, uuid.uuid4(), None, "group"), tries=2, timeout=6)
        try:
            cc.wait(timeout=10)
            members = []
            if port != 8009:
                mz = MultizoneController(cc.uuid)
                cc.register_handler(mz)
                mz.update_members()
                time.sleep(2)
                members = sorted(str(v) for v in mz._members.values())
                # Never play on a speaker elsewhere in the house because a group was edited.
                extra = set(members) - set(expect)
                if expect and (extra or not members):
                    raise RuntimeError(f"not using this group: unexpected members {sorted(extra) or 'unknown'}")
        except Exception:
            cc.disconnect(timeout=2)
            raise
        self.cc, self.target, self.members = cc, (ip, port), members

    def need(self):
        if not self.cc:
            raise RuntimeError("no speakers connected")
        return self.cc

    def op(self, b, url):
        cc = self.need()
        mc, op = cc.media_controller, b.get("op")
        if op == "load":
            mc.play_media(url, b["type"], title=str(b.get("title", "Garage party"))[:100], current_time=float(b.get("at", 0)))
        elif op == "play":
            mc.play()
        elif op == "pause":
            mc.pause()
        elif op == "stop":
            mc.stop()
        elif op == "seek":
            mc.seek(max(0.0, float(b["at"])))
        elif op == "volume":
            cc.set_volume(min(1.0, max(0.0, float(b["volume"]))), timeout=6)
        else:
            raise ValueError("unknown speaker command")

    def status(self):
        if not self.cc:
            return {"connected": False}
        s = self.cc.media_controller.status
        if time.time() - self.asked > 4 and s.player_state in ("PLAYING", "BUFFERING"):
            self.asked = time.time()
            self.cc.media_controller.update_status()  # keeps the position from drifting
        vol = self.cc.status.volume_level if self.cc.status else None
        return {"connected": bool(self.cc.socket_client.is_connected), "members": self.members, "state": s.player_state, "pos": s.adjusted_current_time or 0,
                "idle": s.idle_reason, "url": (s.content_id or "").rsplit("/", 1)[-1], "volume": vol}

    def close(self):
        if self.cc:
            self.cc.disconnect(timeout=2)
        self.cc = self.target = None
        self.members = []


# ---------------------------------------------------------------------------------------------- web
@web.middleware
async def guard(req, handler):
    origin = req.headers.get("Origin", "")
    if origin not in ORIGINS:
        return web.json_response({"error": "origin not allowed"}, status=403)
    cors = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type",
            "Access-Control-Allow-Private-Network": "true", "Vary": "Origin"}
    if req.method == "OPTIONS":
        return web.Response(status=204, headers=cors)
    try:
        res = await handler(req)
    except web.HTTPException:
        raise
    except Exception as e:
        res = web.json_response({"error": str(e) or type(e).__name__})
    if not res.prepared:
        res.headers.update(cors)
    return res


class Bridge:
    def __init__(self):
        self.config = load_config()
        self.dir = Path(tempfile.mkdtemp(prefix="garage-songs-"))
        self.speakers = Speakers()
        self.lock = asyncio.Lock()

    async def blocking(self, fn, *a):
        async with self.lock:
            return await asyncio.to_thread(fn, *a)

    async def status(self, _):
        return web.json_response({"bridge": 1, "speakers": len(self.config["speaker_ips"])})

    async def wled(self, req):
        b = await req.json()
        ip, path, method = lan_ip(b.get("ip")), b.get("path"), b.get("method", "GET")
        if (method, path) not in {("GET", "/json/info"), ("GET", "/json/state"), ("POST", "/json/state")}:
            raise ValueError("not allowed")
        try:
            async with ClientSession(timeout=ClientTimeout(total=5)) as s, s.request(method, f"http://{ip}:{WLED_HTTP}{path}", json=b.get("body") if method == "POST" else None) as r:
                if r.status != 200:
                    raise RuntimeError(f"controller answered HTTP {r.status}")
                return web.json_response({"result": await r.json(content_type=None)})
        except (OSError, asyncio.TimeoutError):
            raise RuntimeError(f"nothing answered at {ip}")

    async def stream(self, req):
        ws = web.WebSocketResponse(max_msg_size=MAX_LEDS * 3 + 100, heartbeat=20)
        await ws.prepare(req)
        ip, seq, frames, told = None, 0, 0, 0.0
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setblocking(False)
            async for m in ws:
                if m.type == WSMsgType.TEXT:
                    try:
                        ip = lan_ip(json.loads(m.data).get("ip"))
                        await ws.send_json({"ready": True})
                    except ValueError as e:
                        await ws.send_json({"error": str(e)})
                elif m.type == WSMsgType.BINARY and ip and m.data and len(m.data) % 3 == 0:
                    seq = seq % 15 + 1
                    try:
                        for p in ddp_packets(m.data, seq):
                            s.sendto(p, (ip, DDP_PORT))
                        frames += 1
                    except OSError:
                        pass  # a dropped frame is replaced by the next one
                    if time.monotonic() - told > 1:
                        told = time.monotonic()
                        await ws.send_json({"frames": frames})
        return ws

    async def song(self, req):
        ext = {"audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/flac": "flac", "audio/x-flac": "flac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg"}.get(req.content_type)
        if not ext:
            raise ValueError(f"the speakers cannot play {req.content_type}")
        for old in sorted(self.dir.iterdir(), key=lambda p: p.stat().st_mtime)[:-5]:
            old.unlink()
        name, size = f"{secrets.token_hex(16)}.{ext}", 0
        with open(self.dir / name, "wb") as f:
            async for chunk in req.content.iter_chunked(1 << 16):
                size += len(chunk)
                if size > MAX_SONG:
                    break
                f.write(chunk)
        if size > MAX_SONG:
            (self.dir / name).unlink()
            raise ValueError("that song is larger than 80 MB")
        return web.json_response({"result": name})

    async def find(self, _):
        if not self.config["speaker_ips"]:
            raise RuntimeError(f"no speakers listed in {CONFIG}")
        return web.json_response({"result": await asyncio.to_thread(find_groups, self.config["speaker_ips"])})

    async def cast(self, req):
        b = await req.json()
        if b.get("op") == "connect":
            ip = lan_ip(b.get("ip"))
            if ip not in self.config["speaker_ips"]:
                raise ValueError("that speaker is not in the config")
            await self.blocking(self.speakers.connect, ip, int(b["port"]), self.config["speaker_names"])
        elif b.get("op") == "disconnect":
            await self.blocking(self.speakers.close)
        else:
            url = None
            if b.get("op") == "load":
                if not re.fullmatch(r"[0-9a-f]{32}\.[a-z0-9]{3,4}", str(b.get("song"))) or not (self.dir / b["song"]).exists():
                    raise ValueError("unknown song")
                url = f"http://{self.own_ip()}:{SONG_PORT}/{b['song']}"
            await self.blocking(self.speakers.op, b, url)
        return web.json_response({"result": await self.blocking(self.speakers.status)})

    async def cast_status(self, _):
        return web.json_response({"result": await self.blocking(self.speakers.status)})

    def own_ip(self):
        """This computer's address as the speakers see it."""
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect((self.speakers.target[0] if self.speakers.target else self.config["speaker_ips"][0], 9))
            return s.getsockname()[0]

    async def serve_song(self, req):
        if req.remote not in self.config["speaker_ips"] and not (TEST and req.remote == "127.0.0.1"):
            raise web.HTTPForbidden()
        f = self.dir / req.match_info["name"]
        if not f.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(f, headers={"Access-Control-Allow-Origin": "*"})


async def main():
    b = Bridge()
    control = web.Application(middlewares=[guard], client_max_size=MAX_SONG)
    control.router.add_get("/app/status", b.status)
    control.router.add_post("/app/wled", b.wled)
    control.router.add_get("/stream", b.stream)
    control.router.add_post("/app/song", b.song)
    control.router.add_post("/app/speakers/find", b.find)
    control.router.add_post("/app/cast", b.cast)
    control.router.add_get("/app/cast", b.cast_status)
    control.router.add_route("OPTIONS", "/{any:.*}", b.status)  # answered by guard
    songs = web.Application()
    songs.router.add_get(r"/{name:[0-9a-f]{32}\.[a-z0-9]{3,4}}", b.serve_song)
    runners = [web.AppRunner(control, access_log=None), web.AppRunner(songs, access_log=None)]
    try:
        for r, host, port in ((runners[0], "127.0.0.1", PORT), (runners[1], "127.0.0.1" if TEST else "0.0.0.0", SONG_PORT)):
            await r.setup()
            await web.TCPSite(r, host, port).start()
        print(f"Garage bridge ready on http://127.0.0.1:{PORT} ({len(b.config['speaker_ips'])} speakers listed). Leave this running; Ctrl+C stops it.", flush=True)
        await asyncio.Event().wait()
    finally:
        await b.blocking(b.speakers.close)
        for r in runners:
            await r.cleanup()
        shutil.rmtree(b.dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
    except OSError as e:
        sys.exit(f"Could not start: {e}. Is the bridge already running?")
