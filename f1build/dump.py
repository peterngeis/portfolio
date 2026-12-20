"""Open the Jolpica CSV dump from a folder, a zip file, or a cached download."""

import io
import os
import urllib.request
import zipfile

DEFAULT_URL = "https://api.jolpi.ca/data/dumps/download/delayed/?dump_type=csv"
CACHE_DIR = os.path.expanduser("~/.cache/f1-pipeline")
CACHE_ZIP = os.path.join(CACHE_DIR, "jolpica-csv.zip")

# The tables the builders read. Each is formula_one_<table>.csv inside the dump.
TABLES = (
    "season", "round", "session", "sessionentry", "roundentry", "teamdriver",
    "driver", "team", "circuit", "lap", "pitstop",
    "driverchampionship", "teamchampionship",
)


class DumpSource:
    """Reads formula_one_<table>.csv rows from a dump folder or zip."""

    def __init__(self, directory=None, zip_path=None):
        self.directory = directory
        self.zip_path = zip_path
        self._zip = zipfile.ZipFile(zip_path) if zip_path else None
        self._names = None

    def _path_for(self, table):
        name = "formula_one_" + table + ".csv"
        if self.directory:
            path = os.path.join(self.directory, name)
            if not os.path.exists(path):
                raise SystemExit(f"Missing {name} in {self.directory}")
            return path
        if self._names is None:
            assert self._zip is not None
            self._names = {os.path.basename(n): n for n in self._zip.namelist() if n.endswith(".csv")}
        member = self._names.get(name)
        if member is None:
            raise SystemExit(f"Missing {name} in {self.zip_path}")
        return member

    def rows(self, table):
        """Yield one dict per CSV row, keyed by column name."""
        import csv
        path = self._path_for(table)
        if self.zip_path:
            assert self._zip is not None
            raw = self._zip.open(path, "r")
            handle = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
        else:
            handle = open(path, newline="", encoding="utf-8-sig")
        try:
            for row in csv.DictReader(handle):
                yield row
        finally:
            handle.close()

    def close(self):
        if self._zip is not None:
            self._zip.close()


def fetch(cache_dir=CACHE_DIR, refresh=False):
    """Download the dump zip into the cache folder and return its path."""
    os.makedirs(cache_dir, exist_ok=True)
    path = os.path.join(cache_dir, "jolpica-csv.zip")
    if refresh or not os.path.exists(path):
        print(f"Downloading {DEFAULT_URL}")
        request = urllib.request.Request(DEFAULT_URL, headers={"User-Agent": "f1-portfolio-refresh/1.0"})
        temporary = path + ".part"
        with urllib.request.urlopen(request) as response, open(temporary, "wb") as handle:
            while True:
                chunk = response.read(1 << 20)
                if not chunk:
                    break
                handle.write(chunk)
        os.replace(temporary, path)
        print(f"Cached {path} ({os.path.getsize(path) / 1e6:.1f} MB)")
    else:
        print(f"Using cached {path} (use --refresh to download again)")
    return path


def open_source(dump_dir=None, zip_path=None, cache_dir=CACHE_DIR, refresh=False):
    """Pick the dump location: folder, zip file, or the cached download."""
    if dump_dir and zip_path:
        raise SystemExit("Use --dump-dir or --zip, not both")
    if dump_dir:
        return DumpSource(directory=dump_dir)
    if zip_path:
        return DumpSource(zip_path=zip_path)
    return DumpSource(zip_path=fetch(cache_dir, refresh))