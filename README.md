# TerraHerd

**A 2-in-1 Crop & Animal Farm planner — AI-based smart crop recommendation plus
a livestock yield, feed, vaccination and profit planner.**

Built for Doomsnight 2026 / ML Sprint — Tier 1, Problem 02.

> **Round 11 rename:** the app is now branded **TerraHerd** (previously
> CropWise). Internal identifiers keep their original names — `cropwise.db`,
> `CROPWISE_DB_PATH`, `cropwise-*` storage keys, `window.CropWiseI18N`, the
> `cropwise` Python package and the `@cropwise.local` placeholder emails.

**Round 12** makes the economics and rotation layers visible and live. A
**Live farm economics** panel turns the selected crop into a whole-plot P&L —
gross revenue, input cost split (seeds / fertilizer / irrigation / labour),
net profit, ROI, break-even yield and expected yield — scaled by **Area Unit**
(ha / acre / bigha), **Plot Size** (0.01–100,000) and **Money Format**
(₹ Lakh / ₹ Full), and updated on every slider move. When a livestock plan
exists for the signed-in account it folds the animal enterprise and
**synergy savings** (crop residue → feed, manure → NPK fertilizer) into a
**Combined Farm P&L**. Beside it, a **Crop rotation** panel plans the next
three seasons (**Kharif → Rabi → Zaid**) from the previous crop and current
soil readings, showing soil benefits, input saving %, water load and
context notes; each season has a **Click to Apply** button that writes its
soil targets, previous crop and irrigation back into the dashboard and
recomputes everything instantly.

Farmers lose money not only because they plant the *wrong crop* for their soil,
but because they plant a crop that grows fine and then *doesn't pay*. TerraHerd
answers both halves of that question:

1. **Will this crop grow here?** — a supervised classifier over soil chemistry
   and climate, trained on 2,200 labelled field records.
2. **Should I plant it?** — an economics layer that converts each crop into an
   expected profit per hectare, adjusted for water availability, market demand,
   price volatility and rotation history.

The result is a ranked, explainable shortlist — not just a label.

A header switcher — `[ 🌱 Crop Farm ] | [ 🐄 Animal Farm ]` — flips between the
crop dashboard and a deterministic livestock planner for **Cow / Buffalo**,
**Poultry** and **Goat** farms. The animal planner turns herd size, shed area,
daily feed budget, water supply and ambient temperature into yield, net profit,
a daily feed ration and a vaccination timeline, with optional account-synced
saving.

TerraHerd also ships a detailed **User Guide**, an **11-step interactive
tutorial** with "Show me where" highlights, and per-account **custom crops** and
**custom animals**. Signed-in users can add their own crops (category, water
need, cycle length, ideal pH and estimated profit) to the *Previous crop*
picker, and their own animals (category, daily feed cost, daily water, shed
space and estimated monthly profit) to the *Animal Type* picker; both support
add, list and delete from dark-glass modals. The whole interface — including
the guide, tutorial and custom-entry modals — is translated across all 21
languages.

---

## The problem statement, addressed point by point

| Statement concern | How TerraHerd handles it |
| --- | --- |
| Changing weather conditions | Temperature, humidity and rainfall are model inputs; reference evapotranspiration and growing-degree days are derived from them |
| Soil variations | N, P, K and pH are inputs, plus nutrient-balance and plant-availability indices |
| Geographical factors | Rainfall pattern drives a seasonal water-balance comparison against each crop's requirement |
| **Unpredictable market demand** | Every crop carries a demand index and price volatility; both feed the expected-profit calculation |
| **Reduced productivity / financial losses** | Ranking is by *expected value*, so a crop must be both agronomically viable and profitable to reach the top |

---

## Results

Trained on 2,200 records across 22 crops. Seven raw readings are expanded into
25 new agronomic features and kept alongside the raw values — **32 model inputs**
in total.

**Holdout set (20%, stratified):**

| Metric | Value |
| --- | --- |
| Accuracy | **99.09%** |
| Macro F1 | **0.9909** |
| Weighted F1 | 0.9909 |
| Top-3 accuracy | **100.0%** |

**5-fold cross-validation (macro F1), five models compared:**

| Model | Accuracy | Macro F1 |
| --- | --- | --- |
| **ExtraTrees** (selected) | **0.9926** | **0.9926** |
| RandomForest | 0.9909 | 0.9909 |
| HistGradientBoosting | 0.9864 | 0.9864 |
| LogisticRegression | 0.9773 | 0.9771 |
| KNN | 0.9523 | 0.9520 |

Permutation importance on the holdout set ranks **humidity (0.38)** and
**rainfall (0.33)** as the strongest signals, followed by potassium and
nitrogen — consistent with agronomic intuition for crop suitability.

Reproduce every number above with `python -m cropwise.train`.

![TerraHerd dashboard — Alluvial rice belt preset](docs/screenshots/app-home.png)

*Live dashboard at `http://127.0.0.1:8000` (real model output). More captures in
`docs/screenshots/`: the semi-arid preset and an expanded "Why this crop?" fit
breakdown.*

**Pitch deck:** [`docs/CropWise_Doomsnight2026_Pitch.pptx`](docs/CropWise_Doomsnight2026_Pitch.pptx)
— 11 slides on the organiser's Doomsnight 2026 template, with speaker notes on
every slide. Charts are drawn live from `artifacts/metrics.json`; rebuild with
`python scripts/build_deck.py` (needs `python-pptx`, `matplotlib`, `Pillow`).
Before sharing, fill in the bracketed placeholders: `[Your Name]` on the cover
and the GitHub / demo-video links on the last slide.

---

## Architecture

```
raw soil + climate  ──►  AgronomicFeatures  ──►  ExtraTrees  ──►  P(crop | soil)
  N P K temp hum ph rain      25 new + 7 raw = 32 inputs           │
                                                                   ▼
                                       Economics layer  ◄── suitability
                                    yield · price · cost
                                    demand · volatility
                                    water balance · rotation
                                                                   │
                                                                   ▼
                                              expected value ranking + explanations
```

### Stage 1 — Agronomic feature engineering (`features.py`)

Seven raw readings are expanded into 25 new agronomic features, which are fed
to the model alongside the seven raw values (32 inputs in total). Every
transform is stateless and uses fixed agronomic reference scales, so there is no
leakage from the training set:

- **Nutrient balance** — N/P/K normalised shares, coefficient of variation
  across the three (soil imbalance), N:P, N:K, P:K ratios, fertility index
- **Water physics** — reference evapotranspiration (Hargreaves-style,
  `0.1195 × (T + 17.8)` mm/day), seasonal ET, water balance, aridity index
- **pH chemistry** — offset from neutral, plus separate availability curves for
  phosphorus, potassium and nitrogen, which peak at different pH values
- **Climate** — growing-degree days, humidity deficit, temperature offset from
  the 25 °C optimum, tropical / humid / high-rainfall flags

### Stage 2 — Classifier (`model.py`, `train.py`)

Five estimators are compared under stratified 5-fold CV; the best by macro F1 is
refit on all data and persisted with its per-crop feature profiles.

### Stage 3 — Economic decision layer (`economics.py`)

Each crop carries an indicative per-hectare profile: yield (quintals/ha),
farm-gate price (₹/quintal), input cost (₹/ha), seasonal water requirement (mm),
cycle length, market demand index and price volatility.

- **Seasonal water balance** — the dataset records rainfall per *month*, so it is
  scaled by crop duration before being compared with a seasonal requirement.
  A shortfall scales yield down proportionally.
- **Market adjustment** — revenue is scaled by demand index and a user-supplied
  market outlook, then haircut for price volatility.
- **Rotation penalty** — replanting the same crop is penalised (nutrient
  depletion, pest build-up); same-family rotation is penalised less.

### Stage 4 — Ranking (`recommend.py`)

```
score = suitability^(1−w) · profit_factor^w · rotation_penalty
```

`profit_factor` is the crop's water- and market-adjusted profit relative to the
best crop available on that land. At `w = 0` the ranking is pure agronomy; at
`w = 1` it is pure economics. The default `w = 0.5` means a crop must both grow
**and** pay. `expected_value = suitability × profit` is reported alongside.

Every recommendation ships with a per-feature fit breakdown (optimal /
acceptable / outside the crop's observed range) so the verdict is auditable
rather than a black box.

---

## Quick start

```bash
# 1. Environment
python -m venv .venv
.venv\Scripts\activate            # Windows
# source .venv/bin/activate       # macOS / Linux
pip install -r requirements.txt
pip install -e .

# 2. Data (already included, this re-downloads it)
python scripts/fetch_data.py

# 3. Train and evaluate (~30 s on CPU)
python -m cropwise.train

# 4. Configuration (required SECRET_KEY — there is no dev fallback)
copy .env.example .env             # Windows; cp .env.example .env elsewhere
# then edit SECRET_KEY to a long random value (32+ chars), e.g.
# python -c "import secrets; print(secrets.token_urlsafe(48))"
# Accounts are name + password only — no email or SMTP setup is needed.
# Plain-HTTP local dev: uncomment CROPWISE_COOKIE_SECURE=0 in .env (or set
# DEBUG=1), because production defaults auth cookies to Secure.

# 5. Serve the dashboard (`main:app` is the PaaS entrypoint; `cropwise.api:app`
#    is the same app)
uvicorn main:app --reload
# open http://127.0.0.1:8000
```

> **Note on scikit-learn:** this project is pinned to `scikit-learn==1.9.1`.
> Version 1.10.0 binaries were blocked by Windows Application Control on the
> development machine; 1.9.1 passes. Any version ≥ 1.5 works.

**Accounts & local database.** Creating an account is optional — TerraHerd
works as a guest in the **Crop Farm** planner (the built-in crops, ranking,
soil report, comparison, timeline, live economics and rotation). On first use
the API creates a SQLite database `cropwise.db` in the repo root (gitignored)
with `users` (name, bcrypt password hash, preferences), `sessions` (server-side
sessions keyed by a SHA-256 hash of the refresh token), `saved_farms`,
`saved_animal_farms`, `custom_crops` and `custom_animals` tables. `SECRET_KEY`
in `.env` (or the host's environment) is **required**: auth endpoints fail
with a missing, placeholder or short (< 32 chars, < 8 distinct) secret — there
is no development fallback. `CROPWISE_DB_PATH` overrides the database location. The
**Animal Farm** planner, its saved farms and the **custom crops / custom
animals** features require a signed-in account: guests see a sign-in lock card
(animal view) or a sign-in call-to-action (custom modals), and the animal /
custom API endpoints return 401 when signed out.

**Name + password accounts (no email, no OTP) with cookie sessions.** Registering
asks only for a name (2–40 chars, unique case-insensitively) and a password
(8–72 chars, confirmed, at least one letter and one number, rejecting common
weak passwords and low-variety strings) — there is no email field, no
verification code and no SMTP setup. The guest's current preferences are
carried into the account. Signing in takes a name + password
(case-insensitive). Five failed sign-ins lock the account for 15 minutes, and
login/register are rate-limited to 5 requests/minute per IP.

**Round 13 session security.** A successful register, login or refresh sets
three cookies and returns only `{"user": ...}` (never a token in the JSON body):

| Cookie | Flags | Purpose |
| --- | --- | --- |
| `cw_access` | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `DEBUG` is false (default) or on HTTPS, 30 min (5–120 via `ACCESS_TOKEN_EXPIRE_MINUTES`) | short-lived HS256 access JWT (`sid` claim binds it to a server-side session) |
| `cw_refresh` | `HttpOnly`, `SameSite=Lax`, `Path=/api/auth`, `Secure` when `DEBUG` is false (default) or on HTTPS, 30-day sliding (`REFRESH_TOKEN_EXPIRE_DAYS`) | opaque refresh token, rotated on every refresh and stored only as a SHA-256 hash; replaying a rotated token revokes the whole session |
| `cw_csrf` | readable by JS, `SameSite=Lax`, `Path=/`, `Secure` when `DEBUG` is false (default) or on HTTPS | anti-forgery double-submit token; cookie-sourced `POST`/`PUT`/`DELETE` must echo it in `X-CSRF-Token` and the server also matches it against the session |

`POST /api/auth/logout` revokes the current session server-side, `POST
/api/auth/logout-all` (account page → *Log out all devices*) revokes every
session of the account, and `POST /api/auth/refresh` rotates the refresh token,
CSRF token and access cookie. The browser front end never stores a token in
`localStorage` (the legacy `cropwise-token` entry is deleted on load) and
refreshes an expired access cookie transparently once, single-flight, then
retries the request. Command-line/API clients may still send `Authorization:
Bearer <access JWT>` (the value of the `cw_access` cookie); Bearer requests are
exempt from CSRF but are still validated against the server-side session, so
logout/logout-all revoke them too. On startup the database is migrated in
place: `users.email` is nullable, accounts created before round 9 keep their
stored address privately (it is never returned by the API), every account is
marked verified, and its OTP columns are cleared. New rows store a private
placeholder (`noemail-<uuid>@cropwise.local`) in the legacy column so the old
unique index keeps working. `mailer.py` and the `pydantic[email]` extra
(email-validator) remain in the repo for reference, but the API no longer sends
email and the old `/api/auth/verify-otp` / `/api/auth/resend-otp` endpoints are
gone.

Verified local run on this machine (use the venv's interpreter, no `--reload`):

```powershell
cd "D:\open code\cropwise"
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### Tests

```bash
pytest -q      # 167 tests (model / API / economics / auth, preferences, farms, migration / animal planner / custom crops & animals / round-12 economics & rotation + 41 security & hardening in tests/test_security.py)
```

`tests/test_security.py` covers the round-13 contract: cookie flags and `Secure`
behind HTTPS, CSRF double-submit and Bearer exemption, refresh rotation and
reuse detection, logout/logout-all revocation, password policy and bcrypt cost
12, `SECRET_KEY` validation, lockout and slowapi rate limits, security/access
logs, headers/CSP/CORS, 1 MB body cap, malformed JSON and `extra="forbid"`
schemas, gzip and static cache headers, `/api/health` DB probe (200/503),
generic 500 errors, ownership isolation, pagination, sanitiser, TTL caches,
SQLite PRAGMAs/indexes and the `backup_db.py` script. `tests/conftest.py`
disables slowapi for the rest of the suite (rate-limit tests opt in with
`@pytest.mark.rate_limit`).

### Deploy

The app is one FastAPI service that also serves `web/`; it listens on `$PORT`
and binds `0.0.0.0`.

- **Entrypoint:** [`main.py`](main.py) exposes `app` for PaaS hosts
  (`uvicorn main:app --host 0.0.0.0 --port $PORT` or `python main.py`). It adds
  `src/` to `sys.path`, loads `.env` (real environment variables win), trains
  `artifacts/model.joblib` once on first boot if the host did not train it (the
  artifact is gitignored), and reads `PORT` (default `8000`). `sh
  scripts/start.sh` keeps the same behaviour for Docker/Render: train if
  missing, then `uvicorn main:app --port ${PORT:-8000}`. `runtime.txt` pins
  Python `3.12.8`, matching the Docker image (`python:3.12.8-slim`).
- **Docker:**

  ```bash
  docker build -t cropwise .
  docker run --rm -p 8000:8000 cropwise
  # open http://127.0.0.1:8000
  ```

  The image installs dependencies, trains the model during the build and serves
  the dashboard + API from one container. `.dockerignore` keeps `.venv`, docs,
  tests, the local model artifact, the local database, logs and backups out of
  the build context.
- **Render (Blueprint):** push this repo to GitHub, then in Render choose
  **New → Blueprint**, pick the repo and apply. [`render.yaml`](render.yaml)
  defines a free Docker web service in Singapore with
  `healthCheckPath: /api/health`, generates `SECRET_KEY` once, and sets
  `DEBUG=false`, `CROPWISE_TRUST_PROXY=1`, `CROPWISE_COOKIE_SECURE=1` and the
  token lifetimes; Render supplies `PORT`. The first build takes a few minutes
  (dependency install + training). The free plan sleeps after inactivity, so
  the first request after a nap is slower.
  **Accounts on a hosted demo:** a random `SECRET_KEY` (32+ chars) is required
  in the host's environment variables (a `.env` file is not committed) — auth
  endpoints fail without a valid one. Add your public origin to `CORS_ORIGINS`
  (or its alias `ALLOWED_ORIGINS`) only if the browser calls the API
  cross-origin; a same-origin deploy needs neither. Keep `CROPWISE_TRUST_PROXY=1`
  behind Render's proxy so rate limits, lockout, session records and security
  logs all see the real client IP, and keep `DEBUG` unset/false (docs stay
  disabled and cookies are `Secure` by default). Accounts are name + password
  only, so no mail provider is needed.
  The SQLite file `cropwise.db` lives inside the container's ephemeral
  filesystem, so accounts and saved farms reset whenever the instance is
  replaced or redeployed — mount a persistent disk (and run `backup_db.py`
  against it) or swap `database.py` for a managed database to keep them.
- **Railway / Procfile hosts:** [`Procfile`](Procfile) runs
  `uvicorn main:app --host 0.0.0.0 --port $PORT`; if the host does not use the
  Dockerfile, `main.py` trains the model on first boot when no artifact is
  present, so no custom build command is needed. `runtime.txt` requests Python
  3.12.8 on hosts that read it.
- **Temporary public link from a dev machine:** tunnel port 8000 (for example
  `cloudflared tunnel --url http://127.0.0.1:8000`). This is handy for a live
  demo but has no uptime guarantee because it depends on the local machine
  staying awake and the tunnel process staying up; use Docker/Render for a
  durable URL.

### Security & operations (round 13)

Configuration is read from `.env` (see `.env.example`):

| Variable | Default | Notes |
| --- | --- | --- |
| `SECRET_KEY` | *(required)* | 32+ random chars, 8+ distinct; auth endpoints fail without a valid one and there is no dev fallback. Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `DEBUG` | `false` | `true` only in local development; interactive docs (`/docs`, `/redoc`, `/openapi.json`) are disabled while `false`, and auth cookies default to `Secure` |
| `PORT` | `8000` | listen port read by `python main.py` / `scripts/start.sh`; Render/Railway/Docker set it automatically |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `30` | clamped to 5–120 minutes |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `30` | sliding session/refresh lifetime |
| `CORS_ORIGINS` (alias `ALLOWED_ORIGINS`) | local app origins | comma-separated exact origins allowed to call the API with credentials; `CORS_ORIGINS` wins if both are set |
| `CROPWISE_COOKIE_SECURE` | auto | explicit `1`/`0` overrides; otherwise `Secure` whenever `DEBUG` is false, and on HTTPS / `X-Forwarded-Proto: https` in debug. Set `0` only for plain-HTTP local dev |
| `CROPWISE_TRUST_PROXY` | `0` | set `1` behind a reverse proxy so rate limits, lockout, session records and security logs all use the first `X-Forwarded-For` hop |
| `CROPWISE_RATE_LIMIT` | `1` | `0` disables slowapi limits (the test suite does this except `@pytest.mark.rate_limit`) |
| `CROPWISE_DB_PATH` | `cropwise.db` | SQLite file location |

Logs go to `logs/` and snapshots to `backups/` (both gitignored; override the
backup folder with `backup_db.py --out-dir`).

- **Hardening built in:** bcrypt cost 12; strong-password policy; 15-minute
  account lockout after 5 failed logins; slowapi 5/minute/IP on login and
  register (429 + `Retry-After`); HttpOnly cookie sessions with rotating refresh
  tokens, server-side logout/logout-all, CSRF double-submit on cookie writes and
  refresh reuse detection; 100% static parameterised SQL with ownership checks;
  strict Pydantic schemas (`extra="forbid"`, bounded numbers, NaN/Inf rejected,
  user text sanitised); security headers on every response (`X-Content-Type-Options:
  nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
  strict-origin-when-cross-origin`, `Permissions-Policy: camera=(),
  microphone=(), geolocation=(), payment=()`, and CSP `default-src 'self';
  script-src 'self'; style-src 'self' 'unsafe-inline'
  https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:;
  img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self';
  object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors
  'none'`); exact-origin CORS with credentials; 1 MB body cap (413); generic
  JSON errors (no stack traces, no echoed inputs) with full tracebacks only in
  the log.
- **SQLite tuning:** `foreign_keys=ON`, `journal_mode=WAL`,
  `synchronous=NORMAL`, `busy_timeout=5000`, `cache_size=-64000`, plus indexes
  on every FK/lookup used by the API. The API is stateless (sessions live in
  SQLite) so multiple workers/replicas can share the file or a future managed DB.
- **Logs:** rotating `logs/app.log` (access + app logs, one line per request with
  `X-Request-ID`, method/path/status/duration) and `logs/security.log` (failed
  logins, lockouts, refresh reuse/rejections, logouts, deletes, CSRF failures,
  rate-limit hits — timestamp, request id, IP, endpoint, user id; never
  passwords, hashes, OTP codes or tokens). Every response carries
  `X-Request-ID`. Both files are gitignored.
- **Backups:** `python backup_db.py` uses SQLite's online `.backup()` API to
  write a consistent snapshot to `backups/cropwise-YYYYMMDD-HHMMSS.db`, runs
  `PRAGMA integrity_check` before keeping it, and prunes snapshots beyond
  `--keep` (default 14; `--keep 0` keeps all). Options: `--db PATH`,
  `--out-dir DIR`, `--keep N`. Schedule it with Task Scheduler/cron for real
  deployments.
- **Performance:** `GZipMiddleware(minimum_size=1000)`, static assets served
  with `Cache-Control: public, max-age=86400` (`?v=13` cache-busters),
  thread-safe TTL caches for `/api/recommend` (512 entries, 300 s) and
  `/api/economics/summary` (256 entries, 60 s) — responses carry
  `X-Cache: HIT|MISS` — 200 ms slider debounce in the UI, lazy-loaded
  non-critical sprites with fixed dimensions, and `limit`/`offset` pagination
  (default 50, max 100) on the saved-farm, animal-farm and custom-entry list
  endpoints with *Load more* in the UI.
- **Health & dependencies:** `GET /api/health` returns `status`, `version`,
  `uptime_seconds`, `database` (`ok`/`error`) and a timestamp, answering 200
  when the `SELECT 1` probe succeeds and 503 otherwise. Run `pip-audit -r
  requirements.txt` in CI or before a release to check for known dependency
  vulnerabilities (`pip-audit` is noted in `requirements.txt`).
- **HTTPS:** terminate TLS at the proxy/host (Render does this). Auth cookies
  are `Secure` by default whenever `DEBUG` is false, and on HTTPS /
  `X-Forwarded-Proto: https` in debug; `CROPWISE_TRUST_PROXY=1` when behind a
  proxy so rate limits, lockout, session records and logs use the real client
  IP. The app binds `127.0.0.1` for direct local runs and `0.0.0.0` in
  `main.py` / `scripts/start.sh`.

### Dashboard & background video

The dashboard follows the TerraHerd design language (originally the CropWise UI
design sheet) over the dark Doomsnight theme: deep green-black translucent glass panels, emerald/gold accents, Poppins
for body text, Silkscreen for the header wordmark and small arcade labels, and
Noto Sans Devanagari / Bengali / Tamil / Telugu / Gujarati / Kannada / Arabic
for the 21 language packs (all with system fallbacks, so the page still works
offline). Palette: `#0A1317` / `#12222A` / `#22C55E` / `#EAB308` / `#F59E0B` /
`#F8FAFC`. Front-end layout:

- **Header** — retro arcade HUD: a glowing square emblem (pixel sun, sprout and
  terrace field in an emerald-gold chip), a Silkscreen pixel wordmark
  `TerraHerd` (round 11 rename) with a blinking cursor and the *Agri-tech arcade* kicker, the
  tagline with the live model badge, a dark neon pixel-farm strip (sky, hills,
  windmill, farmhouse, fields, sweeping scan-glow; hidden ≤ 1180 px) and a
  square-cap ☰ menu button with a status LED. Emblem, wordmark, tagline and
  button stay on one row down to 390 px (the tagline clamps to two lines).
  A dark horizontal gradient scrim sits behind the brand text on the left and
  the menu button on the right, leaving the pixel valley clear in the middle;
  the subtitle always reads `Model: ExtraTrees` (kept in English in all 21
  languages). Audio controls deliberately live in the menu, not in the banner.
  A shared **view switcher pill** — `[ 🌱 Crop Farm ] | [ 🐄 Animal Farm ]`
  (`#viewSwitch`, ARIA `tablist` with arrow/Home/End keyboard support) — sits
  in the header below the brand row on desktop and wraps to its own full-width
  row at ≤ 760 px. Both views share the same ☰ `#appMenu`, account session,
  language, units, area unit, money format and report exporter. Switching views
  is an in-memory toggle (no page reload); opening Animal Farm while signed in
  automatically fetches the current animal plan.
- **Soil & climate panel** — four one-click presets, seven coloured sliders
  with live values (a soft Web Audio tick while dragging and a release blip;
  the active fill carries a soft accent glow), and an *Economics & rotation*
  section with a custom dark previous-crop listbox (never the native OS popup,
  so the 22 built-in crops, 5 rotation-only crops (wheat, mustard, sugarcane,
  sorghum, groundnut) and any saved custom crops are always readable; sprite
  thumbnail + hint, full keyboard support with
  Arrows/Home/End/Enter/Space/Escape, outside-click close), a **`+ Add Crop`**
  button that opens the Custom crops modal (signed-in users only), planned
  irrigation, **Plot Size** (numeric, 0.01–100,000, persisted in
  `cropwise-plot-size`, valid in the active area unit), market outlook and
  ranking focus.
  All three economics/rotation sliders play a reliable tick on every drag
  motion (the audio context is unlocked on the first gesture and ticks are
  skipped while it is suspended) plus a release blip. The summary carries an **N active**
  counter; a live **Applied to this ranking** strip under the controls lists
  every economic setting and the rotation rule in effect, shows an updating
  pulse while a request is in flight, and changing a control re-runs the
  ranking immediately (if a request is already running, the latest inputs are
  queued and run next instead of being dropped). Below **Recommend crops** sits
  **Save Current Farm**, which stores the live soil, climate, previous crop and
  irrigation readings to the signed-in account (signed-out visitors are asked
  to sign in).
- **Live farm economics (`#economicsPanel`, round 12)** — sits in `#farmDeck`
  between the insight deck and the crop cards. It calls
  `POST /api/economics/summary` (optionally with the JWT) for the top-ranked
  crop and renders: a scope strip (`Crop · plot unit` and the active money
  format), three scaled bars (gross revenue, input cost, net profit), three
  tiles (ROI %, break-even yield per ha + total qtl, expected yield per ha +
  total qtl), a four-row input-cost split (seeds / fertilizer / irrigation /
  labour with share bars), and a **Combined Farm P&L** block. Guests and
  accounts without a livestock plan see a *Crop only* pill, crop net = farm
  net and a hint to run the Animal Farm planner; once an animal plan exists it
  shows crop net, livestock net (+ per-month sub-line), synergy cards
  (crop residue → feed with usable tonnes; manure → fertilizer NPK with kg
  N/P/K), total synergy savings, total farm net profit and farm ROI. Plot size,
  area unit, money format, market outlook, irrigation, soil, previous crop and
  animal changes each live-refetch the summary; stale responses are discarded
  and a failed request shows an inline error instead of hanging in *Updating…*.
- **Crop rotation (`#rotationPanel`, round 12)** — beside the economics card.
  It calls `POST /api/rotation/plan` with the previous crop and soil / pH /
  rainfall / irrigation readings and shows a headline (`With no previous crop,
  start with …` or `After <crop>, sow …`), summary chips (legume seasons,
  average input saving %, overall water load), a three-column
  **Kharif → Rabi → Zaid** timeline (crop sprite, season months, category,
  *Recommended next crop* badge on the first season, soil-benefit flags,
  input-saving and water-load chips, a short rationale and a **Click to
  Apply** button), plus the soil-context status chips and amendment notes.
  **Click to Apply** writes that season's `apply` payload into the dashboard:
  previous crop, N/P/K/pH/rainfall sliders (clamped to the slider ranges) and
  planned irrigation, marks the preset as custom, shows a confirmation toast,
  re-runs the ranking and refreshes both cards; the applied season keeps an
  *Applied ✓* highlight on the fresh plan until a manual control change clears
  it. Both cards re-render from cache when the language changes.
- **Custom crops (`+ Add Crop`)** — signed-in users can add their own crops
  from a dark-glass modal (guests see a sign-in call-to-action that opens the
  Account Login tab). Fields: crop name (≤ 40 chars, unique per account,
  case-insensitive, built-in names rejected), category, seasonal water need
  (mm), cycle length (days), ideal pH range and estimated net profit entered in
  the active area unit (`ha` / `acre` / `bigha`; stored per hectare, rounded to
  paise). Saved crops are listed newest-first with category, cycle, pH and
  profit rendered in the active money format (`₹ Lakh` / `₹ Full`) and area
  unit, and can be removed individually. A custom crop joins both the native
  *Previous crop* select and the dark listbox; choosing one sends its name as
  `previous_crop` with no rotation penalty (×1.0). Removing the selected crop
  resets Previous crop to *None* and re-runs the ranking. Custom crops never
  change the built-in ranking maths or the crop model.
- **Diagnosis strip (`Soil health report`)** — verdict headline + index score,
  then three cards: a compact 46 px fertility ring with a thick amber-yellow
  arc for *Moderate* (emerald for *High*), pH gauge with a 0–14 track and
  status, nutrient-balance bars for N/P/K (limiting nutrients are tagged), and
  plain-language *What to do next* notes.
- **Insight deck (side-by-side comparison + sowing timeline)** — two frosted
  panels between the diagnosis strip and the recommendation cards, side by side
  on desktop and stacked full-width at ≤ 760 px:
  - **Compare crops** — pick 2–3 crops from the current ranking with the sprite
    chips (top 2–3 selected by default; picking a 4th swaps out the
    lowest-ranked selected crop; at least two stay selected). The table compares
    overall score, soil-climate fit, expected value, net profit, input cost,
    water coverage, water need, growing period and rotation factor, highlighting
    the best cell per row (lower is better for input cost, water need and
    growing period; ties stay unhighlighted). Three columns fit at desktop width
    and the panel scrolls horizontally if needed on narrow screens.
  - **Sowing & irrigation timeline** — choose any ranked crop to see its growing
    period split into four consecutive stages — land prep & sowing (10%),
    vegetative growth (40%), flowering (30%), maturity & harvest (20%) — with
    day ranges and stage water shares of the crop's seasonal need, plus a season
    water budget bar (seasonal rain + planned irrigation vs need) with coverage
    %, a shortfall / OK / surplus verdict and a practical note. Follows
    Metric/Imperial units and the active language.
- **Recommendation cards** — frosted glass matching the ☰ menu
  (`rgba(10, 18, 22, 0.90)`, 18 px backdrop blur, `1px solid rgba(52, 211, 153, 0.35)`
  border), with **one 32×32 pixel-art crop sprite** (hand-built per crop from
  layered, outlined pixel shapes in `web/sprites.js`, no image assets) sitting
  inline right beside the rank number and crop name, then cycle/fit and badges.
  Four stat tiles (expected value, net profit, water coverage, input cost) use
  crisp monospace tabular numerals; percentage and money figures share that
  treatment with the slider readouts and fertility ring. Water/price cautions
  follow (the `N CAUTIONS` tag is a clickable pill with an amber border), and
  *View Sowing Guide* / *Why this crop?* are pill-shaped secondary buttons with
  crisp 1 px borders.
  - Each card has a **ranking line** (`Ranking score … · fit … · rotation ×… ·
    focus`) so the effect of the economic controls is visible.
  - When a rotation penalty applies, the card shows an amber tag
    (`Rotation −25%` for the same crop, `Rotation −8%` for the same crop
    family), a note explaining why, and a *Rotation factor* row inside the
    sowing guide.
  - **Caution tags are actionable:** the warning badge on a card is a
    keyboard-focusable button. Clicking it (or pressing Enter/Space) jumps to
    that card's warnings and flashes them. Every warning shows a short
    **Solution** line with the practical fix (for example, the water shortfall
    in mm or inches) — the full caution list stays available as well.
- **Animal Farm view (`#animalView`)** — the second half of the 2-in-1 app,
  sharing the same dark Retro Pixel / Arcade Glow theme:
  - **Account gate** — signed-out visitors see a dark glass lock card explaining
    that the animal planner needs a TerraHerd account, with a *Sign in* CTA that
    opens the Account modal; logging in or registering from there unlocks the
    view and runs the current plan automatically. Logging out relocks the view
    and clears any stale result messages.
  - **Animal type picker** — three built-in buttons: **Cow / Buffalo**
    (`cow_buffalo`, the default), **Poultry** (`poultry`) and **Goat** (`goat`),
    followed by one button per saved **custom animal** (round 11, added with
    `+ Add Animal`). Each type loads its own starting defaults (herd size, shed
    area, feed budget, water supply, temperature) and accent icon.
  - **Five sliders** — Herd size, Shed area (sq ft), Daily feed budget
    (₹/day), Water supply (L/day) and Temperature (°C, shown in °F when the
    shared Metric/Imperial toggle is Imperial). Each has live values, tick SFX
    and the same accent glow as the crop controls; changing any control re-runs
    the plan.
  - **Dark glass result cards** (same frosted treatment as the menu and crop
    cards):
    - **Yield & Net Profit** — yield metric (milk litres, eggs, or live-weight
      gain kg), yield value, price per unit (per litre / per egg / per kg),
      monthly net profit (red when negative) and a status pill (`On track` /
      `Needs attention`).
    - **Daily Feed Ration** — ingredient list with per-day quantities and costs
      (green fodder, dry fodder, concentrate, minerals; layer mash & grit for
      poultry; etc.), total ration cost and feed status (`Adequate`, `Tight`,
      `Deficit`). Under-feeding scales down yield and adds a health surcharge;
      a feed surplus is flagged too.
    - **Vaccination Timeline** — an ordered day-by-day schedule (`Day 0`, `Day
      7`, …) of vaccines and deworming doses with notes (FMD, HS, BQ,
      brucellosis for cattle; Marek's, RDV, IBD, Lasota for poultry; PPR, ET,
      goat pox, FMD and deworming for goats).
    - **Custom animals** use the same cards with custom copy: the profit card
      shows **Plan efficiency** and **Estimated profit per unit / month**
      instead of milk/egg/weight yield, the feed card shows **Daily feed
      spend**, the required cost and a single **Complete feed mix** item at its
      per-animal daily spend (no kg quantities), and the vaccination card shows
      `0 doses` with a note that no timeline is defined for custom animals.
    - Resource alert chips appear when inputs trigger them: feed deficit or
      surplus, water short, heat stress, cold stress and cramped shed (the same
      alert keys apply to custom animals).
  - **Save / Load Animal Farm drawer** — a right-side glass drawer (Esc, X or
    backdrop closes) listing saved animal farms with load and remove actions,
    plus a name field and *Save* button. Blank names are saved as `My animal
    farm`; saved farms persist per account in `saved_animal_farms`. Saving and
    loading are account-only (`POST/GET/DELETE /api/animal-farms`). Custom
    animals are stored as `custom:<id>`; if a saved farm refers to a custom
    animal that was later deleted, loading it falls back to **Cow / Buffalo**
    and explains that the custom animal is no longer in the account.
  - **Reports** — *Export / share report* follows the active view: Crop Farm
    exports the crop snapshot (inputs, soil report, top picks) and Animal Farm
    exports the animal plan (inputs, yield & net profit, feed ration, vaccination
    timeline), using the same copy/share/download pipeline. Custom-animal
    reports print unit profit and plan efficiency, daily feed spend, the
    required amount and Complete feed mix cost, and the custom vaccination
    note (no kg/day lines).
- **Custom animals (`+ Add Animal`, Animal Farm view)** — signed-in users add
  their own animal type from a dark-glass modal: name (≤ 40 chars, unique per
  account, case-insensitive; built-in names and aliases rejected), category,
  daily feed cost (₹ per unit), daily water (L per unit), shed space (sq ft per
  unit) and estimated monthly profit per unit. Saved animals are listed with
  category, feed, water, shed and profit, and can be removed individually. A
  custom animal appears in the Animal type picker and plans with these defaults
  for 10 units: shed = space × 10, daily feed budget = cost × 10, water supply =
  need × 10, temperature 26 °C. The plan scales plan efficiency down for feed,
  water or shed shortfalls and temperatures outside 15–30 °C, adds a 50%
  surcharge on any missing feed cost, and reports `custom: true` plus the
  estimated profit per unit per month. Deleting the active custom animal resets
  the picker to Cow / Buffalo and re-runs the built-in plan; custom animals
  never change the built-in livestock profiles.
- **User Guide (☰ → User Guide)** — a detailed in-app manual in the shared
  dark-glass dialog with 8 sections: *Getting started*, *Crop Farm: soil,
  climate & ranking*, *Rotation & previous crop*, *Animal Farm planner*,
  *Custom crops & animals*, *Units, money & reading results*, *Account & data*
  and *Tips*. It has a hero with *Start the interactive tutorial* and *Close
  guide* actions, quick links to the crop and animal views, and is translated
  across all 21 language packs.
- **Interactive tutorial (☰ → Tutorial)** — an 11-step guided tour: welcome,
  switch between farms, enter soil & climate, start from a preset, fine-tune
  economics & rotation, add your own crops, read the crop ranking, plan your
  livestock, add a custom animal, read livestock cards & save, and open the
  menu & guide. It shows a step counter, a progress bar (`Step 6 of 11 — 55%
  complete`), clickable step rail, Back / Next, Restart tour and a completion
  screen. **Show me where** steps close the dialog, switch to the right view,
  open *Advanced* when needed, scroll the relevant controls into view with a
  glowing `.tour-pulse` outline and show a 3-second toast; reopening Tutorial
  resumes at the current step. Usable in all 21 languages.
- **Metrics footer** — model, holdout accuracy, macro F1, top-3 accuracy, crops
  and training rows straight from `/api/metrics`.
- **Header menu (☰)** — frosted glass dropdown (`rgba(10, 18, 22, 0.90)`,
  18 px backdrop blur, emerald hairline border, hairline section dividers,
  332 px wide, sized to fit a 1000 px-tall viewport without clipping), rebuilt
  on every open so profile, preferences and language are never stale. Numeric
  readouts use crisp monospace tabular figures. Top to bottom:
  - **Profile card** — initials (or a legacy Google mark for old local demo
    profiles), name, guest, demo or *Synced* account badge; opens *Account*. A
    signed-in TerraHerd account also gets a
    dedicated **Logout** row directly under the profile card;
  - **Preferences** — *Sound* and *Music* switches with volume bars (0–100%,
    default 85%); when a switch is OFF its volume row dims (`opacity: 0.4`)
    and is disabled. **Music is ON by default on every page load** and starts
    on the first click/keypress (autoplay policy); an explicit off mutes it for
    the session only. **Units** segmented toggle (**Metric** default /
    Imperial), **Language** picker, **Area unit** pills `ha` (default) /
    `acre` / `bigha` with the `1 ha = 2.47 acre = 4 bigha` hint, **Money
    format** pills `₹ Lakh` (default) / `₹ Full` with a live preview
    (`₹8.77 L` vs `₹8,77,000`) and **Animated background** pills `On`
    (default) / `Static`;
  - **Tools** (unnamed section) — *Export / share report*, *Settings* and
    *Reset to defaults*;
  - **TerraHerd** section — **User Guide** and **Tutorial** (round 11, each with
    its own pixel-style icon), followed by **Help** → *Message* (validated
    contact form that saves the note locally and prepares an `mailto:` draft)
    and *Call* (helpline card with a `tel:` link and copy-number button), and
    **About** → *Rate us* (1–5 star rating), *Terms of Use*, *Privacy Policy*
    and *Licences* (open-source notices, dataset/font credits and the
    background-footage attribution). *Terms of Use* and *Privacy Policy* are
    dated **29 December 2026** and were rewritten for the TerraHerd rename and
    the custom crops/animals features; all three legal pages remain
    English-only with a translated "shown in English only" note.
- **Languages (21):** two `<optgroup>`s — **Indian** (7): हिन्दी, বাংলা, मराठी,
  తెలుగు, தமிழ், ગુજરાતી, ಕನ್ನಡ; **Global** (14): English, Español, Français,
  Deutsch, Português, Italiano, Nederlands, Русский, العربية, 中文, 日本語,
  한국어, Türkçe, Bahasa Indonesia. English sits in Global. Every pack carries
  all **829 keys** (including the account/auth and saved-farm strings, the
  comparison and timeline panels, the round-10 animal planner — type labels,
  slider names, card titles, feed items, vaccines, alerts, drawer copy and
  `animalUnitEgg` — the round-11 User Guide sections, all 11 tutorial steps and
  their "Show me where" toasts, custom-crop / custom-animal modals, cards,
  reports and validation messages, the round-12 economics breakdown, plot
  size, rotation planner (seasons, months, soil benefits, statuses, water
  load, apply button/toast), animal applied-strip chips and the five
  rotation-only crop names, the round-13 strong-password hint/error,
  `accLogoutAll` / `accSignedOutAll`, `farmLoadMore` and the `errTimeout`
  retry message, and legacy OTP keys kept for compatibility).
  Language is saved in `cropwise-lang`, updates `<html lang>`,
  the page title, static labels, presets, crop names, diagnosis notes,
  rankings, reports and menu/dialog pages (an open guide, tutorial or custom
  modal re-renders in place when the language changes). Arabic and other RTL
  text is localised, but `dir="rtl"` is deliberately not applied to avoid
  layout regressions. *Terms of Use*, *Privacy Policy* and *Licences* stay in
  English with a translated "shown in English only" note.
- **Area unit & money format (display-only):** `cropwise-area-unit` (`ha` |
  `acre` | `bigha`; factors 1 / 2.47 / 4) drives the N/P/K slider readouts
  (`kg/ha` → `kg/acre` → `kg/bigha`), the nutrient rows in the diagnosis
  report, every card figure — Expected Value, Net Profit and Input Cost are
  divided by the factor and labelled per selected unit — plus sowing guides,
  economics notes and the report. `cropwise-money` (`lakh` | `full`) switches
  money style: **₹ Lakh** compacts ≥ ₹1 lakh to `₹8.77 L` and ≥ ₹1 crore to
  `₹1.23 Cr` (smaller amounts use full grouping); **₹ Full** always prints
  full Indian-grouped rupees (`₹8,77,000`, `₹1,23,45,678`). Slider backing
  values, `state`, the API payload and all stored data stay metric (kg/ha,
  rupees) — only the display changes.
- **Units (Metric / Imperial, display-only):** remembered in `cropwise-units`.
  Imperial converts temperature to °F, rainfall to in/mo and irrigation/water
  depth to inches across sliders, cards, guides, warnings, the applied-economics
  strip and the report. N/P/K display is driven by **Area unit** (not Imperial),
  so the two toggles never compete for the same readout.
- **Animated background (On / Static):** switch from the menu pills or the
  Settings switch (`cropwise-video`). `Static` adds `body.video-off`, hides the
  video and shows `farm-poster.jpg`; `prefers-reduced-motion` still forces the
  poster.
- **Reset to defaults:** in the ☰ menu; resets Sound (on), Music (on, starting
  playback again if it was muted), both volumes (85%), Animated background
  (On), Units (Metric), Area unit (ha), Money format (₹ Lakh) and Language
  (English), then flashes *Defaults restored.* Sliders, previous crop, profile,
  rating and messages are left untouched. When signed in, the reset preferences
  are synced to the account (the saved default preset follows the preset still
  applied to the soil).
- **Account & sign-in:** the Account page (opened from the menu profile card) is
  a dark glass modal with **Login / Register / Guest** tabs, inline field
  validation, and disabled *Signing in… / Creating account…* loading states.
  Accounts are **name + password only** — there is no email field, no
  verification code and no OTP step anywhere in the UI. The old *Continue with
  Google* demo button has been removed; legacy local profiles saved with
  `provider: "google"` still render in the menu.
  - **Registration (name + password only):** *Register* takes a name (2–40
    chars), a password (8–72 chars, at least one letter and one number) and a
    confirmation, and hashes the password with **bcrypt** (cost 12). Names are
    unique case-insensitively, so registering an existing name in different
    casing returns HTTP 400 *"This name is already taken. Please choose a
    different name."* (shown under the Name field). Short names, short/weak
    passwords and mismatched confirmations are rejected inline before any
    request is sent; the server repeats the same policy (common/guessable
    passwords such as `password1` or low-variety strings are rejected with
    *"This password is too easy to guess. Choose a stronger password."*). On
    success the API sets the `cw_access` / `cw_refresh` HttpOnly cookies plus
    the readable `cw_csrf` cookie and returns only `{"user": ...}`; the guest's
    current preferences are carried over, and the account is marked verified
    with no OTP stored. No email address is requested or collected.
  - **Sign-in & sessions:** *Login* accepts a name (case-insensitive) plus
    password via `POST /api/auth/login` (`identifier`). Empty fields show
    *"Enter your name."* / *"Enter your password."* inline; wrong credentials
    show *"Incorrect name or password."* in the modal; five failures lock the
    account for 15 minutes and repeated attempts are rate-limited (429 → *"Too
    many requests. Please wait a moment and try again."*). No token is stored in
    `localStorage` (the legacy `cropwise-token` key is deleted on load); the
    cached profile-only record (with `provider: "server"`, `is_verified: true`,
    no email, no token) lives in `cropwise-account`. `apiRequest` sends cookies
    with every call, echoes `cw_csrf` in `X-CSRF-Token` for writes, and when the
    30-minute access cookie expires it calls `POST /api/auth/refresh` once
    (single-flight), then retries the failed request. Requests time out after
    12 s (20 s for `/api/recommend`) with a friendly retry message.
  - **Synced preferences:** while signed in, changing Language, Units, Area
    unit, Money format, Animated background, Sound, Music, the active preset or
    *Reset to defaults* updates local state immediately and, 600 ms after the
    last change, sends one `PUT /api/user/preferences` with the full preference
    payload. Logging in, registering or reloading (`GET /api/auth/me`) applies
    the saved preferences and the account's default preset to the dashboard;
    stored music preferences are ignored locally because music always starts ON
    (see *Sound & music*). Logging out (`POST /api/auth/logout`, or the menu's
    Logout) revokes the session server-side, clears the cached profile and keeps
    local preferences for guest use; the Account page also has **Log out all
    devices** (`POST /api/auth/logout-all`) which revokes every session of the
    account. A revoked/expired session drops the local session without touching
    local settings. Saved crop/animal farm and custom-entry lists are paginated
    (50 per page) with a *Load more* button.
  - **Saved farms:** *Save Current Farm* in the sidebar posts the live soil
    N/P/K/pH, temperature, humidity, rainfall, previous crop and planned
    irrigation to `POST /api/user/farms`. The signed-in Account page lists the
    saved crop farms with their readings and a *Remove* button (`DELETE
    /api/user/farms/{id}`). In the Animal Farm view, *Save / Load Animal Farm*
    posts the current livestock plan (farm name, animal type, herd size, shed
    area, daily feed budget, water supply, temperature and estimated monthly
    profit) to `POST /api/animal-farms`, lists saved animal farms in the drawer
    (`GET /api/animal-farms`) and removes them with `DELETE
    /api/animal-farms/{id}`. Signed-in users also manage **custom crops**
    (`POST/GET /api/custom-crops`, `DELETE /api/custom-crops/{id}`) and
    **custom animals** (`POST/GET /api/custom-animals`, `DELETE
    /api/custom-animals/{id}`) from the `+ Add Crop` / `+ Add Animal` modals;
    both lists load with the account and are cleared on logout. "Clear cache &
    local data" wipes every `cropwise-*` key (including the token) but does not
    delete the server account, its saved farms or its custom crops/animals.
  - **Guest tab:** the **Guest** tab holds *Continue as Guest*
    (`provider: "guest"`, *"No account or password needed."*). Guest and legacy
    local profiles are stored only in this browser under `cropwise-account`,
    can edit name, phone and village/district, or sign out. Menu, account and
    Settings copy explicitly label the device-only behaviour; signing in to a
    TerraHerd account syncs preferences, saved farms and custom crops/animals
    to the server.
- **Export / share report:** *☰ → Export / share report* builds a plain-text
  snapshot and a self-contained HTML report from the last run in the **active
  view** — for Crop Farm: inputs with temperature/water in the selected
  Metric/Imperial units, N/P/K and all money in the selected area unit and
  money format, soil-health verdict, top picks with ranking lines, input cost
  and solutions; for Animal Farm: livestock inputs, yield & net profit, daily
  feed ration and the day-by-day vaccination timeline. **Copy summary** uses the
  clipboard (with a legacy fallback), **Share** uses `navigator.share` when
  available and otherwise copies with an explanation, and **Download report**
  saves `cropwise-report-YYYYMMDD-HHMM.html`.
- **Settings dialog:** language, units, area unit, money format, Reset to
  defaults, Sound and Music live **only in the ☰ menu**. Settings keeps just
  *Experience* (the Animated background switch, kept in sync with the menu
  pills) and *Sliders & local data* — **Reset sliders** (soil + economics back
  to the account's default preset, or the first preset for guests, and re-run)
  and **Clear cache & local data** (wipes every `cropwise-*` key, including a
  signed-in token; resets video, SFX and music to ON, volumes to 85%, language
  to English, units to Metric, area unit to ha and money format to ₹ Lakh;
  rebuilds Settings in place; does not move the sliders; **Reset sliders**
  also resets the Animal Farm sliders to the cow/buffalo defaults). Without an
  account, every preference stays in `localStorage`; with a TerraHerd account,
  preferences, saved crop/animal farms and custom crops/animals also sync to
  the local SQLite database through the API. Contact details (`SUPPORT_EMAIL`
  — `support@terraherd.app` by default — and `SUPPORT_PHONE` in `web/app.js`)
  are demo placeholders — edit them before publishing.

Behind it runs a **looping pixel-art farm clip** (`web/assets/farm.mp4`), fixed
full-screen and covered by a dark gradient so every control stays readable.

- **4 min 45 s**, 960×540 H.264 at 24 fps, **26 MB**, **no audio stream** (also marked `muted`)
- six dialogue-free scenes cycled with 1 s crossfades: pond fishing → pond,
  garden, village path & stone circle → festival meadow → river bridge & forest
  → autumn harvest fields → blossom village pond → back around
- brightness lifted both in the encode (`eq=brightness=0.05:saturation=1.12`)
  and in CSS (`filter: brightness(1.16) saturate(1.06)`), with a light overlay
- 1 s fade in/out at the ends; `autoplay muted loop playsinline`; the video
  pauses and a static poster (`farm-poster.jpg`) is shown when
  `prefers-reduced-motion: reduce` is set
- built from the source with `ffmpeg` (via `imageio-ffmpeg` in the venv) —
  replace `web/assets/farm.mp4` with any licensed clip to swap it

> **Attribution note:** the sample `farm.mp4` is a short clip from *Kynseed*
> gameplay by SharkyGames, added from a user-supplied local download as a demo
> backdrop. It carries third-party copyright — swap it for a licensed or
> self-made clip before publishing the project.

### Sound & music

Two audio systems, both synthesized with the Web Audio API — no audio files,
no licensing:

| | What | Controls |
| --- | --- | --- |
| **Music** (`music.js`) | Slow Dm9 → Bbmaj7 → Gm7 → A7sus pad under a pentatonic arpeggio; low-pass (2.6 kHz) → compressor → master volume, with a feedback-delay send | **☰ → Music** switch + volume bar (Settings has no audio controls) |
| **SFX** (`sfx.js`) | 8-bit blips: button click, slider tick/select, preset select, panel open, error buzz, coin, with short envelopes | **☰ → Sound** switch + volume bar (Settings has no audio controls) |

- Both volume bars run from **0–100%** with a default of **85%**, update the
  output immediately while playing/previewing, and persist as
  `cropwise-sfx-volume` / `cropwise-music-volume`. SFX also tick softly while
  dragging soil/economics sliders: `tick(ratio)` is throttled to **45 ms**,
  uses a short **triangle** wave whose pitch rises from **260 Hz** (low end) to
  **680 Hz** (high end) at gain **0.08** with a quick fade-out, and a release
  blip plays on `change`. The audio context is unlocked on the first pointer or
  key gesture; `tick()` returns `false` and schedules nothing while the context
  is suspended, and the 45 ms throttle timestamp only advances on a successful
  tick — so every drag motion on the three economics/rotation sliders
  (`irrigation_mm`, `market_pressure`, `profit_weight`) ticks reliably with no
  silent gaps. Ticks follow the Sound switch and music follows the Music
  switch.
- `window.SFX` exposes `getVolume()`, `setVolume(v)`, `resetVolume()` and
  `preview()`; `window.Music` exposes `isPlaying()`, `start()`, `stop()`,
  `toggle()`, `getVolume()`, `setVolume(v)` and `resetVolume()`. `setVolume(0)`
  mutes cleanly; SFX are silent at 0.
- **Louder by design:** SFX base gains were raised and the music graph now runs
  through a −10 dB compressor with a hotter pad/arpeggio envelope and master
  level, so both are clearly audible at the default 85%.
- **Music is ON by default on every page load.** Browsers block autoplay, so
  at boot music is *armed* and starts automatically on the first pointer or
  key gesture anywhere on the page, regardless of any stored
  `cropwise-music=off`; a first gesture directly on the header toggle or the
  menu Music switch starts music without immediately switching it off again.
  An explicit off mutes music for the rest of the session and stores
  `cropwise-music=off`, but the next page load still turns music back ON after
  the first gesture (and the synced `music_enabled` pref is reported as on).
  The SFX switch lives in `cropwise-sfx`; the video preference lives in
  `cropwise-video`; the display preferences live in `cropwise-area-unit`,
  `cropwise-money` and `cropwise-units`. Turning Sound or Music off dims and
  disables its own volume row in the menu.
- **Reset to defaults** (☰ menu) resets SFX on, music on (restarting playback
  if it was muted), both volumes 85%, video on, units metric, area unit ha,
  money format ₹ Lakh and language English without touching the sliders,
  previous crop, profile, rating or messages.
- **Clear cache & local data** wipes every `cropwise-*` key and resets the same
  preferences (SFX on, music on, volumes 85%, video on, language English,
  units Metric, area unit ha, money format ₹ Lakh). It does **not** move the
  sliders — use **Reset sliders** for that.

To use a real track instead, drop an `<audio loop>` element in `index.html` and
delete `music.js`.

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/recommend` | Ranked recommendations + soil diagnosis. A signed-in user's custom crop name may be sent as `previous_crop`; it echoes into `context.previous_crop` and applies no rotation penalty (`rotation_penalty` 1.0) |
| `POST` | `/api/economics/summary` | **Round 12, optional sign-in (cookie or Bearer; cached 60 s, `X-Cache: HIT|MISS`).** Body: soil (`N`, `P`, `K`, `temperature`, `humidity`, `ph`, `rainfall`), `irrigation_mm`, optional `previous_crop`, `market_pressure` (−1..1), optional `crop` (defaults to the best fit), `area_unit` (`ha` \| `acre` \| `bigha`), `plot_size` (0.01–100000), `money_format` (`lakh` \| `full`), `include_animal` + optional `animal` (same fields as `/api/animal-recommend`; custom animals need the owner's JWT). Returns `crop`, `previous_crop`, `area` (`unit`, `plot_size`, `hectares`, `units_per_ha`, `label`), `money_format`, `crop_economics` (`total`, `per_hectare`, `per_unit`, `cost_split` seeds/fertilizer/irrigation/labour with `share` + totals, `effective_price_inr_qtl`, `market_factor`, `break_even_yield_total_qtl`, `expected_yield_total_qtl`, `water_coverage`), `animal`, `synergy` (`has_animal`, `residue_feed_saving`, `manure_fertilizer_saving`, `total_saving`, `residue` + `manure` detail/caps), `combined` (`crop_net_profit`, `animal_net_profit`, `synergy_savings`, `total_net_profit`, `total_revenue`, `total_cost`, `roi_pct`, `has_animal`), `formatted` strings for every figure, `notes` and `authenticated`. Crop and residue/manure synergy scale with the plot; the livestock enterprise is full-herd annual and not scaled. Unknown explicit `crop` → 404; a custom livestock type needs the owner's JWT (else 400) |
| `POST` | `/api/rotation/plan` | **Round 12.** Body: `previous_crop` (nullable; built-in, rotation-only or custom names), `N`, `P`, `K`, `ph`, `rainfall`, `irrigation_mm`. Returns `previous_crop`, `previous_label`, `previous_category`, `previous_known`, `fallback_used`, `next_crop`, `rules`, `seasons` (3: `season` kharif/rabi/zaid, `season_label`, `months`, `crop`, `crop_label`, `category`, `is_legume`, `recommended_next`, `water_need_mm`, `duration_days`, `water_load` + `water_load_label`, `input_saving_pct`, `soil_benefits: [{key, label}]`, `why`, `repeated`, and `apply: {previous_crop, N, P, K, ph, rainfall, irrigation_mm}`), `summary` (`headline`, `legume_count`, `average_input_saving_pct`, `total_input_saving_pct`, `water_load`) and `context` (current readings, `N_status`/`P_status`/`K_status`/`ph_status`/`rainfall_status`, amendment `notes: [{key, text}]`) |
| `GET` | `/api/crops` | Crop catalogue with economics |
| `GET` | `/api/metrics` | Training metrics and feature importance |
| `GET` | `/api/presets` | Demo soil scenarios |
| `GET` | `/api/animals` | Public reference: supported livestock types (`cow_buffalo`, `poultry`, `goat`), yield labels, per-animal water/space/temperature ranges and slider defaults |
| `GET` | `/api/health` | Liveness + readiness: `status`, `version`, `uptime_seconds`, `database` (`ok` / `error` from a `SELECT 1` probe) and `time`. Answers 200 when healthy, 503 when the database probe fails |
| `POST` | `/api/auth/register` | Create an account with **name + password only** (+ optional guest prefs); sets the `cw_access`, `cw_refresh` and `cw_csrf` cookies and returns `{"user": ...}` (no token in the body) — no email is required, collected or returned, and no OTP is created. 400 on a duplicate name (`This name is already taken. Please choose a different name.`), blank name/password or weak password (min 8 chars with a letter and a number, not a common/guessable password); 422 on strict-schema violations; 429 when rate-limited (5/min/IP) |
| `POST` | `/api/auth/login` | Sign in with `identifier` (account name, case-insensitive) + password; sets the session cookies and returns `{"user": ...}`. Wrong credentials → 401 `Incorrect name or password.`; blank fields → 400; 5 failed attempts lock the account for 15 minutes → 429 with `Retry-After`; rate-limited (5/min/IP) → 429 |
| `POST` | `/api/auth/refresh` | Rotate the refresh token: requires the `cw_refresh` cookie plus matching `cw_csrf` header; issues fresh `cw_access` / `cw_refresh` / `cw_csrf` cookies and returns `{"user": ...}`. Revoked, expired or unknown/reused refresh tokens → 401 `Your session has expired. Please sign in again.` with cleared cookies; reusing a rotated token revokes the session |
| `POST` | `/api/auth/logout` | Revoke the current session server-side and clear the auth cookies (`{ok, revoked}`); cookie requests need `X-CSRF-Token` |
| `POST` | `/api/auth/logout-all` | Revoke every session of the signed-in account ("Log out all devices") and clear the auth cookies; cookie requests need `X-CSRF-Token` |
| `GET` | `/api/auth/me` | Current profile + preferences from the `cw_access` cookie (or `Authorization: Bearer <access JWT>`). For cookie sessions, re-issues the session-bound `cw_csrf` cookie if it is missing or mismatched |
| `PUT` | `/api/user/preferences` | Update any of `language`, `units`, `area_unit`, `money_format`, `default_preset`, `sound_enabled`, `music_enabled`, `animated_background` (signed in; cookie writes need `X-CSRF-Token`) |
| `POST` | `/api/user/farms` | Save the current farm readings — `N`, `P`, `K`, `ph`, `temperature`, `humidity`, `rainfall`, optional `previous_crop`, `irrigation_mm` (signed in; 201) |
| `GET` | `/api/user/farms` | List the signed-in user's saved farms (`{count, total, limit, offset, farms}`; query `limit` 1–100 default 50, `offset` ≥ 0) |
| `DELETE` | `/api/user/farms/{farm_id}` | Remove one of the user's saved farms (404 if not theirs or missing) |
| `POST` | `/api/animal-recommend` | **Round 10, signed in required; round 11 adds `custom:<id>`.** Body: `animal_type` (`cow_buffalo` \| `poultry` \| `goat`, aliases like `Buffalo` / `Cow` normalised; or `custom:<id>` for one of the signed-in user's custom animals), `herd_size` (1–500), `shed_area_sqft` (0–200000), `feed_cost_per_day` (₹/day), `water_liters` (L/day), `temperature_c` (−20–60); omitted fields fill that type's defaults (custom animals default to 10 units, shed = space × 10, feed = cost × 10, water = need × 10, 26 °C). Returns `animal_type`, `animal_label`, normalised `input`, plus sections `yield`, `net_profit`, `monthly_profit_est`, `status`, `daily_feed_ration`, `vaccines`, `alerts` (localisable keys: `feed_deficit`, `feed_surplus`, `water_short`, `heat_stress`, `cold_stress`, `shed_cramped` with numeric `params`). A custom animal response also carries `custom: true`, `category`, `yield.metric: "custom"`, a single `feed_custom` ration item, `vaccines: []` and `net_profit.est_profit_per_unit`. Unknown type or another user's/missing custom animal → 400/404 |
| `POST` | `/api/animal-farms` | Save an animal farm (signed in; 201). Same body plus optional `farm_name` (≤ 80 chars; blank → `My animal farm`) and optional finite `monthly_profit_est` (kept if supplied; recomputed server-side only when omitted or non-finite). Returns `{farm}` |
| `GET` | `/api/animal-farms` | List the signed-in user's saved animal farms (`{count, total, limit, offset, farms}`; `limit` default 50, max 100) |
| `DELETE` | `/api/animal-farms/{farm_id}` | Remove one of the user's saved animal farms (404 if not theirs or missing) |
| `POST` | `/api/custom-crops` | **Round 11, signed in required; 201 `{crop}`.** Body: `name` (1–40 chars, trimmed/whitespace-collapsed; unique per account case-insensitively; built-in crop names rejected), `category` (1–30 chars, stored trimmed/lower-case), `water_need` (0–5000 mm), `duration_days` (1–1095, integer), `ideal_ph_min` / `ideal_ph_max` (0–14, min ≤ max), `est_profit_per_ha` (−10,000,000–100,000,000 ₹/ha; finite). Duplicate → 400 `You already have a custom crop with this name.`; built-in name → 400 `This name matches a built-in crop. Choose a different name.`; bad pH order → 400 `Minimum pH must be less than or equal to maximum pH.` |
| `GET` | `/api/custom-crops` | List the signed-in user's custom crops, newest first (`{count, total, limit, offset, crops}`; `limit` default 50, max 100) |
| `DELETE` | `/api/custom-crops/{crop_id}` | Remove one of the user's custom crops (`{deleted: true, id}`; 404 `Custom crop not found.` if not theirs or missing) |
| `POST` | `/api/custom-animals` | **Round 11, signed in required; 201 `{animal}`.** Body: `name` (1–40 chars, case preserved; unique per account case-insensitively; built-in names/aliases rejected), `category` (1–30 chars, preserved), `daily_feed_cost` (0–100,000 ₹/unit/day), `daily_water_l` (0–10,000 L/unit/day), `shed_area_per_unit_sqft` (0–10,000), `est_monthly_profit_per_unit` (−10,000,000–10,000,000 ₹/unit/month); all finite. Duplicate → 400 `You already have a custom animal with this name.`; built-in name/alias → 400 `This name matches a built-in animal type. Choose a different name.` |
| `GET` | `/api/custom-animals` | List the signed-in user's custom animals, newest first (`{count, total, limit, offset, animals}`; `limit` default 50, max 100) |
| `DELETE` | `/api/custom-animals/{animal_id}` | Remove one of the user's custom animals (`{deleted: true, id}`; 404 `Custom animal not found.` if not theirs or missing) |

Preferences live in the `users` table (`language` `en`, `area_unit` `ha`,
`money_format` `lakh`, `default_preset` `Horticulture orchard`, `sound_enabled`
1, `music_enabled` 1, `units` `metric`, `animated_background` 1 by default),
saved crop farms in `saved_farms` (`user_id` FK, name, N, P, K, pH, temperature,
humidity, rainfall, `previous_crop`, `irrigation_mm`, `created_at`) and saved
animal farms in `saved_animal_farms` (`user_id` FK, `farm_name`, `animal_type`,
`herd_size`, `shed_area_sqft`, `feed_cost_per_day`, `monthly_profit_est`,
`water_liters`, `temperature_c`, `created_at`), custom crops in `custom_crops`
(`user_id` FK, `name` COLLATE NOCASE, `category`, `water_need`,
`duration_days`, `ideal_ph_min`, `ideal_ph_max`, `est_profit_per_ha`,
`created_at`; UNIQUE `(user_id, name)`), and custom animals in
`custom_animals` (`user_id` FK, `name` COLLATE NOCASE, `category`,
`daily_feed_cost`, `daily_water_l`, `shed_area_per_unit_sqft`,
`est_monthly_profit_per_unit`, `created_at`; UNIQUE `(user_id, name)`). All
child tables and `sessions` cascade on user deletion. Sessions live in the
`sessions` table (`id`, `user_id`, `refresh_hash`, `prev_refresh_hash`,
`csrf_token`, `created_at`, `rotated_at`, `last_used_at`, `expires_at`,
`revoked_at`, `ip`, `user_agent`) and every access token carries the session id
as its `sid` claim, so a revoked session rejects its access cookie and Bearer
token immediately. Access tokens are HS256 JWTs signed with `SECRET_KEY`
that expire after 30 minutes by default (5–120 via
`ACCESS_TOKEN_EXPIRE_MINUTES`); refresh tokens are opaque random strings stored
only as SHA-256 hashes and rotate on every refresh. Missing, malformed, expired
or revoked credentials return HTTP 401; unsafe cookie-sourced requests without a
valid `X-CSRF-Token` return 403 `Invalid or missing CSRF token.`; rate-limited
requests return 429 with `Retry-After`. Passwords (bcrypt cost 12 hashes) and
the legacy private `email` column are never returned or logged; new accounts
get a `noemail-<uuid>@cropwise.local` placeholder there and the `is_verified` /
`otp_code` / `otp_expires_at` columns are kept for migration compatibility only
(always verified, OTP empty).

```bash
# 1. Register -> 200 {"user": ...} + cookies (name + password only, no email).
#    -c stores cw_access + cw_refresh (HttpOnly) and cw_csrf (readable) in cookies.txt.
curl -i -c cookies.txt -X POST http://127.0.0.1:8000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Asha Mondal","password":"secret123"}'
# 2. Call an authenticated endpoint with the cookie jar (or POST /api/auth/login
#    with {"identifier":"Asha Mondal","password":"secret123"} first)
curl -b cookies.txt http://127.0.0.1:8000/api/auth/me
# 3. Unsafe methods echo the cw_csrf cookie in X-CSRF-Token (double submit)
CSRF=$(awk '$6=="cw_csrf"{print $7}' cookies.txt)
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/user/farms \
  -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" \
  -d '{"name":"Plot A","N":92,"P":44,"K":42,"temperature":24.5,"humidity":84,"ph":6.6,"rainfall":230}'
# 4. Refresh rotates all three cookies (re-read $CSRF after this); logout revokes
#    this session, logout-all revokes every session of the account
curl -b cookies.txt -c cookies.txt -X POST http://127.0.0.1:8000/api/auth/refresh -H "X-CSRF-Token: $CSRF"
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/auth/logout -H "X-CSRF-Token: $CSRF"
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/auth/logout-all -H "X-CSRF-Token: $CSRF"
# CLI clients without cookies may instead send the cw_access JWT as a Bearer token
# (exempt from CSRF, still bound to the server-side session):
#   -H "Authorization: Bearer <value of cw_access>"
```

```bash
curl -X POST http://127.0.0.1:8000/api/recommend \
  -H "Content-Type: application/json" \
  -d '{"N":92,"P":44,"K":42,"temperature":24.5,"humidity":84,
       "ph":6.6,"rainfall":230,"irrigation_mm":120}'
```

```json
{
  "model": "ExtraTrees",
  "diagnosis": { "fertility_label": "moderate", "ph_status": "near neutral", ... },
  "recommendations": [
    {
      "crop": "rice",
      "suitability": 0.922,
      "expected_value": 72214.0,
      "expected_profit": 78323.0,
      "water_coverage": 0.87,
      "irrigation_gap_mm": 160.0,
      "fit": [ { "feature": "ph", "status": "optimal", "value": 6.6,
                 "preferred_low": 6.1, "preferred_high": 7.2 } ],
      "warnings": ["Water shortfall of 160 mm — budget for supplemental irrigation."]
    }
  ]
}
```

```bash
# Animal Farm planner (signed-in account; cookie jar + CSRF header, or Bearer)
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/animal-recommend \
  -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" \
  -d '{"animal_type":"cow_buffalo","herd_size":4,"shed_area_sqft":160,
       "feed_cost_per_day":650,"water_liters":360,"temperature_c":26}'
```

The animal response returns the normalised `input` and `animal_label` with
`yield` (metric, per-day and per-month output, price per unit and revenue),
`daily_feed_ration` (ingredient quantities, costs, shares, total and status
`adequate`/`tight`/`deficit`), `vaccines` (day-indexed doses with notes),
`net_profit` / `monthly_profit_est` (revenue, feed cost, other costs, net and
margin, including a feed-deficit surcharge and manure/by-product credit),
`status` (`good` / `attention`, shown as *On track* / *Needs attention*)
and `alerts`.

```bash
# Custom crops & animals (round 11, signed-in account; cookie jar + CSRF header)
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/custom-crops \
  -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" \
  -d '{"name":"Test Ragi","category":"Millet","water_need":400,
       "duration_days":100,"ideal_ph_min":6.0,"ideal_ph_max":7.5,
       "est_profit_per_ha":52000}'

curl -b cookies.txt -X POST http://127.0.0.1:8000/api/custom-animals \
  -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" \
  -d '{"name":"Test Quail","category":"Poultry","daily_feed_cost":20,
       "daily_water_l":1.5,"shed_area_per_unit_sqft":3,
       "est_monthly_profit_per_unit":150}'

curl -b cookies.txt -X POST http://127.0.0.1:8000/api/animal-recommend \
  -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" \
  -d '{"animal_type":"custom:1","herd_size":10}'

# Paginated lists: ?limit=50&offset=0 (limit 1..100, default 50)
curl -b cookies.txt "http://127.0.0.1:8000/api/user/farms?limit=50&offset=0"
```

```bash
# Live farm economics + 3-season rotation (round 12; economics JWT optional)
curl -X POST http://127.0.0.1:8000/api/economics/summary \
  -H "Content-Type: application/json" \
  -d '{"N":92,"P":44,"K":42,"temperature":24.5,"humidity":84,"ph":6.6,
       "rainfall":230,"irrigation_mm":120,"previous_crop":"rice",
       "area_unit":"acre","plot_size":2.5,"money_format":"lakh",
       "include_animal":false}'

curl -X POST http://127.0.0.1:8000/api/rotation/plan \
  -H "Content-Type: application/json" \
  -d '{"previous_crop":"rice","N":92,"P":44,"K":42,"ph":6.6,
       "rainfall":230,"irrigation_mm":120}'
```

Custom-animal plans use a simplified deterministic model: a **Plan
efficiency** factor (feed, water and shed adequacy × a 15–30 °C temperature
factor) scales the estimated monthly profit per unit, a budget shortfall adds a
50% surcharge on the missing feed cost, the ration is a single *Complete feed
mix* line and there is no vaccination timeline. They are planning estimates,
not veterinary advice.

---

## Project layout

```
cropwise/
├── data/raw/crop_recommendation.csv   # 2,200 records, 22 crops
├── src/cropwise/
│   ├── config.py        # paths, constants, reference scales, loads .env; DEBUG, CORS_ORIGINS, LOG_DIR, BACKUP_DIR
│   ├── data.py          # loading + physical-sanity validation
│   ├── features.py      # 25 new agronomic features (stateless) + 7 raw = 32 inputs
│   ├── model.py         # pipeline factory, 5 candidate estimators
│   ├── train.py         # CV, holdout eval, importance, artifact
│   ├── economics.py     # crop economics, water balance, rotation
│   ├── farm_economics.py # round-12 whole-farm P&L: plot/area/currency scaling, cost split, break-even, livestock enterprise + residue/manure synergy, combined P&L, INR formatting
│   ├── rotation.py      # round-12 three-season Kharif → Rabi → Zaid rotation: crop rules + fallbacks, soil benefits, input saving %, water load, water-stress swaps, per-season apply targets
│   ├── recommend.py     # expected-value ranking + explanations
│   ├── animal.py        # round-10/11 livestock planner: built-in profiles + custom-animal engine (efficiency, feed/water/shed scaling, alerts)
│   ├── database.py      # SQLite (WAL, foreign_keys, busy_timeout, cache_size) schema + in-place migration + static parameterised CRUD: users, sessions (refresh/CSRF hashes, revocation), saved_farms, saved_animal_farms, custom_crops, custom_animals; lockout helpers; pagination + indexes
│   ├── auth.py          # bcrypt cost 12, strong-password policy, SECRET_KEY validation, HS256 access JWTs (sid/jti typ), opaque refresh/CSRF token helpers, session expiry
│   ├── cache.py         # round-13 thread-safe TTL caches for /api/recommend and /api/economics/summary
│   ├── logging_config.py # round-13 rotating logs/app.log + logs/security.log, request-id filter, log_security()
│   ├── mailer.py        # legacy round-8 OTP/SMTP helper (kept for reference; no longer called by the API)
│   └── api.py           # FastAPI "TerraHerd API" (strict Pydantic schemas, cookie sessions + CSRF + Bearer, slowapi limits, lockout, security headers/CSP, CORS, 1 MB cap, gzip, caching, pagination, /api/health DB probe, generic JSON errors) + static web/
├── backup_db.py         # round-13 online SQLite backup CLI (integrity_check + pruning)
├── web/                 # dark dashboard + video backdrop (dependency-free)
│   ├── assets/
│   │   ├── farm.mp4     # 4:45 muted looping pixel-farm montage (26 MB)
│   │   └── farm-poster.jpg  # poster / reduced-motion fallback frame
│   ├── sprites.js       # 32×32 generated pixel-art sprites for all 22 crops
│   ├── sfx.js           # louder 8-bit SFX (45 ms slider ticks, 260→680 Hz, suspended-context guard) + volume API
│   ├── music.js         # adaptive ambient soundtrack, ON by default (first-gesture resume) + volume/transport API
│   ├── i18n.js          # i18n runtime + English strings (829 keys) + 21-language registry
│   ├── i18n-*.js        # 20 packs × 829 keys: hi bn mr te ta gu kn (Indian)
│   │                    #   + es fr de pt it nl ru ar zh ja ko tr id (Global)
│   ├── styles.css       # retro arcade theme, frosted cards/menu/insight deck, custom picker, auth modal, view switcher, animal cards/drawer/lock, custom modals, guide + tutorial, round-12 plot-size field + farm deck (economics bars/tiles/split/combined P&L/synergy cards, rotation timeline/season cards/apply/context chips), enriched animal applied chips + busy button, round-13 .farm-more Load-more button, responsive layout
│   ├── index.html       # dashboard markup (arcade header + TerraHerd wordmark + view switcher, crop view, animal view/cards/drawer, insight deck, #farmDeck with #economicsPanel + #rotationPanel, custom previous-crop listbox, Plot Size field, + Add Crop / + Add Animal, tutorial toast, Save Current Farm, 21 i18n scripts, ?v=13)
│   └── app.js           # dashboard logic, view switcher, animal planner UI, custom crops/animals CRUD + pickers (paginated load-all), User Guide + tutorial, round-12 live economics + rotation, i18n, presets, cards, comparison + timeline, custom picker, round-13 cookie-session apiRequest (credentials + X-CSRF-Token, single-flight refresh-and-retry, timeout/network errors, legacy token purge), login/register/logout/logout-all, Load more lists, lazy sprites, 200 ms debounce, area/money display, menu/dialog pages, audio UI
├── scripts/
│   ├── fetch_data.py    # re-download the dataset
│   ├── build_deck.py    # regenerate the 11-slide pitch deck from metrics.json
│   └── start.sh         # Docker/Render entrypoint (train-if-missing, then uvicorn main:app on 0.0.0.0:$PORT)
├── tests/               # 167 tests: model/API/economics + auth/prefs/farms/migration + animal + custom + 44 round-12 + 41 round-13 security/hardening (tests/test_security.py, tests/conftest.py)
├── main.py              # PaaS ASGI entrypoint: adds src/ to sys.path, loads .env, trains model if missing, exposes app, reads PORT
├── runtime.txt          # Python 3.12.8 pin for native Python hosts (matches Dockerfile)
├── .env.example         # required SECRET_KEY, DEBUG=False, commented PORT/CORS_ORIGINS/ALLOWED_ORIGINS, token lifetimes, CROPWISE_COOKIE_SECURE/TRUST_PROXY/RATE_LIMIT/DB_PATH + legacy SMTP_* placeholders
├── cropwise.db          # SQLite database, created on first run (gitignored)
├── logs/                # rotating app.log + security.log (created at runtime, gitignored)
├── backups/             # SQLite snapshots from backup_db.py (gitignored)
├── artifacts/           # model.joblib (generated) + metrics.json
├── Dockerfile           # python:3.12.8-slim production image (trains model during build)
├── .dockerignore        # excludes .venv, docs, tests, local model artifact, local DB, logs and backups
├── render.yaml          # Render Blueprint (free Docker web service, /api/health, generated SECRET_KEY + production env vars)
├── Procfile             # Railway/Procfile hosts -> uvicorn main:app --host 0.0.0.0 --port $PORT
├── docs/                # demo script, evaluation mapping, screenshots, pitch deck
└── HANDOFF.md           # session handoff notes
```

---

## Limitations & honest caveats

- **Economics are indicative.** Yield, price and cost figures are reference
  values compiled from public Indian agronomy and APMC ranges, not a live mandi
  feed. They are isolated in `economics.py` so a deployment can swap in real
  data without touching the model.
- **The dataset is synthetic-ish and balanced** (100 rows per crop), so 99%
  accuracy reflects a clean benchmark, not field conditions. Real soil data has
  missing values, sensor drift and class imbalance — the physical-bounds
  validator in `data.py` is the first line of defence.
- **A single soil sample per prediction.** Spatial variation within a field is
  not modelled; results are only as good as the soil test.
- **Linear water response.** A water shortfall is assumed to scale yield
  linearly, which overstates loss for drought-tolerant crops near their
  threshold.
- **Animal-farm figures are indicative planning estimates.** The livestock
  engine (`animal.py`) is a deterministic, profile-based calculator for three
  Indian reference systems (dairy cows/buffalo, layer poultry and meat goats),
  not a veterinary or financial model. Feed rations, vaccine days and prices are
  starting points; confirm vaccination/deworming schedules and treatment with a
  qualified local veterinarian, and treat profit figures as estimates rather
  than guarantees. Saved animal farms live in the same local SQLite database as
  accounts and require a signed-in account.
- **Custom crops and custom animals are user-supplied planning inputs.** A
  custom crop does not enter the trained model or the built-in economics
  ranking; it is only a *Previous crop* option (treated as rotation ×1.0) and a
  saved list entry. Custom-animal plans use a simplified deterministic model
  (defaults for 10 units, an efficiency factor from feed/water/shed adequacy
  and temperature, a 50% surcharge on any missing feed cost, one *Complete feed
  mix* ration line) and **no vaccination timeline** — follow a local
  veterinarian's schedule. Estimated profit per unit is whatever the user
  entered. Both features require an account and are stored per user.
- **Translations are best-effort demo localisations** for 21 languages —
  seven Indian (Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Kannada) and
  14 global (English, Spanish, French, German, Portuguese, Italian, Dutch,
  Russian, Arabic, Chinese, Japanese, Korean, Turkish, Indonesian). The five
  original packs were hand-authored; the 15 newer packs were machine-generated
  and spot-fixed (money pills stay `₹ Lakh` / `₹ Full` by design), so all of
  them should get a native-speaker review before production use — this
  includes the round-11 User Guide, tutorial and custom-entry strings, the
  round-12 economics / rotation / applied-strip strings and the round-13
  password-hint / logout-all / load-more / timeout strings added to every pack
  (829 keys). Legal pages (Terms, Privacy, Licences) remain
  English-only for accuracy and show a translated note explaining that.
- **Economics summary and rotation plan are planning estimates.** The
  round-12 economics card reuses the same indicative reference yields, prices
  and input costs as `economics.py`, plus editable reference rates for crop
  residue, manure NPK and feed/fertilizer prices used by the synergy cards.
  Crop residue, manure and irrigation savings are physical approximations, and
  the livestock enterprise is folded in as an unscaled full-herd annual
  figure tied to a single crop season. The rotation planner is a rule-based
  agronomic heuristic (crop-family rules, legume credits, water-load swaps and
  soil-status notes), not a substitute for a soil test or local extension
  advice. The five rotation-only crops (wheat, mustard, sugarcane, sorghum,
  groundnut) can be chosen as *Previous crop* and appear in rotation plans but
  are not part of the 22-crop ML model.
- **Accounts are a local SQLite backend with name + password only.** No
  email address is collected and no verification code is sent. Round 13 moves
  sessions to `HttpOnly` cookies (`cw_access` short-lived HS256 JWT +
  `cw_refresh` rotating opaque token stored only as a SHA-256 hash + readable
  `cw_csrf` double-submit cookie); the browser no longer stores any token in
  `localStorage`, passwords use bcrypt cost 12, failed logins lock the account
  for 15 minutes after 5 attempts, and login/register are rate-limited to
  5/minute/IP (slowapi, in-process memory store — use a shared store if you run
  several workers/replicas). Accounts created in earlier rounds keep their
  stored email privately in the legacy column (never returned by the API); new
  rows hold a `noemail-<uuid>@cropwise.local` placeholder. There is still no
  password reset or recovery (there is no email on file) and no account
  deletion, and the single-file SQLite database is meant for a single node or
  small demo hosting (use a managed database, HTTPS, `CROPWISE_TRUST_PROXY=1`
  behind a proxy, and a strong `.env` `SECRET_KEY` before real production).
  The Gmail/“Continue with Google” demo sign-in has been removed — Google is no
  longer offered as a sign-in option (only legacy local `provider: "google"`
  profiles saved by older builds still render).
- **Units are display-only.** Imperial values are rounded for readability and
  converted at the edge; the model, economics and API always use metric units
  (kg/ha, mm, °C, rupees). Area unit (`ha` / `acre` / `bigha`) and money format
  (`₹ Lakh` / `₹ Full`) are also display-only. The bigha is regionally variable;
  TerraHerd uses the common approximation **1 ha = 4 bigha** (and 1 ha = 2.47
  acres) so figures are comparable everywhere. Custom crop profit is entered in
  the active area unit and stored per hectare (rounded to paise); custom animal
  costs are per unit, per day or per month as labelled.
- **Demo placeholders:** `SUPPORT_EMAIL` (default `support@terraherd.app`) and
  `SUPPORT_PHONE` in `web/app.js` are placeholders, the `.env` `SECRET_KEY`
  must be replaced with a random value, and the current `farm.mp4` backdrop is
  third-party footage (see the attribution note above) — replace all three
  before public sharing.

## License

MIT — see `LICENSE`.
