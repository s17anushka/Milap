"""Run: python -m unittest tests.test_api   (from the milap folder). No seed data: each test builds its own market."""
import os
import tempfile
import unittest

os.environ["MILAP_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
os.environ["ALLOW_RESET"] = "1"   # other tests exercise the reset endpoint
import app as milap  # noqa: E402


class Api(unittest.TestCase):
    def setUp(self):
        self.c = milap.app.test_client()
        self.c.post("/api/reset")

    def post(self, skill="painter", place="noida62", wage=700, head=1, phone="9000000001", **kw):
        r = self.c.post("/api/jobs", json={"skill": skill, "place": place, "wage": wage, "headcount": head, "phone": phone, **kw})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        return r.get_json()

    def test_starts_empty(self):
        self.assertEqual(self.c.get("/api/board").get_json(), [])
        self.assertEqual(self.c.get("/api/stats").get_json()["jobs"], 0)

    def test_search_orders_best_fit_and_caps_at_two(self):
        for w in (650, 700, 600):
            self.post(wage=w, head=2)
        r = self.c.get("/api/jobs?skill=painter&place=noida62&days=1").get_json()
        self.assertEqual(len(r), 2)
        self.assertEqual(r[0]["wage"], 700)

    def test_any_place_works_and_spoken_variants_match(self):
        self.post(place="azadpur mandi", wage=750)
        self.assertEqual(len(self.c.get("/api/jobs?skill=painter&place=azadpur mandi").get_json()), 1)
        self.assertEqual(len(self.c.get("/api/jobs?skill=painter&place=azadpur mandy").get_json()), 1)  # one letter off
        self.assertEqual(len(self.c.get("/api/jobs?skill=painter&place=agra").get_json()), 0)  # never guesses loosely

    def test_accept_sends_two_sms_and_fills_job(self):
        j = self.post(head=1)["job"]
        self.assertEqual(self.c.post("/api/accept", json={"job_id": j["id"], "phone": "9111111111"}).status_code, 200)
        self.assertEqual(self.c.post("/api/accept", json={"job_id": j["id"], "phone": "9222222222"}).status_code, 409)
        mine = self.c.get("/api/sms?phone=9111111111").get_json()
        self.assertEqual(len(mine), 1)
        self.assertIn("Kaam pakka", mine[0]["body"])
        self.assertTrue(self.c.get("/api/sms?phone=9000000001").get_json())  # employer got theirs

    def test_checkin_builds_rating_and_pay_score(self):
        j = self.post(head=3)["job"]
        for w in ("9111111111", "9222222222"):
            self.c.post("/api/accept", json={"job_id": j["id"], "phone": w})
        self.c.post("/api/checkin", json={"phone": "9111111111", "got_work": True, "paid": True})
        r = self.c.post("/api/checkin", json={"phone": "9222222222", "got_work": True, "paid": False})
        self.assertTrue(r.get_json()["updated"])
        job = self.c.get("/api/board").get_json()[0]
        self.assertEqual(job["pay_pct"], 50)
        stats = self.c.get("/api/stats").get_json()
        self.assertEqual(stats["unpaid_flagged"], 1)  # unpaid wage auto-opens a callback

    def test_trusted_badge_is_earned_not_seeded(self):
        j = self.post(head=5)["job"]
        self.assertFalse(self.c.get("/api/board").get_json()[0]["verified"])
        for i in range(3):
            p = f"91000000{i}"
            self.c.post("/api/accept", json={"job_id": j["id"], "phone": p})
            self.c.post("/api/checkin", json={"phone": p, "got_work": True, "paid": True})
        self.assertTrue(self.c.get("/api/board").get_json()[0]["verified"])

    def test_waiting_worker_is_matched_when_employer_posts(self):
        self.c.post("/api/available", json={"phone": "9555555555", "skill": "mali", "place": "gomti nagar"})
        r = self.post(skill="mali", place="gomti nagr", head=1)  # misspelt on purpose
        self.assertEqual([w["phone"] for w in r["workers"]], ["9555555555"])
        self.assertEqual(self.c.post("/api/dispatch", json={"job_id": r["job"]["id"]}).get_json()["sent"], 1)

    def test_market_rate_uses_live_board(self):
        self.assertIsNone(self.c.get("/api/rate?skill=painter&place=noida62").get_json()["median"])
        self.post(wage=700)
        self.post(wage=650)
        self.assertEqual(self.c.get("/api/rate?skill=painter&place=noida62").get_json()["median"], 700)

    def test_missed_call_rings_back_and_bad_post_is_400(self):
        self.assertTrue(self.c.post("/api/missedcall", json={"phone": "9444444444"}).get_json()["callback"])
        self.assertTrue(any("missed call" in s["body"] for s in self.c.get("/api/sms?phone=9444444444").get_json()))
        self.assertEqual(self.c.post("/api/jobs", json={"skill": "painter", "place": "agra", "wage": "abc"}).status_code, 400)
        self.assertEqual(self.c.post("/api/jobs", json={"skill": "painter", "place": "agra", "wage": 5}).status_code, 400)

    def test_parchi_is_a_public_receipt_that_tracks_payment(self):
        import re
        j = self.post(head=2)["job"]
        self.c.post("/api/accept", json={"job_id": j["id"], "phone": "9111111111"})
        body = self.c.get("/api/sms?phone=9111111111").get_json()[0]["body"]
        code = re.search(r"/p/([A-Z0-9]{6})", body).group(1)
        page = self.c.get("/p/" + code).get_data(as_text=True)
        self.assertIn("Rs 700 / din", page)
        self.assertIn("XXXXXX1111", page)       # phone numbers are masked on the public page
        self.assertNotIn("9111111111", page)
        self.assertIn("Baaki", page)
        self.c.post("/api/checkin", json={"phone": "9111111111", "got_work": True, "paid": False})
        self.assertIn("NAHI MILA", self.c.get("/p/" + code).get_data(as_text=True))
        self.assertEqual(self.c.get("/p/NOPE99").status_code, 404)

    def test_employer_pay_record_endpoint(self):
        self.assertIsNone(self.c.get("/api/employer?phone=9000000001").get_json()["pay_pct"])
        j = self.post()["job"]
        self.c.post("/api/accept", json={"job_id": j["id"], "phone": "9111111111"})
        self.c.post("/api/checkin", json={"phone": "9111111111", "got_work": True, "paid": False})
        self.assertEqual(self.c.get("/api/employer?phone=9000000001").get_json()["pay_pct"], 0)

    def test_last_seat_is_atomic(self):
        j = self.post(head=1)["job"]
        self.assertEqual(self.c.post("/api/accept", json={"job_id": j["id"], "phone": "9111111111"}).status_code, 200)
        # the seat is gone: everyone after that gets 409, in any order
        for p in ("9222222222", "9333333333"):
            self.assertEqual(self.c.post("/api/accept", json={"job_id": j["id"], "phone": p}).status_code, 409)
        self.assertEqual(self.c.get("/api/board").get_json()[0]["filled"], 1)

    def test_stale_jobs_are_not_matched(self):
        import time as _t
        j = self.post()["job"]
        db = milap.sqlite3.connect(milap.app.config["DB_PATH"])
        db.execute("UPDATE jobs SET created=? WHERE id=?", (_t.time() - 3 * 86400, j["id"]))
        db.commit(); db.close()
        self.assertEqual(self.c.get("/api/jobs?skill=painter&place=noida62").get_json(), [])
        self.assertEqual(self.c.get("/api/jobs?skill=painter&place=noida62&days=abc").status_code, 200)  # garbage days -> safe default

    def test_reset_is_locked_by_default(self):
        self.assertEqual(self.c.post("/api/reset").status_code, 403)

    def test_report_requests_callback(self):
        self.assertTrue(self.c.post("/api/report", json={"phone": "9", "note": "x"}).get_json()["callback"])

    def test_voice_is_off_without_a_key(self):
        os.environ.pop("GNANI_API_KEY", None)
        self.assertFalse(self.c.get("/api/voice").get_json()["gnani"])
        self.assertEqual(self.c.post("/api/tts", json={"text": "hi"}).status_code, 503)
        self.assertEqual(self.c.post("/api/stt").status_code, 503)

    def test_understand_maps_free_speech_and_rejects_junk(self):
        class R:
            def __init__(self, content): self.content = content
            def json(self): return {"choices": [{"message": {"content": self.content}}]}
        os.environ["GNANI_API_KEY"] = "fake"
        real = milap.gnani_post
        try:
            milap.gnani_post = lambda path, **kw: R('<think>hm</think> {"role":"employer","skill":"painter","place":"Bhopal","wage":"750","count":99,"answer":"maybe"}')
            r = self.c.post("/api/understand", json={"text": "hamein deewar rangne wala chahiye", "step": "role"}).get_json()
            self.assertEqual((r["role"], r["skill"], r["place"], r["wage"]), ("employer", "painter", "bhopal", 750))
            self.assertIsNone(r["count"])   # out of range is dropped
            self.assertIsNone(r["answer"])  # not yes/no is dropped
            milap.gnani_post = lambda path, **kw: R("sorry I cannot")
            self.assertEqual(self.c.post("/api/understand", json={"text": "x", "step": "role"}).get_json(), {})
            milap.gnani_post = lambda path, **kw: None
            self.assertEqual(self.c.post("/api/understand", json={"text": "x", "step": "role"}).get_json(), {})
        finally:
            milap.gnani_post = real
            os.environ.pop("GNANI_API_KEY", None)

    def test_any_trade_and_say_it_back_in_callers_language(self):
        j = self.post(skill="plumber", place="bhopal", wage=800)["job"]
        self.assertEqual(j["skill"], "plumber")
        self.assertEqual(len(self.c.get("/api/jobs?skill=plumber&place=bhopal").get_json()), 1)
        self.assertEqual(self.c.post("/api/jobs", json={"skill": "<b>x</b>", "place": "a1", "wage": 700}).status_code, 400)

        class R:
            def __init__(self, c): self.c = c
            def json(self): return {"choices": [{"message": {"content": self.c}}]}
        os.environ["GNANI_API_KEY"] = "fake"
        real, seen = milap.gnani_post, []
        try:
            def fake(path, **kw):
                seen.append(kw.get("json", {}))
                return R("<think>x</think>बिल्कुल, भोपाल में प्लंबर का काम, आठ सौ रुपये। ठीक है?")
            milap.gnani_post = fake
            r = self.c.post("/api/say", json={"message": "Plumber work in Bhopal, 800 rupees. Is that right?", "sample": "हमका नल वाला काम चाही"}).get_json()
            self.assertIn("भोपाल", r["text"]); self.assertNotIn("think", r["text"])
            milap.gnani_post = lambda path, **kw: (seen.append(kw["json"]), R('{"skill":"plumber"}'))[1]
            self.assertEqual(self.c.post("/api/understand", json={"text": "nal wala", "step": "skill"}).get_json()["skill"], "plumber")
            self.assertIn("plumber", seen[-1]["messages"][0]["content"])  # trades already in the data are given to Evon
        finally:
            milap.gnani_post = real
            os.environ.pop("GNANI_API_KEY", None)


if __name__ == "__main__":
    unittest.main()
