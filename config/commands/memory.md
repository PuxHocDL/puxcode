---
description: View, search, or save persistent project memories and user preferences
---
Use the `project_memory` tool (and `git_notes_memory` when relevant) to handle the user's memory request: `$ARGUMENTS`.
- If no arguments were given, call `project_memory` with `mode: "list"` and `mode: "profile"`, and display the current project memories and user preferences clearly.
- If the user asked to remember or save something, call `project_memory` with `mode: "add"` (or `mode: "profile"` for cross-project preferences).
- If the user asked to search or forget, run the corresponding mode.
