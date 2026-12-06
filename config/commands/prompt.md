---
description: Turn a task description into a structured XML prompt, or improve an existing prompt
---
Write a prompt for another Claude model from the user's input below. This is a writing task: do not carry out the task the prompt describes.

Input: $ARGUMENTS

Decide what the input is:
- Empty: ask in one line what the prompt should get a model to do, and stop.
- A path to a file that exists: read it and treat its contents as an existing prompt to improve.
- An existing prompt (instructions addressed to a model, often with variables, examples or tags): improve it. Keep its intent, facts, variables and examples; restructure and clarify rather than rewrite from scratch.
- A description of a task: write a new prompt for it.

How to write the prompt:
- Open with the task and who the model is serving, in plain direct sentences. A role line is fine when it sets useful expertise; it is not required.
- Give the context the model needs to do the task well: the audience, the goal behind the task, and the constraints that matter. State the reason behind a constraint when it is not obvious, so the model can generalise from it.
- Separate the parts with XML tags whose names say what they hold, such as `<context>`, `<instructions>`, `<examples>`, `<input>` and `<output_format>`. Use only the sections the task needs, and refer to them by tag name in the instructions.
- Put long inputs (documents, data, code) near the top in their own tags, and the instructions and question after them.
- Mark what changes from call to call as `{{VARIABLE_NAME}}` placeholders inside their own tags.
- Write numbered steps only when the order matters. Otherwise describe the outcome and the standard it must meet.
- Include one to three examples when the format or tone is hard to describe; make them varied, wrap each in `<example>`, and say they illustrate rather than define the answer.
- Say what the answer must look like: its format, length and which tag to put it in when a program parses it. Say what to do instead of what to avoid.
- Write in calm, plain language. Current models follow instructions closely, so leave out capital-letter emphasis, "CRITICAL"/"MUST" escalation, threats, and repeated warnings: they make the model over-apply a rule.
- Write the prompt in the language of the input unless the user asks for another.

Reply with:
1. The prompt in one fenced code block, ready to paste.
2. A short list of the placeholders and what goes in each, if there are any.
3. At most three lines on the assumptions you made, and, for an improved prompt, the main changes and why.

If a choice would change the prompt a lot (who reads the output, its format, a missing key fact), make the reasonable assumption, write the prompt, and list the assumption rather than asking first.
