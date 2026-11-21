---
description: Remove AI code slop, dead code, and unnecessary boilerplate from recent changes
---
Inspect the uncommitted changes (or the last commit if the working tree is clean) and remove AI-generated code slop:
- Redundant comments that merely restate the code
- Unrequested abstractions, single-use wrappers, or speculative config/options
- Abnormal defensive checks on already-validated internal data or `any` casts added to silence types
- Dead imports, unused variables, or duplicate helpers

Keep all real trust-boundary validation, error handling, and tests intact. Report a 1-3 sentence summary of what was cleaned up.

Arguments: $ARGUMENTS

## git status --short
!`git status --short`

## git diff --stat HEAD
!`git diff --stat HEAD`
