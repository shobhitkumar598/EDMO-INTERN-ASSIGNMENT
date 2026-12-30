# EDMO 360 Campaign Planner

## Setup (Node 20+)
    git clone <your-repo-url>
    cd <repo-folder>
    npm install
    npm test
    npm start

Open http://localhost:3000. On first load, create a new account via the **New Register** tab (choose `marketing` for full planner access or `advisor` for restricted demo access), then sign in with your registered email and password.
Demo accounts are also available: `marketing@example.edu` (full access) and `advisor@example.edu` (blocked). Password: `demo`, or set `DEMO_PASSWORD`.
Set `ANTHROPIC_API_KEY` to use the LLM generator; otherwise templates are used.

## Added features
- **New user registration & login (`POST /api/signup`, `POST /api/login`, `POST /api/logout`, `GET /api/me`)**: Passwords are salted and hashed with `crypto.scryptSync` and persisted in `data.json` / PostgreSQL (`users` are never exposed via `/api/state`).
- **Role-aware UI**: Shows user profile badge, sign-out button, and a friendly restricted screen for `advisor` accounts.
- **Dashboard & workflow upgrades**: 4-step campaign stepper, KPI overview cards, quick-fill campaign templates, budget utilization bar, live ad/landing/form previews, character limit & compliance counters, Approve-all button, archive/clear draft (`POST /api/reset`), searchable registrations with CSV export & copy-link, richer past-campaign cards, and filterable audit log.

## Architecture
    Browser (public/index.html) -> server.js (auth, roles, gates, audit) -> lib.js (rules, generators)
                                        |
                                    store.js -> PostgreSQL (DATABASE_URL) or data.json

## Data model
`history[plan]` and `plan { registrations[{name, email, consent, time}], brief, options[], assets[{id, content, approved, version}], launched }` and `audit[{user, time, action}]`

## Key decisions
- One dependency (pg). State is stored as one JSONB document, which keeps the code small but suits only one server instance.
- All gates run on the server. Editing or regenerating removes approval.
- One `generate(kind, brief, variant)` interface for both generators.

## Limits and next steps
- One active plan, demo-only auth, sessions lost on restart.
- Promise detection is a pattern list and will miss some phrasings.
- After launch, `/#register` is the public landing page; only @example.edu addresses are accepted.
- Next: relational tables, parallel active plans, the chat panel.

## AI use
Claude wrote the first version of the code, tests and README. (Add what you changed and checked.)
