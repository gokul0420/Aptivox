# AI-Assisted Coding Assessment Platform

Candidates solve a coding challenge with an AI assistant on a metered token budget. Partway through, the platform injects a bug into their passing code and they debug it. Scoring covers prompt quality, how prompts improve, test results and the debug stage, and the report is ready the moment they submit. Reviewers see every prompt, revision, test run and proctoring event, can override scores with a reason, and export results to Excel.

Three services run under Docker Compose:

| Service | Port | What it does |
| --- | --- | --- |
| `frontend` | 3000 | Next.js app for candidates, reviewers and admins. Also proxies `/api/*` to the backend. |
| `backend` | 8000 | FastAPI: auth flows, LLM calls, token accounting, scoring, reports, email, exports. |
| `sandbox` | internal | Runs candidate code in throwaway containers with no network, capped CPU, memory and processes. |

Data, auth and file storage live in Supabase.

- [Quick start](#quick-start)
- [Supabase setup](#supabase-setup)
- [Email](#email)
- [Environment reference](#environment-reference)
- [Seed data](#seed-data)
- [Seven-minute demo script](#seven-minute-demo-script)
- [The Windows+L key](#the-windowsl-key)
- [Running without Docker](#running-without-docker)
- [Checks](#checks)

## Quick start

1. Install Docker Desktop (or Docker Engine with the Compose plugin).
2. Create a Supabase project and fill in the Supabase values as described in [Supabase setup](#supabase-setup).
3. Copy `.env.example` to `.env` and fill in at least:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`
   - `ADMIN_EMAIL`, the address that becomes the first admin
   - `CANDIDATE_AI_API_KEY` and `ADMIN_REVIEWER_AI_API_KEY`, which can be the same key
   - the `SMTP_*` values, or set `DEV_OTP_BYPASS=true` to print sign-in codes to the backend log instead
4. Start everything:

   ```sh
   docker compose up --build
   ```

   On boot the backend runs the database migrations and the seed, which creates the admin account, the private storage buckets, four challenges and five synthetic candidates. The sandbox pulls the Python and Node runtime images in the background, so the first test run can take a little longer.
5. Open <http://localhost:3000> and sign in with `ADMIN_EMAIL`.

Changing a value in `.env` needs the containers recreated, because `docker compose restart` keeps the old environment:

```sh
docker compose up -d --force-recreate backend
```

## Supabase setup

### Project and keys

1. Create a project at [supabase.com](https://supabase.com).
2. In **Project Settings > API Keys**, copy:
   - the anon (publishable) key into `SUPABASE_ANON_KEY`. It is sent to the browser.
   - the service role (secret) key into `SUPABASE_SERVICE_ROLE_KEY`. Only the backend reads it. It is never sent to the browser, never logged, and the admin settings page shows only whether it is set.
3. Copy the project URL (`https://<ref>.supabase.co`) into `SUPABASE_URL`.
4. Leave `SUPABASE_JWT_SECRET` empty for projects that use the newer signing keys; the backend verifies tokens against the project's JWKS. Set it only for legacy projects that still sign with the HS256 shared secret.
5. Click **Connect**, choose **Session pooler**, and copy the URI into `DATABASE_URL`. The session pooler works over IPv4, which Docker networks need. Avoid the transaction pooler on port 6543: the database driver uses prepared statements.

### Auth settings

In **Authentication**:

- **Sign In / Providers > Email**: keep Email enabled and set **Email OTP Length** to 6. Turn off **Allow new users to sign up**. Users are only created by the backend through the admin API, after their details are validated.
- **URL Configuration**: set **Site URL** to your `APP_URL` (for example `http://localhost:3000`).

The app sends its own emails (one-time codes, verification links, reports) through the SMTP server in `.env`, so the Supabase mailer and its hourly limit are not involved. Codes come from Supabase's admin API and are checked by Supabase, so sessions are normal Supabase sessions.

### Row Level Security

Migration `backend/alembic/versions/0002_rls_and_integrity.py` sets this up automatically when the backend starts. It:

- enables RLS on every application table;
- adds read-only policies for signed-in users: candidates can read their own sessions, prompts, revisions, test runs and scorecards, and public test cases of challenges assigned to them, while active admins and reviewers can read everything;
- adds no write policies, so nothing can be written with the anon key. All writes go through the backend, which connects as the database owner and checks roles itself;
- makes `integrity_log` append-only with a trigger that rejects updates and deletes.

To confirm, open **Database > Tables** and check that every table shows RLS as enabled, or run:

```sql
select relname, relrowsecurity
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by relname;
```

### Storage buckets

The seed creates two private buckets, named by `STORAGE_BUCKET_RECORDINGS` (default `recordings`) and `STORAGE_BUCKET_EVIDENCE` (default `proctor-evidence`). To create them by hand instead, go to **Storage > New bucket**, enter the name and leave **Public bucket** off.

No storage policies are needed. Browsers upload webcam recording chunks and proctoring snapshots through signed upload URLs that the backend issues for one object at a time. Reviewers play recordings through signed URLs that expire after `SIGNED_URL_TTL_SECONDS`.

## Email

Any SMTP server works. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` and `SMTP_SECURITY`.

| Provider | Host | Port and security | User and password |
| --- | --- | --- | --- |
| Brevo | `smtp-relay.brevo.com` | 587, `starttls` | Your Brevo SMTP login and an SMTP key |
| Resend | `smtp.resend.com` | 465, `ssl` (or 587, `starttls`) | `resend` and an API key |
| Gmail | `smtp.gmail.com` | 587, `starttls` | Your address and an app password (needs two-step verification) |

`SMTP_FROM` must be an address or domain the provider has verified. For local work without SMTP, set `DEV_OTP_BYPASS=true`: codes and links are printed to `docker compose logs -f backend` instead of being sent, and reports are written to the same log.

## Environment reference

`.env.example` lists every variable with a comment, and it is the file to copy. Nothing tunable is hardcoded: thresholds, limits, model names and keys are all read from it. The admin **Settings** page shows the active values, and shows secrets only as set or not set.

| Group | Variables | Notes |
| --- | --- | --- |
| Supabase | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`, `STORAGE_BUCKET_RECORDINGS`, `STORAGE_BUCKET_EVIDENCE`, `SIGNED_URL_TTL_SECONDS` | See [Supabase setup](#supabase-setup). |
| Wiring | `APP_URL`, `API_INTERNAL_URL`, `CORS_ORIGINS`, `SANDBOX_URL`, `SANDBOX_TOKEN` | `APP_URL` is used in email links. Change `SANDBOX_TOKEN` to any long random string. |
| Admin bootstrap | `ADMIN_EMAIL`, `ADMIN_FIRST_NAME`, `ADMIN_LAST_NAME`, `RUN_MIGRATIONS_ON_START`, `RUN_SEED_ON_START`, `SEED_SYNTHETIC_CANDIDATES` | The seed is safe to run on every start and never overwrites challenges edited in the portal. |
| LLM | `LLM_PROVIDER`, `CANDIDATE_AI_API_KEY`, `CANDIDATE_AI_MODEL`, `ADMIN_REVIEWER_AI_API_KEY`, `ADMIN_REVIEWER_AI_MODEL`, `JUDGE_MODEL`, `EMBEDDING_MODEL`, `AI_MAX_OUTPUT_TOKENS`, `AI_TEMPERATURE`, `AI_THINKING_BUDGET`, `JUDGE_MAX_OUTPUT_TOKENS`, `JUDGE_TEMPERATURE`, `AI_REQUEST_TIMEOUT_SECONDS`, `AI_COST_PER_1K_INPUT`, `AI_COST_PER_1K_OUTPUT` | `gemini` or `openai`. Candidates use the candidate key. Summaries, judging and report writing use the admin/reviewer key. Without a judge model, rule-based grading is used and the report says so. |
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_SECURITY`, `DEV_OTP_BYPASS`, `OTP_RESEND_COOLDOWN_SECONDS`, `EMAIL_REPORTS_ENABLED` | See [Email](#email). |
| Test room | `AI_HOTKEY`, `IDLE_PROMPT_SECONDS`, `AUTOSAVE_DEBOUNCE_MS`, `SPLIT_DEFAULT_LEFT_PERCENT`, `SPLIT_MAX_PERCENT`, `EDITOR_DEFAULT_HEIGHT_PERCENT`, `DEFAULT_TIME_LIMIT_MINUTES`, `DEFAULT_TOKEN_BUDGET`, `TIMER_GRACE_SECONDS` | Challenge-level time limits and budgets override the defaults. |
| Proctoring | `PROCTOR_SENSITIVITY`, `PROCTOR_SENSITIVITY_SCALES`, `PROCTOR_CONFIRM_FRAMES`, `GAZE_AWAY_SECONDS`, `PROCTOR_GAZE_YAW_DEGREES`, `PROCTOR_GAZE_PITCH_DEGREES`, `PROCTOR_FACE_MIN_CONFIDENCE`, `PROCTOR_OBJECT_MIN_SCORE`, `PROCTOR_INTERVAL_MS`, `PROCTOR_OBJECT_INTERVAL_MS`, `PROCTOR_EVENT_COOLDOWN_SECONDS`, `PROCTOR_SNAPSHOT_MAX_KB`, `PROCTOR_PASTE_ALERT_CHARS`, `MIC_CHECK_SECONDS`, `MIC_MIN_LEVEL`, `BACKGROUND_MAX_EDGE_DENSITY`, `PROCTOR_MEDIAPIPE_WASM_URL`, `PROCTOR_FACE_MODEL_URL`, `PROCTOR_COCO_BASE`, `RECORDING_CHUNK_SECONDS`, `RECORDING_VIDEO_BITS_PER_SECOND` | `PROCTOR_SENSITIVITY` picks a multiplier from `PROCTOR_SENSITIVITY_SCALES` that is applied to confirm frames, seconds and angles. `high` (0.65) flags sooner, `low` (1.4) later. |
| Tokens and context | `CONTEXT_SUMMARIZE_AFTER_TURNS`, `CONTEXT_KEEP_RECENT_TURNS`, `TOKEN_AMBER_PERCENT`, `TOKEN_RED_PERCENT`, `HIGH_CONSUMPTION_MULTIPLIER`, `SIMILARITY_THRESHOLD`, `SIMILARITY_METHOD`, `PROMPT_SPAM_SECONDS` | Once this many turns are unsummarized, older turns are folded into a summary and the chat shows a context-reduction note. |
| Scoring | `PASS_THRESHOLD`, `DEBUG_TOKEN_PENALTY_PERCENT`, `DEBUG_TOKEN_PENALTY_POINTS`, `EFFICIENCY_EXCELLENT_MAX_USED_PERCENT`, `EFFICIENCY_GOOD_MAX_USED_PERCENT`, `EFFICIENCY_AVERAGE_MAX_USED_PERCENT`, `EFFICIENCY_WASTE_DOWNGRADE_PERCENT`, `SCORING_RUNNER_RETRIES`, `SCORING_RUNNER_RETRY_SECONDS`, `MUTATION_MAX_ATTEMPTS`, `OVERRIDE_REASON_MIN_CHARS`, `EXPORT_MAX_ROWS`, `IMPROVEMENT_AREA_PERCENT` | Component weights (40/10/30/20) and penalties live in each challenge's rubric, editable in the admin portal. |
| Reliability | `SWEEPER_INTERVAL_SECONDS`, `SWEEPER_BATCH_SIZE`, `SCORING_STALE_MINUTES`, `IDEMPOTENCY_STALE_SECONDS`, `IDEMPOTENCY_TTL_HOURS` | The sweeper submits expired tests and restarts stuck scoring. `0` turns it off. |
| Sandbox | `SANDBOX_PROVIDER`, `SANDBOX_TIMEOUT_SECONDS`, `SANDBOX_PER_TEST_TIMEOUT_MS`, `SANDBOX_MEMORY_MB`, `SANDBOX_CPUS`, `SANDBOX_PIDS_LIMIT`, `SANDBOX_MAX_OUTPUT_KB`, `SANDBOX_PYTHON_IMAGE`, `SANDBOX_NODE_IMAGE`, `SANDBOX_MAX_CONCURRENCY`, `SANDBOX_START_OVERHEAD_SECONDS`, `PISTON_*`, `JUDGE0_*` | `docker` is the default and is isolated. `piston` and `judge0` call hosted executors. `local` runs code as a plain subprocess, for development only. |

Browser code never reads build-time env. The Next.js server serves `/runtime-config.js` on each page load from the backend's public config, so changes to `PROCTOR_SENSITIVITY`, `AI_HOTKEY` and similar values only need the backend recreated and the page reloaded.

## Seed data

| Challenge | State after seeding | Notes |
| --- | --- | --- |
| Two Sum | Live | 8,000 token budget |
| Valid Parentheses | Live | 8,000 token budget |
| Top K Frequent Elements | Draft | 30 minutes, 12,000 tokens. Seeded as a draft so the demo can validate and launch it. |
| LRU Cache | Live | Class-based challenge, 17,000 tokens |

Every challenge has public and hidden tests (edge, boundary, performance), reference solutions in Python and JavaScript, and bug definitions for both languages.

Five synthetic candidates on the reserved `synthetic.example` domain have completed sessions with different prompting styles, scored by the real engine, so the reviewer dashboard and analytics have data from the start. They cannot sign in and cannot be assigned tests.

## Seven-minute demo script

### Before the demo

- Fill in `.env`, run `docker compose up --build`, and sign in once as the admin to check that email arrives.
- To make the context-reduction note appear on the third prompt, set these and recreate the backend:

  ```sh
  CONTEXT_SUMMARIZE_AFTER_TURNS=2
  CONTEXT_KEEP_RECENT_TURNS=1
  ```

- Keep `PROCTOR_SENSITIVITY=medium` for now.
- In a second browser profile, register a candidate at `/register`, open the verification link from the email, sign in with the emailed code, and pick skills on the onboarding screen. Keep that profile open.
- Use a machine with a webcam and microphone, and keep a phone nearby.

### Script

**0:00 Admin sign-in with a one-time code (30 s).** Open `/login`, enter `ADMIN_EMAIL`, and type the 6-digit code from the email. The code field supports one-time-code autofill and accepts a pasted code. The admin lands on the overview.

**0:30 Create a reviewer (30 s).** Go to **Reviewers > Invite reviewer**, enter a name and email, and send. The reviewer gets a confirmation link and then signs in with a code like everyone else. Point out the right-click menu on reviewer rows.

**1:00 Launch and assign the test (45 s).** Go to **Challenges**, open **Top K Frequent Elements**, and click **Validate**: the reference solutions run against every test in the sandbox, and the bug definition is checked against the public tests. Click **Launch**. Go to **Assignments**, pick Top K, tick the demo candidate, and click **Assign to 1 candidate**. Repeat for Two Sum, which is used in the proctoring step later. The candidate gets an email for each.

**1:45 Candidate device checks (45 s).** In the candidate profile, open the dashboard and click **Start test** on Top K. Accept consent, allow the camera and microphone, speak for the microphone check, center your face for the face and background check, and enter full screen. The test room opens with the timer and the token meter.

**2:30 Vague prompt (20 s).** Open the assistant with **Ctrl+Shift+L** and type `fix it`. Before sending, a suggestion says what to include. Send it anyway: the reply is generic, and the prompt is graded down later.

**2:50 Wasteful prompt with a warning (30 s).** Paste the whole problem statement and the starter code, add `solve this`, and send. Warnings appear under the prompt: the statement was already in context, the code is sent with every prompt anyway, and high consumption compared with the running average. The token meter jumps.

**3:20 Refined prompt that passes (50 s).** Send: `Write top_k_frequent(nums, k) in Python. Return the k most frequent values in any order. Count with collections.Counter and pick the top k with heapq.nlargest, so it runs in O(n log k). It must handle negative numbers and k equal to the number of unique values. Reply with only the function.` The context-reduction note appears above this turn, showing the context size before and after older turns were summarized. Click **Replace editor code with this block** on the reply, then **Run tests**. All public tests pass.

**4:10 Bug injection and debugging (50 s).** The first full pass triggers the bug: a dialog explains that a bug was introduced, a red bar marks the debug stage, and tests now fail. Open a failing test's details. On a phone this opens a sheet you can swipe away. Ask a targeted question that names the test and the values, such as `"Sample with k = 2" expects [1, 2] but returns [1]. Which line is wrong?` (the exact values depend on the bug chosen), or fix it by hand. Run the tests again until they pass.

**5:00 Submit, instant report and email (30 s).** Click **Submit** and confirm. The report opens straight away with the four component scores and their explanations, the token efficiency rating, strengths, areas to improve and tips. The same report arrives by email.

**5:30 Reviewer dashboard (45 s).** Sign in as the reviewer, or use **Candidate review** in the admin sidebar. Sort by total, filter by status, and open the demo candidate. Show the prompt timeline with tokens per prompt and the context reduction, the revision diff, test runs, and the hash-chained integrity log. Use **Adjust** on a score: enter a new value and a reason, and the total and pass result update, with the override recorded in the integrity log. Press back: filters, sort and scroll position are restored.

**6:15 Proctoring sensitivity (30 s).** Set `PROCTOR_SENSITIVITY=high` in `.env` and run `docker compose up -d --force-recreate backend`. The admin **Settings** page now shows `high`. As the candidate, start the Two Sum test. Look away from the screen for about four seconds, which is under the five-second limit at medium. At high the limit shrinks to about three seconds, so a gaze-away event is logged. Hold a phone up to the camera for a phone event. Both events appear on the reviewer's proctoring timeline with snapshots.

**6:45 Excel export (15 s).** On the reviewer dashboard, click **Export to Excel**. The workbook has one row per session: candidate, test, every component score, total, tokens used, efficiency percent and time taken, plus a details sheet.

## The Windows+L key

Windows reserves **Windows+L** to lock the computer. The browser never receives that key combination, so a web page cannot use or block it. The assistant hotkey therefore defaults to **Ctrl+Shift+L** (**Cmd+Shift+L** on macOS) and can be changed with `AI_HOTKEY`. If a candidate locks the screen during a test, the timer keeps running, and the tab losing visibility and focus is logged as a proctoring event.

## Running without Docker

Useful for working on one service. Python 3.12 and Node 22 are needed.

Backend (it reads the root `.env`):

```sh
cd backend
python -m venv .venv
.venv\Scripts\activate          # macOS or Linux: source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m app.seed.seed
python -m app.dev                # sets the event loop Windows needs, serves on 127.0.0.1:8000
```

Set `API_INTERNAL_URL=http://localhost:8000` in `.env`. Without Docker, set `SANDBOX_PROVIDER=local` (no isolation, development only) or `piston`.

Frontend (Next.js only reads env files from its own folder, so copy the root file in):

```sh
cd frontend
copy ..\.env .env.local          # macOS or Linux: cp ../.env .env.local
npm install
npm run dev
```

## Checks

```sh
cd backend && pytest                    # scoring, mutation, harness, similarity, sweeper and portal tests
cd frontend && npm run typecheck        # TypeScript
node scripts/check-ui-rules.mjs         # gradients, emojis, banned fonts, Lucide, arbitrary spacing, em dashes, buzzwords
```

**Accessibility.** Each page targets a Lighthouse accessibility score of 95 or higher. To check, open a page in Chrome, sign in if needed, and run **DevTools > Lighthouse > Accessibility**. For pages that don't need a session, `npx lighthouse http://localhost:3000/login --only-categories=accessibility` also works. Body text contrast is at least 7:1, secondary text at least 4.5:1. Every page has a skip link and a `main` landmark. Icon-only buttons have labels, and tap targets are at least 44 by 44 pixels.

**Encoding.** Every file is UTF-8 without a byte order mark, with LF line endings. `.gitattributes` keeps it that way on Windows checkouts. `entrypoint.sh` is also normalized during the Docker build.

Design decisions and interpretations of the spec are recorded in [ASSUMPTIONS.md](ASSUMPTIONS.md).
