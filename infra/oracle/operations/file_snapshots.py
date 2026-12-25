"""Encrypted off-instance copies of the files people upload to a product.

A stored file never changes and its name ends in its own SHA-256, so each one is
uploaded once. The product database decides which files must have a copy: a listed
file that is missing or damaged on disk fails the backup instead of being skipped.
"""

import base64
import datetime
import hashlib
import json
import os
import re
import stat
import time
import uuid

SOURCES = {
    "farmer-files": {
        "database": "farmer",
        "container": "smart-farmer-onesa-api-1",
        "project": "smart-farmer-onesa",
        "service": "api",
        "volume": "smart-farmer-onesa_farmer_media",
        "destination": "/data/media",
        "required_tables": {"accounting_documents", "private_media"},
        # Camera footage expires inside Farmer after the period the farm chose, so a
        # longer-lived copy would overrule it. The other two tables list removed files.
        "excluded_tables": {
            "camera_segments", "camera_snapshots", "media_retirement", "object_garbage"},
    },
}
KEY = re.compile(r"[0-9a-f-]{36}/[0-9a-f-]{36}-[0-9a-f]{64}")
TABLE = re.compile(r"[a-z][a-z0-9_]{0,62}")
MAX_FILE = 16 * 1024 * 1024
MAX_FILES = 50000
BATCH_BYTES = 8 * 1024 * 1024
BATCH_FILES = 100
# The provider's free allowance is 5 GB and is shared with every other backup.
STORAGE_LIMIT = 2 * 1024**3
RETENTION_DAYS = 30
# Below the 240-second service limit. Finished uploads stay, so the next run continues.
TIME_LIMIT = 200
TABLES_SQL = (
    "SELECT c.table_name FROM information_schema.columns c "
    "JOIN information_schema.tables t USING (table_schema, table_name) "
    "WHERE c.table_schema='public' AND c.column_name='object_key' "
    "AND t.table_type='BASE TABLE' ORDER BY 1"
)


def references(source, query):
    """Every file the product database points to. A new kind of upload is included."""
    tables = set(query(TABLES_SQL).split())
    if not source["required_tables"] <= tables or not all(map(TABLE.fullmatch, tables)):
        raise ValueError("Uploaded file tables changed; review backup coverage")
    keys = set(query(" UNION ".join(
        f"SELECT object_key FROM public.{table} WHERE object_key IS NOT NULL"
        for table in sorted(tables - source["excluded_tables"])
    )).splitlines())
    if len(keys) > MAX_FILES or not all(map(KEY.fullmatch, keys)):
        raise ValueError("Unexpected uploaded file names")
    return keys


def read_file(root, key):
    farm, name = key.split("/")
    directory = os.open(root / farm, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        descriptor = os.open(
            name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    with os.fdopen(descriptor, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("Uploaded file is not a regular file")
        data = stream.read(MAX_FILE + 1)
    if not 0 < len(data) <= MAX_FILE or hashlib.sha256(data).hexdigest() != key[-64:]:
        raise ValueError("Uploaded file does not match its name")
    return data


def expired(unlisted, record, now):
    """Copies whose file left the product at least RETENTION_DAYS ago.

    Losing or damaging the record only restarts the count, so copies are kept longer.
    """
    try:
        known = json.loads(record.read_text())
        first_seen = {key: datetime.datetime.fromisoformat(known[key]) for key in unlisted & set(known)}
        since = {key: min(first_seen.get(key, now), now) for key in unlisted}
    except (OSError, ValueError, TypeError):
        since = dict.fromkeys(unlisted, now)
    temporary = record.with_suffix(".tmp")
    temporary.write_text(json.dumps({key: since[key].isoformat() for key in sorted(since)}))
    temporary.chmod(0o600)
    temporary.replace(record)
    limit = datetime.timedelta(days=RETENTION_DAYS)
    return sorted(key for key in since if now - since[key] >= limit)


def back_up(product, listed_files, root, send, record, now, clock=time.monotonic):
    deadline = clock() + TIME_LIMIT
    listed = listed_files()
    inventory = send({"action": "file-inventory", "product": product})
    stored = inventory["files"]
    used = sum(stored.values())
    batch, added, unreadable = [], 0, []

    def upload():
        nonlocal added, used
        if not batch:
            return
        if clock() > deadline:
            raise ValueError("File backup ran out of time")
        result = send({"action": "file-backup", "product": product, "files": [
            {"key": key, "body": base64.b64encode(data).decode()} for key, data in batch]})
        if set(result["files"]) != {key for key, _ in batch}:
            raise ValueError("File backup verification failed")
        stored.update(result["files"])
        used += sum(result["files"].values())
        added += len(batch)
        batch.clear()

    for key in sorted(listed - stored.keys()):
        try:
            data = read_file(root, key)
        except (OSError, ValueError):
            unreadable.append(key)
            continue
        waiting = sum(len(content) for _, content in batch)
        if len(batch) >= BATCH_FILES or waiting + len(data) > BATCH_BYTES:
            upload()
            waiting = 0
        if used + waiting + len(data) > STORAGE_LIMIT:
            upload()
            raise ValueError("File backup storage limit reached")
        batch.append((key, data))
    upload()
    # A file removed while this ran is no longer listed; anything else is a real loss.
    if unreadable:
        listed = listed_files()
        if listed & set(unreadable):
            raise ValueError("Uploaded files are missing or damaged on disk")
    old = expired(set(stored) - listed, record, now)
    if old:
        removed = send({"action": "file-expire", "product": product, "keys": old})["removed"]
        if removed != len(old):
            raise ValueError("Expired file copies were not removed")
    return {
        "passed": True,
        "product": product,
        "id": uuid.uuid4().hex,
        "key_id": inventory["key_id"],
        "off_instance_storage_verified": True,
        "files_listed": len(listed),
        "files_added": added,
        "copies_stored": len(stored) - len(old),
        "stored_bytes": used - sum(stored[key] for key in old),
        "retention_days_after_removal": RETENTION_DAYS,
        "expired_copies_removed": len(old),
    }
