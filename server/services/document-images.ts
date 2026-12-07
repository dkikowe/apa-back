import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { InvalidDocumentError } from "./ocr-policy.js";

// Allow full-resolution phone photos while bounding source decode memory.
const imageOptions = { limitInputPixels: 52_000_000 };
export const photoTypes = ["image/jpeg", "image/png", "image/webp"];
export const heifTypes = ["image/heic", "image/heif"];

export function documentImage(bytes: Buffer) {
  return sharp(bytes, imageOptions);
}

export async function checkPhoto(bytes: Buffer) {
  const { width, height, pages } = await documentImage(bytes).metadata();
  if (
    !width ||
    !height ||
    width * height > imageOptions.limitInputPixels ||
    (pages ?? 1) > 1
  )
    throw new InvalidDocumentError();
}

export async function preparePhotoForReading(bytes: Buffer, stage: number) {
  try {
    await checkPhoto(bytes);
    const size =
      stage === 1
        ? { width: 4200, height: 4200 }
        : { width: stage ? 2400 : 3200, height: 3200 };
    const { data, info } = await documentImage(bytes)
      .autoOrient()
      .flatten({ background: "white" })
      .resize({ ...size, fit: "inside", withoutEnlargement: stage === 0 })
      .png()
      .toBuffer({ resolveWithObject: true });
    const longEdge = Math.max(info.width, info.height);
    if (stage || longEdge >= 1400) return data;
    const enlarged = Math.min(2 * longEdge, 1400);
    return await sharp(data)
      .resize({ width: enlarged, height: enlarged, fit: "inside" })
      .png()
      .toBuffer();
  } catch (error) {
    if (
      error instanceof Error &&
      /unsupported image format|corrupt|pixel limit|invalid.*header|premature end|unexpected end|end of stream|incomplete (?:image|buffer)/i.test(
        error.message,
      )
    )
      throw new InvalidDocumentError();
    throw error;
  }
}

const run = promisify(execFile);
export async function convertHeif(bytes: Buffer) {
  // Bundled Sharp builds can inspect an Apple HEIC but ship without HEVC.
  const dir = await mkdtemp(join(tmpdir(), "apa-heif-"));
  try {
    const source = join(dir, "source.heic");
    const output = join(dir, "photo.jpg");
    await writeFile(source, bytes);
    await run("heif-convert", ["-q", "95", source, output], {
      timeout: 15_000,
      maxBuffer: 64 * 1024,
    });
    const converted = await readFile(output);
    await checkPhoto(converted);
    return converted;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function identityPhotosPdf(photos: Buffer[]) {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  for (const photo of photos) {
    const jpeg = await documentImage(photo)
      .autoOrient()
      .flatten({ background: "white" })
      .resize({
        width: 3600,
        height: 3600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .toBuffer();
    const image = await pdf.embedJpg(jpeg);
    // The identity PDF reader rasterizes at 3×. Match the photo's resolution.
    const size = image.scale(1 / 3);
    const page = pdf.addPage([size.width, size.height]);
    page.drawImage(image, { ...size, x: 0, y: 0 });
  }
  return Buffer.from(await pdf.save());
}
