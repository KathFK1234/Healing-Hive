# Healing Hive

An inclusive mental health support platform for Kenyan youth, offering therapy, peer counselling, AI guidance and educational resources to promote mental wellness, awareness and healing.

**Tagline:** _"St;ll Here"_, inspired by the semicolon movement: your story isn't over yet.

This is the second version of the [MindConnect](https://github.com/derick-macharia/mindconnect-platform) platform, rebuilt from the skeleton the original team put together.

## What's in it

| For | Features |
| --- | --- |
| People looking for support | Directory of verified therapists and peer counsellors, booking, video sessions, ratings, daily mood check-ins, private journal, AI companion, nuggets, reminders, events, downloading everything kept about them, deleting their account |
| Therapists and peer counsellors | Their own sign-up, a practice page from day one (in preview until verified), certificate upload for verification, public profile, weekly hours, Google Calendar and Meet, accepting requests, private session notes, writing nuggets, hosting events |
| Institutions | Their own sign-up, inviting verified professionals, a dashboard of sessions, ratings and value per team member |
| Admins | Reviewing applications and certificates, reviewing and publishing nuggets, finding anyone who has signed up, platform numbers |

A **Get help now** button with Kenyan crisis lines is on every page.

## Getting started

You need Node.js 22 (22.13 or later). Nothing else: no database to install, no settings to fill in. `package.json` asks for Node 22 so that Railway runs the version CI tests; a newer Node works locally, though npm may warn.

```bash
npm install
npm run dev
```

`npm run dev` starts three things together and prints the web address to open (usually http://localhost:5173):

- a local database that keeps its data in `server/.data` between runs
- the API, on port 7002
- the web app

The first run creates `server/.env` for you and fills the database with starter nuggets, events and sample accounts, so every page has something in it:

| Sign in as | Email | Password |
| --- | --- | --- |
| Someone looking for support | `client@healinghive.local` | `healing-hive-demo` |
| A therapist | `therapist@healinghive.local` | `healing-hive-demo` |
| An institution | `institution@healinghive.local` | `healing-hive-demo` |
| A peer counsellor waiting to be verified | `applicant@healinghive.local` | `healing-hive-demo` |
| The admin | `admin@healinghive.local` | in `server/.env` (`ADMIN_PASSWORD`) |

To start again from a clean database, stop `npm run dev` and delete the `server/.data` folder.

Other commands, all from the repo root:

| Command | What it does |
| --- | --- |
| `npm test` | Runs the API tests against an in-memory MongoDB, then the web app's tests |
| `npm run lint` | Lints the web app |
| `npm run build` | Builds the web app into `client/dist` |
| `npm run seed` | Adds starter nuggets and the admin account to whatever database `server/.env` points at |
| `npm start` | Starts only the API, as the host does (no database or web app of its own) |

### Switching features on

Everything below is optional locally. Each setting is explained in [`server/.env.example`](server/.env.example); the server checks them at startup and tells you which one is wrong. **Never commit `.env`** (it is in `.gitignore`).

| Feature | What to set in `server/.env` | Without it |
| --- | --- | --- |
| AI companion (Claude) | `ANTHROPIC_API_KEY`, from [console.anthropic.com](https://console.anthropic.com) | The chat page says it is switched off. Crisis messages still get help contacts. |
| Real emails | `BREVO_API_KEY` from [Brevo](https://www.brevo.com) (free plan: 300 emails a day) and `MAIL_FROM`, a sender verified in Brevo. Or, on a host that allows SMTP, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`; for Gmail use `smtp.gmail.com` and an [app password](https://myaccount.google.com/apppasswords). Brevo is used when its key is set. With email set up, signing up also confirms the address first (see "Signing up" below). | Emails, including password reset links, are printed in the terminal running `npm run dev`. Signing up makes the account at once. |
| Google Calendar and Meet | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (steps in `.env.example`) | Each confirmed session gets the professional's own meeting link, or a private Jitsi room. |
| Intake notes over MCP | `INTAKE_NOTES_ENABLED=true` (see "Intake notes over MCP" below; not before the legal and clinical checks) | Off: no MCP server, no intake routes, nothing in the web app. |
| A hosted database | `MONGO_URI` pointing at MongoDB Atlas | The local database is used. |

### Do I need to deploy it?

Not to build and test: everything above runs on your own machine, including Google sign-in (Google allows `localhost` redirect addresses). You need a deployed copy when other people have to reach it: real users, a professional connecting their calendar from their own device, or Safaricom's M-Pesa servers calling back with payment results.

### How it is deployed

The web app and the API are hosted separately:

- **Web app: GitHub Pages**, at `https://<owner>.github.io/Healing-Hive/`. `.github/workflows/pages.yml` runs the tests and lint on every push to `main`, then builds `client/` with `BASE_PATH=/Healing-Hive/` and publishes it. Pages has no rewrite rules, so the workflow copies `index.html` to `404.html` and links such as `/therapists/123` still open the app. Public pages also get their own copy, naming their own address, so they answer 200 and link preview cards send people to that page. Signed-in pages and `/therapists/<id>` still answer 404 with the same generic card: Pages can't do otherwise.
- **API: Railway**, from this repository. `.railway/railway.ts` starts only the API with node itself (`node --max-old-space-size=512 --max-semi-space-size=4 server/src/server.js`: no npm process left running beside it, and a heap limit sized for the API, which keeps about 35 MB live; V8's default follows the machine's memory and let the API grow to about 170 MB, plus 85 MB for npm), checks `/api/v1/health`, and runs `npm run seed -w server` before each deploy (starter nuggets and the admin account; it skips anything already there). After 10 minutes with no request the API closes its database connection (the next request opens it again first), so nothing keeps the API or the database busy while nobody uses them. It also sets the MongoDB service's start command, with settings that keep the database's memory down (see "Railway settings live in `.railway/railway.ts`").
- **When Railway has a problem.** A deployment that fails (its build, the seed, or the `/api/v1/health` check) never replaces the one that is running: Railway keeps serving the last good deployment (seen on 2026-10-23, when a deploy failed during Railway's own incident and the API stayed up). If the API can't be reached at all (down, restarting, Railway's 502/503/504 or its "Application not found"), the web app keeps working where it doesn't need the API (the Help page and its crisis numbers, the public pages), shows a calm banner saying the server is unreachable because of our hosting provider, with a link to https://status.railway.com and a Try again button, and clears it by itself once the API answers. Someone signed in whose account can't be loaded gets a "temporarily unavailable" page with the crisis numbers. Ordinary errors (a wrong password, a missing item) are shown as before. The detection is in `client/src/lib/apiError.js`.

#### Railway settings live in `.railway/railway.ts`

Railway stopped reading `railway.json` ("Config as Code") on 2026-12-01. The API's settings moved to [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code) on 2026-11-26 (#155): `.railway/railway.ts`, which the [Railway CLI](https://docs.railway.com/cli/config) applies when you run it, **not at deploy time**. A push only redeploys the code; a changed setting reaches Railway when someone runs `railway config apply`. The file sets, on the "Healing Hive repo" service (the API):

| Setting | Value | Without it |
| --- | --- | --- |
| Build command | `echo 'API only: …'` (skips building the web app) | Railway builds the whole repo, web app included: slower, still works |
| Start command | `node --max-old-space-size=512 --max-semi-space-size=4 server/src/server.js` | Railway's builder runs the root `start` script through npm: the same node command, but npm stays running beside it (about 85 MB more) |
| Pre-deploy command | `npm run seed -w server` | No seed: no starter nuggets or admin account |
| Healthcheck path | `/api/v1/health` | No check: a deploy that can't reach the database replaces the working one |
| Healthcheck timeout | `60` seconds | Railway's default, 300 |
| Restart policy | `ON_FAILURE`, up to `10` restarts | Railway's default, the same |
| Draining time | `75` seconds | Railway's default |
| Sleep when idle | on | The API runs all day for few visitors. With it, Railway stops the API and the database after 10 minutes without traffic (the API closes its database connection after 10 quiet minutes) and starts them again on the next request, which waits about 5 seconds (4.5 s measured with both asleep; the web app waits up to 30 s before its outage notice). A deploy wakes the database too: its seed, and the API as it starts, keep trying to reach it for 45 seconds (`DB_WAIT_SECONDS`). The Help page and crisis numbers are part of the web app and never wait. |

It also holds the **MongoDB service's start command** (#213), its image's own command plus memory settings. Memory is most of what the database costs on Railway:

| Setting | Why |
| --- | --- |
| `--wiredTigerEngineConfigString session_max=1000` | WiredTiger otherwise sets aside memory for ~33,000 sessions at start (about 50 MB of 175). Sessions follow operations that are running, not connections: 770 connections at once used 54. |
| `--maxConns 500` | Keeps even a flood of busy connections under those 1,000 sessions. The API uses at most 10 (its pool), twice that during a deploy. |
| `--wiredTigerCacheSizeGB 0.25` | The smallest cache allowed. Without it the cache may grow to half the container's memory as data grows. |
| `--setParameter diagnosticDataCollectionEnabled=false` | Railway's template already had it: no diagnostic data files. |

It sets no variables (`variables: { managed: false }`: `JWT_SECRET`, the database password and API keys stay in Railway's Variables), and it is a *partial* (`export const partial = "Healing-Hive"`): it manages the API, the MongoDB service and its volume, nothing else in the project. **Never take the MongoDB service or `mongodb-volume` out of the file**: the next plan would then destroy them (a test checks they stay).

To change a setting: edit the file, then from the repository root, with the CLI (5.71 or later) signed in and linked (`railway link`: project "Healing Hive", environment "production", service "Healing Hive repo"):

1. `npm ci` (the file imports the `railway` package, a dev dependency).
2. `railway config plan`. **Read every line.** If it destroys or deletes anything, above all the MongoDB service, its volume or a variable, stop. It always lists the restart policy as a change (null → 10 and null → "ON_FAILURE"): Railway stores its default as null, so that line is expected.
3. `railway config apply --yes` (without `--confirm-destructive`, so it refuses anything destructive), then commit the file.

Notes from the move: the CLI runs the file with the `node` on your PATH, which must have TypeScript type stripping (`node -p process.features.typescript` prints `strip`; the official builds from nodejs.org do, some Linux distribution builds don't). Run `railway` itself directly, not through `timeout` or another wrapper: the package checks the CLI's version by running the command the shell started. Never add `--show-values` or `--decrypt-variables`.

Setting it up once:

1. **Database.** Create a MongoDB database: MongoDB Atlas (copy its connection string), or Railway's MongoDB in the same project (+ New > Database > MongoDB).
2. **Railway.** New project > Deploy from GitHub repo > `Healing-Hive`. Leave Settings > Source > **Root Directory empty**: the lockfile and the `-w server` commands all work from the repository root, and the build already skips the web app. Then apply `.railway/railway.ts` as above. Under Settings > Networking, generate a domain. Under Variables, set:
   `NODE_ENV=production`, `MONGO_URI` (Atlas's string, or `${{MongoDB.MONGO_URL}}` with Railway's MongoDB, where `MongoDB` is that service's name; a `MONGO_URL` variable is also read when `MONGO_URI` is not set), `JWT_SECRET` (at least 32 characters; 48 random bytes, see `.env.example`), `CLIENT_ORIGIN=https://<owner>.github.io`, `CLIENT_URL=https://<owner>.github.io/Healing-Hive`, `API_URL=https://<your Railway domain>`, `MONGOMS_DISABLE_POSTINSTALL=1` (skips downloading the test database), and optionally `BREVO_API_KEY` with `MAIL_FROM` (Railway blocks SMTP on its Free, Trial and Hobby plans and allows it from Pro, and recommends an HTTPS email service on every plan, so use Brevo there; without an email provider no email is sent), `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters, or the seed skips the admin; remove the password once the admin exists). Railway sets `PORT` itself.
3. **GitHub.** Settings > Pages > Source: GitHub Actions. Settings > Secrets and variables > Actions > Variables: add `VITE_API_URL=https://<your Railway domain>`. Re-run the workflow (Actions > Test and deploy to GitHub Pages > Run workflow).
4. If Google Calendar is used, add `https://<your Railway domain>/api/v1/google/callback` as an authorised redirect URI in Google Cloud.
5. **Check.** `https://<your Railway domain>/api/v1/health` answers `{"status":"ok","commit":"<sha>"}`, where `commit` is the commit Railway is running: it should be the newest on `main` once that deploy has finished (after a failed deploy it stays on the one before). If it answers 502 "Application failed to respond", the API stopped at start: the deployment's Deploy Logs name the missing or invalid setting ("Invalid environment configuration") or say "Could not connect to the database". Then check the seed ran: `https://<your Railway domain>/api/v1/nuggets?limit=1` answers `"total":12`, and the deployment's Deploy Logs show `Nuggets: 12 added` and `Admin: created ...`. A `"total":0` with health 200 means Railway is not running the pre-deploy command: under Settings > Deploy, Pre-deploy Command should be `npm run seed -w server`.

## How it's organised

```text
server/                  Express + MongoDB API, served under /api/v1
  src/
    config/              settings (validated) and database connection
    middleware/          sign-in check, role check, input validation, error handling
    modules/             one folder per feature: its model, routes and logic together
      auth/ users/ professionals/ sessions/ reviews/ institutions/
      google/ moods/ journal/ reminders/ nuggets/ events/ ai/ admin/
    utils/               shared helpers: crisis contacts, outgoing email
  scripts/               local dev database, starter content and sample accounts
  test/                  API tests

client/                  React + Vite + Tailwind web app
  src/
    pages/               one file per page, loaded on first visit
    components/ui/       shared building blocks (Button, Card, Modal, form fields ...)
    components/layout/   public layout, signed-in layout, route guards, the notice shown
                         when the API can't be reached
    context/             who is signed in
    lib/                 API client (and how it reads failures), date and money
                         formatting, option lists, class merging (cn); *.test.js beside them, run by npm test
```

To add a feature: create a folder in `server/src/modules/`, mount its routes in `server/src/routes.js`, then add a page in `client/src/pages/` and a route in `client/src/App.jsx`.

### Rules the code relies on

- **Input is validated before it reaches a controller.** Routes declare a schema, and only fields in the schema get through. This is what stops someone setting their own `role`, or the owner of a record, from the request body.
- **Roles change in one place.** Everyone starts with the role `user`, including professionals who have applied. An account becomes `therapist`, `peer` or `institution` only when an admin approves its application, and a therapist or peer counsellor only once they have uploaded a certificate (PDF, JPEG or PNG, up to 5 MB, checked by its first bytes). Until then their practice page is a preview: they can set up their profile and hours, but are not listed and can't take bookings.
- **Each kind of account has its own home and menu** (`client/src/lib/roles.js`): people looking for support, applicants, practising professionals, institutions and admins.
- **Personal data is scoped to its owner in the query.** Journal entries, mood check-ins, reminders and AI conversations have no route for anyone else, admins included. Institutions see counts for team members who accepted their invitation, never client names or notes. Reviews are public without names, and only while the professional is listed. A certificate can be downloaded only by its professional and admins, always as a download and never cached; it is stored in its own collection, apart from the profile.
- **The database prevents double-booking**, with a unique index on a professional's time slot, so two people booking at the same instant cannot both succeed. A request holds its time until it is answered, so one person can have only 3 waiting with the same professional and 10 in all.
- **Requests are limited per address**: 600 a minute, 120 of them writes, on top of the tighter limits on sign-in, resets, certificates and chat. `/health` and `/crisis-contacts` stay outside, and a crisis message past the 15-a-minute chat limit still gets the safety reply. The limits live in memory, so they assume one running instance.
- **Stopping the server loses nothing under way.** On SIGTERM (every deploy sends one) it finishes the requests it has, then waits for work done after an answer and for emails still being sent (`server/src/utils/afterAnswer.js`; `sendMail` counts itself). Work that a request doesn't wait for goes through `afterAnswer()`, so it is counted too.
- **Times are East Africa Time** (UTC+3, no daylight saving) for working hours, slots and reminders.
- **Colours come from design tokens** in `client/src/index.css`, with light and dark values. Use the Tailwind names (`bg-primary`, `text-muted-foreground`, `bg-honey-soft`), not hex values.
- **Buttons that act as radio buttons use `client/src/lib/radioKeys.js`** (the mood check-in, star ratings): one Tab stop, arrow keys move and pick, as screen readers announce.
- **A class passed to a shared component wins.** The components in `components/ui/` join classes with `cn()` (`client/src/lib/cn.js`, tailwind-merge), so `<Card className="p-0 sm:p-0">` really drops the card's padding; with plain joining, the stylesheet's order would decide. An icon-only button is `<Button size="icon" aria-label="...">`.

## Not built yet

- **Payments (M-Pesa and card).** Sessions record a price and a payment status, but nothing is charged. Needs Safaricom Daraja credentials and a deployed address for callbacks.
- **Reminder delivery by SMS or email.** Reminders are saved and shown in the app. Sending them needs Africa's Talking credentials and a scheduled job.
- **A built-in call room.** Sessions happen on Google Meet, the professional's own link, or Jitsi. Note that Jitsi's free service asks whoever opens a room first to sign in with a Google or GitHub account.
- **Changing your email address.**
## Signing up

Sign in and forgot password already answer the same way whether or not an email has an account. Signing up does too, once email is set up (`BREVO_API_KEY` or `SMTP_HOST`; `server/src/modules/auth/signup.js`):

- Both sign-up forms always answer "Check your email" and sign nobody in.
- A new address gets a link (valid 24 hours). Opening it asks for the password chosen at sign-up, then makes the account (and a professional's application) and signs in. Asking for the password means someone who signs up first with your address can't set your password through their link.
- An address that already has an account gets an email saying so, with links to sign in and to reset the password. Nothing changes on the account.
- At most 3 emails an hour go to one address, and only its 3 newest links work.

Without an email provider (local development, or before Brevo is set on Railway) the confirmation email could never arrive, so signing up makes the account at once, as before, and a taken address is answered "An account with that email already exists".

## Privacy notice and consent

The privacy notice is at `/privacy` (`client/src/pages/Privacy.jsx`), linked from the public footer, both sign-up forms and Settings. It says what is kept, why, who can see it, where it is stored (Railway in the Netherlands) and which services outside Kenya receive what (Anthropic, Brevo, Google, Jitsi), how long, and how to download or delete.

Signing up needs a ticked "I agree" box; the server refuses a sign-up without it and stores the notice's version and the time (`consent` on the user). When the notice changes in a way people must agree to again, change `PRIVACY_VERSION` in `server/src/modules/users/user.model.js` and `PRIVACY_DATE` in the page together: everyone is then asked once more, on a page that replaces the signed-in app until they agree (Help, the notice and Settings stay open, so someone can download or delete instead). The API enforces the same rule: `authenticate` answers 403 `CONSENT_REQUIRED` until the person has agreed to the current version, and the web app then shows the notice. Only the account routes (`/auth/*`: agreeing, settings, password, download, delete) and reading one's own application (`GET /professionals/me`) use `authenticateBeforeConsent` instead. One exception: a crisis message to the companion still gets the safety reply and help contacts, with nothing stored and nothing sent to the AI provider.

## Downloading your data and deleting an account

Settings has **Download my data** (a JSON file of everything kept about the person, including intake notes in the clear and the names and dates of their keys, never the keys themselves) and **Delete my account** (asks for the password again). Deleting takes effect at once (`server/src/modules/account/account.service.js`):

- Removed: the account, moods, journal, companion chats, reminders, ratings the person gave, event registrations, intake notes and the keys for them; for a professional also their profile, certificate, Google Calendar connection (revoked at Google), the ratings they received and their private session notes.
- Cancelled, with the other person emailed: upcoming sessions on either side, and upcoming events the person hosts.
- Kept: sessions that took place stay in the other person's history, without the deleted person (no name, no note, no private notes); nuggets they wrote stay published without their name.
- The only administrator can't delete their own account. Railway's database backups can still hold deleted data until they expire.

## Intake notes over MCP (built, switched off)

A person's own AI assistant can draft an **intake note**: what they would like a therapist to know before a first session. It is deliberately not a "profile": no diagnoses, traits, labels, risk scores or anything else concluded about the person, because those would be inferences about health, which Kenya's Data Protection Act 2019 treats as sensitive personal data. The code is in `server/src/modules/intake/` and `client/src/components/IntakeNotes.jsx`.

- **Switched off** unless `INTAKE_NOTES_ENABLED=true` (it is not set on Railway). While off, `/mcp` and every `/api/v1/intake/*` route answer the normal 404, the web app shows nothing (it reads `GET /api/v1/features`, which says `{ "intakeNotes": false }`), and the MCP SDK is never loaded, so it costs no memory. Do not switch it on before the checks under "Before going live".
- **MCP server:** Streamable HTTP, stateless, `POST /mcp` on the API itself (no extra Railway service), JSON responses. It offers **one tool, `draft_intake_note`**, which can only write a draft into the person's own account. It cannot read anything back (it returns no stored data), it has no resources or prompts, and Healing Hive never calls the assistant: nothing flows from the person's agent to a provider, or from Healing Hive to the agent.
- **Keys:** the person makes a key under Settings (name, works for 7, 30 or 90 days; at most 5) and can remove it at any time. The key (`hhi_` + 32 random bytes) is shown once; only its SHA-256 is stored, with the single scope `intake:draft`. Only client accounts (role `user`) can have keys, and the consent gate applies: with an out-of-date privacy agreement the endpoint answers 403 `CONSENT_REQUIRED`. Limits: one JSON-RPC message per request (no batches), 60 requests a minute per address, 30 an hour per key, 5 drafts waiting at a time (held even when calls arrive together).
- **What a note holds:** only the person's own words in fixed fields: what brings them, what they hope for, things to avoid, preferred language, pronouns, and free text. Control and text-direction characters are removed. The fields are encrypted in the database (AES-256-GCM, key derived from `JWT_SECRET` for this purpose only, bound to the owner's id, `server/src/utils/seal.js`). Nothing is worked out from a note and stored.
- **The person decides:** a draft appears in Settings, where they can read, edit or delete it. Nothing reaches anyone until they **share it with one verified therapist for one of their own bookings** (an approved therapist profile; never peer counsellors, institutions or admins). They can take it back at any time, and see each time the therapist opened it.
- **Crisis language** (the same detection as the companion, `server/src/utils/crisis.js`): the tool's answer carries the companion's safety reply and the Kenyan contacts for the assistant to show at once, the draft shows them in Settings, and sharing such a note needs the person to see that message and choose "Share anyway". Whether something needs the safety reply is checked each time; it is never stored.
- **Therapists** see which of their bookings have a note (ids only) and open it on purpose from the Practice page; every opening is logged for the person. The note is shown as plain text, never as HTML, markdown or links, because text from an AI assistant can carry anything, including instructions aimed at other AI tools. It is never used for matching, ranking or triage, and never appears on institution or admin pages.
- **Retention:** a draft is deleted 30 days after its last change; a shared note 24 hours after its session ends (a cancelled booking ends access at once). A TTL index deletes them, and the API treats a note as gone from its expiry time. Notes and keys are in the data download (never the key or its hash) and are deleted with the account; notes shared with a therapist who deletes their account go back to being the person's drafts. Changing `JWT_SECRET` makes existing notes unreadable (acceptable for short-lived notes): they then show as "can no longer be opened", can only be deleted, and the rest of the account and its data download keep working. If the feature is switched off again, existing notes and keys stop working at once, stay in the data download, expire on their own and still go with the account.

## Before going live

- **Verify every crisis number** in `server/src/utils/crisis.js` and `client/src/lib/crisis.js` (the two lists must match), and re-check them regularly.
- Watch the API from outside. Railway checks `/api/v1/health` only while a deploy starts, never afterwards, so if the API or its database goes down later nothing raises an alarm. Point an uptime monitor at `https://<your Railway domain>/api/v1/health` (it answers 503 when the database is unreachable), for example Railway's Uptime Kuma template or any uptime service, and have it alert you.
- Have the privacy notice (`client/src/pages/Privacy.jsx`) checked by a lawyer, and add who runs Healing Hive (the data controller), a contact address for privacy questions, whether registration with Kenya's Office of the Data Protection Commissioner applies, and what applies to people under 18.
- Know where the data lives. Railway has no region in Africa (only the USA, the Netherlands and Singapore), so journals, mood check-ins, chats and session records are stored outside Kenya. Check which region the API and MongoDB services use (each service's Settings), say so in the privacy notice, and have the legal check confirm that sending health data abroad meets Kenya's Data Protection Act 2019. Three more services outside Kenya receive personal data once they are switched on, so the privacy notice and the legal check need them too: **Anthropic** (the AI companion: each reply sends the person's chat history, which can hold health details and crisis messages), **Brevo** (names, email addresses and the text of each email, such as session times and the institution that invited someone) and **Google Calendar** (the client's email address and the session time go into the professional's calendar).
- Turn on database backups, and try a restore once. People's journals, sessions and certificates live only in MongoDB.
- Add your own domain as a Brevo sender. A Gmail `MAIL_FROM` works, but without the domain's DKIM and DMARC records password reset emails can land in spam.
- Google Calendar uses "sensitive" permissions. While the Google Cloud project is in testing, only the test users you list can connect; opening it to all professionals needs Google's verification.
- **Before switching on intake notes (`INTAKE_NOTES_ENABLED`)**: (1) a lawyer: add their purpose, retention and the MCP route to the privacy notice (then bump `PRIVACY_VERSION`), carry out a data protection impact assessment (DPIA) under Kenya's Data Protection Act 2019, and say whether peer counsellors may ever receive notes (the code allows only verified therapists); (2) a clinician: which fields are clinically useful and safe to collect this way, and the wording shown with them.
- Have a qualified clinician review the AI companion's instructions in `server/src/modules/ai/ai.service.js` and the crisis wording.
- After `npm run seed` has created the admin account, sign in, change its password from Settings, and remove `ADMIN_PASSWORD` from the host's settings. It is only read by the seed.
- Generate a fresh `JWT_SECRET` for production, and set `NODE_ENV=production`, `CLIENT_ORIGIN` and `CLIENT_URL` to the real web address (see "How it is deployed").
- Do not run `npm run seed -- --demo` against the production database: the sample accounts share a public password and would appear in the directory. (It refuses unless the database is on your own machine, and when `NODE_ENV=production`.)

## Contributors

Healing Hive builds on MindConnect, created by Derick Macharia, Katheu Kilonzo, George Kahuria and Julius Mwakachi.
