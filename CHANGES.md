# UniGrade correctness and account-data fixes

## Implemented

- Preserve and validate custom grade boundaries across local, cloud and backup loads.
- Calculate finalized term/cumulative GPA from completed courses; keep partially assessed courses in the planner.
- Round required target grade upward, preserve GPA 0, exclude withdrawn courses from remaining work, retain 0.00 in term statistics.
- Replace ID-based result cache with object-keyed cache and invalidate on data replacement.
- Validate score, maximum, credits and combined weights; reject malformed imports and repair duplicate IDs.
- Separate Guest and each signed-in user's local storage. Preserve Guest data during Google login and provide explicit Guest import.
- Quarantine legacy data with unknown account ownership instead of exposing it to Guest. Such data stays on the original device under st_data:legacy-recovery; do not merge it automatically.
- Clear current PIN and in-memory account state on logout; cancel stale sync sessions.
- Use Firestore transactions to compare the last remote payload before replacing it. Preserve conflicting local data and provide a recovery choice, backup, and retry control.
- Handle storage errors and guard the document size before sync. Data remains a single Firestore document, with a conservative 900,000-byte payload cap.
- Parse quoted CSV fields and preserve zero-credit entries; preview count/errors and confirm before applying imports.
- Import backups as additional terms with a previous-state recovery copy, rather than silently replacing current data.
- Implement profile image upload with file/type checks and a bounded 192px image.
- Persist theme and add URL-based page/subject navigation and browser Back support.
- Clarify that public shared results are user-authored snapshots, not university-certified records.
- Move application module into app.js and version its URL to refresh client caches.

## Validation

Run `node tests/regression.cjs` from this directory. 25 regression checks cover calculations, normalization, CSV, local account isolation, transaction conflict behavior, limits and failed storage writes. Firestore tests use a mock; no production user data is accessed by these tests.

Browser preview checks: creating/saving a course, persisting a custom A=90 threshold after reload, retaining course data, and persisting dark theme.

## Remaining work / verification limits

- Firestore Security Rules and App Check have not been inspected or changed. Real Google account login and simultaneous multi-device sync require authenticated end-to-end verification.
- The transaction guard protects cooperating updated clients. Old clients that still write entire documents without a transaction remain a migration risk until server rules/version constraints are established.
- Firestore storage is not split into per-course documents yet; oversized payloads are blocked with an export/reduce-data message.
- CSP still permits inline event handlers. Removing unsafe-inline requires replacing the remaining inline handlers and testing Firebase authentication.
- Offline installation/caching is not shipped in this version.
- Public links remain self-contained snapshots without authenticated revocation or expiry. Supporting revocation requires server-stored share records.
- Changing domains still requires an explicit Guest backup/import migration, since browsers isolate local storage by origin.


## BUU REG grade import — 2026-11-09
- Request-scoped REG login uses the existing GetReg X1 form adapter and fresh navigation links. No persistent upstream sessions or credentials.
- Strict parser verified against the authenticated REG grade table structure: per-term names, course codes, credits, published, pending and hidden grades.
- Review all terms before import, deduplicate repeat imports, preserve coursework, optional explicit grade updates, and a recoverable local backup.
- Special letter grades remain visible and are excluded from numeric GPA. Retaken courses stay separate; app GPA does not implement university-specific repeat-course rules.
- Validation: 28 existing/calculation checks plus 8 import/parser/API tests. Live credential submission requires the account holder to sign in.

## REG academic calendar — 2026-11-09
- Fetch the student's observed calendar link in the same request-scoped REG login, with a calendar-only update option.
- Verify calendar group and visible semester, parse Thai Buddhist Era dates in Bangkok time, and show upcoming/ongoing ranges alongside existing coursework deadlines.
- Keep calendar data in the existing account/guest backup and sync flow; manual update and last-updated information are visible.
- Validation: 42 checks, including six calendar tests and parsing all 33 entries from the actual calendar page.

## Remembered REG accounts and automatic updates — 2026-11-09
- Remember credentials in a host-bound AES-256-GCM encrypted HttpOnly/Secure/SameSite cookie, with no application expiry; browser cookie retention rules still apply. Server key is configured only in the deployment environment. No credentials enter appData, backups or Firebase.
- One-click refresh resumes the REG session or reauthenticates using the remembered credentials. Disconnect deletes the cookie; signing out disconnects REG.
- Optional foreground updates every five minutes, account-bound imports, selected-term scope, pre-update recovery copies, in-flight guards, cross-tab locking and safe failure states.
- First-use dashboard recommends connecting BUU REG, with a skip option for manual entry.
- Validation: syntax check plus 49 regression, parser, session, refresh and merge checks.

## Remembered account fix — 2026-11-09
- Accept the actual REG CKLANG cookie path /registrar as well as / and /registrar/ child paths. The previous reader rejected this valid cookie, causing a remembered account to be cleared on refresh.
- Verify saved encrypted payloads by reading them back before reporting success.
- Added regression coverage using the observed three-cookie layout and a subsequent authenticated refresh without another login.

## Calendar export — 2026-11-09
- Export selected REG calendar entries and current-term coursework deadlines as an RFC 5545 .ics file for calendar applications.
- Choose upcoming/ongoing or all entries; preserve Bangkok times, all-day dates, inclusive multi-day REG ranges, private classification, stable event identifiers and UTF-8-safe line folding.
- Include an import guide and a clear notice that exported files are snapshots rather than live subscriptions.
- Verified with six calendar export cases plus the existing regression suite.

## Gemini personalized study coach — 2026-11-09
- Add contextual Gemini analysis from dashboard, analytics and the shared page actions, with current-term, all-term and single-course scope.
- Whitelist learning data; require explicit consent before sending selected grades, assessments and optional notes to Google. Keep account details and REG credentials out of AI requests.
- Structured reports cover strengths, priorities, course topics and exercises, preparation steps, weekly study plans and limitations; enforce complete course coverage and available weekly hours.
- Optional Google Search grounding displays retrieved sources and provider search suggestions when enabled by the provider configuration. Search is off for the current free-tier integration. Clearly distinguish provided, searched and inferred topics.
- Server-only API key configuration, bounded inputs and request frequency, missing-key and provider-error states. No sample report is presented as real analysis.
- Live production smoke test generated a course report and four-week study plan with Gemini 3.6 Flash using synthetic data. API key is configured as a production secret.
- Large all-term requests split course analysis into batches and combine the results with one overall plan; test coverage verifies all 33 courses appear. Transient provider failures fall back to Gemini 3.5 Flash-Lite.
# Mobile grade overview and Gemini history — 2026-11-09
- Add a mobile-first grade summary at the top of Overview with current-term GPA, cumulative GPA, and a horizontally scrollable course-grade list.
- Simplify the Gemini form to three primary inputs while moving optional notes and Search controls into an expandable section.
- Add an animated, accessible Gemini processing state with progress messages and a distinct ready state before the report appears.
- Save up to eight completed Gemini reports per UniGrade account on the current device, list them in Settings, and support viewing or deleting individual history entries.
- Keep REG credentials and account data out of AI history; provider HTML is discarded before local history is stored.

