#!/usr/bin/env python3
"""Tell the owner when someone asks to delete their account, and again before the deadline.

Onesa Account promises to finish within 30 days. Onesa Farmer keeps its own
requests and names no date; the same 30 days are our limit there. Both are read
inside their containers and never changed. A message names a request by its
reference and dates, never the person. The default run only reports; --send sends.
"""

import argparse
import collections
import datetime
import json
import os
import re
import subprocess
import sys
import time

DAY = 86400
DEADLINE_DAYS = 30
SETTINGS = "/etc/onesa/account-deletion-watch.json"
STATE = "/var/lib/onesa/account-deletion-watch/told.json"
OCI_IMAGE = "ghcr.io/oracle/oci-cli@sha256:daad6a840e60470dabc642ef2d18968bfa773bc8f5d2b0f488d061642f6d03b2"
REFERENCE = re.compile(r"DEL-[A-Z0-9]{4}-?[A-Z0-9]{4}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")

IDENTITY_SQL = """SELECT coalesce(reference, 'DEL-' || upper(substr(replace(id, '-', ''), 1, 8))) AS reference,
  requested_at AS at FROM account_deletion_requests WHERE status = 'requested'"""
IDENTITY_READER = """const {DatabaseSync} = require("node:sqlite");
const db = new DatabaseSync("/data/identity.sqlite", {readOnly: true});
console.log(JSON.stringify(db.prepare(process.argv[1]).all()));"""
# Farmer has no finished status: a row is open until someone deletes it.
FARMER_SQL = """SELECT coalesce(json_agg(json_build_object('reference', id,
  'at', floor(extract(epoch FROM requested_at) * 1000)::bigint)), '[]') FROM account_deletion_requests"""
FARMER_READER = 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "$1"'

Queue = collections.namedtuple("Queue", "name command promise finish")
QUEUES = (
    Queue("Onesa Account",
          ("docker", "exec", "onesa-identity-production-identity-1", "node", "-e", IDENTITY_READER, IDENTITY_SQL),
          "We promised to finish within 30 days. Their access to every Onesa app has already ended.",
          "Finish it here: https://account.onesa.eu/admin#deletion-requests"),
    Queue("Onesa Farmer",
          ("docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", "smart-farmer-onesa-db-1",
           "sh", "-c", FARMER_READER, "sh", FARMER_SQL),
          "We aim for 30 days; the person was given no date. This covers their Farmer account and data only.",
          "How: the account deletion part of Farmer's docs/core-api.md. When the data is gone, delete the "
          "request's row in account_deletion_requests; the reminders stop only then."),
)


def waiting(queue, run=subprocess.run, pause=time.sleep):
    """The open requests of one queue as {reference: time asked}."""
    for attempt in range(3):
        try:
            answer = run(queue.command, check=True, capture_output=True, text=True, timeout=60)
            break
        except subprocess.SubprocessError:
            if attempt == 2:
                raise
            pause(60)  # A release may be replacing the container.
    found = {}
    for row in json.loads(answer.stdout):
        if not REFERENCE.fullmatch(row["reference"]) or type(row["at"]) is not int or row["at"] <= 0:
            raise ValueError("unexpected request format")
        found[row["reference"]] = row["at"] / 1000
    return found


def stage(asked, now):
    """0 when new, 1 a week before the deadline, then one higher every day of the last two days and after."""
    days = int((now - asked) // DAY)
    return 0 if days < DEADLINE_DAYS - 7 else 1 if days < DEADLINE_DAYS - 2 else days


def day(moment):
    date = datetime.datetime.fromtimestamp(moment, datetime.timezone.utc)
    return f"{date.day} {date:%B %Y}"


def message(due, now):
    """Title and text for the requests that need attention now."""
    lines = []
    for queue, requests in due:
        lines.append(f"{queue.name}: {queue.promise}")
        for reference, asked in requests:
            deadline = asked + DEADLINE_DAYS * DAY
            late = " OVERDUE." if now >= deadline else ""
            lines.append(f"- {reference}, asked {day(asked)}. Finish by {day(deadline)}.{late}")
        lines += [queue.finish, ""]
    return "Onesa: account deletion request waiting", "\n".join(
        ["Someone asked us to delete their account.", "", *lines]).strip()


def publish(title, body, run=subprocess.run, settings=SETTINGS):
    with open(settings, encoding="utf-8") as file:
        topic = json.load(file)["topic"]
    if not re.fullmatch(r"ocid1\.onstopic\.[a-z0-9.-]+", topic):
        raise ValueError("invalid notification topic")
    run(("docker", "run", "--rm", "--network", "host", "--read-only", "--tmpfs", "/tmp", "-e", "HOME=/tmp", OCI_IMAGE,
         "ons", "message", "publish", "--topic-id", topic, "--title", title, "--body", body,
         "--auth", "instance_principal", "--region", "eu-frankfurt-1"),
        check=True, capture_output=True, text=True, timeout=120)


def load(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except FileNotFoundError:
        return {}


def save(path, told):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    pending = path + ".pending"
    with open(pending, "w", encoding="utf-8") as file:
        json.dump(told, file, indent=1, sort_keys=True)
        file.flush()
        os.fsync(file.fileno())
    os.replace(pending, path)


def watch(send, now=None, state=STATE, read=waiting, deliver=publish, queues=QUEUES):
    """Report every open request, and send the ones that reached a new stage. Returns the unreadable queues."""
    now = now or time.time()
    told, still, due, unread = load(state), {}, [], []
    for queue in queues:
        try:
            requests = read(queue)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as error:
            # One unreadable queue must not hide a request in the other.
            print(f"{queue.name}: could not be read ({type(error).__name__})", file=sys.stderr)
            unread.append(queue.name)
            still.update({key: value for key, value in told.items() if key.startswith(queue.name + " ")})
            continue
        print(f"{queue.name}: {len(requests)} waiting")
        reached = {}
        for reference, asked in sorted(requests.items(), key=lambda item: item[1]):
            key = f"{queue.name} {reference}"
            still[key] = stage(asked, now)
            if still[key] > told.get(key, -1):
                reached[reference] = asked
        if reached:
            due.append((queue, list(reached.items())))
    if due:
        title, body = message(due, now)
        print(title, body, sep="\n")
        if send:
            deliver(title, body)
    if send:
        save(state, still)  # Only after delivery, so a failed message is tried again.
    return unread


def main():
    parser = argparse.ArgumentParser(description="Report waiting account deletion requests")
    parser.add_argument("--send", action="store_true", help="send a message; without this the run only reports")
    parser.add_argument("--test", action="store_true", help="send one test message and stop")
    options = parser.parse_args()
    try:
        if options.test:
            publish("Onesa: test of the account deletion notice", "This is a test. Nobody asked to delete their account.")
            return 0
        return 1 if watch(options.send) else 0
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
        print(f"Stopped: {type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
