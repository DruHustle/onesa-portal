"""Uploaded-file copies: real transport and encryption against storage kept on disk."""

import datetime
import hashlib
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
OPERATIONS = ROOT / "infra/oracle/operations"
sys.path.insert(0, str(OPERATIONS))
import database_snapshots as snapshots
import file_snapshots as files
import monitor

NODE = shutil.which("node")
PRODUCT = "farmer-files"
SOURCE = files.SOURCES[PRODUCT]
NOW = datetime.datetime(2026, 12, 25, 2, 45, tzinfo=datetime.timezone.utc)
IMPORT = (
    "import {S3Client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,"
    "DeleteObjectCommand} from '@aws-sdk/client-s3';"
)
# Lists one object per page, so pagination is always exercised.
STORAGE = """
import nodePath from 'node:path';
const root = process.env.STORAGE_ROOT, realRead = fs.readFileSync;
fs.readFileSync = (path, ...args) => realRead(path === '/recovery/public.pem' ? process.env.PUBLIC_KEY : path, ...args);
class Command { constructor(input) { this.input = input; } }
class PutObjectCommand extends Command {}
class GetObjectCommand extends Command {}
class ListObjectsV2Command extends Command {}
class DeleteObjectCommand extends Command {}
const at = key => nodePath.join(root, encodeURIComponent(key));
class S3Client {
 async send(command) {
  const {Key, Body, Prefix, ContinuationToken, IfNoneMatch} = command.input;
  if (command instanceof PutObjectCommand) {
   if (IfNoneMatch !== '*') throw new Error('overwrite allowed');
   fs.writeFileSync(at(Key), process.env.CORRUPT ? Body.subarray(1) : Body, {flag: 'wx'});
  } else if (command instanceof GetObjectCommand) {
   const bytes = realRead(at(Key));
   return {ContentLength: bytes.length, Body: {transformToByteArray: async () => bytes}};
  } else if (command instanceof DeleteObjectCommand) {
   fs.unlinkSync(at(Key));
  } else {
   const keys = fs.readdirSync(root).map(decodeURIComponent).filter(key => key.startsWith(Prefix)).sort();
   const index = Number(ContinuationToken ?? 0);
   return {Contents: keys.slice(index, index + 1).map(key => ({Key: key, Size: fs.statSync(at(key)).size})),
    NextContinuationToken: index + 1 < keys.length ? String(index + 1) : undefined};
  }
  return {};
 }
}
"""


def upload(root, content, farm="1", item="2"):
    farm, item = farm * 8 + "-0000-4000-8000-" + "0" * 12, item * 8 + "-0000-4000-8000-" + "0" * 12
    key = f"{farm}/{item}-{hashlib.sha256(content).hexdigest()}"
    (root / farm).mkdir(exist_ok=True)
    (root / key).write_bytes(content)
    return key


@unittest.skipUnless(NODE, "Node is required for the synthetic transport test")
class FileCopies(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.keys = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.keys.cleanup)
        cls.public, cls.private = Path(cls.keys.name) / "public", Path(cls.keys.name) / "private"
        subprocess.run([NODE, "-e", (
            "const k=require('crypto').generateKeyPairSync('rsa',{modulusLength:2048,"
            "publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});"
            "require('fs').writeFileSync(process.argv[1],k.publicKey);"
            "require('fs').writeFileSync(process.argv[2],k.privateKey);"
        ), str(cls.public), str(cls.private)], check=True, timeout=30)
        source = (ROOT / "scripts/oracle_backup_store.mjs").read_text()
        assert source.count(IMPORT) == 1
        cls.transport = source.replace(IMPORT, STORAGE)

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        self.media, self.storage, self.record = base / "media", base / "storage", base / "removed.json"
        self.media.mkdir()
        self.storage.mkdir()
        self.corrupt = ""
        self.requests = []

    def send(self, payload):
        self.requests.append(payload["action"])
        result = subprocess.run(
            [NODE, "--input-type=module", "-e", self.transport],
            input=json.dumps(payload), capture_output=True, text=True, timeout=30,
            cwd=ROOT / "scripts", env={
                "S3_ENDPOINT": "https://br-red-morning-b9d1sxnz.storage.c-7.eu-central-1.aws.neon.tech",
                "S3_REGION": "synthetic", "S3_BUCKET": "disposable-fixture",
                "STORAGE_ROOT": str(self.storage), "PUBLIC_KEY": str(self.public),
                "CORRUPT": self.corrupt})
        if result.returncode:
            raise ValueError("Encrypted transport failed")
        return json.loads(result.stdout)

    def back_up(self, listed, days=0, **options):
        return files.back_up(
            PRODUCT, listed if callable(listed) else lambda: set(listed), self.media, self.send,
            self.record, NOW + datetime.timedelta(days=days), **options)

    def copies(self):
        return {name.split("%2Ffarmer%2F")[1].replace("%2F", "/") for name in os.listdir(self.storage)}

    def restore(self, key):
        copy = self.storage / (".onesa-file-backups/v1/farmer/" + key).replace("/", "%2F")
        return subprocess.run([NODE, "--input-type=module", "-e", (
            "import fs from 'node:fs';import {openFile} from './oracle_backup_payload.mjs';"
            "const [copy,key,name]=process.argv.slice(1);"
            "process.stdout.write(openFile(fs.readFileSync(copy),fs.readFileSync(key),'farmer-files',name));"
        ), str(copy), str(self.private), key], cwd=ROOT / "scripts", capture_output=True, timeout=30)

    def test_each_file_is_copied_once_and_opens_to_the_original(self):
        photo, invoice = bytes(range(256)) * 400, b"%PDF synthetic invoice\n"
        listed = {upload(self.media, photo): photo, upload(self.media, invoice, "3", "4"): invoice}
        first = self.back_up(listed)
        self.assertEqual((first["files_listed"], first["files_added"], first["copies_stored"]), (2, 2, 2))
        self.assertEqual(first["stored_bytes"], sum(x.stat().st_size for x in self.storage.iterdir()))
        for key, content in listed.items():
            self.assertEqual(self.restore(key).stdout, content)
        self.assertFalse(any(invoice in x.read_bytes() for x in self.storage.iterdir()))
        self.requests.clear()
        self.assertEqual(self.back_up(listed)["files_added"], 0)
        self.assertEqual(self.requests, ["file-inventory"])
        swapped, other = sorted(self.storage.iterdir())
        swapped.write_bytes(other.read_bytes())
        self.assertNotEqual(self.restore(sorted(listed)[0]).returncode, 0)

    def test_no_uploads_yet_is_a_checked_success(self):
        receipt = self.back_up(set())
        self.assertTrue(receipt["off_instance_storage_verified"])
        self.assertEqual((receipt["files_listed"], receipt["stored_bytes"]), (0, 0))
        self.assertEqual(self.requests, ["file-inventory"])

    def test_missing_damaged_or_linked_files_fail_after_the_rest_is_copied(self):
        good = upload(self.media, b"good", item="5")
        for damage in ("missing", "changed", "linked"):
            bad = upload(self.media, damage.encode(), item="2")
            path = self.media / bad
            if damage == "changed":
                path.write_bytes(b"other")
            else:
                path.unlink()
            if damage == "linked":
                path.symlink_to(self.media / good)
            with self.subTest(damage), self.assertRaisesRegex(ValueError, "missing or damaged"):
                self.back_up({good, bad})
            self.assertEqual(self.copies(), {good})
        # Farmer removed it between the listing and the read: nothing was lost.
        answers = iter([{good, bad}, {good}])
        self.assertEqual(self.back_up(lambda: next(answers))["files_listed"], 1)

    def test_a_removed_file_keeps_its_copy_for_thirty_days(self):
        kept, removed = upload(self.media, b"kept"), upload(self.media, b"removed", item="6")
        self.back_up({kept, removed})
        self.assertEqual(self.back_up({kept}, 1)["expired_copies_removed"], 0)
        self.assertEqual(self.back_up({kept}, 30)["expired_copies_removed"], 0)
        # Listed again, then removed again: the thirty days start over.
        self.back_up({kept, removed}, 31)
        self.back_up({kept}, 32)
        self.assertEqual(self.back_up({kept}, 61)["expired_copies_removed"], 0)
        # A lost or damaged record only keeps the copy for longer.
        for content in ("[]", "damaged"):
            self.record.write_text(content)
            self.assertEqual(self.back_up({kept}, 62)["expired_copies_removed"], 0)
        receipt = self.back_up({kept}, 92)
        self.assertEqual((receipt["expired_copies_removed"], receipt["copies_stored"]), (1, 1))
        self.assertEqual(receipt["stored_bytes"], sum(x.stat().st_size for x in self.storage.iterdir()))
        self.assertEqual(self.copies(), {kept})

    def test_nothing_expires_while_a_listed_file_is_missing(self):
        old, lost = upload(self.media, b"old"), upload(self.media, b"lost", item="7")
        self.back_up({old})
        self.back_up(set())
        (self.media / lost).unlink()
        with self.assertRaisesRegex(ValueError, "missing or damaged"):
            self.back_up({lost}, 90)
        self.assertEqual(self.copies(), {old})

    def test_a_copy_that_fails_readback_is_not_kept(self):
        key = upload(self.media, b"content")
        self.corrupt = "1"
        with self.assertRaisesRegex(ValueError, "transport failed"):
            self.back_up({key})
        self.assertEqual(self.copies(), set())
        self.corrupt = ""
        self.assertEqual(self.back_up({key})["files_added"], 1)

    def test_storage_and_time_limits_fail_and_keep_finished_copies(self):
        keys = {upload(self.media, content * 600, item=item) for content, item in ((b"a", "1"), (b"b", "2"))}
        with patch.object(files, "BATCH_FILES", 1):
            with patch.object(files, "STORAGE_LIMIT", 1500), self.assertRaisesRegex(ValueError, "storage limit"):
                self.back_up(keys)
            self.assertEqual(len(self.copies()), 1)
            ticks = iter([0, files.TIME_LIMIT + 1])
            with self.assertRaisesRegex(ValueError, "out of time"):
                self.back_up(keys, clock=lambda: next(ticks))
            self.assertEqual(self.back_up(keys)["files_added"], 1)


class FileSelection(unittest.TestCase):
    KEY = "1" * 36 + "/" + "2" * 36 + "-" + "a" * 64

    def references(self, tables, rows=KEY):
        self.queries = []

        def query(sql):
            self.queries.append(sql)
            return "\n".join(tables) if sql == files.TABLES_SQL else rows
        return files.references(SOURCE, query)

    def test_new_upload_tables_are_included_and_camera_footage_is_not(self):
        tables = [*SOURCE["required_tables"], *SOURCE["excluded_tables"], "soil_reports"]
        self.assertEqual(self.references(tables), {self.KEY})
        for table in (*SOURCE["required_tables"], "soil_reports"):
            self.assertIn(f"public.{table} ", self.queries[1])
        for table in SOURCE["excluded_tables"]:
            self.assertNotIn(table, self.queries[1])
        self.assertEqual(self.references(tables, ""), set())

    def test_changed_tables_or_names_stop_the_backup(self):
        for tables in ([], ["private_media"], [*SOURCE["required_tables"], 'x"; drop']):
            with self.assertRaisesRegex(ValueError, "tables changed"):
                self.references(tables)
        for rows in ("../../etc/passwd", self.KEY + "/x", self.KEY + "\nother"):
            with self.assertRaisesRegex(ValueError, "Unexpected uploaded file names"):
                self.references(SOURCE["required_tables"], rows)

    def test_binding_refuses_another_volume_store_or_folder(self):
        mountpoint = "/var/lib/docker/volumes/" + SOURCE["volume"] + "/_data"
        volume = {"Name": SOURCE["volume"], "Driver": "local", "Scope": "local",
                  "Mountpoint": mountpoint, "CreatedAt": "2026-01-01T00:00:00Z"}
        config = {
            "Labels": {"com.docker.compose.project": SOURCE["project"],
                       "com.docker.compose.service": SOURCE["service"]},
            "Env": ["MEDIA_ROOT=/data/media", "OTHER=value"]}
        container = {
            "Id": "c" * 64, "Name": "/" + SOURCE["container"], "Config": config,
            "State": {"Running": True},
            "Mounts": [{"Destination": "/data/media", "Type": "volume",
                        "Name": SOURCE["volume"], "Source": mountpoint}]}
        with patch.object(snapshots.database_target, "inspect", side_effect=lambda kind, _: (
                container if kind == "container" else volume)):
            root, digest = snapshots.files_binding(PRODUCT)
            self.assertEqual(root, Path(mountpoint))
            container["Id"] = "d" * 64
            self.assertEqual(snapshots.files_binding(PRODUCT), (root, digest))
            volume["CreatedAt"] = "2026-02-01T00:00:00Z"
            self.assertNotEqual(snapshots.files_binding(PRODUCT)[1], digest)
            for environment in (["MEDIA_ROOT=/data/media", "MEDIA_PROVIDER=s3"], ["MEDIA_ROOT=/other"]):
                config["Env"] = environment
                with self.assertRaisesRegex(ValueError, "another store"):
                    snapshots.files_binding(PRODUCT)
            container["Mounts"][0]["Name"] = "another"
            with self.assertRaisesRegex(ValueError, "volume binding changed"):
                snapshots.files_binding(PRODUCT)


class Receipts(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.state = Path(temporary.name)

    def failures(self, product, now=None):
        now = now or datetime.datetime.now(datetime.timezone.utc)
        return monitor.database_backup_health(
            {product: {}}, self.state, now.timestamp(), 172800)["database_backup_failures"]

    def test_file_backup_writes_a_receipt_the_monitor_accepts(self):
        config = {"schema": 1, "products": {}}
        targets = [("c" * 64, self.state)]
        with (
            patch.object(snapshots.os, "geteuid", return_value=0),
            patch.object(snapshots, "STATE", self.state),
            patch.object(snapshots, "private_json", return_value=config),
            patch.object(snapshots, "files_target", side_effect=lambda *_: targets[-1]),
            patch.object(snapshots, "container_query", side_effect=lambda _product, _id, sql: (
                "accounting_documents\nprivate_media" if sql == files.TABLES_SQL else "")),
            patch.object(snapshots, "send", return_value={"key_id": "k", "files": {}}) as send,
        ):
            self.assertEqual(self.failures(PRODUCT), [PRODUCT])
            snapshots.main(PRODUCT)
            self.assertEqual(self.failures(PRODUCT), [])
            receipt = self.state / f"database-backup-{PRODUCT}-success.json"
            before = receipt.read_text()
            send.side_effect = lambda *_args, **_options: (
                targets.append(("d" * 64, self.state)) or {"key_id": "k", "files": {}})
            with self.assertRaisesRegex(ValueError, "profile changed"):
                snapshots.main(PRODUCT)
            self.assertEqual(receipt.read_text(), before)

    def test_monthly_copy_reports_success_failure_and_a_missed_month(self):
        path = OPERATIONS / "onesa-production-db-backup"
        loader = importlib.machinery.SourceFileLoader("production_db_backup", str(path))
        module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
        names = ["cryptography", "cryptography.hazmat", "cryptography.hazmat.primitives",
                 "cryptography.hazmat.primitives.asymmetric", "cryptography.hazmat.primitives.ciphers"]
        product, now = "production-databases", datetime.datetime.now(datetime.timezone.utc)
        with patch.dict(sys.modules, {name: MagicMock() for name in names}), patch.object(
                sys, "dont_write_bytecode", True):
            loader.exec_module(module)
        with (
            patch.object(module, "STATE", self.state), patch.object(module, "R", self.state / "sets"),
            patch.object(module, "K", path), patch.object(module.os, "geteuid", return_value=0),
            patch.object(module, "T", []), patch("builtins.print"),
        ):
            module.main()
            self.assertEqual(self.failures(product), [])
            self.assertEqual(self.failures(product, now + datetime.timedelta(days=32)), [])
            self.assertEqual(self.failures(product, now + datetime.timedelta(days=34)), [product])
            with patch.dict(module.os.environ, {"SERVICE_RESULT": "success"}):
                module.service_stopped()
            self.assertEqual(self.failures(product), [])
            for result in ("exit-code", "timeout", "oom-kill"):
                with patch.dict(module.os.environ, {"SERVICE_RESULT": result}):
                    module.service_stopped()
                self.assertEqual(self.failures(product), [product])
                # A set name has one-second precision; the next run needs a new one.
                shutil.rmtree(self.state / "sets")
                module.main()
                self.assertEqual(self.failures(product), [])
            receipt = self.state / "database-backup-production-databases-success.json"
            before = receipt.read_text()
            shutil.rmtree(self.state / "sets")
            with (
                patch.object(module, "T", [("ai", "container", "user", "database")]),
                patch.object(module.subprocess, "run", side_effect=OSError("docker")),
                self.assertRaises(OSError),
            ):
                module.main()
            self.assertEqual(receipt.read_text(), before)
        self.assertIn("ExecStopPost=/usr/local/sbin/onesa-production-db-backup --service-stopped\n",
                      (OPERATIONS / "onesa-production-db-backup.service").read_text())
        detail = monitor.backup_notification_detail(
            ["backup-failed"], {"database_backup_failures": [product, PRODUCT]})
        self.assertEqual(detail, "\nBackup needing attention: Farmer uploaded files, "
                                 "monthly AI, Portal and Logistics copy.")


if __name__ == "__main__":
    unittest.main()
