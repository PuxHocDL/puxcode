---
description: Create, read, or edit Word (.docx), PowerPoint (.pptx), Excel (.xlsx), and PDF files using PuxCode Office SDKs
---
The user wants to work with Office/PDF documents: `$ARGUMENTS`.

Use the built-in `office_document` tool directly (powered by `docx`, `mammoth`, `docxtemplater`, `pptxgenjs`, `exceljs`, and `pdf-lib`):
- **Word**: `word_read`, `word_create`, `word_fill_template`
- **PowerPoint**: `pptx_create` (themes: `clean`, `midnight`, `corporate`, `pokered`)
- **Excel**: `excel_read`, `excel_create`
- **PDF**: `pdf_info`, `pdf_merge`, `pdf_create`

If `$ARGUMENTS` is empty, briefly list these supported Office/PDF capabilities and ask what file the user wants to create or edit.
