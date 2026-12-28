import QRCode from "qrcode";
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { loadImagePixels, type ImagePixels } from "@/lib/imagePixels";

/**
 * The mother's CareCircle QR is always dark modules on a white background with a four-module
 * quiet zone, whatever the app theme, so phone cameras and photos can read it.
 */
export const CARECIRCLE_QR_OPTIONS = {
  width: 264,
  margin: 4,
  errorCorrectionLevel: "M",
  color: { dark: "#000000ff", light: "#ffffffff" },
} as const;

export function renderCareCircleQr(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, CARECIRCLE_QR_OPTIONS);
}

export const QR_DECODE_HINTS = new Map<DecodeHintType, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]],
  [DecodeHintType.TRY_HARDER, true],
]);

function decodeLuminance(lum: Uint8ClampedArray, width: number, height: number): string | null {
  for (const invert of [false, true]) {
    try {
      let source: RGBLuminanceSource | ReturnType<RGBLuminanceSource["invert"]> = new RGBLuminanceSource(lum, width, height);
      if (invert) source = source.invert();
      return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)), QR_DECODE_HINTS).getText();
    } catch {
      /* not found at this size / polarity */
    }
  }
  return null;
}

function toLuminance({ data, width, height }: ImagePixels): Uint8ClampedArray {
  const lum = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
    lum[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
  }
  return lum;
}

/** Area-average downscale so the longer side is at most `maxDim`. */
function downscale(lum: Uint8ClampedArray, width: number, height: number, maxDim: number) {
  const k = Math.max(width, height) / maxDim;
  const w = Math.max(1, Math.round(width / k));
  const h = Math.max(1, Math.round(height / k));
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * k);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) * k)));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * k);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((x + 1) * k)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) sum += lum[yy * width + xx];
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { lum: out, width: w, height: h };
}

const DECODE_SIZES = [1600, 1000, 640, 400];

/**
 * Decode a QR code from RGBA pixels. zxing's binarizer fails on full-resolution phone photos
 * (a slightly soft 12 MP image blurs each module across many pixels), so the image is also
 * tried at a ladder of smaller sizes.
 */
export function decodeQrPixels(pixels: ImagePixels): string | null {
  const lum = toLuminance(pixels);
  const longest = Math.max(pixels.width, pixels.height);
  if (longest <= 2000) {
    const direct = decodeLuminance(lum, pixels.width, pixels.height);
    if (direct) return direct;
  }
  for (const size of DECODE_SIZES) {
    if (size >= longest) continue;
    const scaled = downscale(lum, pixels.width, pixels.height, size);
    const text = decodeLuminance(scaled.lum, scaled.width, scaled.height);
    if (text) return text;
  }
  return null;
}

type NativeDetector = { detect: (source: ImageBitmapSource) => Promise<{ rawValue: string }[]> };

async function detectNatively(file: Blob): Promise<string | null> {
  const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => NativeDetector }).BarcodeDetector;
  if (!Detector || typeof createImageBitmap !== "function") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const codes = await new Detector({ formats: ["qr_code"] }).detect(bitmap);
    bitmap.close?.();
    return codes[0]?.rawValue ?? null;
  } catch {
    return null;
  }
}

/** Decode a QR from an uploaded photo or screenshot; null when none can be read. */
export async function decodeQrImageFile(file: Blob): Promise<string | null> {
  const native = await detectNatively(file);
  if (native) return native;
  const pixels = await loadImagePixels(file);
  return pixels ? decodeQrPixels(pixels) : null;
}
