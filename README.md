# Milap (मिलाप) – voice-first job matching for India's daily-wage workers

One big mic button. No login, no forms. A worker says *"kaam chahiye"* and gets a confirmed job with an SMS of the address, or an employer says *"kaam lagana hai"* and gets matched workers in a two-minute call.

## Run it

```bash
pip install -r requirements.txt
python app.py            # http://localhost:5000  (use Chrome for the mic)
```

## Deploy on Vercel (public link for the jury)

Vercel functions have no persistent disk, so a deployed Milap uses **Postgres** (free Neon). The same code runs on SQLite locally and Postgres when `DATABASE_URL` is set.

1. Push this folder to a public GitHub repo, then on vercel.com choose **Add New, Project**, import the repo, and press Deploy (no build settings needed; `vercel.json` is included).
2. In the project, open **Storage, Create Database, Neon (Postgres)** and connect it to the project. Vercel adds `DATABASE_URL` / `POSTGRES_URL` automatically.
3. **Redeploy** once so the function sees the new variable. Open `https://<your-app>.vercel.app/api/health`: it should say `"db":"postgres"`.
4. Optional: add `ALLOW_RESET=0` in Environment Variables so visitors cannot wipe the board.

Voice works on the Vercel link because it is HTTPS. Use Chrome.

## Run it (one command)

```
docker compose up --build
```
Open http://localhost:3000. No API keys and no `.env` file are needed (see `.env.example` for the two optional settings). Use **Chrome** for the microphone.

Without Docker: `pip install -r requirements.txt && PORT=3000 python app.py`.

### 30-second demo without a microphone
Press **▶ Demo chalao** at the top. Two scripted callers (an employer and a worker) run the real conversation engine against the live board: job posted, worker matched, SMS sent to both, then an evening check-in where the worker reports unpaid wages and the employer's pay score drops.

### Voice troubleshooting
- Use **Chrome**, and open **http://localhost:3000** (an `http://192.168...` link blocks the mic; HTTPS also works).
- Press **🎙 Mic test**, speak, and watch the green bar. Press **🔊 Awaaz test** to check speaker output.
- The microphone permission must be "Allow" (🔒 icon in the address bar). Speech recognition in Chrome needs internet.
- If the mic cannot work, the keypad and the typing box under "Mic na chale?" run the same conversation.

**No seed data.** The job board, workers and employers start empty. Everything is created by real calls: open the app in **two browser tabs** (each tab is its own phone number), say *"Kaam lagana hai"* in one and *"Kaam chahiye"* in the other, and the two meet on one live marketplace.

Voice uses the browser's free Web Speech API (hi-IN speech-to-text and text-to-speech). If the mic is blocked, the keypad, the type box and the quick-phrase chips drive the exact same call. Nothing needs an API key.

## Tests

```bash
node tests/test_nlu.js                       # language checks
python -m unittest tests.test_api            # API checks (empty DB, own data per test)
MILAP_DB=/tmp/t.db PORT=5055 python app.py & # then:
BASE=http://127.0.0.1:5055 node tests/test_flow.js   # end-to-end conversations on an empty DB
```

## What is built (mapped to the brief)

| Brief | Where |
|---|---|
| Hindi greeting, one question per turn, ≤2 short sentences | `static/dialog.js` |
| Numbers spoken in Hindi ("saat sau", "chhe sau pachaas") | `nlu.js` `speakNum` |
| Always offer repeat ("phir se") | greeting, pick prompt, 🔁 button, works at every step |
| Confirm money / place twice before locking | worker: summary → job read-back → lock. Employer: wage confirm → full summary |
| Noise: never guess money or location | recognition confidence < 0.5 on wage/place → "Dhoop mein awaaz saaf nahi aayi, phir se boliye". Implausible wages (₹5, ₹50000) rejected. Tick **Shor ka test** to demo |
| After 2 failures switch to a choice list | skill, place, days, wage, count → "painter ke liye 1, electrician ke liye 2 … aur ke liye 5" |
| Keypad fallback for yes/no and numbers | on-screen keypad, 1 = haan, 2 = nahi |
| Code-switching, per-utterance language | "₹800 per day, urgent chahiye", "I need painter work in sector 62 today"; replies in English if the user spoke English, otherwise Hindi |
| Dialect/regional words | palledar, bijli, mistri, avunu (Telugu yes), Devanagari digits, fuzzy place spelling ("azadpoor") |
| One-sentence intake | "Painter kaam chahiye sector 62 aaj" skips straight to confirmation |
| SMS with address + employer contact | outbox on the right (swap `send_sms` for Twilio / MSG91 in production) |
| End-of-day check-in feeds trust | 🌙 button → "Kaam mila?" → employer rating moves (Bayesian average) |
| Employer flow | post → "3 painter mil gaye. Sab ko bhejoon?" → dispatch SMS to workers |
| Worker not found | remembered as available; matched when an employer posts later |
| Pakki parchi (differentiator) | Every match gets a public receipt link `/p/ABC123` in both SMSes: agreed wage, date, and live status (work done, wage paid / NOT paid). Phone numbers are masked. A written proof for what is normally a verbal deal |
| Bolta hua record (differentiator) | Before a worker commits, Milap reads the employer's payment record aloud ("good record of paying" / "careful: has not paid some workers"). An employer with a poor record is warned about their own score when they start posting |
| Missed-call entry (feature phones) | 📞 button: free missed call → SMS → Milap rings back → "Uthaiye" starts the voice call |
| Market-rate wage nudge | Employer offers well below the live local median → spoken suggestion to raise it (fills faster, protects workers). Uses our own board data, no invented official wage figures |
| Live "what I understood" chips | 🎨 painter · 📍 Sector 62 · ₹700 shown under the mic so a mis-hearing is visible immediately |
| Any place, not a fixed list | Say any locality ("Gomti Nagar"); it is read back to confirm, and later spellings ("gomti nagr") match it. Low-confidence audio is never guessed |
| Pay protection (differentiator) | Evening check-in asks "Kaam mila?" then "Paisa poora mila?". "Nahi" opens a human callback and lowers the employer's public pay score |
| Trust is earned, not seeded | The ✓ bharosemand badge appears only after an employer completes 3+ check-ins with ≥80% good |
| Trust and safety | verified-employer ✓ ranks first, ratings, headcount can't be double-booked, ⚠️ "Problem batao" logs a callback request |

## Deploy (judges need a link)

The browser mic only works over **HTTPS** (or localhost). Deploy on Render / Railway / Fly with start command `python app.py` (set `PORT`), and test the public URL in Chrome before recording.

## 3-minute demo script

1. (0:00) Pain point in one sentence. Show the empty board, then in tab 1 post a job as an employer so the board fills live (this is the "no seed" proof).
2. (0:20) In tab 2 (a different number) tap mic, say **"Kaam chahiye" → "Painter" → "Sector 62" → "Aaj ke liye" → "Haan" → "Ek" → "Haan"**. Show SMS appear.
3. (1:10) Tick **Shor ka test**, say a location: it refuses to guess. Say it badly twice: keypad choice list appears. Press 1.
4. (1:45) Code-switch: say *"I need painter work in sector 62 today"* – skips questions, replies in English.
4b. (1:55) Tap **📞 Missed call do**: SMS appears, phone "rings", tap Uthaiye. This is how a feature-phone user starts.
5. (2:05) Employer: *"Kaam lagana hai" → painter → Agra → paanch sau → haan → (Milap suggests the local rate) haan → teen → haan → haan*. Show SMS to workers.
6. (2:40) 🌙 Check-in → "Haan", rating changes. Close on impact line.

## Architecture

```
Browser / phone call ── STT (hi-IN) ──► dialog.js (state machine + nlu.js)
                    ◄── TTS (slow Hindi) ──┘        │ REST
                                              Flask + SQLite (app.py)
                                   jobs · workers · matches · sms · reports
```

`dialog.js` and `nlu.js` have no browser dependencies. A Twilio/Exotel webhook can run the same engine server-side with `<Gather input="speech dtmf" language="hi-IN">`.

## Honest limits

- Language understanding is rule-based (fast, offline, testable). It covers the demo's 8 trades, 9 localities and Hindi/Hinglish/English plus some Telugu/Bengali/Bhojpuri words. Production needs real recordings from each region and a noise-robust STT (e.g. Sarvam / Google Chirp) behind the same interface.
- Employer "trust" comes only from worker check-ins, so a new employer starts unrated; production also needs an ID or deposit check.
- Web Speech API needs Chrome and a connection. Real deployment is a phone call, which is the target.

---

## Submission text

**Pain point.** Daily-wage workers lose ₹500–800 on every day they travel to a chowk or mandi and find no work, because job information reaches them late, through brokers who take 10–20%, or in text-heavy apps they cannot read.

**Impact in India.** About 100 million informal daily-wage workers and their families. One spoken call replaces a morning of waiting: recovering even 2–3 empty days a month is ₹1,500+ per worker. Small employers fill a job in two minutes instead of half a day. A rated, verified loop (end-of-day check-in) makes the system trustworthy in tight chowk communities.

**Note on how Wispr Flow was used (fill in with your real usage before submitting):**
- Which parts did you dictate (prompts, README, commit messages, demo script)?
- Did you speak Hinglish test phrases into it to see how the app copes with code-switching?
- One concrete example of time saved.
