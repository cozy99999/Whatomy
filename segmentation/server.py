"""Local labeling service for the viewer. Listens on this computer only.

POST /api/label      body: uint32 header length, JSON {"sizes": [...]}, then the DICOM files
GET  /api/job/<id>   {"state": "running" | "done" | "error", ...}
GET  /api/job/<id>/labels   the raw label volume

Uploaded images are kept in a temporary folder only while a job runs. Results
are kept in memory until the server stops.
"""
import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8765
MAX_BYTES = 2 * 1024**3
WORKER = Path(__file__).resolve().parent / "label.py"

jobs = {}
run_lock = threading.Lock()  # one model run at a time


def run(job, files):
    with run_lock:
        job["started"] = time.time()
        try:
            with tempfile.TemporaryDirectory(prefix="ct-label-") as tmp:
                tmp = Path(tmp)
                (tmp / "in").mkdir()
                for i, data in enumerate(files):
                    (tmp / "in" / f"{i:05d}.dcm").write_bytes(data)
                files.clear()
                process = subprocess.Popen(
                    [sys.executable, str(WORKER), str(tmp / "in"), str(tmp / "labels"), str(tmp / "info.json")],
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                )
                tail = []
                for line in process.stdout:
                    print(line, end="", flush=True)
                    tail = (tail + [line.strip()])[-5:]
                    if line.startswith("STAGE "):
                        job["stage"] = line[6:].strip()
                if process.wait() != 0:
                    raise RuntimeError(" | ".join(t for t in tail if t) or f"exit {process.returncode}")
                job["info"] = json.loads((tmp / "info.json").read_text())
                job["labels"] = (tmp / "labels").read_bytes()
            job["seconds"] = round(time.time() - job["started"])
            job["state"] = "done"
        except Exception as error:  # reported to the viewer
            job["state"] = "error"
            job["error"] = str(error)


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        # A web page from elsewhere cannot send a custom header without a CORS
        # preflight (never granted here); the Host check stops DNS rebinding.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host in ("127.0.0.1", "localhost") and self.headers.get("X-CT-Viewer") == "1":
            return True
        self.send_error(403)
        return False

    def reply(self, body, content_type="application/json", status=200):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not self.allowed():
            return
        length = int(self.headers.get("Content-Length") or 0)
        if self.path != "/api/label" or not 4 < length <= MAX_BYTES:
            return self.send_error(400)
        body = self.rfile.read(length)
        key = hashlib.sha256(body).hexdigest()[:24]
        if key not in jobs or jobs[key]["state"] == "error":
            (size,) = struct.unpack_from("<I", body)
            offset = 4 + size
            files = []
            for n in json.loads(body[4:offset])["sizes"]:
                files.append(body[offset : offset + n])
                offset += n
            if len(files) < 3 or offset != length:
                return self.send_error(400)
            jobs[key] = {"state": "running", "stage": "Waiting"}
            threading.Thread(target=run, args=(jobs[key], files), daemon=True).start()
        self.reply({"id": key})

    def do_GET(self):
        if not self.allowed():
            return
        parts = self.path.strip("/").split("/")
        job = jobs.get(parts[2]) if len(parts) >= 3 and parts[:2] == ["api", "job"] else None
        if job is None:
            return self.send_error(404)
        if len(parts) == 4 and parts[3] == "labels" and job["state"] == "done":
            return self.reply(job["labels"], "application/octet-stream")
        status = {k: job[k] for k in ("state", "stage", "error", "info", "seconds") if k in job}
        if "started" in job and job["state"] == "running":
            status["elapsed"] = round(time.time() - job["started"])
        self.reply(status)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"Labeling service on http://127.0.0.1:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
