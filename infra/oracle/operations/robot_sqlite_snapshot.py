"""Read simulation task history inside the enrolled Robot container."""

import json
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

TASK_FIELDS = ("id", "owner", "proposal", "state", "reason", "created", "position")
MAX_BYTES = 64 * 1024 * 1024
MAX_TASKS = 10000


def snapshot(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Robot journal file is unavailable")
    deadline = time.monotonic() + 20
    uri = path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=2)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.set_progress_handler(lambda: time.monotonic() > deadline, 1000)
        db.execute("BEGIN")
        objects = db.execute("SELECT type, name, sql FROM sqlite_schema ORDER BY name").fetchall()
        tables = {name: sql for kind, name, sql in objects if kind == "table"}
        if set(tables) != {"tasks", "sessions", "safety"} or any(
            kind != "table" and not (kind == "index" and name.startswith("sqlite_autoindex_"))
            for kind, name, _ in objects
        ):
            raise ValueError("Robot journal schema changed")
        if tuple(row[1] for row in db.execute("PRAGMA table_info(tasks)")) != TASK_FIELDS:
            raise ValueError("Robot task schema changed")
        db.row_factory = sqlite3.Row
        rows = []
        size = 0
        for task in db.execute("SELECT id,owner,proposal,state,reason,created,position FROM tasks ORDER BY id"):
            if len(rows) >= MAX_TASKS or time.monotonic() > deadline:
                raise ValueError("Robot snapshot exceeded resource bounds")
            row = json.dumps(dict(task), ensure_ascii=True, separators=(",", ":"), allow_nan=False)
            size += len(row) + 1
            if size > MAX_BYTES // 2:
                raise ValueError("Robot snapshot exceeds size limit")
            rows.append(row)
    return json.dumps({
        "format": "onesa-robot-local-snapshot-v1",
        "tables": [{"name": "tasks", "schema": tables["tasks"], "rows_json": "[" + ",".join(rows) + "]"}],
    }, separators=(",", ":"))


if __name__ == "__main__":
    try:
        print(snapshot(Path(sys.argv[1])))
    except (ValueError, sqlite3.Error, OSError):
        raise SystemExit("Local Robot journal read failed") from None
