#!/usr/bin/env python3
"""General Copper: isolated, read-only ingestion of Easyfatt document exports.

This program reads an already exported XML file. It does not drive Easyfatt,
open its database, import documents, or trigger existing synchronizations.
"""
from __future__ import annotations

import argparse
import contextlib
import copy
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import threading
import time
from collections import Counter
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

VERSION = "0.2.0"
COMPANY = {"name": "GENERAL COPPER SRL", "vat": "04558040236"}
DOC_TYPES = set("ABCDEFGIJLMNOPQRSH")


class ReadError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def utc(timestamp=None):
    return dt.datetime.fromtimestamp(time.time() if timestamp is None else timestamp,
                                    dt.timezone.utc).isoformat(timespec="seconds")


def normalize_name(value):
    return "".join(c for c in value.upper() if c.isalnum())


def atomic_json(path: Path, value):
    """Only called for files in the service's own private state directory."""
    data = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    fd, temporary = tempfile.mkstemp(prefix=".reader-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temporary)


class FileLock:
    """OS lock, automatically released on crash; never deletes another lock."""
    def __init__(self, path):
        self.path = path
        self.handle = None

    def __enter__(self):
        self.handle = open(self.path, "a+b")
        try:
            if os.name == "nt":
                import msvcrt
                self.handle.seek(0, 2)
                if self.handle.tell() == 0:
                    self.handle.write(b"0")
                    self.handle.flush()
                self.handle.seek(0)
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.handle.close()
            self.handle = None
            raise ReadError("busy", "Una lettura o un servizio è già in esecuzione.")
        return self

    def __exit__(self, *args):
        if self.handle:
            if os.name == "nt":
                import msvcrt
                self.handle.seek(0)
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle, fcntl.LOCK_UN)
            self.handle.close()


def load_config(path):
    path = Path(path).resolve()
    config = json.loads(path.read_text(encoding="utf-8"))
    return validate_config(config, path)


def validate_config(config, path):
    source = Path(config["source_file"])
    if not source.is_absolute():
        raise ReadError("configuration", "Il percorso del file sorgente deve essere assoluto.")
    if source.suffix.lower() not in {".xml", ".defxml"}:
        raise ReadError("configuration", "Sono ammessi solo file XML esportati, non archivi Danea.")
    storage = Path(config.get("storage_dir", "state"))
    if not storage.is_absolute():
        storage = path.parent / storage
    source, storage = source.resolve(), storage.resolve()
    if source == storage or storage in source.parents or source.parent == storage:
        raise ReadError("configuration", "Sorgente e cartella del servizio devono essere separate.")
    if normalize_name(config.get("company", {}).get("name", "")) != normalize_name(COMPANY["name"]):
        raise ReadError("configuration", "Questo servizio è riservato a General Copper SRL.")
    if config["company"].get("vat") != COMPANY["vat"]:
        raise ReadError("configuration", "Partita IVA General Copper non corrispondente.")
    for key, default, low, high in [
        ("interval_seconds", 600, 60, 86400),
        ("stale_after_seconds", 1800, 60, 604800),
        ("max_bytes", 67108864, 1024, 134217728),
        ("port", 8786, 1024, 65535),
    ]:
        value = config.get(key, default)
        if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
            raise ReadError("configuration", "Parametro fuori limite: " + key)
        config[key] = value
    settle = config.get("settle_seconds", 2)
    if isinstance(settle, bool) or not isinstance(settle, (float, int)) or not 0.1 <= settle <= 30:
        raise ReadError("configuration", "Intervallo stabilità file non valido.")
    config["settle_seconds"] = settle
    ratio = config.get("minimum_retained_ratio", 0.8)
    if not isinstance(ratio, (float, int)) or isinstance(ratio, bool) or not 0 < ratio <= 1:
        raise ReadError("configuration", "Soglia di completezza non valida.")
    config["minimum_retained_ratio"] = ratio
    config["source_file"], config["storage_dir"] = source, storage
    return config


def stable_read(config):
    source = config["source_file"]
    def signature(stat):
        return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns
    try:
        before = source.stat()
        if before.st_size <= 0 or before.st_size > config["max_bytes"]:
            raise ReadError("file_size", "File vuoto o oltre il limite consentito.")
        if before.st_mtime > time.time() + 120:
            raise ReadError("future_timestamp", "La data del file è nel futuro: verificare gli orologi.")
        with source.open("rb") as handle:
            opened = os.fstat(handle.fileno())
            data = handle.read(config["max_bytes"] + 1)
            after = os.fstat(handle.fileno())
        time.sleep(config["settle_seconds"])
        final = source.stat()
        if not (signature(before) == signature(opened) == signature(after) == signature(final)):
            raise ReadError("file_changing", "Il file è ancora in scrittura; copia precedente conservata.")
        if len(data) != before.st_size:
            raise ReadError("file_changing", "Lettura incompleta; copia precedente conservata.")
        return data, before.st_mtime
    except ReadError:
        raise
    except OSError:
        raise ReadError("source_unavailable", "File sorgente non raggiungibile o non leggibile.") from None


def xml_text(node, name):
    child = node.find(name)
    return child.text.strip() if child is not None and child.text else ""


def number(node, name):
    value = xml_text(node, name)
    if not value:
        return None
    try:
        n = Decimal(value)
        if len(value) > 40 or not n.is_finite():
            raise InvalidOperation
        return value
    except InvalidOperation:
        raise ReadError("invalid_number", "Un campo numerico del file non è valido.") from None


def date_value(node, name, required=False):
    value = xml_text(node, name)
    if not value and not required:
        return None
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError
        dt.date.fromisoformat(value)
        return value
    except ValueError:
        raise ReadError("invalid_date", "Una data del documento manca o non è valida.") from None


def boolean(node, name):
    value = xml_text(node, name)
    if not value:
        return None
    if value not in {"true", "false"}:
        raise ReadError("invalid_boolean", "Uno stato presente nel file non è valido.")
    return value == "true"


def parse_documents(data, config):
    try:
        text = data.decode("utf-8-sig")
        if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
            raise ReadError("unsafe_xml", "Dichiarazioni DTD o entità non ammesse.")
        root = ET.fromstring(text)
    except (UnicodeError, ET.ParseError):
        raise ReadError("invalid_xml", "XML incompleto, non valido o non UTF-8.") from None
    if root.tag != "EasyfattDocuments":
        raise ReadError("wrong_format", "Il file non è un export documenti Easyfatt.")
    pending, elements = [(root, 0)], 0
    while pending:
        element, depth = pending.pop()
        elements += 1
        if depth > 64 or elements > 2000000:
            raise ReadError("xml_limits", "Struttura XML oltre i limiti consentiti.")
        pending.extend((child, depth + 1) for child in element)
    company = root.find("Company")
    if company is None:
        raise ReadError("missing_company", "Il file non identifica l'azienda di origine.")
    name, vat = xml_text(company, "Name"), xml_text(company, "VatCode")
    vat = re.sub(r"\s", "", vat).removeprefix("IT")
    if normalize_name(name) != normalize_name(config["company"]["name"]) or vat != config["company"]["vat"]:
        raise ReadError("wrong_company", "Il file non appartiene a General Copper SRL.")
    containers = root.findall("Documents")
    if len(containers) != 1 or len(root.findall("Company")) != 1:
        raise ReadError("wrong_format", "Struttura dell'export inattesa.")
    documents, seen = [], set()
    for node in containers[0]:
        if node.tag != "Document":
            raise ReadError("wrong_format", "Elemento inatteso nell'elenco documenti.")
        kind = xml_text(node, "DocumentType") or "C"
        if kind not in DOC_TYPES:
            raise ReadError("unknown_type", "Tipo di documento non riconosciuto.")
        date = date_value(node, "Date", required=True)
        num = xml_text(node, "Number")
        if not num or len(num) > 64:
            raise ReadError("missing_number", "Un documento non ha un numero valido.")
        numbering, warehouse = xml_text(node, "Numbering"), xml_text(node, "Warehouse")
        identity = [kind, date, num, numbering, warehouse]
        key = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()
        if key in seen:
            raise ReadError("duplicate_document", "L'export contiene documenti con identità duplicata.")
        seen.add(key)
        rows = []
        for index, row in enumerate(node.findall("./Rows/Row")):
            rows.append({"index": index + 1, "code": xml_text(row, "Code"),
                         "description": xml_text(row, "Description"), "quantity": number(row, "Qty"),
                         "unit": xml_text(row, "Um"), "price": number(row, "Price"),
                         "discounts": xml_text(row, "Discounts"), "total": number(row, "Total")})
        payments = [{"date": date_value(p, "Date"), "amount": number(p, "Amount"),
                     "paid": boolean(p, "Paid"), "advance": boolean(p, "Advance")}
                    for p in node.findall("./Payments/Payment")]
        documents.append({"id": key, "type": kind, "date": date, "number": num,
                          "numbering": numbering, "warehouse": warehouse,
                          "customer_code": xml_text(node, "CustomerCode"),
                          "customer_name": xml_text(node, "CustomerName"),
                          "expected_date": date_value(node, "ExpectedConclusionDate"),
                          "agent": xml_text(node, "SalesAgent"),
                          "price_list": xml_text(node, "PriceList"),
                          "prices_include_vat": boolean(node, "PricesIncludeVat"),
                          "comment": xml_text(node, "Comment"),
                          "net_total": number(node, "TotalWithoutTax"),
                          "vat_total": number(node, "VatAmount"), "total": number(node, "Total"),
                          "rows": rows, "payments": payments})
    if not documents:
        raise ReadError("empty_export", "Export senza documenti; copia precedente conservata.")
    counts = dict(Counter(d["type"] for d in documents))
    dates = [d["date"] for d in documents]
    return {"company": dict(COMPANY), "documents": documents,
            "summary": {"documents": len(documents), "types": counts,
                        "rows": sum(len(d["rows"]) for d in documents),
                        "payments": sum(len(d["payments"]) for d in documents),
                        "first_document_date": min(dates), "last_document_date": max(dates)},
            "coverage": {"source": "document_export", "inventory": False,
                         "complete_accounting": False,
                         "payment_records_present": any(d["payments"] for d in documents)}}


class Reader:
    def __init__(self, config, read_source=stable_read):
        self.config, self.read_source = config, read_source
        self.storage = config["storage_dir"]
        self.storage.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.gate, self.mutex = threading.Lock(), threading.RLock()
        self.snapshot = None
        self.state = {"last_attempt": None, "last_success": None, "last_error": None,
                      "result": "not_read", "trigger": None}
        previous = self.storage / "latest.json"
        if previous.exists():
            try:
                snap = json.loads(previous.read_text(encoding="utf-8"))
                if snap["company"] == COMPANY and snap["source"]["path"] == str(config["source_file"]):
                    self.snapshot = snap
                    self.state["last_success"] = snap["imported_at"]
                    self.state["result"] = "restored"
            except (OSError, ValueError, KeyError, TypeError):
                self.state["last_error"] = {"code": "cache_invalid", "message": "Copia locale non utilizzabile."}

    def status(self):
        with self.mutex:
            result = copy.deepcopy(self.state)
            snap = self.snapshot
            result.update({"version": VERSION, "company": COMPANY, "busy": self.gate.locked(),
                           "interval_seconds": self.config["interval_seconds"],
                           "acquisition": "existing_export_file", "danea_export_connected": False,
                           "has_snapshot": snap is not None})
            if snap:
                age = max(0, time.time() - snap["source"]["modified_timestamp"])
                result.update({"hash": snap["source"]["sha256"], "summary": snap["summary"],
                               "source_modified_at": snap["source"]["modified_at"],
                               "source_age_seconds": int(age),
                               "stale": age > self.config["stale_after_seconds"],
                               "coverage": snap["coverage"]})
            else:
                result["stale"] = True
            return result

    def get_snapshot(self):
        with self.mutex:
            return self.snapshot

    def refresh(self, trigger="manual", reserved=False):
        if not reserved and not self.gate.acquire(blocking=False):
            return {"result": "busy"}
        try:
            with FileLock(self.storage / "read.lock"):
                with self.mutex:
                    self.state.update(last_attempt=utc(), trigger=trigger)
                data, modified = self.read_source(self.config)
                parsed = parse_documents(data, self.config)
                with self.mutex:
                    old = self.snapshot
                if old:
                    for kind, count in old["summary"]["types"].items():
                        if parsed["summary"]["types"].get(kind, 0) < count * self.config["minimum_retained_ratio"]:
                            raise ReadError("coverage_drop", "L'export contiene molti meno documenti: verificare i filtri di Danea.")
                digest = hashlib.sha256(data).hexdigest()
                unchanged = bool(old and old["source"]["sha256"] == digest and
                                 old["source"]["modified_timestamp"] == modified)
                if not unchanged:
                    parsed.update({"schema_version": 1, "imported_at": utc(),
                                   "source": {"path": str(self.config["source_file"]), "sha256": digest,
                                              "modified_at": utc(modified), "modified_timestamp": modified}})
                    atomic_json(self.storage / "latest.json", parsed)
                    with self.mutex:
                        self.snapshot = parsed
                with self.mutex:
                    self.state.update(last_success=utc(), last_error=None,
                                      result="unchanged" if unchanged else "updated")
                return {"result": self.state["result"]}
        except ReadError as error:
            with self.mutex:
                self.state.update(result="busy" if error.code == "busy" else "failed",
                                  last_error={"code": error.code, "message": str(error)})
            return {"result": self.state["result"], "error": error.code}
        except Exception:
            with self.mutex:
                self.state.update(result="failed", last_error={"code": "read_failed",
                                  "message": "Lettura non completata; copia precedente conservata."})
            return {"result": "failed", "error": "read_failed"}
        finally:
            self.gate.release()

    def request_refresh(self):
        if not self.gate.acquire(blocking=False):
            return False
        threading.Thread(target=self.refresh, kwargs={"trigger": "manual", "reserved": True}, daemon=True).start()
        return True


def make_handler(reader, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # No customer data, URLs or tokens in access logs.

        def send(self, code, body, content_type="application/json; charset=utf-8", extra=None):
            payload = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            for name, value in {"Content-Type": content_type, "Content-Length": str(len(payload)),
                                "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                                "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
                                **(extra or {})}.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(payload)

        def permitted_origin(self):
            hosts = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
            if self.headers.get("Host") not in hosts:
                return False
            origin = self.headers.get("Origin")
            return origin is None or origin in {"http://" + host for host in hosts}

        def authorized(self):
            return self.permitted_origin() and hmac.compare_digest(
                self.headers.get("Authorization", ""), "Bearer " + token)

        def do_GET(self):
            path = urlsplit(self.path).path
            if not self.permitted_origin():
                return self.send(403, {"error": "origin_denied"})
            if path == "/":
                nonce = secrets.token_urlsafe(24)
                template = Path(__file__).with_name("index.html").read_text(encoding="utf-8")
                body = template.replace("__TOKEN__", token).replace("__NONCE__", nonce).encode()
                csp = f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
                return self.send(200, body, "text/html; charset=utf-8", {"Content-Security-Policy": csp})
            if not self.authorized():
                return self.send(401, {"error": "unauthorized"})
            if path == "/status":
                return self.send(200, reader.status())
            if path == "/snapshot":
                snap = reader.get_snapshot()
                return self.send(200 if snap else 503, snap or {"error": "no_valid_snapshot"})
            return self.send(404, {"error": "not_found"})

        def do_POST(self):
            if not self.authorized():
                return self.send(401, {"error": "unauthorized"})
            if self.path != "/refresh":
                return self.send(404, {"error": "not_found"})
            if self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0":
                return self.send(400, {"error": "body_not_allowed"})
            accepted = reader.request_refresh()
            return self.send(202 if accepted else 200, {"result": "accepted" if accepted else "busy"})

    return Handler


def serve(reader):
    token_file = reader.storage / "access.token"
    if token_file.exists():
        token = token_file.read_text().strip()
    else:
        token = secrets.token_urlsafe(32)
        fd = os.open(token_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(token)
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,100}", token):
        raise ReadError("configuration", "Token locale non valido.")
    with FileLock(reader.storage / "service.lock"):
        server = ThreadingHTTPServer(("127.0.0.1", reader.config["port"]), make_handler(reader, token))
        server.daemon_threads = True
        stop = threading.Event()
        def scheduled():
            while not stop.is_set():
                reader.refresh("scheduled")
                if stop.wait(reader.config["interval_seconds"]):
                    break
        worker = threading.Thread(target=scheduled, daemon=True)
        worker.start()
        print(f"Portale locale: http://127.0.0.1:{server.server_port}", flush=True)
        print("Lettura del file esportato. Esportazione automatica da Danea non collegata.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            server.server_close()
            worker.join(timeout=35)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["init", "check", "read", "refresh", "serve"])
    parser.add_argument("--config", default="config.json")
    parser.add_argument("--source")
    parser.add_argument("--interval", type=int, default=600)
    args = parser.parse_args(argv)
    if args.command == "init":
        if not args.source:
            parser.error("init richiede --source con il file XML dedicato")
        target = Path(args.config).resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        config = {"company": COMPANY, "source_file": str(Path(args.source).resolve()),
                  "storage_dir": "state", "interval_seconds": args.interval,
                  "stale_after_seconds": 1800, "settle_seconds": 2,
                  "max_bytes": 67108864, "minimum_retained_ratio": 0.8, "port": 8786}
        validate_config(copy.deepcopy(config), target)
        with target.open("x", encoding="utf-8") as handle:
            json.dump(config, handle, ensure_ascii=False, indent=2)
        print("Configurazione creata. Nessun servizio o esportazione avviati.")
        return 0
    config = load_config(args.config)
    if args.command == "refresh":
        from urllib.request import Request, urlopen
        token = (config["storage_dir"] / "access.token").read_text().strip()
        request = Request(f"http://127.0.0.1:{config['port']}/refresh", data=b"", method="POST",
                          headers={"Authorization": "Bearer " + token})
        with urlopen(request, timeout=5) as response:
            print(response.read(4096).decode())
        return 0
    if args.command == "check":
        data, modified = stable_read(config)
        result = parse_documents(data, config)
        print(json.dumps({"company": result["company"], "summary": result["summary"],
                          "source_modified_at": utc(modified), "coverage": result["coverage"]}, ensure_ascii=False))
        return 0
    reader = Reader(config)
    if args.command == "read":
        with FileLock(reader.storage / "service.lock"):
            result = reader.refresh()
        print(json.dumps({**result, "status": reader.status()}, ensure_ascii=False))
        return 0 if result["result"] in {"updated", "unchanged"} else 2
    serve(reader)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ReadError, OSError, ValueError, KeyError) as error:
        print(f"Avvio non completato: {error}", file=sys.stderr)
        sys.exit(2)
