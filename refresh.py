#!/usr/bin/env python3
"""Build the portfolio's F1 data files from the Jolpica dump.

One command, standard library only, no database and no intermediate CSVs.

  python refresh.py                          download (cached) and build
  python refresh.py --dump-dir ../F1_Project/jolpica_f1_dump
  python refresh.py --zip path/to/dump.zip
  python refresh.py --check --baseline ../f1-viz-demo/data
  python refresh.py --refresh                download again, ignoring the cache

Outputs land in f1-data/ next to this script: f1-index.js, one f1-races-YYYY.js
per season, f1-careers.js, and f1-constructors.js. Unchanged files are left
untouched.
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from f1build import check, dump, jsout, model as model_mod, q7, q9, q10  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))


def print_totals(careers, constructors):
    """Spot-check the published totals for well-known drivers and teams."""
    print("Driver spot checks (wins, podiums, titles):")
    titles_by = {key: len(indexes) for key, indexes in careers["titles"].items()}
    for row in careers["drivers"]:
        driver_id, name, _, _, _, positions, _ = row
        if name in ("Lewis Hamilton", "Michael Schumacher", "Sebastian Vettel", "Alain Prost", "Ayrton Senna"):
            wins = sum(1 for p in positions if abs(p) == 1)
            podiums = sum(1 for p in positions if abs(p) <= 3)
            print(f"  {name}: {wins} wins, {podiums} podiums, {titles_by.get(str(driver_id), 0)} titles")
    print("Constructor title counts:")
    by_name = {row[0]: row[1] for row in constructors["constructors"]}
    counts = sorted(((key, len(indexes)) for key, indexes in constructors["titles"].items()),
                    key=lambda item: -item[1])
    for key, count in counts:
        print(f"  {by_name.get(int(key), key)}: {count}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--dump-dir", help="folder holding formula_one_*.csv files")
    source.add_argument("--zip", help="path to the dump zip file")
    parser.add_argument("--out", default=os.path.join(HERE, "f1-data"), help="output folder")
    parser.add_argument("--cache-dir", default=dump.CACHE_DIR, help="cache folder for downloads")
    parser.add_argument("--refresh", action="store_true", help="download again, ignoring the cache")
    parser.add_argument("--check", action="store_true", help="compare against a baseline instead of writing")
    parser.add_argument("--baseline", help="baseline data folder for --check")
    parser.add_argument("--totals", action="store_true", help="print published-total spot checks")
    args = parser.parse_args(argv)

    if args.check and not args.baseline:
        parser.error("--check needs --baseline")

    source_obj = dump.open_source(dump_dir=args.dump_dir, zip_path=args.zip,
                                  cache_dir=args.cache_dir, refresh=args.refresh)
    print(f"Loading the dump from {source_obj.directory or source_obj.zip_path} ...")
    model = model_mod.Model(source_obj)
    source_obj.close()
    print(f"{len(model.sessions)} sessions, {len(model.entries)} entries, "
          f"{sum(len(v) for v in model.entry_laps.values())} positioned laps loaded")

    index_rows, season_payloads = q7.build(model)
    q9_rows = q9.gp_start_rows(model)
    q9_titles = q9.driver_titles(model, q9_rows)
    q10_rows = q10.constructor_rows(model)
    q10_titles = q10.constructor_titles(model, q10.constructor_names(model)[0])
    latest = jsout.latest_payload(model)

    careers = q9.careers_payload(q9_rows, q9_titles, latest)
    constructors = q10.constructors_payload(q10_rows, q10_titles, latest)

    if args.check:
        failures = check.run(args.baseline, q9_rows, q9_titles, q10_rows, q10_titles,
                             index_rows, season_payloads)
        return 1 if failures else 0

    os.makedirs(args.out, exist_ok=True)
    changed = unchanged = 0
    sizes = {}

    def record(name, path, variable_path, payload):
        nonlocal changed, unchanged
        if jsout.write_js(path, variable_path, payload):
            changed += 1
        else:
            unchanged += 1
        sizes[name] = os.path.getsize(path)

    record("f1-index.js", os.path.join(args.out, "f1-index.js"),
           "window.F1_DATA.index", index_rows)
    for season in sorted(season_payloads):
        record(f"f1-races-{season}.js", os.path.join(args.out, f"f1-races-{season}.js"),
               f"(window.F1_DATA.races = window.F1_DATA.races || {{}})[{season}]",
               season_payloads[season])
    record("f1-careers.js", os.path.join(args.out, "f1-careers.js"),
           "window.F1_DATA.careers", careers)
    record("f1-constructors.js", os.path.join(args.out, "f1-constructors.js"),
           "window.F1_DATA.constructors", constructors)

    seasons = sorted(season_payloads)
    print(f"{len(index_rows)} races, {len(seasons)} seasons ({seasons[0]}-{seasons[-1]}), "
          f"latest {latest['season']} complete={latest['complete']}")
    print(f"{len(careers['drivers'])} drivers, {len(constructors['constructors'])} constructors")
    print(f"{len(sizes)} files, {sum(sizes.values()) / 1e6:.1f} MB; "
          f"{changed} changed, {unchanged} unchanged")
    if args.totals:
        print_totals(careers, constructors)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())