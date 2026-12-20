"""Q9: driver career counters (f1-careers.js).

Ports 04_9_q9_career_counter.sql: every Grand Prix start from 1950, minus the
Indianapolis 500 rounds of 1950-1960. Points are as scored: the Grand Prix
points plus that weekend's sprint points. Titles count P1 in the last
standings snapshot of each complete season.
"""

from collections import defaultdict

from .model import INDIANAPOLIS_CIRCUIT_ID, INDIANAPOLIS_LAST_YEAR
from .jsout import race_list, titles_payload, short_code

MIN_YEAR = 1950


def _is_classified(value):
    # Mirrors the demo builder's is_true on the CSV values.
    return str(value).strip().lower() in ("1", "true", "t", "yes")


def sprint_points(model):
    """{(round id, driver id): summed sprint points} from 'SR' sessions."""
    out = defaultdict(float)
    for session_id, session in model.sessions.items():
        if session["type"] != "SR":
            continue
        round_id = session["round_id"]
        for entry_id in model.entries_by_session.get(session_id, ()):
            resolved = model.resolve(entry_id)
            if not resolved:
                continue
            points = model.entries[entry_id]["points"] or 0
            out[(round_id, resolved[0])] += points
    return out


def gp_start_rows(model):
    """One row per confirmed Grand Prix start, in session order."""
    sprints = sprint_points(model)
    rows = []
    for session_id in model.gp_sessions:
        round_id = model.round_of_session(session_id)
        race = model.rounds[round_id]
        year = model.seasons.get(race["season_id"])
        if year is None or year < MIN_YEAR:
            continue
        if str(race["circuit_id"]) == str(INDIANAPOLIS_CIRCUIT_ID) and year <= INDIANAPOLIS_LAST_YEAR:
            continue
        for entry_id in model.entries_by_session.get(session_id, ()):
            resolved = model.resolve(entry_id)
            if not resolved or not model.confirmed_start(entry_id):
                continue
            driver_id, _, _ = resolved
            driver = model.drivers.get(driver_id, {})
            entry = model.entries[entry_id]
            rows.append({
                "sessionID": int(session_id), "date": race["date"], "year": year,
                "round": race["number"], "raceName": race["name"],
                "driverID": int(driver_id), "driverName": driver.get("name", ""),
                "driverCode": driver.get("code"), "nationality": driver.get("nationality"),
                "position": entry["position"], "isClassified": entry["classified"],
                "gpPoints": entry["points"] or 0,
                "sprintPoints": sprints.get((round_id, driver_id), 0),
            })
    return rows


def final_gps(rows):
    """{year: [session ids of the season's last Grand Prix]} from the start rows."""
    best = {}
    for row in rows:
        key = (row["date"], row["sessionID"])
        if row["year"] not in best or key > best[row["year"]]:
            best[row["year"]] = key
    out = defaultdict(list)
    seen = set()
    for row in rows:
        if (row["date"], row["sessionID"]) == best.get(row["year"]):
            if (row["year"], row["sessionID"]) not in seen:
                seen.add((row["year"], row["sessionID"]))
                out[row["year"]].append(row["sessionID"])
    return dict(out)


def driver_titles(model, rows):
    """[(driver id, final-GP session id)] for every complete season."""
    status = model.season_status()
    gps = final_gps(rows)
    # Latest standings snapshot per season, keyed by (timestamp, session id).
    best = {}
    for driver_id, points, position, session_id, round_id in model.driver_standings:
        session = model.sessions.get(session_id)
        if not session:
            continue
        round_id = round_id or session["round_id"]
        year = model.season_of_round(round_id)
        if not year:
            continue
        key = (session["timestamp"], int(session_id))
        if year not in best or key > best[year]:
            best[year] = key
    out = []
    for year, key in best.items():
        if not status.get(year, {}).get("isComplete"):
            continue
        for driver_id, points, position, session_id, round_id in model.driver_standings:
            session = model.sessions.get(session_id)
            if not session or (session["timestamp"], int(session_id)) != key:
                continue
            if position == 1:
                for gp_session in gps.get(year, []):
                    out.append((int(driver_id), int(gp_session)))
    return out


def careers_payload(rows, titles, latest):
    """The f1-careers.js payload, mirroring the demo builder."""
    races, race_index = race_list(rows)
    drivers = {}
    for row in rows:
        driver = drivers.setdefault(row["driverID"], {
            "name": row["driverName"], "code": short_code(row["driverCode"], row["driverName"]),
            "nationality": row["nationality"], "starts": []})
        position = row["position"] or 0
        if position and not _is_classified(row["isClassified"]):
            position = -position
        points = round((row["gpPoints"] or 0) + (row["sprintPoints"] or 0), 2)
        driver["starts"].append((race_index[row["sessionID"]], position, points))
    payload = {"races": races, "drivers": [], "titles": titles_payload(titles, race_index),
               "latest": latest}
    for driver_id in sorted(drivers):
        driver = drivers[driver_id]
        starts = sorted(driver["starts"])
        payload["drivers"].append([
            driver_id, driver["name"], driver["code"], driver["nationality"],
            [race for race, _, _ in starts], [position for _, position, _ in starts],
            [int(points) if points == int(points) else points for _, _, points in starts],
        ])
    return payload