import { readFile } from "node:fs/promises";
import { describe, it, expect } from "vitest";
import sharp from "sharp";
import {
  InvalidDocumentError,
  identityInsteadOfReceipt,
  receiptInsteadOfIdentity,
} from "../server/services/ocr-policy.js";
import { recognize } from "../server/services/ocr.js";
import { identityPhotosPdf } from "../server/services/document-images.js";
import {
  textImage,
  textPdf,
  imagePdf,
  hybridIdentityPdf,
  mixedIdentityIinPdf,
} from "./ocr-fixtures.js";
const receipt = [
  "SYNTHETIC RECEIPT",
  "TOTAL: 6,487.00 KZT",
  "DATE: 18.11.2026 16:49",
  "RECIPIENT: TEST ORGANIZATION",
  "RECEIPT NUMBER: TEST-2026-100",
  "PAYER: DEMO PERSON",
  "PAYMENT METHOD: TEST CARD",
];
const identity = [
  "SYNTHETIC IDENTITY DOCUMENT",
  "SURNAME: ULGIKYZY",
  "GIVEN NAMES: AIGUL",
  "DATE OF BIRTH: 15.04.1975",
  "IIN: 000123456789",
];
describe("PDF text extraction", () => {
  it("reads a receipt without image OCR", async () =>
    expect(
      await recognize(textPdf(receipt), "application/pdf", "receipt"),
    ).toMatchObject({
      amount: 648700,
      paymentDate: "2026-11-18",
      recipientName: "TEST ORGANIZATION",
      paymentTime: "16:49",
      payerName: "DEMO PERSON",
      method: "TEST CARD",
      receiptNumber: "TEST-2026-100",
      verifiedKind: "receipt",
    }));
  it("keeps the spelling of Latin names from a text PDF", async () =>
    expect(
      await recognize(textPdf(identity), "application/pdf", "identity"),
    ).toMatchObject({
      lastNameLatin: "ULGIKYZY",
      firstNameLatin: "AIGUL",
      birthDate: "1975-04-15",
      verifiedKind: "identity",
    }));
  it("rejects an identity PDF uploaded as a receipt, including a native layer without headings", async () => {
    const bareIdentity = [
      "750415000000",
      "123456789",
      "TEST<<PERSON<<<<<<<<<<<<",
    ];
    for (const page of [identity, bareIdentity]) {
      await expect(
        recognize(textPdf(page), "application/pdf", "receipt"),
      ).rejects.toThrow(identityInsteadOfReceipt);
    }
  });
  it("keeps a real receipt with personal details, on the same or a separate PDF page", async () => {
    const bankPage = [
      ...receipt.filter((line) => !line.startsWith("DATE:")),
      "DATE: 18.11.2026 12:10",
      "PAYER: TEST PERSON",
      "PAYMENT METHOD: TEST CARD",
    ];
    for (const doc of [
      textPdf([...identity, ...bankPage]),
      textPdf(identity, bankPage),
      textPdf(bankPage, identity),
    ]) {
      expect(await recognize(doc, "application/pdf", "receipt")).toMatchObject({
        amount: 648700,
        receiptNumber: "TEST-2026-100",
        recipientName: "TEST ORGANIZATION",
      });
    }
  });
  it("rejects a malformed PDF safely", async () => {
    await expect(
      recognize(Buffer.from("%PDF-1.7\nbroken"), "application/pdf", "receipt"),
    ).rejects.toThrow();
  });
});
describe.runIf(process.env.RUN_OCR_TESTS === "1")(
  "Real local Tesseract, synthetic documents only",
  () => {
    it("combines both sides of an identity from JPEG and WebP phone photos", async () => {
      const front = await sharp(textImage(identity))
        .rotate(90)
        .withMetadata({ orientation: 8 })
        .jpeg()
        .toBuffer();
      const reverse = await sharp(
        textImage([
          "DOCUMENT NO. 123456789",
          "ISSUED BY: TEST AUTHORITY",
          "DATE OF ISSUE: 15.04.2020",
          "DATE OF EXPIRY: 14.04.2030",
        ]),
      )
        .webp()
        .toBuffer();
      const fields = await recognize(
        await identityPhotosPdf([front, reverse]),
        "application/pdf",
        "identity",
      );
      expect(fields).toMatchObject({
        verifiedKind: "identity",
        iin: "000123456789",
        lastNameLatin: "ULGIKYZY",
        firstNameLatin: "AIGUL",
        documentNumber: "123456789",
        issuedBy: "TEST AUTHORITY",
        issueDate: "2020-04-15",
        expiryDate: "2030-04-14",
      });
    });
    it("reads a small upside-down WebP receipt with a surrounding margin", async () => {
      const photo = await sharp(textImage(receipt))
        .resize({ width: 1050 })
        .rotate(180)
        .extend({
          top: 100,
          bottom: 100,
          left: 100,
          right: 100,
          background: "white",
        })
        .webp({ quality: 85 })
        .toBuffer();
      expect(await recognize(photo, "image/webp", "receipt")).toMatchObject({
        verifiedKind: "receipt",
        amount: 648700,
        receiptNumber: "TEST-2026-100",
        paymentDate: "2026-11-18",
        paymentTime: "16:49",
        recipientName: "TEST ORGANIZATION",
        payerName: "DEMO PERSON",
        method: "TEST CARD",
      });
    });
    it("does not merge conflicting IINs from a text layer", async () => {
      const fields = await recognize(
        textPdf([...identity, "IIN: 999123456789"]),
        "application/pdf",
        "identity",
      );
      expect(fields.iin).toBeUndefined();
    });
    it("reads a raster IIN even when native names and date are complete", async () => {
      expect(
        await recognize(
          await mixedIdentityIinPdf(),
          "application/pdf",
          "identity",
        ),
      ).toMatchObject({
        iin: "000123456789",
        lastNameLatin: "ULGIKYZY",
        firstNameLatin: "AIGUL",
        birthDate: "1975-04-15",
      });
    });
    it("reads an unlabelled IIN with faded title context in a photo", async () => {
      const photo = textImage([
        "Дата рождения",
        "15.04.1975",
        "000123456789",
        "000001KAZ7504150F3001010123456<0",
      ]);
      expect((await recognize(photo, "image/png", "identity")).iin).toBe(
        "000123456789",
      );
    });
    it("explains when a receipt is uploaded as an identity document", async () => {
      await expect(
        recognize(
          textImage([
            "Оплата совершена",
            "6 487 KZT",
            "№ чека QR123456789",
            "ИИН/БИН продавца 000123456789",
          ]),
          "image/png",
          "identity",
        ),
      ).rejects.toThrow(receiptInsteadOfIdentity);
    });
    it("rejects a raster identity in receipt uploads instead of using the birth date as payment date", async () => {
      await expect(
        recognize(textImage(identity), "image/png", "receipt"),
      ).rejects.toThrow(identityInsteadOfReceipt);
    });
    it("reads PNG receipt with grouped money", async () =>
      expect(
        await recognize(textImage(receipt), "image/png", "receipt"),
      ).toMatchObject({ amount: 648700, paymentDate: "2026-11-18" }));
    it("reads JPEG identity document", async () => {
      const jpg = await sharp(textImage(identity))
        .jpeg({ quality: 92 })
        .toBuffer();
      expect(await recognize(jpg, "image/jpeg", "identity")).toMatchObject({
        lastNameLatin: "ULGIKYZY",
        firstNameLatin: "AIGUL",
        birthDate: "1975-04-15",
      });
    });
    it("reads Russian receipt fields", async () => {
      expect(
        await recognize(
          textImage([
            "СИНТЕТИЧЕСКИЙ ЧЕК",
            "СУММА ПЕРЕВОДА: 1 090,00 KZT",
            "ДАТА: 18.11.2026",
            "ПОЛУЧАТЕЛЬ: ТЕСТ ОРГАНИЗАЦИЯ",
            "НОМЕР ЧЕКА: 2026100",
          ]),
          "image/png",
          "receipt",
        ),
      ).toMatchObject({
        amount: 109000,
        paymentDate: "2026-11-18",
        receiptNumber: "2026100",
      });
    });
    it("reads a Kazakh receipt screenshot including number and payment source", async () => {
      const result = await recognize(
        textImage([
          "Төлем жасалды",
          "6 487 KZT",
          'ОО Ремесленников "URSHYK"',
          "Түбіртек № QR123456789",
          "Сатып алушының аты-жөні Сынақ А.",
          "Күні мен уақыты 06.08.2026 16:49",
          "Төленді Kaspi Gold",
        ]),
        "image/png",
        "receipt",
      );
      expect(result).toMatchObject({
        amount: 648700,
        receiptNumber: "QR123456789",
        paymentDate: "2026-08-06",
        paymentTime: "16:49",
        method: "Kaspi Gold",
        receiptType: "urshyk",
      });
    });
    it("reads Kazakh identity fields", async () => {
      expect(
        await recognize(
          textImage([
            "СЫНАҚ ҚҰЖАТЫ",
            "ТЕГІ: ҮЛГІҚЫЗЫ",
            "АТЫ: АЙГҮЛ",
            "ТУҒАН КҮНІ: 15.04.1975",
          ]),
          "image/png",
          "identity",
        ),
      ).toMatchObject({
        lastName: "ҮЛГІҚЫЗЫ",
        firstName: "АЙГҮЛ",
        birthDate: "1975-04-15",
      });
    });
    it("reads scanned PDF", async () =>
      expect(
        await recognize(
          await imagePdf(textImage(receipt)),
          "application/pdf",
          "receipt",
        ),
      ).toMatchObject({ amount: 648700, paymentDate: "2026-11-18" }));
    it("still OCRs a scanned PDF whose only text layer is an unrelated footer", async () =>
      expect(
        await recognize(
          await imagePdf(textImage(receipt), true),
          "application/pdf",
          "receipt",
        ),
      ).toMatchObject({ amount: 648700, paymentDate: "2026-11-18" }));
    it("combines raster field labels with native PDF values even when MRZ is already readable", async () => {
      expect(
        await recognize(
          await hybridIdentityPdf(),
          "application/pdf",
          "identity",
        ),
      ).toMatchObject({
        lastNameLatin: "ULGIKYZY",
        firstNameLatin: "AIGUL",
        birthDate: "1975-04-15",
      });
    });
    it("leaves an empty patronymic empty in a scanned identity PDF", async () => {
      const fields = await recognize(
        await imagePdf(
          textImage([
            "ЖЕКЕ КУӘЛІК / УДОСТОВЕРЕНИЕ ЛИЧНОСТИ",
            "ТЕГІ / ФАМИЛИЯ",
            "ҮЛГІҚЫЗЫ",
            "АТЫ / ИМЯ",
            "АЙГҮЛ",
            "ӘКЕСІНІҢ АТЫ / ОТЧЕСТВО",
            "",
            "УРАН КҮНІ / ДАТА РОЖДЕНИЯ",
            "15.04.1975",
            "ЖСН / ИИН: 000123456789",
          ]),
        ),
        "application/pdf",
        "identity",
      );
      expect(fields.middleName).toBe("");
      expect(fields.iin).toBe("000123456789");
    });
    it("recognizes a completely blank original as unreadable", async () => {
      await expect(
        recognize(textImage([""]), "image/png", "identity"),
      ).rejects.toBeInstanceOf(InvalidDocumentError);
    });
    it("allows error handling for an unreadable image", async () => {
      await expect(
        recognize(Buffer.from("bad-image"), "image/png", "identity"),
      ).rejects.toThrow();
    });
  },
);

it.runIf(process.env.RUN_OCR_TESTS === "1").each(["liberation", "dejavu"])(
  "recovers printed Latin names from a compressed %s JPEG",
  async (font) => {
    // Fictitious samples rendered once using two Linux typefaces. Keep the
    // JPEG bytes identical on CI and developer machines.
    const jpg = await readFile(
      new URL("./fixtures/identity-mrz-" + font + ".jpg", import.meta.url),
    );
    const fields = await recognize(jpg, "image/jpeg", "identity", {
      recoveryStage: 2,
      previousFields: {
        lastName: "СЫНАҚ",
        firstName: "АЙНА",
        iin: "750415400007",
        documentNumber: "000005432",
        issuedBy: "СЫНАҚ ОРГАНЫ",
        birthDate: "1975-04-15",
        issueDate: "2020-01-01",
        expiryDate: "2030-01-01",
      },
    });
    expect(fields).toMatchObject({
      lastNameLatin: "TEST",
      firstNameLatin: "AINA",
    });
  },
  45000,
);
