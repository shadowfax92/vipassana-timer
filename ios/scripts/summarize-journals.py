#!/usr/bin/env python3
"""Print one row per Daily Vipassana journal, including interrupted writes."""

import argparse
import json
import sys
from pathlib import Path


def duration(seconds, lower_bound=False):
    if seconds is None:
        return "=?"
    return f"{'>=' if lower_bound else '='}{seconds:.3f}s"


def summarize(path):
    first = last = {}
    gaps = 0
    gap_start = None
    gap_time = 0.0
    # Decode one line at a time. A kill can split even a UTF-8 character,
    # but the complete lines preceding it still describe the sitting.
    with path.open("rb") as journal:
        for raw in journal:
            try:
                row = json.loads(raw)
            except (json.JSONDecodeError, UnicodeDecodeError):
                break
            if not isinstance(row, dict) or "event" not in row:
                break
            first = first or row
            last = row
            if row["event"] == "gapBegan":
                gaps += 1
                gap_start = row.get("gapStartSeconds", row["elapsedSeconds"])
            elif row["event"] == "gapEnded":
                gap_time += row["gapSeconds"]
                gap_start = None

    end = last.get("event")
    if end not in ("completed", "stopped", "failed"):
        end = "cut off"
    actual = last.get("actualSeconds", last.get("elapsedSeconds"))
    # A stop during a pause can end the sitting without resuming playback.
    # With no terminal event the last timestamp gives only a lower bound.
    if gap_start is not None:
        gap_time += actual - gap_start
    return (
        f"{first.get('time', path.name)}  planned{duration(first.get('plannedSeconds'))}"
        f"  actual{duration(actual, end == 'cut off')}  gaps={gaps}"
        f"  gapTime{duration(gap_time, gap_start is not None and end == 'cut off')}  {end}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "paths", nargs="+", type=Path, help="Journal folders or .jsonl files"
    )
    errors = 0
    for path in parser.parse_args().paths:
        files = (
            sorted(p for p in path.glob("*.jsonl") if p.is_file())
            if path.is_dir()
            else [path]
        )
        for file in files:
            try:
                print(summarize(file))
            except (OSError, KeyError, TypeError, ValueError) as error:
                print(f"{file}: {error}", file=sys.stderr)
                errors = 1
    return errors


if __name__ == "__main__":
    sys.exit(main())
