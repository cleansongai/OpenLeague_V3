"""
OpenLeague Bridge
=================
Connects to RLBotServer.exe (RLBot v5, TCP port 23234), reads the live game
packets and re-broadcasts them as simple JSON to the browser viewer.

Also serves the viewer HTML on a local web server.

Nothing in this file needs to be edited to use it - see Start Viewer.bat
"""

import asyncio
import functools
import gzip
import http.server
import json
import os
import socketserver
import sys
import threading
import time
import webbrowser
from datetime import datetime
from pathlib import Path

import rlbot_flatbuffers as fb
import websockets
from rlbot.interface import SocketRelay

ROOT = Path(__file__).resolve().parent.parent
VIEWER_DIR = ROOT / "viewer"

HTTP_PORT = 8123   # serves the viewer page  -> http://localhost:8123
WS_PORT = 8124     # live game data stream (websocket)

RLBOT_AGENT_ID = "openleague_viewer"
# RLBotServer rejects clients with a non-empty agent id AND
# close_between_matches=False. We want to stay connected across matches,
# so we must connect as a "match manager" (empty agent id) instead.
# We then send InitComplete to mark ourselves ready to receive game packets.
SPECTATOR_AGENT_ID = ""


# --------------------------------------------------------------------------
# helpers: flatbuffers -> plain python
# --------------------------------------------------------------------------

def vec3(v) -> list:
    """Vector3Partial may contain None components -> default 0. Rounded to
    1/1000 uu (0.02 mm) - plenty of precision, much smaller recorded files."""
    if v is None:
        return [0.0, 0.0, 0.0]
    return [
        round(float(getattr(v, "x", 0.0) or 0.0), 3),
        round(float(getattr(v, "y", 0.0) or 0.0), 3),
        round(float(getattr(v, "z", 0.0) or 0.0), 3),
    ]


def rotator(r) -> list:
    if r is None:
        return [0.0, 0.0, 0.0]
    return [
        round(float(getattr(r, "yaw", 0.0) or 0.0), 5),
        round(float(getattr(r, "pitch", 0.0) or 0.0), 5),
        round(float(getattr(r, "roll", 0.0) or 0.0), 5),
    ]


def enum_name(value, default="Unknown"):
    """flatbuffers enums may arrive as int or enum-like object."""
    if value is None:
        return default
    return PHASE_NAMES.get(int(value), str(int(value)))


def _build_phase_names():
    names = {}
    for name, val in vars(fb.MatchPhase).items():
        if name.startswith("_"):
            continue
        try:
            names[int(getattr(val, "value", val))] = name
        except (TypeError, ValueError):
            pass
    return names


PHASE_NAMES = _build_phase_names()


def safe_float(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


# --------------------------------------------------------------------------
# shared state between the RLBot thread and the websocket broadcaster
# --------------------------------------------------------------------------

class SharedState:
    def __init__(self):
        self.lock = threading.Lock()
        self.state: dict | None = None      # latest game packet as json-able dict
        self.field: dict | None = None      # field info (sent once per field)
        self.rlbot_connected = False

    def set_state(self, state):
        with self.lock:
            self.state = state

    def set_field(self, field):
        with self.lock:
            self.field = field

    def set_connected(self, flag):
        with self.lock:
            self.rlbot_connected = flag

    def snapshot(self):
        with self.lock:
            return self.field, self.state, self.rlbot_connected


SHARED = SharedState()

# Every game frame is queued here so the broadcaster can forward ALL of them
# (RL runs at 120 fps; dropping frames would lose physics data).
STATE_QUEUE: asyncio.Queue = asyncio.Queue(maxsize=1200)

# The asyncio event loop used by the websocket server (set by ws_thread).
WS_LOOP: asyncio.AbstractEventLoop | None = None


# --------------------------------------------------------------------------
# packet -> json conversion
# --------------------------------------------------------------------------

def input_to_dict(cs) -> dict | None:
    """ControllerState -> compact dict (t=throttle, s=steer, j=jump, b=boost...)."""
    if cs is None:
        return None
    return {
        "t": round(float(getattr(cs, "throttle", 0.0) or 0.0), 3),
        "s": round(float(getattr(cs, "steer", 0.0) or 0.0), 3),
        "p": round(float(getattr(cs, "pitch", 0.0) or 0.0), 3),
        "y": round(float(getattr(cs, "yaw", 0.0) or 0.0), 3),
        "r": round(float(getattr(cs, "roll", 0.0) or 0.0), 3),
        "j": round(float(getattr(cs, "jump", 0.0) or 0.0), 3),
        "b": round(float(getattr(cs, "boost", 0.0) or 0.0), 3),
        "h": round(float(getattr(cs, "handbrake", 0.0) or 0.0), 3),
    }


def packet_to_dict(packet: fb.GamePacket) -> dict:
    ball = packet.balls[0] if packet.balls else None
    ball_dict = None
    if ball is not None:
        radius = 92.75
        shape = getattr(ball, "shape", None)
        if shape is not None:
            diameter = getattr(shape, "diameter", None)
            if diameter:
                radius = float(diameter) / 2.0
        ball_dict = {
            "p": vec3(ball.physics.location),
            "v": vec3(ball.physics.velocity),
            "av": vec3(ball.physics.angular_velocity),
            "r": radius,
        }

    cars = []
    for player in packet.players:
        touch = getattr(player, "latest_touch", None)
        score = getattr(player, "score_info", None)
        demolished = safe_float(getattr(player, "demolished_timeout", 0.0)) > 0.0
        cars.append({
            "name": getattr(player, "name", "") or "Player",
            "team": int(getattr(player, "team", 0)),
            "player_id": getattr(player, "player_id", 0),
            "p": vec3(player.physics.location),
            "v": vec3(player.physics.velocity),
            "av": vec3(player.physics.angular_velocity),
            "rot": rotator(player.physics.rotation),
            "boost": safe_float(getattr(player, "boost", 0.0)),
            "supersonic": bool(getattr(player, "is_supersonic", False)),
            "demolished": demolished,
            "has_jump": bool(getattr(player, "has_jumped", False)),
            "has_flip": bool(getattr(player, "has_dodged", False)),
            "goals": int(getattr(score, "goals", 0) or 0),
            "score": int(getattr(score, "score", 0) or 0),
            "touch_time": safe_float(getattr(touch, "game_seconds", None)) if touch else None,
            "input": input_to_dict(getattr(player, "last_input", None)),
        })

    match_info = packet.match_info
    teams = []
    for team in packet.teams:
        teams.append({
            "team": int(getattr(team, "team_index", 0)),
            "score": int(getattr(team, "score", 0) or 0),
        })

    pads = []
    for i, pad in enumerate(packet.boost_pads):
        pads.append({"i": i, "a": bool(pad.is_active), "t": safe_float(pad.timer)})

    return {
        "type": "state",
        "frame": int(getattr(match_info, "frame_num", 0) or 0),
        "time": safe_float(getattr(match_info, "seconds_elapsed", 0.0)),
        "time_left": safe_float(getattr(match_info, "game_time_remaining", None), -1.0),
        "overtime": bool(getattr(match_info, "is_overtime", False)),
        "unlimited_time": bool(getattr(match_info, "is_unlimited_time", False)),
        "phase": enum_name(getattr(match_info, "match_phase", None), "Inactive"),
        "gravity_z": safe_float(getattr(match_info, "world_gravity_z", 650.0), 650.0),
        "ball": ball_dict,
        "cars": cars,
        "teams": teams,
        "pads": pads,
        "server_time": time.time(),
    }


def field_to_dict(field_info: fb.FieldInfo) -> dict:
    pads = []
    for i, pad in enumerate(field_info.boost_pads):
        loc = vec3(pad.location)
        pads.append({
            "i": i,
            "x": loc[0], "y": loc[1], "z": loc[2],
            "big": bool(getattr(pad, "is_full_boost", False)),
        })
    goals = []
    for goal in field_info.goals:
        loc = vec3(goal.location)
        direction = vec3(goal.direction)
        goals.append({
            "team": int(getattr(goal, "team_num", 0)),
            "x": loc[0], "y": loc[1], "z": loc[2],
            "dx": direction[0], "dy": direction[1], "dz": direction[2],
            "w": safe_float(getattr(goal, "width", 1786.0), 1786.0),
            "h": safe_float(getattr(goal, "height", 642.775), 642.775),
        })
    return {"type": "field", "pads": pads, "goals": goals}


# --------------------------------------------------------------------------
# tick recorder: captures the full 120 Hz physics stream to disk (NDJSON)
# --------------------------------------------------------------------------

# phases worth recording (menu/pause/end screens add nothing)
ACTIVE_PHASES = {"Countdown", "Kickoff", "Active", "GoalScored", "Replay"}
CAPTURE_DIR = ROOT / "captures"
# hard limit: trim the oldest lines dynamically so the active capture never
# exceeds this size on disk (uncompressed). After trimming we keep the newest
# COMPACT_KEEP_BYTES so we compact rarely.
MAX_CAPTURE_BYTES = 500_000_000
COMPACT_KEEP_BYTES = 250_000_000


class Recorder:
    """Records active gameplay ticks; starts a new file per play session."""

    def __init__(self):
        self.file = None
        self.path: Path | None = None
        self.lines = 0
        self.bytes = 0
        self.last_active = 0.0
        self.last_pads = None

    def _open(self, now):
        CAPTURE_DIR.mkdir(exist_ok=True)
        self.path = CAPTURE_DIR / f"cap_{datetime.now():%Y%m%d_%H%M%S}.ndjson"
        self.file = open(self.path, "w", encoding="utf-8", buffering=1 << 20)
        self.lines = 0
        self.bytes = 0
        self.last_pads = None
        print(f"[recorder] Capturing gameplay -> {self.path.name}")

    def _close(self):
        if self.file is None:
            return
        size_mb = self.path.stat().st_size / 1e6
        self.file.close()
        print(f"[recorder] Capture finished: {self.path.name} "
              f"({self.lines} ticks, {size_mb:.1f} MB)")
        finished_path = self.path
        self.file = None
        self.path = None
        self.lines = 0
        self.bytes = 0
        self.last_pads = None
        # auto-compress the finished capture in the background (JSON gzip ~10x)
        threading.Thread(target=Recorder._gzip_capture, args=(finished_path,),
                         daemon=True).start()

    @staticmethod
    def _gzip_capture(src: Path):
        try:
            dst = Path(str(src) + ".gz")
            with open(src, "rb") as f_in, gzip.open(dst, "wb", compresslevel=6) as f_out:
                while True:
                    chunk = f_in.read(1 << 20)
                    if not chunk:
                        break
                    f_out.write(chunk)
            os.remove(src)
            print(f"[recorder] Compressed: {dst.name} "
                  f"({dst.stat().st_size / 1e6:.1f} MB on disk)")
        except Exception as e:  # noqa: BLE001
            print(f"[recorder] Compression failed for {src}: {e}")

    def _compact(self):
        """Trim the oldest lines so the file stays under the hard limit."""
        src = self.path
        self.file.flush()
        self.file.close()
        size = src.stat().st_size
        skip = size - COMPACT_KEEP_BYTES
        tmp = Path(str(src) + ".tmp")
        with open(src, "rb") as f_in, open(tmp, "wb") as f_out:
            f_in.seek(max(0, skip))
            if skip > 0:
                f_in.readline()  # discard the partial line at the cut point
            while True:
                chunk = f_in.read(1 << 20)
                if not chunk:
                    break
                f_out.write(chunk)
        new_size = tmp.stat().st_size
        os.replace(tmp, src)
        self.file = open(self.path, "a", encoding="utf-8", buffering=1 << 20)
        self.bytes = new_size
        self.last_pads = None  # next tick re-writes the full pad state
        print(f"[recorder] Compact: kept newest {new_size / 1e6:.0f} MB "
              f"(trimmed {(size - new_size) / 1e6:.0f} MB of oldest ticks)")

    def record(self, state: dict):
        phase = state.get("phase")
        now = time.time()

        if phase in ACTIVE_PHASES:
            if self.file is None or now - self.last_active > 10:
                self._close()
                self._open(now)

            # boost pads only change occasionally - store them as deltas
            pads = state.get("pads")
            sig = tuple((p["a"], round(p["t"], 1)) for p in pads) if pads else None
            if sig != self.last_pads:
                self.last_pads = sig  # keep full pad list in this tick
            else:
                state.pop("pads", None)

            data = json.dumps(state, separators=(",", ":")) + "\n"
            self.file.write(data)
            self.bytes += len(data.encode("utf-8"))
            self.lines += 1
            self.last_active = now

            if self.lines % 1200 == 0:
                self.file.flush()

            if self.bytes > MAX_CAPTURE_BYTES:
                self._compact()
        else:
            # menu/pause/end: end the capture after a short grace period
            if self.file is not None and now - self.last_active > 2:
                self._close()


RECORDER = Recorder()


# --------------------------------------------------------------------------
# RLBot connection thread
# --------------------------------------------------------------------------

def on_game_packet(packet: fb.GamePacket):
    try:
        state = packet_to_dict(packet)
        SHARED.set_state(state)
        RECORDER.record(state)
        if WS_LOOP is not None:
            # hand every frame to the websocket broadcaster (thread-safe);
            # if the queue is full we drop the oldest to avoid backpressure
            def _put():
                if STATE_QUEUE.qsize() >= STATE_QUEUE.maxsize:
                    try:
                        STATE_QUEUE.get_nowait()
                    except asyncio.QueueEmpty:
                        pass
                STATE_QUEUE.put_nowait(state)
            WS_LOOP.call_soon_threadsafe(_put)
    except Exception as e:  # noqa: BLE001
        print(f"[bridge] Error converting packet: {e}")


def rlbot_thread():
    """Keeps trying to connect to RLBotServer and reads packets forever."""
    while True:
        relay = None
        try:
            relay = SocketRelay(
                agent_id=SPECTATOR_AGENT_ID,
                connection_timeout=10,
            )
            relay.connect(
                wants_match_communications=False,
                wants_ball_predictions=False,
                close_between_matches=False,  # stay connected across matches
            )
            SHARED.set_connected(True)
            print("[bridge] Connected to RLBotServer! Waiting for a match...")

            relay.packet_handlers.append(on_game_packet)
            relay.field_info_handlers.append(on_field_info)

            # As a match manager (empty agent id) we must send InitComplete
            # to become "ready" and start receiving live game packets.
            relay.send_msg(fb.InitComplete())

            relay.run()  # blocks while connected

        except Exception as e:  # noqa: BLE001
            SHARED.set_connected(False)
            print(f"[bridge] RLBotServer not available ({e.__class__.__name__}). "
                  f"Retrying in 3 seconds... (start Rocket League + RLBot GUI)")
            time.sleep(3)
        finally:
            SHARED.set_connected(False)
            if relay is not None and relay.socket is not None:
                try:
                    relay.socket.close()
                except OSError:
                    pass
            time.sleep(2)  # never reconnect in a tight loop


# --------------------------------------------------------------------------
# RLBot connection thread
# --------------------------------------------------------------------------


def on_field_info(field_info: fb.FieldInfo):
    try:
        SHARED.set_field(field_to_dict(field_info))
        print(f"[bridge] Field info received "
              f"({len(SHARED.field['pads'])} boost pads, {len(SHARED.field['goals'])} goals)")
    except Exception as e:  # noqa: BLE001
        print(f"[bridge] Error converting field info: {e}")


# --------------------------------------------------------------------------
# websocket broadcaster
# --------------------------------------------------------------------------

CLIENTS: set = set()
PENDING_FIELD: set = set()   # clients that still need the field info
FIELD_DIRTY = True           # field info needs re-sending to everyone


async def broadcast(message, clients=None):
    if clients is None:
        clients = list(CLIENTS)
    if not clients:
        return
    data = json.dumps(message)
    results = await asyncio.gather(
        *(client.send(data) for client in clients),
        return_exceptions=True,
    )
    for client, result in zip(clients, results):
        if isinstance(result, Exception):
            CLIENTS.discard(client)
            PENDING_FIELD.discard(client)


async def ws_handler(websocket):
    CLIENTS.add(websocket)
    PENDING_FIELD.add(websocket)
    print(f"[bridge] Viewer connected from {websocket.remote_address} "
          f"({len(CLIENTS)} client(s))")
    try:
        # keep connection alive; commands from the viewer arrive here later
        async for _ in websocket:
            pass
    except Exception:  # noqa: BLE001
        pass
    finally:
        CLIENTS.discard(websocket)
        PENDING_FIELD.discard(websocket)
        print(f"[bridge] Viewer disconnected ({len(CLIENTS)} client(s))")


async def broadcaster():
    """Forwards EVERY queued game frame to all viewers, plus field info."""
    global FIELD_DIRTY
    last_frame = -1
    last_status = None
    while True:
        field, state, connected = SHARED.snapshot()

        # field info: to clients that joined before it arrived, and to all
        # clients when it (re)arrives
        if field is not None:
            if FIELD_DIRTY:
                FIELD_DIRTY = False
                PENDING_FIELD.update(CLIENTS)
                field["_sent"] = True
            if PENDING_FIELD:
                targets = [c for c in list(PENDING_FIELD) if c in CLIENTS]
                await broadcast(field, targets)
                PENDING_FIELD.difference_update(targets)

        # drain every queued game frame (uncompressed 120 Hz stream)
        sent_frame = False
        while True:
            try:
                st = STATE_QUEUE.get_nowait()
            except asyncio.QueueEmpty:
                break
            await broadcast(st)
            sent_frame = True
            last_frame = st.get("frame", last_frame)

        if not sent_frame:
            if state is not None and state.get("frame") != last_frame:
                last_frame = state["frame"]
                await broadcast(state)  # fallback path when queue isn't wired
            elif state is None:
                status = {"type": "status", "rlbot": connected}
                if status != last_status:  # only send when it changes
                    last_status = status
                    await broadcast(status)
            await asyncio.sleep(1 / 240)  # idle - wait for the next frame


def ws_thread():
    async def main():
        global WS_LOOP
        WS_LOOP = asyncio.get_running_loop()
        async with websockets.serve(ws_handler, "127.0.0.1", WS_PORT):
            await asyncio.gather(broadcaster())

    asyncio.run(main())


# --------------------------------------------------------------------------
# static file server for the viewer
# --------------------------------------------------------------------------

class ViewerHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format, *args):  # noqa: A002
        pass  # keep the console clean


def http_thread():
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("127.0.0.1", HTTP_PORT), ViewerHandler) as server:
        print(f"[bridge] Viewer available at http://localhost:{HTTP_PORT}")
        server.serve_forever()


# --------------------------------------------------------------------------

def main():
    # single-instance lock: double-clicking Start Viewer.bat twice must not
    # spawn duplicate recorders/streams
    lock = ROOT / "bridge" / "bridge.lock"
    if lock.exists():
        try:
            os.kill(int(lock.read_text().strip() or 0), 0)
            print("[bridge] Already running (bridge.lock). Close the other window first.")
            sys.exit(0)
        except (ProcessLookupError, ValueError, PermissionError):
            lock.unlink()  # stale lock
    lock.write_text(str(os.getpid()))

    print("=" * 60)
    print("  OpenLeague Bridge  -  Rocket League  ->  Browser Viewer")
    print("=" * 60)
    print(f"  Viewer page : http://localhost:{HTTP_PORT}/viewer/")
    print(f"  Data stream : ws://localhost:{WS_PORT}")
    print("  Leave this window open while playing!")
    print("=" * 60)

    threading.Thread(target=http_thread, daemon=True).start()
    threading.Thread(target=ws_thread, daemon=True).start()
    threading.Thread(target=rlbot_thread, daemon=True).start()

    # give the servers a moment, then open the browser automatically
    time.sleep(1.5)
    webbrowser.open(f"http://localhost:{HTTP_PORT}/viewer/")

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n[bridge] Shutting down. Bye!")
        lock.unlink(missing_ok=True)
        sys.exit(0)


if __name__ == "__main__":
    main()
