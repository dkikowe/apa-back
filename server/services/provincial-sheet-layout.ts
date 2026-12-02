import { createCanvas } from "@napi-rs/canvas";
import type ExcelJS from "exceljs";

const excelWidthInPixels = 7; // Width of a digit in the workbook's Normal style.
export const tableFontSize = 12;
const currency = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function printTable(sheet: ExcelJS.Worksheet, headerRow?: number) {
  const width = sheet.columns.reduce(
    (n, column) => n + (column.width ?? 10),
    0,
  );
  const lastColumn = sheet.getColumn(sheet.columnCount).letter;
  Object.assign(sheet.pageSetup, {
    orientation: width <= 98 ? "portrait" : "landscape",
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printArea: `A1:${lastColumn}${sheet.rowCount}`,
    showGridLines: headerRow !== undefined,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.3,
      bottom: 0.35,
      header: 0.12,
      footer: 0.15,
    },
  });
  if (headerRow !== undefined)
    sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;
  sheet.headerFooter.oddFooter = "&R&P / &N";
}

export function prepareCompactLayout(
  sheet: ExcelJS.Worksheet,
  options: {
    mergedSummaryRow?: number;
    largestNumber?: number;
    moneyWidths?: Record<string, number>;
    bodyLineLimits?: Record<string, 1 | 2>;
  } = {},
) {
  const context = createCanvas(1, 1).getContext("2d");
  function selectFont(size: number, bold = false) {
    context.font = `${bold ? "bold " : ""}${(size * 96) / 72}px Calibri, Arial, "Liberation Sans", sans-serif`;
  }
  const widthOf = (text: string) => context.measureText(text).width;
  function ensureWidth(column: ExcelJS.Column, text: string) {
    const needed = Math.ceil((widthOf(text) + 8) / excelWidthInPixels);
    column.width = Math.max(column.width ?? 0, needed);
  }
  function lineCount(width: number, text: string, filter = false) {
    const available = Math.max(
      12,
      width * excelWidthInPixels - (filter ? 21 : 8),
    );
    const space = widthOf(" ");
    let lines = 0;
    for (const paragraph of text.split("\n")) {
      lines++;
      let used = 0;
      for (const word of paragraph.split(/[ \t]+/).filter(Boolean)) {
        const width = widthOf(word);
        if (used && used + space + width > available) {
          lines++;
          used = 0;
        }
        const extra = Math.max(0, Math.ceil(width / available) - 1);
        lines += extra;
        used = (used ? used + space : 0) + width - extra * available;
      }
    }
    return lines;
  }

  function fitLines(column: ExcelJS.Column, text: string, limit: 1 | 2) {
    const paragraphs = text.split("\n");
    if (paragraphs.length >= limit) {
      for (const line of paragraphs) ensureWidth(column, line);
      return;
    }
    const currentWidth = column.width ?? 10;
    if (lineCount(currentWidth, text) <= limit) return;
    let low = Math.ceil(currentWidth);
    let high = Math.max(
      low,
      Math.ceil((widthOf(text) + 8) / excelWidthInPixels),
    );
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (lineCount(middle, text) <= limit) high = middle;
      else low = middle + 1;
    }
    column.width = low + 0.5;
  }

  const headerRow = Number(sheet.pageSetup.printTitlesRow?.split(":").at(-1));
  selectFont(tableFontSize);
  if (options.largestNumber !== undefined)
    ensureWidth(
      sheet.getColumn("registrationNumber"),
      String(options.largestNumber),
    );
  for (const [key, value] of Object.entries(options.moneyWidths ?? {}))
    ensureWidth(sheet.getColumn(key), currency.format(value));
  for (let n = headerRow + 1; n <= sheet.rowCount; n++) {
    sheet.getRow(n).eachCell((cell, index) => {
      const column = sheet.getColumn(index);
      if (typeof cell.value === "number" && cell.numFmt === "#,##0.00")
        ensureWidth(column, currency.format(cell.value));
      const key = column.key;
      const limit = key ? options.bodyLineLimits?.[key] : undefined;
      if (limit && typeof cell.value === "string") {
        fitLines(column, cell.value, limit);
        if (limit === 1)
          cell.alignment = { ...cell.alignment, wrapText: false };
      }
    });
  }

  // Totals share the table columns. Give formatted numbers enough space.
  selectFont(11, true);
  for (let n = 3; n < headerRow; n++) {
    sheet.getRow(n).eachCell((cell, index) => {
      if (typeof cell.value === "number")
        ensureWidth(sheet.getColumn(index), currency.format(cell.value));
    });
  }
  // Ensure money values in a narrow column remain numbers visible in print.
  for (let n = 3; n <= headerRow; n++) {
    const row = sheet.getRow(n);
    if (n === options.mergedSummaryRow) {
      row.height = 17;
      continue;
    }
    let lines = 1;
    row.eachCell((cell, index) => {
      if (typeof cell.value === "string")
        lines = Math.max(
          lines,
          lineCount(
            sheet.getColumn(index).width ?? 10,
            cell.value,
            n === headerRow,
          ),
        );
    });
    row.height = Math.min(409, lines * 14 + (n === headerRow ? 5 : 3));
  }

  const tableWidth = sheet.columns.reduce(
    (sum, column) => sum + (column.width ?? 10),
    0,
  );
  selectFont(16, true);
  sheet.getCell("A1").alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(1).height = Math.max(
    22,
    lineCount(tableWidth, sheet.getCell("A1").text) * 19 + 3,
  );
  selectFont(11);
  sheet.getRow(2).height = Math.max(
    17,
    lineCount(tableWidth, sheet.getCell("A2").text) * 14 + 3,
  );

  selectFont(tableFontSize);
  return (key: string | number, text: string) =>
    lineCount(sheet.getColumn(key).width ?? 10, text);
}

export function compactRowLines(
  row: ExcelJS.Row,
  countLines: ReturnType<typeof prepareCompactLayout>,
) {
  let lines = 1;
  row.eachCell((cell, column) => {
    if (typeof cell.value === "string")
      lines = Math.max(lines, countLines(column, cell.value));
  });
  return lines;
}

export const compactRowHeight = (lines: number) =>
  Math.min(409, lines * 14 + 2);
