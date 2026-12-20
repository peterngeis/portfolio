"""Load the Jolpica tables into an in-memory model that mirrors the f1db schema.

F1 only. IDs stay the raw Jolpica IDs, as in the pipeline (only feeder rows are
offset there). Session types: 'R' is the Grand Prix, 'SR' the Sprint.
Status codes: 0 finished, 1 lapped, 10 accident, 11 mechanical, 20 DSQ,
30 DNS, 40 DNQ.
"""

INDIANAPOLIS_CIRCUIT_ID = 3
INDIANAPOLIS_LAST_YEAR = 1960


def _int(value):
    value = (value or "").strip()
    return int(float(value)) if value else None


def _float(value):
    value = (value or "").strip()
    return float(value) if value else None


def _bool(value):
    value = (value or "").strip()
    return True if value == "t" else (False if value == "f" else None)


class Model:
    def __init__(self, source):
        self.seasons = {}           # id -> year
        self.rounds = {}            # id -> dict(season_id, circuit_id, name, date, number, cancelled)
        self.sessions = {}          # id -> dict(round_id, type, timestamp)
        self.entries = {}           # id -> dict(session_id, round_entry_id, grid, position, points,
        #                          status_code, detail, laps_completed, classified)
        self.round_entries = {}     # id -> dict(round_id, team_driver_id, car_number)
        self.team_drivers = {}      # id -> dict(driver_id, team_id, season_id)
        self.drivers = {}           # id -> dict(name, code, nationality)
        self.teams = {}             # id -> dict(name, nationality)
        self.circuits = {}          # id -> dict(name, country)
        self.entry_laps = {}        # entry id -> {lap number: position} (both present)
        self.lap_numbers = {}       # lap id -> lap number
        self.pitstops = []          # (entry id, lap number, stop number)
        self.driver_standings = []  # (driver_id, points, position, session_id, round_id)
        self.team_standings = []    # (team_id, points, position, session_id, round_id)
        self._load(source)
        self._derive()

    def _load(self, source):
        for row in source.rows("season"):
            year = _int(row["year"])
            if year:
                self.seasons[row["id"]] = year
        for row in source.rows("round"):
            self.rounds[row["id"]] = {
                "season_id": row["season_id"], "circuit_id": row["circuit_id"], "name": row["name"],
                "date": (row["date"] or "")[:10], "number": _int(row["number"]),
                "cancelled": row["is_cancelled"] == "t",
            }
        for row in source.rows("session"):
            self.sessions[row["id"]] = {
                "round_id": row["round_id"], "type": row["type"], "timestamp": row["timestamp"] or "",
            }
        for row in source.rows("sessionentry"):
            self.entries[row["id"]] = {
                "session_id": row["session_id"], "round_entry_id": row["round_entry_id"],
                "grid": _int(row["grid"]), "position": _int(row["position"]),
                "points": _float(row["points"]), "status_code": _int(row["status"]),
                "detail": row["detail"] or None, "laps_completed": _int(row["laps_completed"]),
                "classified": _bool(row["is_classified"]),
            }
        for row in source.rows("roundentry"):
            self.round_entries[row["id"]] = {
                "round_id": row["round_id"], "team_driver_id": row["team_driver_id"],
                "car_number": _int(row["car_number"]),
            }
        for row in source.rows("teamdriver"):
            self.team_drivers[row["id"]] = {
                "driver_id": row["driver_id"], "team_id": row["team_id"], "season_id": row["season_id"],
            }
        for row in source.rows("driver"):
            name = " ".join(p for p in (row["forename"], row["surname"]) if p).strip()
            self.drivers[row["id"]] = {"name": name, "code": row["abbreviation"] or None,
                                       "nationality": row["nationality"] or None}
        for row in source.rows("team"):
            self.teams[row["id"]] = {"name": row["name"], "nationality": row["nationality"] or None}
        for row in source.rows("circuit"):
            self.circuits[row["id"]] = {"name": row["name"], "country": row["country"]}
        for row in source.rows("lap"):
            lap_id, number, position = row["id"], _int(row["number"]), _int(row["position"])
            if number is not None:
                self.lap_numbers[lap_id] = number
            if number is not None and position is not None:
                self.entry_laps.setdefault(row["session_entry_id"], {})[number] = position
        for row in source.rows("pitstop"):
            number = self.lap_numbers.get(row["lap_id"])
            if number is not None:
                self.pitstops.append((row["session_entry_id"], number, _int(row["number"])))
        for row in source.rows("driverchampionship"):
            self.driver_standings.append((row["driver_id"], _float(row["points"]), _int(row["position"]),
                                          row["session_id"], row["round_id"]))
        for row in source.rows("teamchampionship"):
            self.team_standings.append((row["team_id"], _float(row["points"]), _int(row["position"]),
                                        row["session_id"], row["round_id"]))

    def _derive(self):
        self.entries_by_session = {}
        for entry_id, entry in self.entries.items():
            self.entries_by_session.setdefault(entry["session_id"], []).append(entry_id)
        self.sessions_by_round = {}
        for session_id, session in self.sessions.items():
            self.sessions_by_round.setdefault(session["round_id"], []).append(session_id)
        # Grand Prix ('R') sessions sorted by session id, with their season year.
        self.gp_sessions = sorted(
            (sid for sid, s in self.sessions.items() if s["type"] == "R"),
            key=lambda sid: self.rounds[self.sessions[sid]["round_id"]]["date"] or "")

    # ---- join helpers -------------------------------------------------------

    def round_of_session(self, session_id):
        return self.sessions.get(session_id, {}).get("round_id")

    def season_of_round(self, round_id):
        return self.seasons.get(self.rounds.get(round_id, {}).get("season_id"))

    def season_of_session(self, session_id):
        return self.season_of_round(self.round_of_session(session_id))

    def resolve(self, entry_id):
        """(driver_id, team_id, car_number), or None when a link is missing.

        The pipeline folds RoundEntry into SessionEntry with an inner join and
        matches the TeamDriver season to the session season, so a missing link
        drops the entry.
        """
        entry = self.entries.get(entry_id)
        if not entry:
            return None
        round_entry = self.round_entries.get(entry["round_entry_id"])
        if not round_entry:
            return None
        team_driver = self.team_drivers.get(round_entry["team_driver_id"])
        if not team_driver:
            return None
        race = self.rounds.get(round_entry["round_id"])
        if not race or race["season_id"] != team_driver["season_id"]:
            return None
        return team_driver["driver_id"], team_driver["team_id"], round_entry["car_number"]

    def confirmed_start(self, entry_id):
        """ConfirmedStart: not DNS/DNQ, and a lap completed or a grid slot."""
        entry = self.entries[entry_id]
        if (entry["status_code"] or 0) in (30, 40):
            return False
        return (entry["laps_completed"] or 0) > 0 or entry["grid"] is not None

    def season_status(self):
        """Per season year: rounds, rounds run, and whether it is complete."""
        status = {}
        rounds_by_season = {}
        for round_id, race in self.rounds.items():
            if race["cancelled"]:
                continue
            year = self.seasons.get(race["season_id"])
            if year:
                rounds_by_season.setdefault(year, []).append(round_id)
        for year, round_ids in rounds_by_season.items():
            run = 0
            for round_id in round_ids:
                has_result = any(
                    self.entries[e]["position"] is not None
                    for sid in self.sessions_by_round.get(round_id, ())
                    if self.sessions[sid]["type"] == "R"
                    for e in self.entries_by_session.get(sid, ()))
                run += 1 if has_result else 0
            status[year] = {"rounds": len(round_ids), "roundsRun": run,
                            "isComplete": run == len(round_ids)}
        return status
