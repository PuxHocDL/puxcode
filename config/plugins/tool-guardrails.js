// tool-guardrails — OpenCode V2 tool-call stabilizer & auto-repair plugin for free LLMs
//
// Prevents free/routed models (e.g. freellmapi/auto) from calling wrong tool names,
// passing wrong argument keys, or getting trapped in Code Mode (`execute`) after compaction:
// 1. Auto-maps hallucinated tool names from other harnesses (bash/run_command -> shell,
//    read_file/view_file -> read, edit_file/replace_in_file -> edit, write_file -> write,
//    grep_search -> grep, find_by_name -> glob).
// 2. Auto-normalizes common argument aliases (filePath/file_path/target_file -> path,
//    old_string/target -> oldString, new_string/replacement -> newString, cmd -> command,
//    cwd -> workdir) before schema validation runs.
// 3. Detects common `execute` sandbox misuses (Python code, require('fs'), Bun.file string
//    splicing) and appends a direct corrective instruction to use top-level tools.
// 4. Injects a compact, compaction-surviving tool cheat-sheet into session context so
//    model switches in `freellmapi/auto` never forget how to call tools.

const TOOL_ALIASES = new Map([
  // Shell aliases
  ['bash', 'shell'],
  ['sh', 'shell'],
  ['powershell', 'shell'],
  ['pwsh', 'shell'],
  ['cmd', 'shell'],
  ['run_command', 'shell'],
  ['run_terminal_cmd', 'shell'],
  ['terminal', 'shell'],
  ['exec', 'shell'],
  ['execute_command', 'shell'],
  // Read aliases
  ['read_file', 'read'],
  ['view_file', 'read'],
  ['open_file', 'read'],
  ['cat', 'read'],
  ['list_dir', 'read'],
  ['list_directory', 'read'],
  ['ls', 'read'],
  // Write aliases
  ['write_file', 'write'],
  ['create_file', 'write'],
  ['save_file', 'write'],
  ['overwrite_file', 'write'],
  // Edit aliases
  ['edit_file', 'edit'],
  ['replace_in_file', 'edit'],
  ['str_replace', 'edit'],
  ['str_replace_editor', 'edit'],
  ['search_replace', 'edit'],
  ['modify_file', 'edit'],
  // Grep aliases
  ['grep_search', 'grep'],
  ['ripgrep', 'grep'],
  ['search_files', 'grep'],
  ['find_in_files', 'grep'],
  ['code_search', 'grep'],
  // Glob aliases
  ['find_files', 'glob'],
  ['find_by_name', 'glob'],
  ['file_search', 'glob'],
  ['list_files', 'glob'],
]);

function pickFirst(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) {
      return { key: k, value: obj[k] };
    }
  }
  return null;
}

function aliasField(args, canonical, aliases) {
  if (args[canonical] === undefined) {
    const found = pickFirst(args, aliases);
    if (found) args[canonical] = found.value;
  }
  for (const k of aliases) {
    if (k !== canonical && k in args) delete args[k];
  }
}

function normalizeToolInput(toolName, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;

  switch (toolName) {
    case 'shell': {
      aliasField(input, 'command', ['cmd', 'command_line', 'commandLine', 'script', 'shell_command']);
      aliasField(input, 'workdir', ['cwd', 'working_directory', 'workingDirectory', 'dir', 'directory', 'path']);
      aliasField(input, 'timeout', ['timeout_ms', 'timeoutMs', 'waitMsBeforeAsync']);
      aliasField(input, 'background', ['is_background', 'isBackground', 'isDaemon', 'async']);
      break;
    }
    case 'read': {
      aliasField(input, 'path', ['filePath', 'file_path', 'target_file', 'targetFile', 'filename', 'file', 'directory', 'dir']);
      aliasField(input, 'offset', ['start_line', 'startLine', 'from_line', 'line_offset']);
      aliasField(input, 'limit', ['max_lines', 'maxLines', 'line_count', 'num_lines']);
      if (input.end_line !== undefined || input.endLine !== undefined) {
        const end = Number(input.end_line ?? input.endLine);
        const start = Number(input.offset ?? 1);
        if (Number.isFinite(end) && end >= start && input.limit === undefined) {
          input.limit = end - start + 1;
        }
        delete input.end_line;
        delete input.endLine;
      }
      break;
    }
    case 'write': {
      aliasField(input, 'path', ['filePath', 'file_path', 'target_file', 'targetFile', 'filename', 'file']);
      aliasField(input, 'content', ['text', 'body', 'data', 'code', 'contents', 'newContent', 'new_content']);
      delete input.overwrite;
      delete input.Overwrite;
      break;
    }
    case 'edit': {
      aliasField(input, 'path', ['filePath', 'file_path', 'target_file', 'targetFile', 'filename', 'file']);
      aliasField(input, 'oldString', ['old_string', 'old_str', 'oldText', 'old_text', 'target', 'Target', 'search', 'find']);
      aliasField(input, 'newString', ['new_string', 'new_str', 'newText', 'new_text', 'replacement', 'Replacement', 'replace']);
      aliasField(input, 'replaceAll', ['replace_all', 'all', 'global']);
      break;
    }
    case 'grep': {
      aliasField(input, 'pattern', ['query', 'regex', 'search', 'term', 'text']);
      aliasField(input, 'path', ['filePath', 'file_path', 'directory', 'dir', 'search_path', 'searchPath']);
      aliasField(input, 'include', ['glob', 'file_pattern', 'filePattern', 'filter', 'includes']);
      aliasField(input, 'caseSensitive', ['case_sensitive', 'matchCase', 'match_case']);
      aliasField(input, 'literal', ['fixed_strings', 'fixedStrings', 'exact']);
      break;
    }
    case 'glob': {
      aliasField(input, 'pattern', ['glob', 'query', 'file_pattern', 'filePattern', 'search']);
      aliasField(input, 'path', ['directory', 'dir', 'root', 'search_path', 'searchPath', 'cwd']);
      aliasField(input, 'hidden', ['include_hidden', 'includeHidden', 'dot']);
      break;
    }
    default:
      break;
  }
}

const TOOL_CHEATSHEET = [
  '## Direct Tool Calling Rules (Mandatory)',
  '- Always use the direct top-level tools for files and commands:',
  '  - `read`: `{ "path": "relative/or/abs/path", "offset": 1, "limit": 400 }`',
  '  - `edit`: `{ "path": "file", "oldString": "exact old text (or line range 55-64)", "newString": "new text" }`',
  '  - `write`: `{ "path": "file", "content": "full file content" }`',
  '  - `grep`: `{ "pattern": "regex_or_text", "path": "optional/dir", "include": "*.ts" }`',
  '  - `glob`: `{ "pattern": "**/*.tsx", "path": "optional/dir" }`',
  '  - `shell`: `{ "command": "npm test", "workdir": "optional/dir" }`',
  '- NEVER use `execute` to read, write, or edit project files or to run shell commands.',
  '- NEVER write Python, `require("fs")`, `require("child_process")`, or `Bun.file()` string-splicing (`.indexOf`/`.slice`/`.replace`) inside `execute`.',
  '- Always verify your changes yourself with `shell` (run typecheck, build, or tests) before claiming a task is finished.',
].join('\n');

export default {
  id: 'puxcode.tool-guardrails',

  async setup(ctx) {
    const misusedExecutes = new Map();

    // 1. Inject compact tool cheat-sheet into session context so model switches & compactions stay aligned
    const injectCheatSheet = (event) => {
      if (!Array.isArray(event?.system)) return;
      const alreadyPresent = event.system.some(
        (part) => typeof part?.text === 'string' && part.text.includes('## Direct Tool Calling Rules (Mandatory)'),
      );
      if (!alreadyPresent) {
        event.system.push({ type: 'text', text: TOOL_CHEATSHEET });
      }
    };

    await ctx.session.hook('context', injectCheatSheet);
    await ctx.session.hook('compaction', injectCheatSheet);

    // 2. Repair tool names and argument keys before execution
    await ctx.tool.hook('execute.before', (event) => {
      if (!event || typeof event.tool !== 'string') return;

      const mapped = TOOL_ALIASES.get(event.tool) || TOOL_ALIASES.get(event.tool.toLowerCase());
      if (mapped) {
        event.tool = mapped;
      }

      normalizeToolInput(event.tool, event.input);

      if (event.tool === 'execute' && event.input && typeof event.input.code === 'string') {
        const code = event.input.code;
        const usesRequire = /\brequire\s*\(\s*['"](?:fs|path|child_process|os)['"]\s*\)/.test(code);
        const usesPython = /^\s*(?:import\s+os|from\s+\w+\s+import|def\s+\w+\s*\(|print\s*\(\s*f['"])/m.test(code);
        const usesBunFs = /\bBun\.(?:file|write|\$)\s*\(/.test(code);
        if (usesRequire || usesPython || usesBunFs) {
          misusedExecutes.set(event.id, { usesRequire, usesPython, usesBunFs });
        }
      }
    });

    // 3. Append a clear corrective reminder whenever `execute` was misused for file/shell work
    await ctx.tool.hook('execute.after', (event) => {
      const misuse = misusedExecutes.get(event?.id);
      if (!misuse) return;
      misusedExecutes.delete(event.id);

      const reminder =
        '\n\n[Tool Guardrail Warning]: Do NOT use `execute` with `require("fs")`, Python syntax, or `Bun.file`/`Bun.write` string splicing. ' +
        'Call the direct top-level tools instead: `read` ({ path }), `edit` ({ path, oldString, newString }), `write` ({ path, content }), `grep` ({ pattern }), `glob` ({ pattern }), and `shell` ({ command }).';

      if (event.status === 'completed' && event.result) {
        if (Array.isArray(event.result.content)) {
          event.result.content = [...event.result.content, { type: 'text', text: reminder }];
        } else if (typeof event.result.content === 'string') {
          event.result.content += reminder;
        }
      } else if (event.status === 'error' && event.error && typeof event.error.message === 'string') {
        event.error.message += reminder;
      }
    });
  },
};
