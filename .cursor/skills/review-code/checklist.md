# Review checklist

Apply a section only when the diff touches its paths. Each item cites the rule that states it. Re-read that rule if the wording here is not enough to judge the line.

## Any `src/` or `tests/` change

From `.cursor/rules/general.mdc`, `.cursor/rules/10-typescript.mdc`, `.cursor/rules/90-anti-patterns.mdc`:

- Import direction matches `.dependency-cruiser.cjs`. UI does not import store, auth, db, or sync. Store does not import ui. Core does not import store or ui. `src/types/domain.ts` and `src/types/sync.ts` do not import utils or services.
- Relative imports. No path alias, no `#/`, no `.ts` or `.js` extension.
- No `any`, no `@ts-nocheck`, no `@ts-ignore`.
- `.tsx` is PascalCase. `.ts` is kebab-case. `src/main.tsx` is the named exception.
- Exported functions have typed arguments and return. Unused names start with `_`.
- No `console.*` under `src/`.
- `TrackerStore` only wires slices. Domain math is not added there.
- A new Google Drive file or upload call is on `DriveApiClient`. A new Calendar call is on `calendar-api-client.ts`. The account email stays `fetchDriveUserEmail`.
- Comments are English and only for non-obvious logic.
- No new package without a check of `package.json`. No edit of `.env`, `.env.local`, or `package.json` unless the user asked.

## Secrets

From `.cursor/rules/60-security.mdc`:

- The diff contains no access token, `Authorization` value, or `.env` / `.env.local` contents.
- Logs and thrown messages do not include `cachedAccessToken` or snapshot bytes.
- A new build-time setting is wired in `vite.config.ts` and empty in `.env.example`.
- A test stub for `__GOOGLE_OAUTH_CLIENT_ID__` uses a fake client id.

## Architecture

From `.cursor/rules/01-architecture.mdc`. Use when a feature or a layer boundary changes.

- A new calculation is in `src/utils/`, called from a selector or slice, and passed to UI as props.
- A new persisted field is on the entity in `src/types/domain.ts`, normalized, stored through `HabitDatabase`, and exposed on `createDomainSlice`.
- A cross-slice effect is a callback in the `TrackerStore` constructor.
- A heavy screen or modal is added with `lazy()` in `src/App.tsx`.

## Solid UI

From `.cursor/rules/20-solid-ui.mdc`. Paths: `src/ui/`, `src/App.tsx`, `src/main.tsx`.

- The component takes data and callbacks as props. Write callbacks return `Promise<void>`.
- The file does not import the store, db, auth, or sync, and does not fetch Google.
- Streak, forecast, and schedule math stay in `src/utils/`.
- Local view state uses `createSignal` or `createMemo`.

## Store

From `.cursor/rules/30-store.mdc`. Path: `src/store/`.

- New behavior is `createXSlice(deps)` or a selector. `RemindersController` remains the lifetime class.
- The slice is registered on `TrackerStore`. Other slices are connected with callbacks.
- Domain writes stay on `createDomainSlice`.
- A new `localStorage` key is on `PreferencesStorage`. Session mode and email stay in `SessionManager`.
- No Google `fetch`, snapshot encoding, or habit math in the slice.

## Persistence

From `.cursor/rules/40-persistence.mdc`. Paths: `src/db/`, `src/auth/`, `src/sync/`.

- `indexedDB.open` stays in `HabitDatabase`.
- A new store is added in `ensureHabitDatabaseSchema` and `DB_VERSION` is incremented. A new index on an existing store has its own upgrade branch.
- Drive file calls stay on `DriveApiClient`. Calendar calls stay on `calendar-api-client.ts`. Packing stays in the snapshot modules.
- Permanent failures use `NonRetryableError` or `AuthError`. Transient Google failures stay retryable through `withRetry`.
- A missing OAuth client id still allows Guest mode.
- A db or sync change has a core test when the coverage floors in `vitest.config.ts` apply.

## Domain logic

From `.cursor/rules/50-domain-logic.mdc`. Path: `src/utils/`.

- No import of `solid-js`, store, ui, db, auth, or sync.
- A new advanced metric is a function in the owning `analytics/` file and is called from `computeAdvancedAnalytics`.
- A history chart bucket lives in `charts/` and is re-exported from `charts-analytics.ts` when the charts selector needs it.
- Day index and time zone go through `CivilCalendar`.
- `task-analytics.ts` and `analytics/task-forecast.ts` stay separate.
- Entity types stay in `src/types/domain.ts`. Report shapes stay next to the calculator.

## Commands and leftovers

From `.cursor/rules/99-workflows.mdc` and `package.json` `scripts`:

- Named commands are only those in `scripts`. No Jest.
- A non-UI test is `tests/*.test.ts`. A component test is `tests/ui/`.
- Unused or replaced code in the diff is listed as a deletion proposal, not deleted by the review.
