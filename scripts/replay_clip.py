"""Replay a recorded clip (camera + speech) through the REAL pipeline and print a timeline.

Enrols a profile from still photos, then streams the clip's frames and audio over the
in-process /ws/session exactly like the extension would, and reports what the HUD would show.

    cd backend
    .venv/Scripts/python ../scripts/replay_clip.py --video ../data/test/clip.mp4 \
        --photos ../data/test/a.jpg ../data/test/b.jpg --name Test --relationship Friend \
        --fact "Max is the family dog|max,dog" --fact "Went to Munich|munich"

Everything stays in RAM / temp files; nothing is written into the repo.
"""
from __future__ import annotations

import argparse
import base64
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from faster_whisper import decode_audio  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import create_app  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--photos", nargs="+", required=True, help="1-3 enrolment photos")
    ap.add_argument("--name", default="Test Person")
    ap.add_argument("--relationship", default="Friend")
    ap.add_argument("--is-self", action="store_true")
    ap.add_argument("--fact", action="append", default=[], help='"display text|kw1,kw2"')
    ap.add_argument("--fps", type=float, default=2.5, help="frames sent per second")
    ap.add_argument("--speed", type=float, default=1.0, help="1.0 = real time")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory(prefix="cme-replay-") as tmp, \
            TestClient(create_app(":memory:", photos_dir=Path(tmp) / "photos")) as client:
        files = [("photos", (Path(p).name, Path(p).read_bytes(), "image/jpeg")) for p in args.photos]
        r = client.post("/api/profiles", files=files, data={
            "name": args.name, "relationship": args.relationship,
            "is_self": str(args.is_self).lower(), "conversation_starters": "[]"})
        if r.status_code != 201:
            print("Enrolment failed:", r.status_code, r.json())
            return 1
        pid = r.json()["id"]
        print(f"Enrolled {args.name!r} from {len(files)} photo(s), embeddings={r.json()['embedding_count']}")
        for f in args.fact:
            text, _, kws = f.partition("|")
            client.post(f"/api/profiles/{pid}/facts", json={
                "display_text": text, "trigger_keywords": [k for k in kws.split(",") if k]})

        # ---- decode the clip -------------------------------------------------------------
        cap = cv2.VideoCapture(args.video)
        vfps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        duration = cap.get(cv2.CAP_PROP_FRAME_COUNT) / vfps
        audio = (decode_audio(args.video, sampling_rate=16000) * 32767).astype("<i2")
        print(f"Clip: {duration:.1f}s video @ {vfps:.0f}fps, {len(audio) / 16000:.1f}s audio\n")

        events = []          # (wall_s, message)
        stop = threading.Event()

        with client.websocket_connect("/ws/session") as ws:
            t0 = time.perf_counter()

            def reader():
                while not stop.is_set():
                    try:
                        events.append((time.perf_counter() - t0, ws.receive_json()))
                    except Exception:
                        return

            th = threading.Thread(target=reader, daemon=True)
            th.start()

            step = 0.25                                  # one audio chunk = 250 ms
            next_frame_at = 0.0
            for i in range(int(duration / step) + 1):
                media_t = i * step
                due = t0 + media_t / args.speed
                time.sleep(max(0.0, due - time.perf_counter()))
                chunk = audio[int(media_t * 16000): int((media_t + step) * 16000)]
                if len(chunk):
                    ws.send_json({"type": "audio_chunk", "timestamp_ms": int(media_t * 1000),
                                  "sample_rate": 16000, "data_b64": base64.b64encode(chunk.tobytes()).decode()})
                if media_t >= next_frame_at:
                    next_frame_at += 1.0 / args.fps
                    cap.set(cv2.CAP_PROP_POS_MSEC, media_t * 1000)
                    ok, img = cap.read()
                    if ok:
                        h, w = img.shape[:2]
                        if w > 960:
                            img = cv2.resize(img, (960, int(h * 960 / w)))
                        _, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 70])
                        ws.send_json({"type": "video_frame", "timestamp_ms": int(media_t * 1000),
                                      "data_b64": base64.b64encode(jpg.tobytes()).decode()})
            time.sleep(3.0)                              # let the last frames/ASR finish
            ws.send_json({"type": "end_session"})
            time.sleep(0.5)
            stop.set()

        # ---- timeline --------------------------------------------------------------------
        print("t(s)   event")
        active, cards, faces = set(), {}, []
        vis_lat, asr_lat, self_filtered = [], [], False
        for t, m in events:
            if m.get("type") != "context_update":
                if m.get("type") == "error":
                    print(f"{t:5.1f}  ERROR {m}")
                continue
            tel = m["telemetry"]
            faces.append(tel["faces_detected"])
            self_filtered |= tel["self_filtered"]
            if tel["vision_latency_ms"] is not None:
                vis_lat.append(tel["vision_latency_ms"])
            if tel["asr_latency_ms"] is not None:
                asr_lat.append(tel["asr_latency_ms"])
            now_active = {p["name"] for p in m["active_people"]}
            for n in sorted(now_active - active):
                print(f"{t:5.1f}  + ACTIVE   {n}")
            for n in sorted(active - now_active):
                print(f"{t:5.1f}  - LEFT     {n}")
            active = now_active
            now_cards = {(p["name"], f["display_text"]): f["triggered_by"]
                         for p in m["active_people"] for f in p["highlighted_facts"]}
            for k in sorted(set(now_cards) - set(cards)):
                print(f"{t:5.1f}  * CARD     {k[1]!r} (heard {now_cards[k]!r})")
            for k in sorted(set(cards) - set(now_cards)):
                print(f"{t:5.1f}  . card gone {k[1]!r}")
            for k in set(now_cards) & set(cards):
                if now_cards[k] != cards[k]:
                    print(f"{t:5.1f}  ~ CARD     {k[1]!r} refreshed (heard {now_cards[k]!r})")
            cards = now_cards

        updates = sum(1 for _, m in events if m.get("type") == "context_update")
        print(f"\nupdates={updates}  frames with a face={sum(1 for f in faces if f)}/{len(faces)}"
              f"  self_filtered_seen={self_filtered}")
        if vis_lat:
            print(f"vision latency ms: median={int(np.median(vis_lat))} max={max(vis_lat)}")
        if asr_lat:
            print(f"asr latency ms:    median={int(np.median(asr_lat))} max={max(asr_lat)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
