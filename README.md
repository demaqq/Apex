# Apex — Northstar CareOS

A front-end hospital management demo. Pick a professional role (physician, nurse, consultant, imaging/lab, flow coordinator or administrator) and get a workspace tailored to it, all sharing one patient record.

All data is synthetic and saved in the browser's local storage. Use **Restore demo data** in the profile menu to start over.

## Features

Twelve role workspaces (physician, consultant, intern, nurse, imaging/lab, pharmacist, front desk, anaesthetist, physiotherapist, flow coordinator, billing officer, administrator), each landing on its own home screen.

- **Front desk and triage** — registration, a triage evaluation with suggested ESI, and an ED scoreboard against ESI target times
- **Patient record** — clinical alerts, NEWS2 observation chart with escalation, staged orders, referrals, clinical evaluation with ICD-10 differentials, discharge summary with medication reconciliation, paediatric growth chart
- **Wards** — bed board with bed states, SBAR shift handover with acknowledgement, medication and transfusion round
- **Diagnostics and services** — laboratory and imaging pipelines (collection, analysis, verification), pharmacy verification and dispensing with stock, interaction checker and prescribing warnings, operating theatres with safety checklist and anaesthesia record, physiotherapy, nutrition and blood bank worklists
- **Operations** — operations center, animated care-flow map, roster and pagers, billing from orders with payments and claims, emergency codes with banners and optional alert sound, audit trail, staff accounts and department units
- **Interface** — light and dark themes (follows the device), keyboard shortcuts (press <kbd>?</kbd>), search across patients, orders, staff and modules (<kbd>/</kbd>)

## Run locally

Requires [Bun](https://bun.sh) (or Node 20+ with npm).

```bash
bun install
bun run dev        # http://localhost:3000
```

Demo access key: `NORTHSTAR`

## Shared database

Without settings the app is a demo that keeps everything in one browser. With a Supabase project it becomes a shared
system: clients apply online, each hospital has its own records, and everyone sees changes within seconds.

1. Create a Supabase project. Run `supabase/migrations/*.sql` on it, and deploy `supabase/functions/accept-invite` with
   JWT verification off (it checks the one-time code itself). Under Authentication, turn off "Allow new users to sign
   up": accounts are made only from sign-in codes, and open sign-up would let anyone create empty accounts.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` (the *publishable* key) where the app is built.
3. Create the super admin's one-time code in the SQL editor, then open `/welcome` in the app and use it:
   `select private.new_invite(null, null, 'you@example.com', null);`

Tests: `bash tests/db/run.sh` (database rules), `bun tests/cloud/merge.ts`, and `bash tests/cloud/run.sh` (several people
at once, on a local stand-in). See [SECURITY.md](SECURITY.md) for what is still needed before real patients.

## Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | Start the dev server on port 3000 |
| `bun run build` | Type-check and build to `dist/` |
| `bun run typecheck` | Type-check only |
| `bun run preview` | Serve the production build |

## Project layout

```
src/
  App.tsx              routes (pages are lazy-loaded)
  store/HospitalStore  app state, actions and persistence
  data.ts              seed data and clinical helpers (ESI calculation)
  types.ts             domain types
  components/          app shell, patient drawer, clinical dialogs, UI primitives
  pages/               one file per screen
  styles/              base tokens, shell, page and shared view styles
```
