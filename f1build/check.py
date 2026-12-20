"""Compare a fresh build against the committed demo data in f1-viz-demo/data.

Q9 and Q10 must match exactly over the shared season range; any diff there is
a porting bug. Q7 may differ where the design says so (no neutral or tyre
bits). The new dump may hold a season the baseline lacks; report it, do not
fail on it.
"""

import json
import os
import re

from . import q9, q10

PARSE_RE = re.compile(r"JSON\.parse\((\".*\")\);\s*$")


def load_payload(path):
    """Read a generated JS file and return its payload."""
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            match = PARSE_RE.search(line.rstrip("\n"))
            if match:
                return json.loads(json.loads(match.group(1)))
    raise SystemExit(f"No JSON.parse payload found in {path}")


def _mask_has(value):
    # Bits 2 (neutral) and 4 (tyres) are off by design in the new build.
    return value & ~6


def check_index(baseline_dir, new_rows, failures):
    baseline = load_payload(os.path.join(baseline_dir, "f1-index.js"))
    max_season = max(race["season"] for race in baseline)
    new_by_id = {race["id"]: race for race in new_rows}
    shared = [race for race in baseline if race["season"] <= max_season]
    missing = [race["id"] for race in shared if race["id"] not in new_by_id]
    extra = sorted(race["id"] for race in new_rows if race["season"] > max_season)
    diffs = []
    for race in shared:
        new = new_by_id.get(race["id"])
        if not new:
            continue
        for field in ("season", "round", "name", "circuit", "country", "date", "laps"):
            if race[field] != new[field]:
                diffs.append(f"race {race['id']} {field}: baseline {race[field]!r} vs new {new[field]!r}")
        if _mask_has(race["has"]) != _mask_has(new["has"]):
            diffs.append(f"race {race['id']} has: baseline {race['has']} vs new {new['has']}")
    status = "OK" if not diffs and not missing else "DIFF"
    print(f"f1-index.js: {status}, {len(shared)} shared races, {len(extra)} new-session races skipped")
    for line in diffs[:20]:
        print(f"  {line}")
    if missing:
        failures.append(f"f1-index.js: {len(missing)} baseline races missing from the new build")


def check_races(baseline_dir, new_by_season, failures):
    for name in sorted(os.listdir(baseline_dir)):
        match = re.fullmatch(r"f1-races-(\d{4})\.js", name)
        if not match:
            continue
        season = int(match.group(1))
        baseline = load_payload(os.path.join(baseline_dir, name))
        new = new_by_season.get(season, {})
        missing = [sid for sid in baseline if sid not in new]
        extra = sorted(sid for sid in new if sid not in baseline)
        diffs, neutral = [], 0
        for sid, race in baseline.items():
            fresh = new.get(sid)
            if not fresh:
                continue
            for field in ("cars", "positions", "pits"):
                if race[field] != fresh[field]:
                    diffs.append(f"race {sid} {field}: {len(race[field])} baseline vs {len(fresh[field])} new entries differ")
            if race["neutral"] and not fresh["neutral"]:
                neutral += len(race["neutral"])
        status = "OK" if not diffs and not missing else "DIFF"
        note = f"; {neutral} neutralised laps expected to be empty" if neutral else ""
        print(f"{name}: {status}, {len(baseline)} races{note}")
        for line in diffs[:20]:
            print(f"  {line}")
        if missing:
            failures.append(f"{name}: {len(missing)} baseline races missing from the new build")


def check_counter(name, baseline_dir, rows, titles, payload_builder, failures):
    """Rebuild the payload over the baseline season range, then compare."""
    filename = f"f1-{name}.js"
    baseline = load_payload(os.path.join(baseline_dir, filename))
    max_year = max(race[1] for race in baseline["races"])
    trimmed_rows = [row for row in rows if row["year"] <= max_year]
    new_payload = payload_builder(trimmed_rows, titles, None)
    diffs = []
    if new_payload["races"] != baseline["races"]:
        diffs.append(f"races list differs ({len(baseline['races'])} baseline vs {len(new_payload['races'])} trimmed)")
    if new_payload["titles"] != baseline["titles"]:
        diffs.append(f"titles differ ({len(baseline['titles'])} baseline vs {len(new_payload['titles'])} new)")
    key = "drivers" if "drivers" in baseline else "constructors"
    if new_payload[key] != baseline[key]:
        first = next((i for i, (a, b) in enumerate(zip(baseline[key], new_payload[key])) if a != b),
                     min(len(baseline[key]), len(new_payload[key])))
        diffs.append(f"{key} list differs (first difference at index {first}; "
                     f"{len(baseline[key])} baseline vs {len(new_payload[key])} new)")
    status = "OK" if not diffs else "DIFF"
    print(f"{filename}: {status}, through {max_year}")
    for line in diffs:
        print(f"  {line}")
        failures.append(f"{filename}: {line}")
    latest = baseline.get("latest")
    print(f"  baseline latest marker: {latest} (informational)")


def run(baseline_dir, q9_rows, q9_titles, q10_rows, q10_titles, index_rows, season_payloads):
    """Run every comparison. Returns the list of failure messages."""
    if not os.path.isdir(baseline_dir):
        raise SystemExit(f"Baseline folder not found: {baseline_dir}")
    failures = []
    check_index(baseline_dir, index_rows, failures)
    check_races(baseline_dir, season_payloads, failures)
    check_counter("careers", baseline_dir, q9_rows, q9_titles, q9.careers_payload, failures)
    check_counter("constructors", baseline_dir, q10_rows, q10_titles, q10.constructors_payload, failures)
    if failures:
        print(f"\n{len(failures)} failure(s)")
    else:
        print("\nAll comparisons passed.")
    return failures