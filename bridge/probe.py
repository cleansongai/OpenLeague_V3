"""Diagnostic probe: connect to RLBotServer and log raw messages until disconnect."""
import os
import socket
import time
import rlbot_flatbuffers as fb
from rlbot.interface import SocketRelay

relay = SocketRelay(agent_id="", connection_timeout=10)
relay.connect(wants_match_communications=False, wants_ball_predictions=False,
              close_between_matches=False)
print("TCP connected. Sending ConnectionSettings (empty agent id = match manager)...")
relay.send_msg(fb.ConnectionSettings(
    agent_id="",
    wants_ball_predictions=False,
    wants_comms=False,
    close_between_matches=False,
))
print("Sent. Sending InitComplete to become ready...")
relay.send_msg(fb.InitComplete())
print("Now reading messages...")

relay.socket.settimeout(15)
count = 0
try:
    while count < 20:
        data = relay.read_message()
        count += 1
        try:
            packet = fb.CorePacket.unpack(data)
            kind = type(packet.message).__name__
            detail = ""
            if kind == "MatchConfiguration":
                detail = f" (game_mode={getattr(packet.message, 'game_mode', '?')})"
            elif kind == "ControllableTeamInfo":
                detail = f" (controllables={len(packet.message.controllables)})"
            elif kind == "FieldInfo":
                detail = f" (pads={len(packet.message.boost_pads)})"
            elif kind == "GamePacket":
                detail = f" (players={len(packet.message.players)})"
            print(f"  msg #{count}: {kind}{detail} ({len(data)} bytes)")
        except Exception as e:
            print(f"  msg #{count}: <unparseable, {len(data)} bytes> {e}")
except socket.timeout:
    print(f"No more messages within timeout (received {count} total) - connection still alive?")
except (EOFError, OSError) as e:
    print(f"Disconnected: {e.__class__.__name__} {e} (after {count} messages)")
