"""Milap backend: voice-first job matching for daily-wage workers.

Flask + SQLite locally, Postgres (DATABASE_URL, e.g. Neon on Vercel) when deployed. The browser (or a telephony webhook such as Twilio/Exotel)
does speech-to-text and text-to-speech; this API holds jobs, workers,
matching, the SMS outbox and the trust loop (end-of-day check-in).
"""
import html
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone

import requests
from flask import Flask, Response, g, jsonify, request
from werkzeug.middleware.proxy_fix import ProxyFix

app = Flask(__name__, static_folder="static", static_url_path="")
app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)  # correct https links behind Vercel / any proxy

# Postgres when DATABASE_URL (or Vercel/Neon's POSTGRES_URL) is set; otherwise a local SQLite file.
DATABASE_URL = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or ""
USE_PG = DATABASE_URL.startswith(("postgres://", "postgresql://"))
ON_VERCEL = bool(os.environ.get("VERCEL"))
app.config["DB_PATH"] = os.environ.get(
    "MILAP_DB", "/tmp/milap.db" if ON_VERCEL else os.path.join(os.path.dirname(os.path.abspath(__file__)), "milap.db")
)

SKILL_ROMAN = {
    "painter": "Painter",
    "electrician": "Electrician",
    "loader": "Loader",
    "driver": "Driver",
    "mali": "Mali",
    "mason": "Raj mistri",
    "helper": "Mazdoor",
    "domestic": "Ghar ka kaam",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS employers (
  phone TEXT PRIMARY KEY, name TEXT, verified INTEGER DEFAULT 0,
  good INTEGER DEFAULT 0, total INTEGER DEFAULT 0,
  paid_ok INTEGER DEFAULT 0, paid_total INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, employer_phone TEXT, skill TEXT, place TEXT,
  wage INTEGER, start_hour INTEGER, days INTEGER, headcount INTEGER, filled INTEGER DEFAULT 0,
  address TEXT, created REAL
);
CREATE TABLE IF NOT EXISTS workers (
  phone TEXT PRIMARY KEY, name TEXT, skill TEXT, place TEXT,
  rating REAL DEFAULT 4.0, available INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, worker_phone TEXT,
  status TEXT, created REAL, code TEXT, paid INTEGER
);
CREATE TABLE IF NOT EXISTS sms (
  id INTEGER PRIMARY KEY AUTOINCREMENT, to_phone TEXT, body TEXT, ts REAL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT, note TEXT, ts REAL
);
"""

KNOWN_PLACES = {
    "noida62": "Sector 62 Noida", "azadpur": "Azadpur Mandi", "laxmi": "Laxmi Nagar", "agra": "Agra",
    "bhopal": "Bhopal", "ameerpet": "Ameerpet", "howrah": "Howrah", "patna": "Patna", "lanka": "Lanka Varanasi",
}


def skill_label(skill):
    """Known trades have a Roman-Hindi name; any other trade is shown as spoken."""
    return SKILL_ROMAN.get(skill) or (skill or "").title()


def place_label(key):
    return KNOWN_PLACES.get(key) or (key or "").title()


def _lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def resolve_place(db, place):
    """Places are free text. Match a spoken place to one already used by real jobs/workers
    ("azadpoor" -> "azadpur"); otherwise it is a new place. Never guesses loosely (<=25% edits)."""
    place = (place or "").strip().lower()
    known = {r[0] for r in db.execute("SELECT place FROM jobs UNION SELECT place FROM workers") if r[0]}
    if place in known or len(place) < 4:
        return place
    best, score = place, 0.26
    for k in known:
        r = _lev(place, k) / max(len(place), len(k))
        if r < score:
            best, score = k, r
    return best


class Row(dict):
    """Row that works by name (row["wage"]) and by position (row[0]), like sqlite3.Row."""

    def __getitem__(self, k):
        return list(self.values())[k] if isinstance(k, int) else dict.__getitem__(self, k)


def _pg_rows(cursor):
    cols = [c.name for c in cursor.description] if cursor.description else []
    return lambda values: Row(zip(cols, values))


class PgDB:
    """Tiny adapter so the same SQL runs on Postgres (psycopg 3): ? placeholders, dict-like rows."""

    def __init__(self, url):
        import psycopg  # imported lazily so SQLite-only runs do not need it

        self.conn = psycopg.connect(url, connect_timeout=10)

    def execute(self, sql, params=()):
        cur = self.conn.cursor(row_factory=_pg_rows)
        cur.execute(sql.replace("?", "%s"), params or None)
        return cur

    def commit(self):
        self.conn.commit()

    def close(self):
        self.conn.close()


def schema_sql():
    if not USE_PG:
        return SCHEMA
    return SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY").replace(" REAL", " DOUBLE PRECISION")


def insert_id(db, sql, params):
    if USE_PG:
        return db.execute(sql + " RETURNING id", params).fetchone()["id"]
    return db.execute(sql, params).lastrowid


def get_db():
    if "db" not in g:
        if USE_PG:
            g.db = PgDB(DATABASE_URL)
        else:
            g.db = sqlite3.connect(app.config["DB_PATH"])
            g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


TABLES = ("employers", "jobs", "workers", "matches", "sms", "reports")


def init_db(reset=False):
    """Schema only. There is no seed data: every job, worker and employer comes from a real call."""
    if USE_PG:
        db = PgDB(DATABASE_URL)
        try:
            db.execute("SELECT pg_advisory_xact_lock(7342)")  # concurrent cold starts must not race
            if reset:
                for t in TABLES:
                    db.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
            for stmt in schema_sql().split(";"):
                if stmt.strip():
                    db.execute(stmt)
            db.commit()
        finally:
            db.close()
        return
    path = app.config["DB_PATH"]
    if reset and os.path.exists(path):
        os.remove(path)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    for tbl, col, typ in (("employers", "paid_ok", "INTEGER DEFAULT 0"), ("employers", "paid_total", "INTEGER DEFAULT 0"),
                          ("matches", "code", "TEXT"), ("matches", "paid", "INTEGER")):
        try:
            db.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {typ}")
        except sqlite3.OperationalError:
            pass
    db.commit()
    db.close()


def rating_of(emp):
    return round(5 * (emp["good"] + 4) / (emp["total"] + 5), 1)


def job_dict(db, row):
    emp = db.execute("SELECT * FROM employers WHERE phone=?", (row["employer_phone"],)).fetchone()
    return {
        "id": row["id"],
        "skill": row["skill"],
        "place": row["place"],
        "wage": row["wage"],
        "start_hour": row["start_hour"],
        "days": row["days"],
        "headcount": row["headcount"],
        "filled": row["filled"],
        "address": row["address"],
        "employer_name": emp["name"] if emp else "",
        "employer_phone": row["employer_phone"],
        "place_label": place_label(row["place"]),
        # "trusted" is earned from real check-ins, not a flag we set
        "verified": bool(emp and emp["total"] >= 3 and emp["good"] / emp["total"] >= 0.8),
        "rating": rating_of(emp) if emp else 4.0,
        "pay_pct": round(100 * emp["paid_ok"] / emp["paid_total"]) if emp and emp["paid_total"] else None,
        "paid_total": emp["paid_total"] if emp else 0,
    }


def send_sms(db, to_phone, body):
    # Prototype: SMS goes to an outbox table shown in the UI.
    # Swap this for Twilio / MSG91 / Exotel in production.
    db.execute("INSERT INTO sms (to_phone, body, ts) VALUES (?,?,?)", (to_phone, body, time.time()))


def when(hour):
    part = "subah" if hour < 12 else "dopahar" if hour < 16 else "shaam"
    h = hour if hour <= 12 else hour - 12
    return f"{part} {h} baje"


@app.get("/api/jobs")
def search_jobs():
    db = get_db()
    skill = request.args.get("skill", "")
    place = resolve_place(db, request.args.get("place", ""))
    try:
        days = max(1, min(int(request.args.get("days", 1) or 1), 30))
    except (TypeError, ValueError):
        days = 1
    rows = db.execute(
        "SELECT * FROM jobs WHERE skill=? AND place=? AND filled<headcount AND created>?",
        (skill, place, time.time() - 48 * 3600),
    ).fetchall()
    jobs = [job_dict(db, r) for r in rows]
    # Best duration fit first, then verified employers, then wage.
    jobs.sort(key=lambda j: (j["days"] < days, not j["verified"], -j["wage"]))
    return jsonify(jobs[:2])


@app.post("/api/jobs")
def post_job():
    db = get_db()
    d = request.get_json(force=True)
    phone = d.get("phone") or "9000000099"
    if not db.execute("SELECT 1 FROM employers WHERE phone=?", (phone,)).fetchone():
        db.execute(
            "INSERT INTO employers (phone,name,verified,good,total) VALUES (?,?,0,0,0)",
            (phone, d.get("name") or "New employer"),
        )
    try:
        wage = int(d["wage"])
        head = max(1, min(int(d.get("headcount", 1)), 20))
    except (KeyError, TypeError, ValueError):
        return jsonify({"error": "wage and headcount must be numbers"}), 400
    place = resolve_place(db, d.get("place", ""))
    skill = str(d.get("skill") or "").strip().lower()
    if not re.fullmatch(r"[a-z][a-z \-]{1,29}", skill) or not place or not 200 <= wage <= 3000:
        return jsonify({"error": "invalid skill or wage"}), 400
    new_id = insert_id(
        db,
        "INSERT INTO jobs (employer_phone,skill,place,wage,start_hour,days,headcount,address,created)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (phone, skill, place, wage, int(d.get("start_hour", 8)), int(d.get("days", 1)),
         head, d.get("address", "Employer will share"), time.time()),
    )
    db.commit()
    job = job_dict(db, db.execute("SELECT * FROM jobs WHERE id=?", (new_id,)).fetchone())
    workers = db.execute(
        "SELECT * FROM workers WHERE skill=? AND place=? AND available=1 ORDER BY rating DESC LIMIT ?",
        (skill, place, head),
    ).fetchall()
    return jsonify({"job": job, "workers": [dict(w) for w in workers]})


@app.post("/api/dispatch")
def dispatch():
    db = get_db()
    d = request.get_json(force=True)
    job = db.execute("SELECT * FROM jobs WHERE id=?", (d["job_id"],)).fetchone()
    if not job:
        return jsonify({"error": "job not found"}), 404
    emp = db.execute("SELECT * FROM employers WHERE phone=?", (job["employer_phone"],)).fetchone()
    workers = db.execute(
        "SELECT * FROM workers WHERE skill=? AND place=? AND available=1 ORDER BY rating DESC LIMIT ?",
        (job["skill"], job["place"], job["headcount"]),
    ).fetchall()
    for w in workers:
        send_sms(
            db, w["phone"],
            f"Milap: {skill_label(job['skill'])} ka kaam, Rs {job['wage']}/din, {when(job['start_hour'])}. "
            f"Pata: {job['address']}. Malik: {emp['name']} {emp['phone']}.",
        )
        db.execute(
            "INSERT INTO matches (job_id, worker_phone, status, created) VALUES (?,?,?,?)",
            (job["id"], w["phone"], "offered", time.time()),
        )
    db.commit()
    return jsonify({"sent": len(workers)})


@app.post("/api/accept")
def accept():
    db = get_db()
    d = request.get_json(force=True)
    job = db.execute("SELECT * FROM jobs WHERE id=?", (d["job_id"],)).fetchone()
    phone = d["phone"]
    if not job:
        return jsonify({"error": "job not found"}), 404
    if db.execute(
        "SELECT 1 FROM matches WHERE job_id=? AND worker_phone=? AND status='accepted'",
        (job["id"], phone),
    ).fetchone():
        return jsonify({"error": "already accepted"}), 409
    # Atomic: the filled<headcount check and the increment happen in one statement,
    # so two workers accepting the last seat at the same moment can never both get in.
    cur = db.execute("UPDATE jobs SET filled=filled+1 WHERE id=? AND filled<headcount", (job["id"],))
    if getattr(cur, "rowcount", 0) == 0:
        return jsonify({"error": "job filled"}), 409
    code = new_code(db)
    db.execute(
        "INSERT INTO matches (job_id, worker_phone, status, created, code) VALUES (?,?,?,?,?)",
        (job["id"], phone, "accepted", time.time(), code),
    )
    jd = job_dict(db, job)
    link = request.url_root.rstrip("/") + "/p/" + code
    send_sms(
        db, phone,
        f"Milap: Kaam pakka! {skill_label(jd['skill'])}, Rs {jd['wage']}/din, {when(jd['start_hour'])}. "
        f"Pata: {jd['address']}. Malik: {jd['employer_name']} {jd['employer_phone']}. "
        f"Rating {jd['rating']}/5. Pakki parchi (paisa ka saboot): {link}",
    )
    send_sms(
        db, jd["employer_phone"],
        f"Milap: Ek {skill_label(jd['skill'])} aapke kaam ke liye aa raha hai (worker {phone[-4:]}). Parchi: {link}",
    )
    db.commit()
    return jsonify(jd)


@app.post("/api/checkin")
def checkin():
    db = get_db()
    d = request.get_json(force=True)
    m = db.execute(
        "SELECT * FROM matches WHERE worker_phone=? AND status='accepted' ORDER BY id DESC LIMIT 1",
        (d["phone"],),
    ).fetchone()
    if not m:
        return jsonify({"updated": False})
    got = bool(d.get("got_work"))
    paid = d.get("paid")
    db.execute(
        "UPDATE matches SET status=?, paid=? WHERE id=?",
        ("worked" if got else "noshow", (1 if paid else 0) if (got and paid is not None) else None, m["id"]),
    )
    job = db.execute("SELECT * FROM jobs WHERE id=?", (m["job_id"],)).fetchone()
    db.execute(
        "UPDATE employers SET good=good+?, total=total+1 WHERE phone=?",
        (1 if got else 0, job["employer_phone"]),
    )
    if got and paid is not None:
        db.execute(
            "UPDATE employers SET paid_ok=paid_ok+?, paid_total=paid_total+1 WHERE phone=?",
            (1 if paid else 0, job["employer_phone"]),
        )
        if not paid:  # unpaid wages go straight to a human callback
            db.execute(
                "INSERT INTO reports (phone, note, ts) VALUES (?,?,?)",
                (d["phone"], f"UNPAID: job {job['id']} employer {job['employer_phone']}", time.time()),
            )
    db.commit()
    return jsonify({"updated": True})


@app.post("/api/available")
def available():
    """Worker found no job: remember them so employers can match them later."""
    db = get_db()
    d = request.get_json(force=True)
    d["place"] = resolve_place(db, d["place"])
    db.execute(
        "INSERT INTO workers (phone,name,skill,place,rating) VALUES (?,?,?,?,4.0)"
        " ON CONFLICT(phone) DO UPDATE SET skill=excluded.skill, place=excluded.place, available=1",
        (d["phone"], "Caller " + d["phone"][-4:], d["skill"], d["place"]),
    )
    db.commit()
    return jsonify({"ok": True})


@app.post("/api/report")
def report():
    db = get_db()
    d = request.get_json(force=True)
    db.execute(
        "INSERT INTO reports (phone, note, ts) VALUES (?,?,?)", (d.get("phone", ""), d.get("note", ""), time.time())
    )
    db.commit()
    return jsonify({"callback": True})


@app.get("/api/sms")
def sms_log():
    db = get_db()
    phone = request.args.get("phone")
    if phone:
        rows = db.execute("SELECT * FROM sms WHERE to_phone=? ORDER BY id DESC LIMIT 12", (phone,)).fetchall()
    else:
        rows = db.execute("SELECT * FROM sms ORDER BY id DESC LIMIT 12").fetchall()
    return jsonify([dict(r) for r in rows])


@app.get("/api/rate")
def market_rate():
    """Median posted day-wage for a trade in a place, from live data (no made-up official figures)."""
    db = get_db()
    skill = request.args.get("skill", "")
    place = resolve_place(db, request.args.get("place", ""))
    wages = sorted(
        r["wage"] for r in db.execute("SELECT wage FROM jobs WHERE skill=? AND place=?", (skill, place))
    )
    if len(wages) < 2:
        return jsonify({"median": None, "n": len(wages)})
    mid = len(wages) // 2
    median = wages[mid] if len(wages) % 2 else (wages[mid - 1] + wages[mid]) // 2
    return jsonify({"median": int(round(median / 50.0) * 50), "n": len(wages)})


@app.post("/api/missedcall")
def missedcall():
    """Feature-phone entry point: a free missed call makes Milap ring back."""
    db = get_db()
    d = request.get_json(force=True, silent=True) or {}
    phone = str(d.get("phone") or "9100000000")
    send_sms(db, phone, "Milap: Aapki missed call mili. Hum abhi aapko wapas call kar rahe hain, free.")
    db.commit()
    return jsonify({"callback": True})


@app.post("/api/reset")
def reset():
    """Wipe everything (new demo). Set ALLOW_RESET=0 to disable on a public deployment."""
    if os.environ.get("ALLOW_RESET", "0") != "1":
        return jsonify({"error": "reset disabled"}), 403
    init_db(reset=True)
    return jsonify({"ok": True})


@app.get("/api/employer")
def employer_info():
    """An employer's payment record, read aloud to workers and warned to the employer themselves."""
    db = get_db()
    emp = db.execute("SELECT * FROM employers WHERE phone=?", (request.args.get("phone", ""),)).fetchone()
    if not emp:
        return jsonify({"pay_pct": None, "paid_total": 0})
    pct = round(100 * emp["paid_ok"] / emp["paid_total"]) if emp["paid_total"] else None
    return jsonify({"pay_pct": pct, "paid_total": emp["paid_total"], "rating": rating_of(emp)})


CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I, easy to read out over a phone


def new_code(db):
    while True:
        c = "".join(secrets.choice(CODE_CHARS) for _ in range(6))
        if not db.execute("SELECT 1 FROM matches WHERE code=?", (c,)).fetchone():
            return c


def mask(phone):
    return "XXXXXX" + (phone or "")[-4:]


@app.get("/p/<code>")
def parchi(code):
    """Pakki parchi: a public, shareable receipt of the verbal agreement and whether the wage was paid."""
    db = get_db()
    m = db.execute("SELECT * FROM matches WHERE code=?", (code.upper(),)).fetchone()
    if not m:
        return Response("Parchi nahi mili.", status=404)
    job = db.execute("SELECT * FROM jobs WHERE id=?", (m["job_id"],)).fetchone()
    jd = job_dict(db, job)
    ist = timezone(timedelta(hours=5, minutes=30))
    when_txt = datetime.fromtimestamp(m["created"], ist).strftime("%d %b %Y, %I:%M %p IST")
    worked = {"accepted": ("Baaki", "wait"), "worked": ("Kaam hua", "ok"), "noshow": ("Worker nahi aaya", "bad")}[m["status"]]
    paid = ("Baaki (shaam ke check-in mein pata chalega)", "wait") if m["paid"] is None else (
        ("Poora mila", "ok") if m["paid"] == 1 else ("NAHI MILA. Milap team follow-up kar rahi hai", "bad"))
    e = html.escape
    page = f"""<!doctype html><html lang="hi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Milap Pakki Parchi {e(m['code'])}</title><style>
body{{margin:0;background:#f6ecdb;font:17px/1.45 "Segoe UI",system-ui,"Noto Sans Devanagari",sans-serif;color:#1c2452;display:flex;justify-content:center;padding:18px}}
.c{{max-width:440px;width:100%;background:#fffaf0;border:2px dashed #c9b384;border-radius:8px 8px 22px 22px;padding:20px}}
h1{{margin:0;font-size:30px}} small{{color:#7b7566}} .big{{font-size:34px;font-weight:800;margin:10px 0 2px}}
.r{{display:flex;justify-content:space-between;gap:12px;border-top:1px solid #e6d7bb;padding:9px 0}} .r b{{text-align:right}}
.ok{{color:#2b7a4b}} .bad{{color:#d8432e}} .wait{{color:#c27d00}} .foot{{margin-top:14px;font-size:13px;color:#7b7566}}
</style></head><body><div class="c">
<small>MILAP · PAKKI PARCHI</small><h1>मिलाप</h1>
<div class="big">Rs {jd['wage']} / din</div><small>{e(skill_label(jd['skill']))} · {e(jd['place_label'])} · {jd['days']} din</small>
<div class="r"><span>Malik</span><b>{e(jd['employer_name'])} ({mask(jd['employer_phone'])})</b></div>
<div class="r"><span>Worker</span><b>{mask(m['worker_phone'])}</b></div>
<div class="r"><span>Tay hua</span><b>{e(when_txt)}</b></div>
<div class="r"><span>Kaam</span><b class="{worked[1]}">{worked[0]}</b></div>
<div class="r"><span>Paisa</span><b class="{paid[1]}">{paid[0]}</b></div>
<div class="foot">Parchi code <b>{e(m['code'])}</b>. Ye bolchal ke wage ka likhit saboot hai. Vivaad ho to ye link dikhaiye.</div>
</div></body></html>"""
    return Response(page, mimetype="text/html")


@app.get("/api/stats")
def stats():
    db = get_db()
    one = lambda q: db.execute(q).fetchone()[0]
    return jsonify({
        "jobs": one("SELECT COUNT(*) FROM jobs"),
        "workers_waiting": one("SELECT COUNT(*) FROM workers WHERE available=1"),
        "placed": one("SELECT COUNT(*) FROM matches WHERE status IN ('accepted','worked')"),
        "unpaid_flagged": one("SELECT COUNT(*) FROM reports WHERE note LIKE 'UNPAID:%'"),
    })


@app.get("/api/board")
def board():
    db = get_db()
    rows = db.execute("SELECT * FROM jobs ORDER BY id DESC LIMIT 12").fetchall()
    return jsonify([job_dict(db, r) for r in rows])


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "db": "postgres" if USE_PG else "sqlite", "persistent": USE_PG or not ON_VERCEL})


# ----- Gnani voice (optional). The key stays on the server; without it the browser's own speech is used. -----
GNANI_BASE = "https://api.vachana.ai"
GNANI_VOICE = os.environ.get("GNANI_VOICE", "Shivani")  # a timbre-v3.0 voice


def gnani_key():
    return os.environ.get("GNANI_API_KEY", "")


def gnani_post(path, timeout=20, **kw):
    """Call Gnani. Returns the response, or None on any failure (the browser then falls back)."""
    try:
        r = requests.post(GNANI_BASE + path, headers={"X-API-Key-ID": gnani_key()}, timeout=timeout, **kw)
        r.raise_for_status()
        return r
    except requests.RequestException as err:
        body = err.response.text[:300] if err.response is not None else ""
        app.logger.warning("Gnani %s failed: %s %s", path, err, body)
        return None


@app.get("/api/voice")
def voice_status():
    return jsonify({"gnani": bool(gnani_key())})


@app.post("/api/stt")
def speech_to_text():
    if not gnani_key():
        return jsonify({"error": "gnani not configured"}), 503
    audio = request.files.get("audio")
    data = audio.read(1_000_001) if audio else b""
    if not data or len(data) > 1_000_000:  # about 30 s of 16 kHz mono
        return jsonify({"error": "audio missing or too long"}), 400
    # any Indian language (or English) is recognised; fall back to Hindi if auto-detect is refused
    r = (gnani_post("/stt/v3", files={"audio_file": ("speech.wav", data, "audio/wav")},
                    data={"language_code": "indic-auto", "model": "prisma-v3.0"})
         or gnani_post("/stt/v3", files={"audio_file": ("speech.wav", data, "audio/wav")},
                       data={"language_code": "hi-IN"}))
    if r is None:
        return jsonify({"error": "speech service failed"}), 502
    return jsonify({"text": r.json().get("transcript", "")})


EVON_MODELS = [m for m in (os.environ.get("GNANI_LLM_MODEL"), "evon-v3.5", "gnani-evon-3.5") if m]
SKILL_IDS = list(SKILL_ROMAN)
TTS_LANGS = ("hi-IN", "en-IN", "ta-IN", "te-IN", "kn-IN", "ml-IN", "mr-IN", "bn-IN", "gu-IN", "pa-IN")
ASKED = {
    "role": "whether they want to find work or give work",
    "skill": "what kind of work", "place": "where (city or area)", "days": "for how many days",
    "wage": "how much per day", "count": "how many workers",
    "confirm": "a yes/no confirmation", "confirm_wage": "a yes/no confirmation of the wage",
    "confirm_post": "a yes/no confirmation", "nudge": "a yes/no", "dispatch": "a yes/no",
    "confirm_pick": "a yes/no", "pick": "which of two jobs (first or second)",
    "checkin": "did you get the work (yes/no)", "checkin_pay": "were you paid in full (yes/no)",
}
EVON_PROMPT = """You read what a caller said to a voice service that matches daily-wage workers in India with employers.
The caller may speak any language (Hindi, English, Hinglish, Tamil, Bengali, Marathi, Telugu...) in any script, with spelling mistakes from speech recognition.
Answer with ONE JSON object and nothing else. Use null for anything not said. Keys:
"role": "worker" if they want to find work, "employer" if they want to hire or post work
"skill": the trade, as a short lowercase English name (1-3 words). Known trades already in the system: %(skills)s. If what they said means the same as one of these (painting, putai, rang-rogan = painter; raj mistri, tiles, bricks = mason; bijli, wiring = electrician; bagwan = mali), use that exact word. Otherwise name the new trade yourself (for example plumber, welder, carpenter, tile fitter).
"place": city or area as said, in lowercase English letters, without words like "mein" or "in". Places already in the system: %(places)s. Use the exact existing spelling if it is the same place.
"days": whole number of days (today=1, a week=7, a month=30)
"wage": whole rupees per day (spoken numbers become digits: "saat sau pachaas"=750, "do hazaar"=2000)
"count": number of workers
"answer": "yes" or "no" if they agree or refuse, in any language
"pick": 1 or 2 if they choose the first or second option
"repeat": true if they ask to hear it again
"lang": BCP-47 code of the language they spoke: hi-IN, en-IN, ta-IN, te-IN, kn-IN, ml-IN, mr-IN, bn-IN, gu-IN or pa-IN (the closest one; Bhojpuri, Awadhi, Maithili, Haryanvi, Rajasthani etc. are hi-IN)
The caller was just asked: %(asked)s."""


def known_vocab():
    db = get_db()
    skills = {r[0] for r in db.execute("SELECT skill FROM jobs UNION SELECT skill FROM workers") if r[0]}
    places = {r[0] for r in db.execute("SELECT place FROM jobs UNION SELECT place FROM workers") if r[0]}
    return ", ".join(sorted(skills | set(SKILL_IDS))), ", ".join(sorted(places)[:60]) or "none yet"


def evon_chat(system, user, max_tokens=1500):
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    for model in EVON_MODELS:
        r = gnani_post("/v1/chat/completions", timeout=25, json={
            "model": model, "messages": messages, "temperature": 0, "max_tokens": max_tokens, "stream": False})
        if r is not None:
            try:
                return r.json()["choices"][0]["message"].get("content") or ""
            except (ValueError, KeyError, IndexError, TypeError):
                return None
    return None


def evon_understand(text, step):
    skills, places = known_vocab()
    system = EVON_PROMPT % {"asked": ASKED.get(step, "something"), "skills": skills, "places": places}
    content = evon_chat(system, text)
    if content is None:
        return None
    try:
        found = re.search(r"\{.*\}", content, re.S)
        return json.loads(found.group(0)) if found else None
    except ValueError:
        return None


def clean_understood(raw):
    """Keep only values the rest of the app can safely use."""
    raw = raw if isinstance(raw, dict) else {}

    def num(key, lo, hi):
        try:
            n = round(float(raw.get(key)))
        except (TypeError, ValueError):
            return None
        return n if lo <= n <= hi else None

    place = str(raw.get("place") or "").strip().lower()[:40]
    skill = str(raw.get("skill") or "").strip().lower()
    return {
        "role": raw.get("role") if raw.get("role") in ("worker", "employer") else None,
        "skill": skill if re.fullmatch(r"[a-z][a-z \-]{1,29}", skill) else None,
        "place": place if len(place) >= 2 else None,
        "days": num("days", 1, 30), "wage": num("wage", 200, 3000), "count": num("count", 1, 20),
        "answer": raw.get("answer") if raw.get("answer") in ("yes", "no") else None,
        "pick": num("pick", 1, 2), "repeat": raw.get("repeat") is True,
        "lang": raw.get("lang") if raw.get("lang") in TTS_LANGS else "hi-IN",
    }


@app.post("/api/understand")
def understand():
    """Evon turns whatever the caller said (any language) into fields. Empty result = use the built-in rules."""
    d = request.get_json(force=True, silent=True) or {}
    text = str(d.get("text", "")).strip()[:300]
    if not gnani_key() or not text:
        return jsonify({})
    raw = evon_understand(text, str(d.get("step", "")))
    return jsonify(clean_understood(raw) if raw else {})


SAY_PROMPT = """You are the voice of Milap, a phone service for daily-wage workers in India.
Rewrite the MESSAGE as one short, natural spoken sentence (or two) in the same language, dialect, script and level of formality as the caller's SAMPLE.
Example: if the sample is in Bhojpuri written in Devanagari, answer in Bhojpuri in Devanagari; if it is Hinglish in Roman letters, answer in Hinglish; if it is Tamil, answer in Tamil script.
Keep every number, name, rupee amount and the final question or instruction exactly as meant. Do not add anything. Output only the rewritten text."""


@app.post("/api/say")
def say():
    d = request.get_json(force=True, silent=True) or {}
    message, sample = str(d.get("message", ""))[:500], str(d.get("sample", ""))[:200]
    if not gnani_key() or not message or not sample:
        return jsonify({})
    content = evon_chat(SAY_PROMPT, "SAMPLE: %s\nMESSAGE: %s" % (sample, message), max_tokens=1200)
    text = re.sub(r"<think>.*?</think>", "", content or "", flags=re.S).strip().strip('"')
    return jsonify({"text": text} if 1 <= len(text) <= 600 else {})


@app.post("/api/tts")
def text_to_speech():
    if not gnani_key():
        return jsonify({"error": "gnani not configured"}), 503
    d = request.get_json(force=True, silent=True) or {}
    text = str(d.get("text", "")).strip()
    if not text or len(text) > 600:
        return jsonify({"error": "text missing or too long"}), 400
    lang = d.get("language") if d.get("language") in TTS_LANGS else None
    r = gnani_post("/api/v1/tts/inference", json={
        "text": text,
        "model": "timbre-v3.0",
        "voice": GNANI_VOICE,
        **({"language": lang} if lang else {}),
        "audio_config": {"sample_rate": 16000, "encoding": "linear_pcm", "num_channels": 1,
                         "sample_width": 2, "container": "wav"},
    })
    if r is None:
        return jsonify({"error": "speech service failed"}), 502
    return Response(r.content, mimetype="audio/wav")


@app.get("/")
def index():
    return app.send_static_file("index.html")


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)