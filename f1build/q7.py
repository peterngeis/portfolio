"""Q7: lap-by-lap race chart data (f1-index.js and f1-races-YYYY.js).

Ports 04_7_q7_race_charts.sql: Grand Prix sessions from 1996, one car per
entrant whether it started or not, positions from Jolpica lap rows, pit stops
from Jolpica. Jolpica has no track-status data, so neutral stays empty.
"""

from collections import defaultdict

from .jsout import short_code

HAS_PITS = 1
HAS_NEUTRAL = 2
HAS_TYRES = 4
FIRST_SEASON = 1996


def build(model):
    """Return (index rows, {season: race payload})."""
    # ChartRace: GP sessions that have at least one lap with a position.
    chart_sessions = {}
    for session_id in model.gp_sessions:
        year = model.season_of_session(session_id)
        if year is None or year < FIRST_SEASON:
            continue
        total_laps = 0
        for entry_id in model.entries_by_session.get(session_id, ()):
            laps = model.entry_laps.get(entry_id)
            if laps:
                total_laps = max(total_laps, max(laps))
        if total_laps:
            chart_sessions[session_id] = {"year": year, "total_laps": total_laps}

    races = {}
    for session_id, info in chart_sessions.items():
        race = model.rounds[model.round_of_session(session_id)]
        circuit = model.circuits.get(race["circuit_id"], {})
        races[session_id] = {
            "id": int(session_id), "season": info["year"], "round": race["number"],
            "name": race["name"], "circuit": circuit.get("name"), "country": circuit.get("country"),
            "date": race["date"], "laps": info["total_laps"], "has": 0,
        }

    # Entrants: every resolved entry in a charted session.
    cars_by_race = defaultdict(list)
    car_index = {}
    for session_id in chart_sessions:
        for entry_id in model.entries_by_session.get(session_id, ()):
            resolved = model.resolve(entry_id)
            if not resolved:
                continue
            driver_id, team_id, car_number = resolved
            driver = model.drivers.get(driver_id, {})
            entry = model.entries[entry_id]
            cars_by_race[session_id].append({
                "entry": entry_id,
                "code": short_code(driver.get("code"), driver.get("name", "")),
                "name": driver.get("name", ""),
                "team": model.teams.get(team_id, {}).get("name"),
                "number": car_number, "grid": entry["grid"], "finish": entry["position"],
                "status": entry["detail"], "statusCode": entry["status_code"],
                "lapsCompleted": entry["laps_completed"],
            })
    for session_id, cars in cars_by_race.items():
        cars.sort(key=lambda car: (car["finish"] is None, car["finish"] or 0,
                                   -(car["lapsCompleted"] or 0)))
        seen = defaultdict(int)
        for car in cars:
            seen[car["code"]] += 1
        for car in cars:
            if seen[car["code"]] > 1:
                car["code"] = (car["name"][:1] + car["code"][:2]).upper()
        for index, car in enumerate(cars):
            car_index[car["entry"]] = (session_id, index)

    positions, pits = defaultdict(dict), defaultdict(list)
    for session_id in chart_sessions:
        for entry_id in model.entries_by_session.get(session_id, ()):
            laps = model.entry_laps.get(entry_id)
            if laps and entry_id in car_index:
                positions[entry_id] = laps
    for entry_id, lap_number, _ in model.pitstops:
        if entry_id in car_index:
            session_id, index = car_index[entry_id]
            pits[session_id].append([index, lap_number])

    season_payloads = defaultdict(dict)
    for session_id, race in races.items():
        cars = cars_by_race.get(session_id, [])
        lap_rows = []
        for car in cars:
            by_lap = positions.get(car["entry"], {})
            last = max(by_lap) if by_lap else 0
            lap_rows.append([by_lap.get(lap) for lap in range(1, last + 1)])
        if pits.get(session_id):
            race["has"] |= HAS_PITS
        season_payloads[race["season"]][session_id] = {
            "cars": [[car["code"], car["name"], car["team"], car["number"], car["grid"],
                      car["finish"], car["status"], car["statusCode"]] for car in cars],
            "positions": lap_rows,
            "pits": sorted(pits.get(session_id, [])),
            "neutral": [],
        }
    index_rows = sorted(races.values(), key=lambda race: (race["season"], race["round"] or 0))
    return index_rows, dict(season_payloads)