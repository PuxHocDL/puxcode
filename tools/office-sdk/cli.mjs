#!/usr/bin/env node
// Unified CLI runner for PuxCode Office & Document SDKs:
//   Word (.docx via docx / mammoth / docxtemplater+pizzip)
//   PowerPoint (.pptx via pptxgenjs)
//   Excel (.xlsx via exceljs)
//   PDF (.pdf via pdf-lib)
//
// Reads a JSON payload from stdin (or --payload <json>) and prints a JSON result to stdout.

import fs from 'node:fs';
import path from 'node:path';

async function readPayload() {
  const idx = process.argv.indexOf('--payload');
  if (idx !== -1 && process.argv[idx + 1]) {
    return JSON.parse(process.argv[idx + 1]);
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) throw new Error('Empty JSON payload on stdin.');
  return JSON.parse(raw);
}

function ensureParent(filePath) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

// ── WORD (.docx) ─────────────────────────────────────────────────────────────
async function wordRead({ filePath, format = 'text' }) {
  const mammoth = (await import('mammoth')).default ?? (await import('mammoth'));
  const abs = path.resolve(filePath);
  const res =
    format === 'html'
      ? await mammoth.convertToHtml({ path: abs })
      : await mammoth.extractRawText({ path: abs });
  return {
    ok: true,
    filePath: abs,
    format,
    content: res.value,
    warnings: (res.messages || []).map((m) => m.message),
  };
}

async function wordCreate({ filePath, title, subtitle, sections = [] }) {
  const docx = await import('docx');
  const {
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = docx;

  const headingMap = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
  };

  const children = [];
  if (title) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.TITLE,
        children: [new TextRun({ text: String(title), bold: true })],
        spacing: { after: 160 },
      }),
    );
  }
  if (subtitle) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: String(subtitle), italics: true, color: '555555' })],
        spacing: { after: 240 },
      }),
    );
  }

  for (const sec of sections) {
    if (sec.heading) {
      children.push(
        new Paragraph({
          heading: headingMap[sec.level || 1] || HeadingLevel.HEADING_1,
          text: String(sec.heading),
          spacing: { before: 240, after: 120 },
        }),
      );
    }
    if (sec.text) {
      for (const para of String(sec.text).split(/\r?\n\r?\n/)) {
        if (!para.trim()) continue;
        children.push(
          new Paragraph({
            children: [new TextRun({ text: para.trim() })],
            spacing: { after: 120 },
          }),
        );
      }
    }
    if (Array.isArray(sec.bullets)) {
      for (const item of sec.bullets) {
        children.push(
          new Paragraph({
            text: String(item),
            bullet: { level: 0 },
            spacing: { after: 60 },
          }),
        );
      }
    }
    if (Array.isArray(sec.table) && sec.table.length > 0) {
      const rows = sec.table.map(
        (row, rIdx) =>
          new TableRow({
            tableHeader: rIdx === 0,
            children: row.map(
              (cell) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({
                          text: String(cell ?? ''),
                          bold: rIdx === 0,
                        }),
                      ],
                    }),
                  ],
                  shading: rIdx === 0 ? { fill: 'EAE6DF' } : undefined,
                }),
            ),
          }),
      );
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows,
        }),
      );
      children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
    }
  }

  const doc = new Document({ sections: [{ children }] });
  const abs = path.resolve(filePath);
  ensureParent(abs);
  const buffer = await Packer.toBuffer(doc);
  fs.writeFileSync(abs, buffer);
  return { ok: true, filePath: abs, bytes: buffer.length, sections: sections.length };
}

async function wordFillTemplate({ templatePath, filePath, data = {} }) {
  const PizZip = (await import('pizzip')).default;
  const Docxtemplater = (await import('docxtemplater')).default;
  const srcAbs = path.resolve(templatePath);
  const outAbs = path.resolve(filePath);
  const zip = new PizZip(fs.readFileSync(srcAbs, 'binary'));
  const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
  doc.render(data);
  const buf = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
  ensureParent(outAbs);
  fs.writeFileSync(outAbs, buf);
  return { ok: true, templatePath: srcAbs, filePath: outAbs, bytes: buf.length };
}

// ── POWERPOINT (.pptx) ───────────────────────────────────────────────────────
const PPT_THEMES = {
  clean: { bg: 'FFFFFF', title: '1F1D1A', body: '3A3733', accent: 'E3350D', muted: '777168', card: 'F5F2EC' },
  midnight: { bg: '13161F', title: 'F7F8FA', body: 'CFD6E6', accent: '38BDF8', muted: '8B95A9', card: '1D2230' },
  corporate: { bg: 'F8FAFC', title: '0F172A', body: '334155', accent: '2563EB', muted: '64748B', card: 'E2E8F0' },
  pokered: { bg: 'FBF9F5', title: '1F1D1A', body: '3D3934', accent: 'E3350D', muted: '8A847B', card: 'F1ECE3' },
};

async function pptxCreate({ filePath, title, author = 'PuxCode', theme = 'clean', slides = [] }) {
  const PptxGenJS = (await import('pptxgenjs')).default;
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9';
  pres.author = author;
  if (title) pres.title = String(title);

  const pal = PPT_THEMES[theme] || PPT_THEMES.clean;

  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    const slide = pres.addSlide();
    slide.background = { color: pal.bg };

    // Top accent bar
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: '100%', h: 0.08, fill: { color: pal.accent } });

    if (s.layout === 'title' || (i === 0 && !s.bullets && !s.table && !s.columns)) {
      slide.addText(String(s.title || title || 'Presentation'), {
        x: 0.8,
        y: 1.8,
        w: 8.4,
        h: 1.4,
        fontSize: 38,
        bold: true,
        color: pal.title,
        align: 'left',
      });
      if (s.subtitle) {
        slide.addText(String(s.subtitle), {
          x: 0.8,
          y: 3.3,
          w: 8.4,
          h: 0.9,
          fontSize: 18,
          color: pal.muted,
          align: 'left',
        });
      }
    } else {
      if (s.title) {
        slide.addText(String(s.title), {
          x: 0.6,
          y: 0.35,
          w: 8.8,
          h: 0.7,
          fontSize: 26,
          bold: true,
          color: pal.title,
        });
      }
      if (s.subtitle) {
        slide.addText(String(s.subtitle), {
          x: 0.6,
          y: 1.0,
          w: 8.8,
          h: 0.4,
          fontSize: 14,
          color: pal.muted,
        });
      }

      const contentY = s.subtitle ? 1.5 : 1.2;

      if (Array.isArray(s.columns) && s.columns.length === 2) {
        s.columns.forEach((col, cIdx) => {
          const x = cIdx === 0 ? 0.6 : 5.15;
          slide.addShape(pres.ShapeType.roundRect, {
            x,
            y: contentY,
            w: 4.25,
            h: 3.6,
            fill: { color: pal.card },
            rectRadius: 0.08,
          });
          if (col.heading) {
            slide.addText(String(col.heading), {
              x: x + 0.2,
              y: contentY + 0.18,
              w: 3.85,
              h: 0.45,
              fontSize: 16,
              bold: true,
              color: pal.accent,
            });
          }
          const lines = Array.isArray(col.bullets)
            ? col.bullets.map((b) => ({ text: String(b), options: { bullet: true, breakLine: true } }))
            : [{ text: String(col.text || '') }];
          slide.addText(lines, {
            x: x + 0.2,
            y: contentY + 0.7,
            w: 3.85,
            h: 2.7,
            fontSize: 13,
            color: pal.body,
            valign: 'top',
          });
        });
      } else if (Array.isArray(s.table) && s.table.length > 0) {
        const rows = s.table.map((row, rIdx) =>
          row.map((cell) => ({
            text: String(cell ?? ''),
            options: rIdx === 0 ? { bold: true, fill: { color: pal.accent }, color: 'FFFFFF' } : { color: pal.body },
          })),
        );
        slide.addTable(rows, {
          x: 0.6,
          y: contentY,
          w: 8.8,
          fontSize: 13,
          border: { pt: 0.5, color: pal.muted },
          fill: { color: pal.card },
        });
      } else if (Array.isArray(s.bullets) && s.bullets.length > 0) {
        slide.addText(
          s.bullets.map((b) => ({ text: String(b), options: { bullet: true, breakLine: true, paraSpaceAfter: 8 } })),
          {
            x: 0.6,
            y: contentY,
            w: 8.8,
            h: 3.9,
            fontSize: 16,
            color: pal.body,
            valign: 'top',
          },
        );
      } else if (s.text) {
        slide.addText(String(s.text), {
          x: 0.6,
          y: contentY,
          w: 8.8,
          h: 3.9,
          fontSize: 15,
          color: pal.body,
          valign: 'top',
        });
      }
    }

    // Slide number footer
    slide.addText(`${i + 1} / ${slides.length}`, {
      x: 8.5,
      y: 5.2,
      w: 1.0,
      h: 0.3,
      fontSize: 10,
      color: pal.muted,
      align: 'right',
    });

    if (s.notes) slide.addNotes(String(s.notes));
  }

  const abs = path.resolve(filePath);
  ensureParent(abs);
  await pres.writeFile({ fileName: abs });
  return { ok: true, filePath: abs, slides: slides.length, theme };
}

// ── EXCEL (.xlsx) ────────────────────────────────────────────────────────────
async function excelRead({ filePath, maxRows = 100 }) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const abs = path.resolve(filePath);
  await wb.xlsx.readFile(abs);
  const sheets = [];
  wb.eachSheet((ws) => {
    const rows = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber <= maxRows) {
        rows.push(row.values.slice(1).map((v) => (v && typeof v === 'object' && 'result' in v ? v.result : v ?? '')));
      }
    });
    sheets.push({ name: ws.name, totalRows: ws.rowCount, rows });
  });
  return { ok: true, filePath: abs, sheets };
}

async function excelCreate({ filePath, sheets = [] }) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(String(s.name || 'Sheet1'));
    const rows = Array.isArray(s.rows) ? s.rows : [];
    rows.forEach((r, idx) => {
      const added = ws.addRow(r);
      if (idx === 0) {
        added.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        added.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
      }
    });
    ws.columns.forEach((col) => {
      let maxLen = 12;
      col.eachCell({ includeEmpty: false }, (cell) => {
        maxLen = Math.max(maxLen, Math.min(48, String(cell.value ?? '').length + 3));
      });
      col.width = maxLen;
    });
  }
  const abs = path.resolve(filePath);
  ensureParent(abs);
  await wb.xlsx.writeFile(abs);
  return { ok: true, filePath: abs, sheets: sheets.length };
}

// ── PDF (.pdf) ───────────────────────────────────────────────────────────────
async function pdfInfo({ filePath }) {
  const { PDFDocument } = await import('pdf-lib');
  const abs = path.resolve(filePath);
  const pdf = await PDFDocument.load(fs.readFileSync(abs));
  return {
    ok: true,
    filePath: abs,
    pageCount: pdf.getPageCount(),
    title: pdf.getTitle() || null,
    author: pdf.getAuthor() || null,
  };
}

async function pdfMerge({ inputPaths = [], filePath }) {
  const { PDFDocument } = await import('pdf-lib');
  const merged = await PDFDocument.create();
  for (const p of inputPaths) {
    const src = await PDFDocument.load(fs.readFileSync(path.resolve(p)));
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((page) => merged.addPage(page));
  }
  const abs = path.resolve(filePath);
  ensureParent(abs);
  const bytes = await merged.save();
  fs.writeFileSync(abs, bytes);
  return { ok: true, filePath: abs, mergedFiles: inputPaths.length, pageCount: merged.getPageCount() };
}

async function pdfCreate({ filePath, title, lines = [] }) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  let y = 790;
  if (title) {
    page.drawText(String(title), { x: 50, y, size: 20, font: bold, color: rgb(0.12, 0.11, 0.1) });
    y -= 34;
  }
  for (const line of lines) {
    if (y < 60) {
      page = pdf.addPage([595, 842]);
      y = 790;
    }
    page.drawText(String(line), { x: 50, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });
    y -= 18;
  }
  const abs = path.resolve(filePath);
  ensureParent(abs);
  const bytes = await pdf.save();
  fs.writeFileSync(abs, bytes);
  return { ok: true, filePath: abs, pageCount: pdf.getPageCount() };
}

const HANDLERS = {
  word_read: wordRead,
  word_create: wordCreate,
  word_fill_template: wordFillTemplate,
  pptx_create: pptxCreate,
  excel_read: excelRead,
  excel_create: excelCreate,
  pdf_info: pdfInfo,
  pdf_merge: pdfMerge,
  pdf_create: pdfCreate,
};

try {
  const payload = await readPayload();
  const fn = HANDLERS[payload.action];
  if (!fn) {
    throw new Error(`Unknown action "${payload.action}". Valid actions: ${Object.keys(HANDLERS).join(', ')}`);
  }
  const result = await fn(payload);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2) + '\n');
  process.exitCode = 1;
}
