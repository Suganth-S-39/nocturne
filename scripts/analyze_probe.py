"""Summarise a probe recording (made with `probe --log FILE`).

For each media source: which metadata fields it fills, how often its timeline
snapshot is refreshed while playing, how far off the interpolated position
was whenever a fresh snapshot arrived (drift), seeks, stalls, track changes
and the order in which their pieces arrived, and the change events fired.
Track titles are replaced by short hashes, so the output can be shared.

Usage:  python -I scripts/analyze_probe.py logs/probe-2026-11-26.jsonl
"""

from __future__ import annotations

import hashlib
import json
import statistics
import sys
from collections import Counter, defaultdict

SEEK_MS = 1500  # PROMPT.md §4.2: a jump bigger than this is a seek


def track_id(s: dict) -> str:
    if not s["title"]:
        return "(none)"
    return hashlib.sha1(f"{s['title']}|{s['artist']}".encode()).hexdigest()[:5]


def pct(part: int, whole: int) -> str:
    return f"{100 * part / whole:.0f}%" if whole else "-"


def summarise(stats: list[float]) -> str:
    if not stats:
        return "none"
    return (f"n={len(stats)} median={statistics.median(stats):.0f} "
            f"min={min(stats):.0f} max={max(stats):.0f}")


def analyse(path: str) -> None:
    records = [json.loads(line) for line in open(path, encoding="utf-8")]
    t0 = records[0]["t"]
    rel = lambda t: (t - t0) / 1000  # noqa: E731
    samples: dict[str, list[dict]] = defaultdict(list)
    events: Counter = Counter()
    for r in records:
        if r["type"] == "sample":
            samples[r["aumid"]].append(r)
        elif r["type"] == "event":
            events[(r["aumid"], r["event"])] += 1

    print(f"recording: {rel(records[-1]['t']):.0f} s, "
          f"{sum(len(v) for v in samples.values())} samples\n")
    for aumid, ss in samples.items():
        n = len(ss)
        print(f"=== {aumid}  (\"{ss[0]['displayName']}\")")
        print(f"  present      : t+{rel(ss[0]['t']):.0f}s .. t+{rel(ss[-1]['t']):.0f}s, {n} samples")
        print(f"  statuses     : {dict(Counter(s['status'] for s in ss))}")
        print(f"  rate values  : {dict(Counter(str(s['rate']) for s in ss))}")
        print(f"  type values  : {dict(Counter(s['playbackType'] for s in ss))}")
        fields = ["title", "artist", "album", "albumArtist", "subtitle"]
        filled = ", ".join(f"{f} {pct(sum(1 for s in ss if s[f]), n)}" for f in fields)
        print(f"  fields filled: {filled}")
        print(f"  duration > 0 : {pct(sum(1 for s in ss if (s['endMs'] or 0) > 0), n)} of samples")
        print(f"  start/minSeek: {sorted({s['startMs'] for s in ss})} / {sorted({s['minSeekMs'] for s in ss})}")

        # Re-anchors: consecutive samples whose LastUpdatedTime differs.
        gaps, drift, seeks, stalls = [], [], [], []
        max_age_playing = 0
        for prev, cur in zip(ss, ss[1:]):
            if cur["status"] == "Playing" and cur["snapshotAgeMs"] is not None:
                max_age_playing = max(max_age_playing, cur["snapshotAgeMs"])
            if prev["lastUpdatedUnixMs"] == cur["lastUpdatedUnixMs"]:
                continue
            if not (prev["status"] == cur["status"] == "Playing"):
                continue
            if track_id(prev) != track_id(cur) or prev["endMs"] != cur["endMs"] and abs((prev["endMs"] or 0) - (cur["endMs"] or 0)) > 2000:
                continue  # track change, not a re-anchor
            if prev["positionMs"] is None or cur["positionMs"] is None or prev["lastUpdatedUnixMs"] is None:
                continue
            dt = cur["lastUpdatedUnixMs"] - prev["lastUpdatedUnixMs"]
            predicted = prev["positionMs"] + dt * (prev["rate"] if prev["rate"] is not None else 1.0)
            error = cur["positionMs"] - predicted
            gaps.append(dt)
            if abs(error) > SEEK_MS:
                if dt > 400 and cur["positionMs"] - prev["positionMs"] < 0.25 * dt:
                    stalls.append((rel(cur["t"]), dt, error))
                else:
                    seeks.append((rel(cur["t"]), error))
            else:
                drift.append(error)
        # Pausing produces a fresh snapshot, which checks the interpolation
        # across the whole preceding stretch of playback (often 30 s+).
        for prev, cur in zip(ss, ss[1:]):
            if (prev["status"], cur["status"]) != ("Playing", "Paused"):
                continue
            if track_id(prev) != track_id(cur) or None in (
                    prev["positionMs"], cur["positionMs"], prev["lastUpdatedUnixMs"], cur["lastUpdatedUnixMs"]):
                continue
            dt = cur["lastUpdatedUnixMs"] - prev["lastUpdatedUnixMs"]
            predicted = prev["positionMs"] + dt * (prev["rate"] if prev["rate"] is not None else 1.0)
            print(f"  drift at pause after {dt / 1000:.1f}s without an update: "
                  f"{cur['positionMs'] - predicted:+.0f} ms")
        print(f"  snapshot gaps while playing (ms): {summarise(gaps)}")
        print(f"  max snapshot age while playing   : {max_age_playing} ms")
        print(f"  drift at re-anchor (ms)          : {summarise(drift)}")
        if drift:
            print(f"     |drift| <= 50 ms: {pct(sum(1 for e in drift if abs(e) <= 50), len(drift))}, "
                  f"<= 150 ms: {pct(sum(1 for e in drift if abs(e) <= 150), len(drift))}")
        for t, err in seeks:
            print(f"  seek at t+{t:.1f}s: jump {err / 1000:+.1f}s")
        for t, dt, err in stalls:
            print(f"  STALL at t+{t:.1f}s: 'Playing' but position frozen for {dt} ms "
                  f"(interpolation was {-err / 1000:.1f}s ahead)")

        # Track changes and the order their pieces arrived in.
        for prev, cur in zip(ss, ss[1:]):
            if track_id(prev) != track_id(cur):
                print(f"  track change at t+{rel(cur['t']):.2f}s: {track_id(prev)} -> {track_id(cur)}  "
                      f"(artist {'empty' if not cur['artist'] else 'set'}, album {'empty' if not cur['album'] else 'set'}, "
                      f"pos {cur['positionMs']}, end {cur['endMs']})")
            elif (prev["endMs"] or 0) > 0 and (cur["endMs"] or 0) > 0 and abs(prev["endMs"] - cur["endMs"]) > 2000:
                print(f"  timeline switched to a new track at t+{rel(cur['t']):.2f}s while metadata still "
                      f"showed the old one (end {prev['endMs']} -> {cur['endMs']})")
            elif prev["endMs"] != cur["endMs"]:
                print(f"  duration refined at t+{rel(cur['t']):.2f}s: {prev['endMs']} -> {cur['endMs']}")
            if prev["album"] != cur["album"] and track_id(prev) == track_id(cur):
                print(f"  album {'arrived' if cur['album'] else 'cleared'} late at t+{rel(cur['t']):.2f}s")
            if prev["artist"] != cur["artist"] and prev["title"] == cur["title"] and cur["title"]:
                print(f"  artist {'arrived' if cur['artist'] else 'cleared'} late at t+{rel(cur['t']):.2f}s")

        counts = {k: v for (a, k), v in events.items() if a == aumid}
        print(f"  events       : {counts}\n")

    manager = {k: v for (a, k), v in events.items() if a == ""}
    print(f"manager events: {manager}")
    flips = 0
    for aumid, ss in samples.items():
        flips += sum(1 for p, c in zip(ss, ss[1:]) if p["isCurrent"] != c["isCurrent"])
    print(f"'current session' flips seen across sources: {flips}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    analyse(sys.argv[1])
