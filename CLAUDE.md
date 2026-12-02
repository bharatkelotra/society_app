# Society Management App

Source requirements: `Society_Management_App_SRS.pdf`. Build specs: `specs/README.md`.

## Standing rules
- **Record every decision and development step in the specs.** Add a row to `specs/decision-log.md` for any product/technical/process decision (never rewrite old rows; supersede them), and append an entry to `specs/development-log.md` (and update its phase status table) after each unit of work. If a decision changes behavior described in a core spec (00–06) or phase file, update that file in the same change.
- Remote repository: https://github.com/bharatkelotra/society_app.git (branch `main`). Commit/push only when the user asks; never commit `.env`, secrets or `apps/backend/.devdb`.
- Do not start a phase whose gating decisions in `decision-log.md` are still `Proposed` without asking the user.
- Money is `NUMERIC(14,2)` / decimal strings; ledger and audit tables are append-only; all financial logic and authorization live in the backend.
