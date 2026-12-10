<div align="center">

# मिलाप · Milap

### *Ek awaaz mein kaam, aur kaam ke baad poora paisa.*

**A voice-first job marketplace for India's daily-wage workers.**
No typing. No forms. Just talk, in your own language.

![Flask](https://img.shields.io/badge/Flask-3.x-1c2452?style=flat-square&logo=flask&logoColor=white)
![Voice](https://img.shields.io/badge/Voice-Gnani%20Prisma%20%2B%20Timbre-f5a300?style=flat-square)
![LLM](https://img.shields.io/badge/Understanding-Gnani%20Evon-f5a300?style=flat-square)
![DB](https://img.shields.io/badge/DB-SQLite%20%7C%20Postgres-2b7a4b?style=flat-square)
![Deploy](https://img.shields.io/badge/Deploy-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)

[**Live demo**](https://milap-beryl.vercel.app) · [How it works](#-how-it-works) · [Scope](#-scope) · [Run it](#-run-it)

<img src="docs/worker.png" alt="Milap worker workspace with the live job board" width="860">

</div>

---

## 🧱 The problem

Millions of daily-wage workers still find work by standing at a *labour chowk* and hoping. Job apps expect them to type, read English and navigate menus. And once the work is done, the wage is only a verbal promise, so there is nothing to show when the money doesn't come.

| What happens today | What Milap does |
|---|---|
| Work comes from the chowk or a contact | A worker says what they do and where, and hears the matching jobs |
| Apps need typing and literacy | The whole flow is a spoken conversation, with keypad and text as backup |
| Wages are verbal | Every accepted job gets a **Pakki Parchi**, a shareable receipt of the agreement |
| Non-payment goes nowhere | An evening **check-in** asks "paisa mila?", and unpaid wages open a callback and lower the employer's score |

## ✨ What it does

- 🎙️ **Two roles, one marketplace.** Employers post work by voice, workers find it by voice, both on the same live board.
- 🗣️ **Speaks and listens in Indian languages.** Gnani Prisma (speech to text) and Timbre (text to speech), with the browser's own speech as a fallback.
- 🧠 **Understands free speech.** Gnani Evon turns whatever was said into fields (trade, place, days, wage, count, yes/no), so one sentence can fill several answers. It then says the confirmation back in the caller's own language.
- 🛡️ **Careful with money and places.** One question per turn. Wage and location are confirmed twice, and are never guessed from a noisy hearing. After two failed tries, a field turns into a keypad choice list.
- 📄 **Pakki Parchi.** A public receipt at `/p/<code>` showing the agreed wage, who and when, whether the work happened and whether the wage was paid.
- ⭐ **Trust that is earned.** An employer's rating and "paid on time" score come only from real worker check-ins. Nothing is seeded or faked.
- 📊 **Fair-wage nudge.** If an employer offers well below the median wage posted for that trade and place, Milap suggests the market rate.

<div align="center">
<img src="docs/parchi.png" alt="Pakki Parchi receipt" width="300">
<br><sub><b>Pakki Parchi</b>: the receipt a worker can show if a wage is disputed</sub>
</div>

## 🔁 How it works

```mermaid
flowchart LR
    A[🎙️ Caller speaks] --> B[Gnani Prisma<br/>speech to text]
    B --> C[Gnani Evon<br/>understands any language]
    C -. unavailable .-> R[Keyword rules<br/>Hindi and English]
    C --> D[Dialog engine<br/>one question per turn]
    R --> D
    D --> E[(SQLite / Postgres<br/>jobs, workers, matches)]
    D --> F[Evon rewrites the reply<br/>in the caller's language]
    F --> G[Gnani Timbre<br/>text to speech]
    G --> H[🔊 Caller hears it]
```

**Worker:** pick a role → say trade, place, days → confirm → hear up to two matching jobs (best duration fit, trusted employers first) → say "ek" or "do" → job locked, and an SMS and parchi are created.

**Employer:** pick a role → say trade, place, wage, headcount → confirm the wage and the summary → job is posted and free matching workers are found → dispatch.

**Evening check-in:** "Kaam mila?" then "Paisa poora mila?" The answers update the employer's rating and pay score. Unpaid wages create a callback record.

## 🎯 Scope

This is a **working prototype** built to prove the idea end to end. Here is what it covers and what it doesn't.

### ✅ In scope (works today)

- Voice conversation for both roles, in Hindi, English and Hinglish, with Indian-language understanding through Evon
- Job posting, search, matching, accepting (race-safe on the last seat) and dispatch
- Payment check-in, employer pay score, trusted-employer badge and unpaid-wage flags
- Pakki Parchi receipt page
- Live job board and stats for each role
- Keypad and typed fallback when the mic or speech service fails
- SQLite locally, Postgres (Neon) when deployed
- Automated tests for the API, the language rules and the dialog flow

### ⚠️ Simulated or limited (be honest about these)

- **SMS is not really sent.** Messages are written to an outbox table (see `/api/sms`). Real delivery needs a provider such as MSG91, Twilio or Exotel.
- **The "missed call, we ring you back" entry point is simulated.** There is no telephony integration yet, so Milap runs in the browser only.
- **Evon is slower than the keyword rules.** Each turn makes two Evon calls (understand, then reply), which adds a few seconds. If Evon fails, Milap falls back to written Hindi and English.
- **Dialect understanding depends on Gnani.** Words the speech model mishears, or an unusual dialect, can still be missed. Replies in an unlisted dialect are read with the closest of Gnani's 10 voice languages.
- **Noisy places are hard.** There is no noise-robust confidence scoring on the Gnani path yet.
- **No sign-in or phone verification.** A "phone number" is just an ID for the prototype.

### 🚧 Out of scope for now (future work)

- Real SMS and phone-call entry (missed call, IVR, WhatsApp)
- Phone-number verification and employer identity checks
- Payments or escrow (Milap records whether a wage was paid, it does not move money)
- A human support console for unpaid-wage callbacks
- Worker profiles, reviews of workers, and work history
- Admin tools, analytics and abuse controls such as rate limiting

## 🚀 Run it

```bash
git clone https://github.com/s17anushka/Milap.git
cd Milap
pip install -r requirements.txt
python app.py
```

Open **http://localhost:5000** in **Chrome**. Without any keys it runs on the browser's own speech and the keyword rules. With Docker: `docker compose up --build`.

### Turn on Gnani voice and Evon

Get a key at [app.gnani.ai](https://app.gnani.ai) and keep it out of Git.

```bash
# macOS / Linux
export GNANI_API_KEY="your-key"
# Windows PowerShell
$env:GNANI_API_KEY="your-key"

python app.py
```

When the page shows **"Awaaz: Gnani"**, the key was found.

### Deploy on Vercel

1. Import the repo into Vercel.
2. Add a Postgres database from **Storage** (Neon). `DATABASE_URL` is set for you.
3. Add `GNANI_API_KEY` under **Settings → Environment Variables**, then **Redeploy**.
4. Check `/api/health` shows `"db":"postgres"` and `/api/voice` shows `{"gnani": true}`.

### Settings

| Variable | What it does | Default |
|---|---|---|
| `GNANI_API_KEY` | Turns on Gnani speech and Evon | off (browser speech) |
| `GNANI_VOICE` | Timbre v3.0 voice name | `Shivani` |
| `GNANI_LLM_MODEL` | Evon model name to try first | `evon-v3.5` |
| `DATABASE_URL` / `POSTGRES_URL` | Use Postgres instead of SQLite | SQLite |
| `ALLOW_RESET` | Allow the demo wipe button | `0` |

## 🗂️ Project layout

```
app.py              Flask API, matching, trust loop, Gnani and Evon proxies
static/
  index.html        Role picker and voice workspace
  app.js            Mic, speech, board, role switching
  gnani.js          Record, send to Prisma, play Timbre audio
  dialog.js         The conversation engine (one question per turn)
  nlu.js            Keyword rules for Hindi and English (the fallback)
  style.css         The look
tests/              API, language and dialog tests
docs/               Screenshots
```

## 🔌 API

| Endpoint | Purpose |
|---|---|
| `GET /api/jobs` · `POST /api/jobs` | Search jobs · post a job |
| `POST /api/accept` · `POST /api/dispatch` | Lock a job · offer a job to matching workers |
| `POST /api/checkin` · `POST /api/report` | End-of-day pay check · report a problem |
| `GET /api/employer` · `GET /api/rate` | Pay record · median wage for a trade and place |
| `GET /p/<code>` | Pakki Parchi receipt |
| `POST /api/stt` · `POST /api/tts` | Gnani speech to text, text to speech |
| `POST /api/understand` · `POST /api/say` | Evon: extract fields · reply in the caller's language |
| `GET /api/board` · `/api/stats` · `/api/health` · `/api/voice` | Live board, numbers, status |

## 🧪 Tests

```bash
python -m unittest tests.test_api   # API and matching
node tests/test_nlu.js              # Hindi and English parsing
node tests/test_understand.js       # free speech filling several fields
```

## 🙏 Built with

Flask · Gnani Prisma, Evon and Timbre · Neon Postgres · Vercel

<div align="center">

<sub>Built by <a href="https://github.com/s17anushka">Anushka Singh</a></sub>

</div>
