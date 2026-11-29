"""Milap backend: voice-first job matching for daily-wage workers.

Flask + SQLite. The browser (or a telephony webhook such as Twilio/Exotel)
does speech-to-text and text-to-speech; this API holds jobs, workers,
matching, the SMS outbox and the trust loop (end-of-day check-in).
"""
import os
import sqlite3
import time

from flask import Flask, g, jsonify, request

app = Flask(__name__, static_folder="static", static_url_path="")
app.config["DB_PATH"] = os.environ.get(
    "MILAP_DB", os.path.join(os.path.dirname(os.path.abspath(__file__)), "milap.db")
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
  status TEXT, created REAL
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


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(app.config["DB_PATH"])
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db(reset=False):
    """Schema only. There is no seed data: every job, worker and employer comes from a real call."""
    path = app.config["DB_PATH"]
    if reset and os.path.exists(path):
        os.remove(path)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    for col in ("paid_ok", "paid_total"):
        try:
            db.execute(f"ALTER TABLE employers ADD COLUMN {col} INTEGER DEFAULT 0")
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
    days = int(request.args.get("days", 1) or 1)
    rows = db.execute(
        "SELECT * FROM jobs WHERE skill=? AND place=? AND filled<headcount", (skill, place)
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
    if d.get("skill") not in SKILL_ROMAN or not place or not 200 <= wage <= 3000:
        return jsonify({"error": "invalid skill or wage"}), 400
    cur = db.execute(
        "INSERT INTO jobs (employer_phone,skill,place,wage,start_hour,days,headcount,address,created)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (phone, d["skill"], place, wage, int(d.get("start_hour", 8)), int(d.get("days", 1)),
         head, d.get("address", "Employer will share"), time.time()),
    )
    db.commit()
    job = job_dict(db, db.execute("SELECT * FROM jobs WHERE id=?", (cur.lastrowid,)).fetchone())
    workers = db.execute(
        "SELECT * FROM workers WHERE skill=? AND place=? AND available=1 ORDER BY rating DESC LIMIT ?",
        (d["skill"], place, head),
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
            f"Milap: {SKILL_ROMAN[job['skill']]} ka kaam, Rs {job['wage']}/din, {when(job['start_hour'])}. "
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
    if not job or job["filled"] >= job["headcount"]:
        return jsonify({"error": "job filled"}), 409
    if db.execute(
        "SELECT 1 FROM matches WHERE job_id=? AND worker_phone=? AND status='accepted'",
        (job["id"], phone),
    ).fetchone():
        return jsonify({"error": "already accepted"}), 409
    db.execute("UPDATE jobs SET filled=filled+1 WHERE id=?", (job["id"],))
    db.execute(
        "INSERT INTO matches (job_id, worker_phone, status, created) VALUES (?,?,?,?)",
        (job["id"], phone, "accepted", time.time()),
    )
    jd = job_dict(db, job)
    send_sms(
        db, phone,
        f"Milap: Kaam pakka! {SKILL_ROMAN[jd['skill']]}, Rs {jd['wage']}/din, {when(jd['start_hour'])}. "
        f"Pata: {jd['address']}. Malik: {jd['employer_name']} {jd['employer_phone']}. "
        f"Rating {jd['rating']}/5.",
    )
    send_sms(
        db, jd["employer_phone"],
        f"Milap: Ek {SKILL_ROMAN[jd['skill']]} aapke kaam ke liye aa raha hai (worker {phone[-4:]}).",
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
    db.execute("UPDATE matches SET status=? WHERE id=?", ("worked" if got else "noshow", m["id"]))
    job = db.execute("SELECT * FROM jobs WHERE id=?", (m["job_id"],)).fetchone()
    db.execute(
        "UPDATE employers SET good=good+?, total=total+1 WHERE phone=?",
        (1 if got else 0, job["employer_phone"]),
    )
    paid = d.get("paid")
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


@app.get("/api/health")
def health():
    return jsonify({"ok": True})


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


@app.post("/api/reset")
def reset():
    init_db(reset=True)
    return jsonify({"ok": True})


@app.get("/")
def index():
    return app.send_static_file("index.html")


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
