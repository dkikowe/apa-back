import { beforeEach, expect, it, vi } from "vitest";
import { textImage, textPdf } from "./ocr-fixtures.js";
import { recognize } from "../server/services/ocr.js";
import { extractFields } from "../server/services/document-fields.js";
import { missingDocumentFields } from "../shared/document-recognition.js";

const reads = vi.hoisted(() => ({ page: vi.fn(), crop: vi.fn() }));
vi.mock("tesseract.js", async (original) => ({
  ...(await original<typeof import("tesseract.js")>()),
  createWorker: async (languages: string | string[]) => ({
    recognize: languages === "eng" ? reads.crop : reads.page,
    setParameters: async () => {},
    terminate: async () => {},
  }),
}));

const number = "QA2786241";
const lines = [
  "SYNTHETIC RECEIPT",
  "TOTAL: 1234.00 KZT",
  "DATE: 18.11.2026",
  "RECIPIENT: DEMO ORGANIZATION",
  "PAYER: DEMO PERSON",
  "PAYMENT METHOD: TEST CARD",
  "RECEIPT NUMBER: " + number,
];
const result = (text: string) => ({ data: { text, blocks: [] } });

beforeEach(() => {
  reads.page.mockReset().mockResolvedValue(result("RECEIPT NUMBER: Q42786241"));
  reads.crop.mockReset().mockResolvedValue(result(number));
});

it("resolves a newly disputed single printed number while payment time is absent", async () => {
  const conflicts: string[] = [];
  const fields = await recognize(textPdf(lines), "application/pdf", "receipt", {
    conflicts,
  });
  expect(fields.receiptNumber).toBe(number);
  expect(missingDocumentFields("receipt", fields)).toEqual(["уақыт"]);
  expect(conflicts).toEqual([]);
  expect(reads.crop).toHaveBeenCalledTimes(2);
});

it.each([
  [number, "QA2786242"],
  ["QA2786242", "QA2786242"],
])(
  "withholds the number when the visible token readings are %s and %s",
  async (first, second) => {
    reads.crop
      .mockResolvedValueOnce(result(first))
      .mockResolvedValue(result(second));
    const conflicts = ["receiptNumber"];
    const fields = await recognize(
      textPdf(lines),
      "application/pdf",
      "receipt",
      { conflicts, recoveryStage: 3 },
    );
    expect(fields.receiptNumber).toBeUndefined();
    expect(fields.paymentTime).toBeUndefined();
    expect(conflicts).toEqual(["receiptNumber"]);
  },
);

it("does not use a single crop to resolve two printed numbers", async () => {
  const conflicts = ["receiptNumber"];
  for (const bytes of [
    textPdf([...lines, "RECEIPT NUMBER: QA2786242"]),
    textPdf(lines, lines),
  ]) {
    const fields = await recognize(bytes, "application/pdf", "receipt", {
      conflicts,
      recoveryStage: 3,
    });
    expect(fields.receiptNumber).toBeUndefined();
    expect(conflicts).toEqual(["receiptNumber"]);
  }
  expect(reads.crop).not.toHaveBeenCalled();
});

it("keeps a separate merchant BIN out of a receipt OCR line", () => {
  expect(
    extractFields("№ чека\nQR00000001425\n000000000001", "receipt")
      .receiptNumber,
  ).toBe("QR00000001425");
  expect(
    extractFields("№ чека\nQR00000\n001425", "receipt").receiptNumber,
  ).toBe("QR00000001425");
});

it.each(["Оплачено с Казр! Gold", "Оплачено\nс\nКазр!\nGоId"])(
  "normalizes mixed-script OCR of the Kaspi Gold card source",
  (text) => expect(extractFields(text, "receipt").method).toBe("с Kaspi Gold"),
);

it("preserves a different card product", () => {
  expect(extractFields("Оплачено с Kaspi Red", "receipt").method).toBe(
    "с Kaspi Red",
  );
});

it.each([true, false])(
  "resolves a disputed photo QR only when both cropped reads agree (%s)",
  async (agree) => {
    const qr = "QR00000001425";
    const label = "№ чека";
    const bbox = { x0: 550, x1: 810, y0: 30, y1: 58 };
    reads.page.mockResolvedValue({
      data: {
        text: [...lines.slice(0, -1), label, qr, "000000000001"].join("\n"),
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  { text: label, bbox: { ...bbox, x0: 60, x1: 200 } },
                  { text: qr, bbox, words: [{ text: qr, bbox }] },
                ],
              },
            ],
          },
        ],
      },
    });
    reads.crop
      .mockResolvedValueOnce(result(qr))
      .mockResolvedValue(result(agree ? qr : "QR00000001426"));
    const conflicts = ["receiptNumber"];
    const fields = await recognize(
      textImage([label + " " + qr]),
      "image/png",
      "receipt",
      {
        recoveryStage: 1,
        conflicts,
      },
    );
    expect(fields.receiptNumber).toBe(agree ? qr : undefined);
    expect(conflicts).toEqual(agree ? [] : ["receiptNumber"]);
    expect(reads.crop).toHaveBeenCalledTimes(2);
  },
);
