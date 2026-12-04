---
name: write-commit
description: >-
  Writes habits git commit messages in the repository format (imperative
  subject, past-tense bullets, one closing sentence). Use when the user asks
  to commit, write a commit message, or says коммит.
---

# Write a commit

Write the message in the shape below. Do not commit or push unless the user asks. Dependabot subjects (`Bump …`) are not the template.

## Shape

```
Enhance Select component with icon support and short labels

- Added `shortLabel` on `SelectOption` for the compact trigger.
- Updated `HabitsView`, `TasksView`, and `TodayView` to pass the short label.

These changes make the sort control readable in a narrow toolbar.
```

1. Subject: one line, imperative, capitalized verb. No type prefix, no trailing period. Verbs already used in this repo: Add, Enhance, Implement, Refactor, Remove, Update.
2. Blank line, then bullets. Each bullet is past tense and names the file or symbol that changed. Use backticks for those names. Leave out a file that did not carry the change.
3. Blank line, then one sentence that starts with `These changes` and says why.

Read `git status` and `git diff` (staged and unstaged) before choosing the verb, the bullets, and the sentence. Leave a secret value out of the message. A path such as `.env.example` may be named. Do not paste an access token or the contents of `.env` / `.env.local`.

## Self-check

1. The subject is one imperative line and has no `feat:`, `fix:`, or other type prefix.
2. Every bullet names a file or symbol from the diff.
3. The closing sentence is one sentence, starts with `These changes`, and contains no secret value.
