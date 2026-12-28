# NurtureHer — UI and feature changes (December 2026)

Work through this file from top to bottom. Read it fully first, then do Step 1 (backup zip) before anything else, then show me a short plan before changing code.

---

## 0. Hard rules (do not break any of these)

1. **Do not touch authentication or demo data.**
   - No changes to login, registration, password reset, token handling, role checks, or the mother's Doctor ID check.
   - Do not change, delete or reset the demo accounts, seed scripts, seed data or test credentials. Never re-seed or wipe the database.
   - Do not touch `.env`, `.env.*` or any API key. Never print secrets.
2. **Keep the current look.** Use the app's existing fonts, colours, Tailwind theme tokens, spacing and dark/light theme. The files in `design/` are layout and behaviour blueprints only; do not copy their fonts or colours.
3. **Database changes are additive only.** New features may add new tables or columns through a new Alembic migration (and the matching `ensure_sqlite_schema` entry, as `CLAUDE.md` explains). Never drop, rename or change existing columns or tables.
4. **Every new UI string** goes into the shared translation type and all six language files, as `CLAUDE.md` requires.
5. **After each group below:**
   - run Ruff, the full backend test suite, frontend type-check, lint and Vitest;
   - start the app and sign in as **mother, doctor, caregiver and admin** with the existing demo accounts to confirm each still works;
   - commit on a new branch `ui-dec-2026` with a clear message. Do not push.
   - If anything fails, or a login stops working, stop and tell me before going on.
6. Do not change the AI safety gate, the retriever, the PCOS model or anything under `eval/`. The research paper depends on them.

---

## Step 1 — Backup zip (do this before ANY code change)

1. Make sure the app is not running (stop the backend and frontend dev servers), so the database file is not locked.
2. Find my real Windows Downloads folder (it may be redirected, e.g. to OneDrive). In PowerShell: `(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path`.
3. Zip the whole project folder as it is now to `<Downloads>\NurtureHer_before_UI_tweaks.zip`.
   - Include everything: source, `.git`, `design/`, `eval/`, the paper folder, the SQLite database file(s), and `.env` (this is my private local backup; do not print its contents).
   - Exclude only regenerable folders: `node_modules`, `.venv`/`venv`, `__pycache__`, `.pytest_cache`, `.ruff_cache`, `dist`, `build`, `htmlcov`.
   - Use Windows `tar` so hidden files like `.env` and `.git` are included, run from the project root, for example:
     `tar -a -c -f "<Downloads>\NurtureHer_before_UI_tweaks.zip" --exclude=node_modules --exclude=.venv --exclude=venv --exclude=__pycache__ --exclude=.pytest_cache --exclude=.ruff_cache --exclude=dist --exclude=build --exclude=htmlcov .`
   - If a file with that name already exists, do not overwrite it; stop and ask me.
4. Verify it: list the zip (`tar -tf ...`), confirm it contains `backend/`, `frontend/`, `.git/` and `.env`, and tell me its size and full path.
5. Only after I see that confirmation, continue to Group A. If the zip fails, stop and tell me; do not start the UI changes.

---

## Group A — Shared fixes (all three portals, fix once in shared code)

A1. **Chat formatting.** In every assistant (Mother "AI Health Companion", Caregiver "Care Companion AI", Doctor "OB/GYN & Maternal Clinical AI"), render Markdown properly (headings, bold, italics, bullet and numbered lists, line breaks) instead of showing `###`, `**`, `***` literally. Use one shared, safe renderer (no raw HTML injection). Keep the Sources, Listen and language badges as they are.

A2. **Sidebar highlighting.** Only the item for the current page is highlighted.
   - Doctor: clicking **AI Clinical Assistant** must not also highlight **Doctor Dashboard**.
   - Caregiver: clicking **Family Coach / Care Companion AI** must not also highlight **Caregiver Companion**.
   - Fix this in the shared sidebar/active-route logic, so it holds for the mother portal too.

A3. **Remove the standalone Logout button from the sidebar** in the doctor and mother portals (and the caregiver portal, for consistency). First confirm that **Settings already has a working Logout**; if it does not, add it there before removing the sidebar one.

A4. **Logo slide transition.** When the user navigates between pages or scrolls, the NurtureHer logo in the sidebar animates with a short sliding transition (for example, the full logo slides to the compact logo when the sidebar collapses or the page scrolls). Keep it subtle (about 200–300 ms) and respect `prefers-reduced-motion`.

A5. **Icon alignment.** Fix the misaligned icons/emoji next to:
   - Doctor: **HerReach Resource Finder**.
   - Caregiver: **Mother's Permitted Status**, **Connect to Mother**, **HerReach Facility Finder**, **Care Companion AI**.

---

## Group B — Doctor portal

B1. **Hide "My Offline Library"** from the doctor sidebar and doctor routes (keep it for mothers and caregivers).

B2. **Patient "Inspect" view layout.** Rebalance the layout so the right side is not crowded. Give the patient summary, Screening History, Conversation History, vitals/telemetry, and Clinical Notes & Follow-up cards proper spacing and a balanced grid (for example two even columns on wide screens, one column on narrow screens). If you find no vitals/telemetry card in the code, tell me what exists instead of inventing one.

---

## Group C — Mother portal

C1. **Merge Dashboard and Health Insights** into one mother dashboard, following the layout of `design/MergedDashboard_design.html`. Keep every existing feature from both pages: quick metrics, the symptom-logging modal, quick actions, mood and symptom charts, PCOS and PPD trend cards, and cycle insights. Remove the duplicate page from the sidebar, and make `/insights` redirect to `/dashboard` so old links still work.

C2. **Cycle Tracker redesign**, following `design/CycleTracker_calendar.html` (and `design/CycleTracker_design.html` for the rest of the page):
   - a legend: Period, Predicted period (dashed), Follicular, Ovulation, Luteal, and a ring around Today;
   - a month-by-month calendar that scrolls up to 10 years ahead, loading more months as you scroll, with "Period starts …" under each month title;
   - controls for last period start date, period length (2–10 days) and cycle length (21–45 days), updating the calendar instantly;
   - a hover/tap tooltip showing the phase and cycle day;
   - the summary cards for next period, next ovulation and the fertile window, and the cycle wheel.
   Use the existing cycle data and API where possible. Keep the prediction rules simple and clearly labelled as estimates.

C3. **PPD (EPDS) questionnaire.** No option is pre-selected; the user must choose each answer. Keep the hover effect. Increase the contrast and opacity of unselected option cards so they are easy to read in both themes.

C4. **CareCircle "Configured Information Scope".** All scope options start unselected in the UI. The backend already defaults all six scopes to off; the UI must match.

---

## Group D — Caregiver portal

D1. **One chatbot name.** Use **"Care Companion AI"** everywhere: the sidebar item (currently "Family Coach"), dashboard tab, page title and chat header.

---

## Group E — New features (do these last)

E1. **Resource Library: "Read Articles" in all six languages.**
   - Every article must be fully available and cleanly formatted in English, Kannada, Hindi, Tamil, Telugu and Malayalam.
   - Translate each article once with the existing Gemini translation service, save the translations (new table or files; additive only), and serve the version matching the selected language. Do not translate on every page view.
   - Keep the formatting (headings, lists, paragraphs).
   - Show a small "Machine-translated" note on translated articles, with a link to the original English.
   - If Gemini is unavailable, fall back to English without errors.

E2. **Doctor: assign nutrition plans** from **Nutrition Standards**.
   - A doctor can pick an assigned patient and recommend a nutrition guideline or plan, with optional notes.
   - The mother sees the assigned plan in her Nutrition Guide.
   - Only the patient's assigned doctor can assign. The caregiver sees it only if the mother's CareCircle nutrition scope is on.
   - Add backend tests for these permission rules.

E3. **Direct messaging.**
   - Each mother has exactly three conversations:
     1. **Care team group chat** (mother + her assigned doctor + her linked caregiver), for everyday coordination. The caregiver is a member only while she has an approved CareCircle link with the mother's consent; if consent is revoked or the link removed, the caregiver loses access to the group (cannot read or send) at once.
     2. **Private mother ↔ doctor chat.** The caregiver can never see it.
     3. **Private mother ↔ caregiver chat.** The doctor can never see it. Available only while the CareCircle link is approved.
   - No separate doctor ↔ caregiver private chat; they talk in the group, where the mother can see everything.
   - Create the conversations automatically when the relationship exists (doctor assigned, caregiver linked), not by hand.
   - **Mother portal:** a small floating chat icon in the bottom-right corner opens the message window, listing her three conversations (Care team, Dr. &lt;name&gt;, &lt;caregiver name&gt;).
   - **Doctor portal:** a Messages entry in the sidebar (and a "Message" button in the patient Inspect view) showing, per patient, the Care team group and the private chat with that mother.
   - **Caregiver portal:** the same floating icon, showing the Care team group and the private chat with the mother.
   - Clearly label each window ("Care team — visible to mother, doctor and caregiver" / "Private — only you and …").
   - Show unread counts. Polling is fine (no new infrastructure).
   - Messages are not passed through the AI.
   - Add an audit log entry for conversation creation and membership changes, and backend tests for who can read and send in each conversation: the caregiver cannot read the mother–doctor chat, the doctor cannot read the mother–caregiver chat, another doctor or caregiver cannot read anything, and revoking consent removes the caregiver from the group and the private chat.

---

## When everything is done

Give me a short summary:
- the backup zip path and size from Step 1;
- what changed in each group;
- the test results (backend count and coverage, frontend count);
- confirmation that all four demo logins still work;
- the list of commits on `ui-dec-2026`;
- anything you skipped or could not do, and why.
