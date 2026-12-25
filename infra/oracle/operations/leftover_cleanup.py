#!/usr/bin/env python3
"""Remove old release leftovers from the VM, and nothing else.

Only folders that match a rule below can be removed, and only when they are old,
hold no database copy or key, and are not mentioned by anything that stays:
containers, mounts, open files, settings, services, tools, rollback records and
every other kept release. Any doubt keeps the folder. The default run only
reports; --apply removes.
"""

import argparse
import collections
import datetime
import fcntl
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time

DAY = 86400
MIN_AGE_DAYS = 30
MAX_BYTES = 12 * 1024**3
MAX_ITEMS = 150
LOCK = "/run/onesa-backup/backup.lock"
HISTORY = "/var/lib/onesa/leftover-cleanup/history.jsonl"

Rule = collections.namedtuple("Rule", "name parent pattern keep_newest settings_copies")
RULES = (
    Rule("release test output", "/var/lib/onesa/release-verification",
         r"(?!.*(?:-owner-|preserved)).*(?:[0-9a-f]{12,}|[0-9a-f]{8}-[0-9a-f]{4}-|-20\d{6}).*", 0, False),
    Rule("PasoFi release copy", "/var/lib/onesa",
         r"pasofi-(?:release|baseline|staff-admin|hotspot-static|hotspot-copy|phone-ui|quota-review|bench)-.+", 2, False),
    Rule("PasoFi working copy", "/home/ubuntu",
         r"pasofi-(?:[0-9a-f]{7}-|hotspot-|exact-main).+", 0, False),
    Rule("PasoFi temporary copy", "/var/tmp", r"pasofi-release-[0-9a-f]{8}\..+", 0, False),
    # Each Factory download carries a copy of the settings it replaced.
    Rule("Factory download", "/home/ubuntu/smart-factory-releases",
         r"[0-9a-f]{7}-20\d{6}T\d{6}Z-[0-9a-f]{8}", 2, True),
)
# Everything here must be readable, or the run stops without removing anything.
REQUIRED = ("/etc/onesa", "/etc/systemd/system", "/usr/local/sbin", "/var/lib/onesa",
            "/home/ubuntu", "/root/.local/share/pasofi-releases", "/opt/onesa")
OPTIONAL = ("/usr/local/bin", "/etc/cron.d", "/etc/cron.daily", "/etc/nginx", "/opt",
            "/var/spool/cron", "/var/tmp", "/var/backups", "/root")
SKIP = {"node_modules", ".git", "site-packages", "__pycache__"}
MENTION = re.compile(r"(\.(json|jsonl|ya?ml|toml|env|conf|cfg|ini|sh|py|mjs|cjs|service|timer|path|mount|txt|nft)"
                     r"(\..*)?|^\.env.*|^[^.]+)$", re.I)
PRIVATE = re.compile(r"(\.(dump|sqlite3?(-wal|-shm)?|db|du|pem|key|p12|jks|keystore|tfstate|age|gpg|aes256gcm|enc|bak)"
                     r"(\..*)?|(^|[._-])(env|password|passwd|secret|token|credential|private)s?([._-].*)?)$", re.I)
SETTINGS = re.compile(r"^\.env(\.[a-z]+)?$")
SOURCE = re.compile(r"\.(ts|tsx|js|mjs|cjs|py|md|map|html|sh|sql|svg|css|swift|kt|java|rb|png|webp|woff2?|example)$", re.I)
PIECE = 8 * 1024**2


class Refused(Exception):
    """The run cannot prove what is in use, so it removes nothing."""


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=120)
    if result.returncode:
        raise Refused(f"{args[0]} {args[1]} failed")
    return result.stdout


def candidates(rules=RULES):
    """Folders a rule names, except the newest few that rule always keeps."""
    found = {}
    for rule in rules:
        if not os.path.isdir(rule.parent):
            continue
        match = [entry for entry in os.scandir(rule.parent)
                 if re.fullmatch(rule.pattern, entry.name) and not entry.is_symlink()]
        match.sort(key=lambda entry: entry.stat(follow_symlinks=False).st_mtime, reverse=True)
        for entry in match[rule.keep_newest:]:
            found[entry.path] = rule
    return found


def examine(path, rule, now):
    """Return (reason to keep or None, bytes). Creation counts, not just edits:
    an unpacked archive keeps its old edit dates."""
    top = os.lstat(path)
    size, newest, private = top.st_blocks * 512, max(top.st_mtime, top.st_ctime), None
    if stat.S_ISDIR(top.st_mode):
        def unreadable(error):
            raise Refused(f"cannot read {error.filename}")
        for folder, folders, files in os.walk(path, onerror=unreadable):
            for name in folders + files:
                info = os.lstat(os.path.join(folder, name))
                if info.st_dev != top.st_dev:
                    return "another disk is attached inside", size
                size += info.st_blocks * 512
                newest = max(newest, info.st_mtime, info.st_ctime)
                if private or not stat.S_ISREG(info.st_mode) or not info.st_size or "/node_modules/" in folder:
                    continue
                if PRIVATE.search(name) and not SOURCE.search(name) and ".example" not in name:
                    if not (rule.settings_copies and SETTINGS.match(name)):
                        private = name
    if now - newest < MIN_AGE_DAYS * DAY:
        return f"newer than {MIN_AGE_DAYS} days", size
    return (f"holds private data ({private})" if private else None), size


def running_paths():
    """Every path a container, mount or process is using now."""
    ids = command("docker", "ps", "-aq").split()
    if not ids:
        raise Refused("Docker lists no containers")
    paths = set()
    for item in json.loads(command("docker", "inspect", *ids)):
        paths.update(mount.get("Source", "") for mount in item["Mounts"])
        for key, value in (item["Config"].get("Labels") or {}).items():
            if key.startswith("com.docker.compose.project"):
                paths.update(value.split(","))
    with open("/proc/mounts", encoding="utf-8") as mounts:
        paths.update(line.split()[1] for line in mounts)
    for pid in filter(str.isdigit, os.listdir("/proc")):
        links = ["cwd", "exe"]
        try:
            links += [f"fd/{number}" for number in os.listdir(f"/proc/{pid}/fd")]
        except OSError:
            pass
        for link in links:
            try:
                paths.add(os.readlink(f"/proc/{pid}/{link}"))
            except OSError:
                pass
    return paths


def search(file, pattern, longest):
    """Names found in a text file, read in overlapping pieces so size does not matter."""
    hits, tail = set(), b""
    with open(file, "rb") as source:
        while piece := source.read(PIECE):
            if not tail and b"\0" in piece[:4096]:
                return hits
            text = tail + piece
            hits.update(pattern.findall(text))
            tail = text[-longest:]
    return hits


def mentions(paths, required=REQUIRED, optional=OPTIONAL):
    """Map each named candidate to the files and shortcuts that name it."""
    names = {os.path.basename(path): path for path in paths}
    if not names:
        return {}
    pattern = re.compile(b"|".join(re.escape(name.encode()) for name in sorted(names, key=len, reverse=True)))
    found, seen = collections.defaultdict(set), set()
    for root in required + optional:
        if not os.path.isdir(root):
            if root in required:
                raise Refused(f"{root} is missing")
            continue
        def unreadable(error):
            if isinstance(error, PermissionError):
                raise Refused(f"cannot read {error.filename}")
        for folder, folders, files in os.walk(root, onerror=unreadable):
            if folder in seen:
                folders[:] = []
                continue
            seen.add(folder)
            folders[:] = [name for name in folders if name not in SKIP]
            for name in folders + files:
                file = os.path.join(folder, name)
                try:
                    if os.path.islink(file):
                        hits = set(pattern.findall(os.path.realpath(file).encode()))
                    elif name in files and MENTION.search(name) and stat.S_ISREG(os.lstat(file).st_mode):
                        hits = search(file, pattern, max(map(len, names)))
                    else:
                        continue
                except FileNotFoundError:
                    continue
                for hit in hits:
                    found[names[hit.decode()]].add(file)
    return found


def inside(path, folder):
    return path == folder or path.startswith(folder + "/")


def decide(now, rules=RULES, required=REQUIRED, optional=OPTIONAL, in_use=running_paths):
    kept, sizes, remove = {}, {}, {}
    for path, rule in candidates(rules).items():
        reason, sizes[path] = examine(path, rule, now)
        if reason:
            kept[path] = reason
        else:
            remove[path] = rule
    using = in_use()
    for path in list(remove):
        if any(inside(used, path) for used in using):
            kept[path] = "in use"
            del remove[path]
    named = mentions(remove, required, optional) if remove else {}
    # A folder that stays protects whatever it mentions, so repeat until stable.
    changed = True
    while changed:
        changed = False
        for path in list(remove):
            source = next((file for file in sorted(named.get(path, ()))
                           if not any(inside(file, other) for other in remove)), None)
            if source:
                kept[path] = f"named in {source}"
                del remove[path]
                changed = True
    return remove, kept, sizes


def record(entry, history=HISTORY):
    os.makedirs(os.path.dirname(history), mode=0o700, exist_ok=True)
    with open(history, "a", encoding="utf-8") as log:
        log.write(json.dumps(entry) + "\n")


def run(apply, now=None, history=HISTORY, **sources):
    now = now or time.time()
    remove, kept, sizes = decide(now, **sources)
    total = sum(sizes[path] for path in remove)
    for path in sorted(remove):
        print(f"{'remove' if apply else 'would remove'} {sizes[path] / 1024**2:.0f} MB {path}")
    for path, reason in sorted(kept.items()):
        if not reason.startswith("newer than"):
            print(f"keep {path}: {reason}")
    print(f"{len(remove)} to remove, {total / 1024**3:.1f} GB; {len(kept)} kept", flush=True)
    if total > MAX_BYTES or len(remove) > MAX_ITEMS:
        raise Refused("more than a normal week of leftovers; a person should look first")
    if not apply:
        return remove
    in_use = sources.get("in_use", running_paths)
    done, failed = [], []
    for path in sorted(remove):
        if any(inside(used, path) for used in in_use()):
            failed.append(path)
            continue
        if os.path.isdir(path):
            shutil.rmtree(path, ignore_errors=True)
        else:
            os.unlink(path)
        (failed if os.path.lexists(path) else done).append(path)
        time.sleep(0.2)
    record({"at": datetime.datetime.fromtimestamp(now, datetime.timezone.utc).isoformat(timespec="seconds"),
            "removed": done, "bytes": sum(sizes[path] for path in done), "failed": failed}, history)
    print(f"removed {len(done)}, failed {len(failed)}")
    if failed:
        raise Refused("some folders could not be removed")
    return remove


def main():
    parser = argparse.ArgumentParser(description="Report or remove old release leftovers")
    parser.add_argument("--apply", action="store_true", help="remove them; without this the run only reports")
    apply = parser.parse_args().apply
    try:
        with open(LOCK, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)  # Waits for a backup; the service limits how long.
            run(apply)
    except (Refused, OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
        print(f"Stopped: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
