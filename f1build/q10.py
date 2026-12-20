"""Q10: constructor career counters (f1-constructors.js).

Ports 04_10_q10_constructor_counter.sql. Constructor names come from the team
name cut at the first hyphen, with fixed exceptions. Points as awarded are the
change in the constructor's season total across the weekend's last snapshot;
rescored points apply the 25-18-15-12-10-8-6-4-2-1 scale to classified cars.
"""

from collections import defaultdict

from .model import INDIANAPOLIS_CIRCUIT_ID, INDIANAPOLIS_LAST_YEAR
from .jsout import race_list, titles_payload

MIN_YEAR = 1950
KEPT_HYPHEN_NAMES = {"Talbot-Lago", "Tec-Mec", "Arzani-Volpini", "Behra-Porsche"}
RESCORED = {1: 25, 2: 18, 3: 15, 4: 12, 5: 10, 6: 8, 7: 6, 8: 4, 9: 2, 10: 1}


def constructor_names(model):
    """(team id -> (constructor id, name), {constructor id: (name, nationality)})."""
    groups = {}
    for team_id, team in model.teams.items():
        name = team["name"]
        if name == "Lotus":
            name = "Lotus (2010-11)"
        elif name == "Team Lotus":
            name = "Lotus"
        elif name not in KEPT_HYPHEN_NAMES and "-" in name:
            name = name.split("-", 1)[0]
        groups.setdefault(name, []).append(team_id)
    team_to_constructor = {}
    for name, team_ids in groups.items():
        constructor_id = min(int(team_id) for team_id in team_ids)
        for team_id in team_ids:
            team_to_constructor[team_id] = (constructor_id, name)
    nationalities = defaultdict(list)
    for team_id, (constructor_id, name) in team_to_constructor.items():
        nationality = model.teams[team_id]["nationality"]
        if nationality:
            nationalities[constructor_id].append(nationality)
    info = {}
    for team_id, (constructor_id, name) in team_to_constructor.items():
        if constructor_id not in info:
            info[constructor_id] = name
    info = {cid: (name, min(nationalities[cid]) if nationalities[cid] else None)
            for cid, name in info.items()}
    return team_to_constructor, info


def gp_start_rows(model):
    """Confirmed Grand Prix starts with constructor ids, as in Q9."""
    team_to_constructor, _ = constructor_names(model)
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
            team_id = resolved[1]
            if team_id not in team_to_constructor:
                continue
            rows.append((session_id, round_id, year, team_to_constructor[team_id][0], entry_id))
    return rows


def awarded_points(model, team_to_constructor):
    """{(constructor id, round id): points awarded that weekend}."""
    # Last snapshot per (team, weekend), by (timestamp, session id).
    best = {}
    for team_id, points, position, session_id, round_id in model.team_standings:
        session = model.sessions.get(session_id)
        if not session:
            continue
        round_id = round_id or session["round_id"]
        key = (session["timestamp"], int(session_id))
        slot = (team_id, round_id)
        if slot not in best or key > best[slot][0]:
            best[slot] = (key, points or 0)
    # Season totals per (constructor, weekend).
    totals = defaultdict(float)
    for (team_id, round_id), (_, points) in best.items():
        constructor = team_to_constructor.get(team_id)
        if constructor:
            totals[(constructor[0], round_id)] += points
    # Change across weekends, in date order, within each season.
    out = {}
    by_constructor = defaultdict(list)
    for (constructor_id, round_id), points in totals.items():
        race = model.rounds[round_id]
        year = model.seasons.get(race["season_id"])
        by_constructor[(constructor_id, year)].append((race["date"] or "", round_id, points))
    for key, items in by_constructor.items():
        previous = 0
        for date, round_id, points in sorted(items):
            out[(key[0], round_id)] = points - previous
            previous = points
    return out


def constructor_rows(model):
    """One row per (session, constructor) with a confirmed start."""
    team_to_constructor, info = constructor_names(model)
    starts = gp_start_rows(model)
    awarded = awarded_points(model, team_to_constructor)
    entered = defaultdict(int)
    finishes = {}          # (session, constructor) -> {position: classified}
    for session_id, round_id, year, constructor_id, entry_id in starts:
        entered[(session_id, constructor_id)] += 1
        position = model.entries[entry_id]["position"]
        if position is not None:
            finishes.setdefault((session_id, constructor_id), {})[position] = \
                model.entries[entry_id]["classified"]
    rows = []
    for (session_id, constructor_id), cars in sorted(entered.items()):
        round_id = model.round_of_session(session_id)
        race = model.rounds[round_id]
        positions = finishes.get((session_id, constructor_id), {})
        wins = 1 if 1 in positions else 0
        podiums = sum(1 for p in positions if p <= 3)
        rescored = sum(RESCORED[p] for p in positions
                       if p <= 10 and positions[p] is True)
        name, nationality = info[constructor_id]
        rows.append({
            "sessionID": int(session_id), "date": race["date"],
            "year": model.seasons[race["season_id"]],
            "round": race["number"], "raceName": race["name"],
            "constructorID": int(constructor_id), "constructorName": name,
            "nationality": nationality, "cars": cars, "wins": wins, "podiums": podiums,
            "awardedPoints": awarded.get((constructor_id, round_id), 0),
            "rescoredPoints": rescored,
        })
    return rows


def constructor_titles(model, team_to_constructor):
    """[(constructor id, final-GP session id)] for every complete season."""
    from .q9 import final_gps
    status = model.season_status()
    # Reuse the Q9 final-GP map from constructor starts.
    rows = [{"year": model.seasons[model.rounds[rid]["season_id"]],
             "date": model.rounds[rid]["date"], "sessionID": int(sid)}
            for sid, rid, _, _, _ in gp_start_rows(model)]
    gps = final_gps(rows)
    best = {}
    for team_id, points, position, session_id, round_id in model.team_standings:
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
        for team_id, points, position, session_id, round_id in model.team_standings:
            session = model.sessions.get(session_id)
            if not session or (session["timestamp"], int(session_id)) != key:
                continue
            if position == 1:
                constructor = team_to_constructor.get(team_id)
                if constructor:
                    for gp_session in gps.get(year, []):
                        out.append((int(constructor[0]), int(gp_session)))
    return out


def constructors_payload(rows, titles, latest):
    """The f1-constructors.js payload, mirroring the demo builder."""
    races, race_index = race_list(rows)
    teams = {}
    for row in rows:
        team = teams.setdefault(row["constructorID"], {
            "name": row["constructorName"], "nationality": row["nationality"], "races": []})
        team["races"].append((race_index[row["sessionID"]], row["cars"], row["wins"], row["podiums"],
                              row["awardedPoints"] or 0, row["rescoredPoints"] or 0))

    def number(value):
        value = float(value)
        return int(value) if value == int(value) else round(value, 2)

    payload = {"races": races, "constructors": [],
               "titles": titles_payload(titles, race_index), "latest": latest}
    for team_id in sorted(teams):
        team = teams[team_id]
        entries = sorted(team["races"])
        payload["constructors"].append(
            [team_id, team["name"], team["nationality"]]
            + [[number(entry[k]) for entry in entries] for k in range(6)])
    return payload