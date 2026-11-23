// office-tools — OpenCode V2 plugin providing native Word (.docx), PowerPoint (.pptx),
// Excel (.xlsx), and PDF (.pdf) tools powered by docx, mammoth, docxtemplater, pptxgenjs, exceljs, and pdf-lib.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OFFICE_SDK_DIR = '__OFFICE_SDK_DIR__';
const CLI_PATH = path.join(OFFICE_SDK_DIR, 'cli.mjs');

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: [
        'word_read',
        'word_create',
        'word_fill_template',
        'pptx_create',
        'excel_read',
        'excel_create',
        'pdf_info',
        'pdf_merge',
        'pdf_create',
      ],
      description: 'Document operation to perform.',
    },
    filePath: {
      type: 'string',
      description: 'Target file path (.docx, .pptx, .xlsx, or .pdf).',
    },
    templatePath: {
      type: 'string',
      description: 'Source .docx template path for word_fill_template.',
    },
    format: {
      type: 'string',
      enum: ['text', 'html'],
      description: 'Output format for word_read (default: text).',
    },
    title: { type: 'string', description: 'Document or presentation title.' },
    subtitle: { type: 'string', description: 'Optional subtitle.' },
    theme: {
      type: 'string',
      enum: ['clean', 'midnight', 'corporate', 'pokered'],
      description: 'Color theme for pptx_create (default: clean).',
    },
    // Gemini rejects an array schema without `items`, so each array declares its element type.
    sections: {
      type: 'array',
      items: { type: 'object' },
      description: 'Word sections: [{ heading, level, text, bullets, table }]',
    },
    slides: {
      type: 'array',
      items: { type: 'object' },
      description: 'PowerPoint slides: [{ layout, title, subtitle, text, bullets, columns, table, notes }]',
    },
    sheets: {
      type: 'array',
      items: { type: 'object' },
      description: 'Excel sheets: [{ name, rows: [[...], [...]] }]',
    },
    data: {
      type: 'object',
      description: 'Placeholder key/value map for word_fill_template.',
    },
    inputPaths: {
      type: 'array',
      items: { type: 'string' },
      description: 'Input PDF paths for pdf_merge.',
    },
    lines: {
      type: 'array',
      items: { type: 'string' },
      description: 'Text lines for pdf_create.',
    },
  },
  required: ['action'],
};

export default {
  id: 'puxcode-office-tools',

  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'office_document',
        options: { codemode: false },
        description:
          'Create, read, or edit Word (.docx), PowerPoint (.pptx), Excel (.xlsx), and PDF (.pdf) files directly using bundled SDKs (docx, mammoth, docxtemplater, pptxgenjs, exceljs, pdf-lib).',
        input: INPUT_SCHEMA,
        async execute(input) {
          if (!fs.existsSync(CLI_PATH)) {
            return {
              content: `Office SDK not installed at ${CLI_PATH}. Run .\\puxcode to install dependencies.`,
              isError: true,
            };
          }
          const run = spawnSync('node', [CLI_PATH], {
            cwd: OFFICE_SDK_DIR,
            input: JSON.stringify(input || {}),
            encoding: 'utf8',
            timeout: 60_000,
            windowsHide: true,
          });
          if (run.error) {
            return { content: `Office SDK error: ${run.error.message}`, isError: true };
          }
          const out = (run.stdout || '').trim() || (run.stderr || '').trim();
          return {
            content: out || 'Completed with no output.',
            isError: run.status !== 0,
          };
        },
      });
    });
  },
};
