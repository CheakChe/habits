---
name: review-code
description: >-
  Reviews habits diffs against .cursor/rules (architecture, TypeScript, Solid
  UI, store, persistence, domain logic, secrets, anti-patterns). Use when the
  user asks for a code review, review, ревью, PR review, or to check a diff,
  branch, or uncommitted changes.
---

# Review code

Review only. Do not edit files, commit, or push unless the user asks.

The source of truth is `.cursor/rules/*.mdc`. The checklist in [checklist.md](checklist.md) is a map. If a rule file and the checklist disagree, the rule file wins. Re-read every rule that applies to the diff before reporting.

## Scope

1. If the user names files, a commit, or a PR, review that.
2. Otherwise review the local branch diff: `git status`, `git diff`, and `git diff --cached`. Include untracked files that are part of the change. Do not review `.env`, `.env.local`, or `node_modules/`.
3. For a GitHub PR, use `gh` and review the PR diff. CI is `.github/workflows/ci.yml` (`npm run check` and `npm run build` on Node 22). Do not invent extra jobs.

## Read before judging

1. Open the diff and the full changed files, not only the hunk.
2. Read the rules that match the paths:

| Paths in the diff                            | Read                                                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| any `src/` or `tests/` change                | `general.mdc`, `90-anti-patterns.mdc`, `60-security.mdc`, `10-typescript.mdc` |
| new feature or a move across `src/` layers   | `01-architecture.mdc`                                                         |
| `src/ui/`, `src/App.tsx`, `src/main.tsx`     | `20-solid-ui.mdc`                                                             |
| `src/store/`                                 | `30-store.mdc`                                                                |
| `src/db/`, `src/auth/`, `src/sync/`          | `40-persistence.mdc`                                                          |
| `src/utils/`                                 | `50-domain-logic.mdc`                                                         |
| commands, scripts, or "before finish" claims | `99-workflows.mdc` and the `scripts` block in `package.json`                  |

3. Open [checklist.md](checklist.md) and apply only the sections for those paths.
4. When `src/` or `tests/` changed, run `npm run check`. Quote failures.

## How to judge

- A finding needs a file and line in the diff, the broken rule (`MUST` / `MUST NOT` / `SHOULD`), the rule path, and one sentence on why it breaks habits.
- Severity: **Blocker** for `MUST` or `MUST NOT`. **Warning** for `SHOULD` or a likely bug the rules do not name. **Note** for style that Prettier or ESLint already enforce, or unused code to propose deleting.
- **Risk**: High when a blocker can leak a token, write past the layer boundary, or corrupt IndexedDB or the Drive snapshot. Medium when another blocker or warning can make a run fail or skip a required check. Low when the report has only notes.
- Verdict is `NEED_DISCUSSION` when a material claim cannot be checked from the diff or a rule file. Write "I cannot confirm this" and name what is missing. Do not guess.
- `Request changes` when any blocker is confirmed. `Approve with warnings` when there is no blocker and there is a warning. `Approve` when blockers and warnings are empty.
- Do not report a rule that the diff does not touch. Do not propose edits to `.cursor/rules/` and do not write a patch.
- Do not paste access tokens, `Authorization` values, or `.env` contents. The OAuth client id is public; still do not copy a real one into the report.
- Reply in the language the user used.

## Report

```markdown
## Verdict

Approve | Approve with warnings | Request changes | Need Discussion

## Risk

Low | Medium | High

## Blockers

- `path:line` — `.cursor/rules/<file>.mdc` — what is wrong and what the rule requires. Why it breaks habits: one sentence.

## Warnings

- `path:line` — `.cursor/rules/<file>.mdc` — what is wrong. Why it breaks habits: one sentence.

## Notes

- Unused or replaced code to delete, only as a proposal.

## Checks

- check: pass | fail (quote) | not run (why)
- rules read: list of files
```

If a section is empty, write "None".
