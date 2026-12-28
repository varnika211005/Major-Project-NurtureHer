import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import QRCode from "qrcode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { CARECIRCLE_QR_OPTIONS, decodeQrPixels, renderCareCircleQr } from "@/lib/careCircleQr";
import type { ImagePixels } from "@/lib/imagePixels";
import { CareCircleConnect } from "./CareCircleConnect";

const loadImagePixels = vi.hoisted(() => vi.fn());
vi.mock("@/lib/imagePixels", () => ({ loadImagePixels }));

const TOKEN = "Ab3_kLm9-QwErTyUiOpAsDfGhJkLzXcVbNm1234567";
const PAYLOAD = `http://192.168.1.20:5173/verify-access?token=${TOKEN}`;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  loadImagePixels.mockReset();
  document.documentElement.classList.remove("dark");
});

/**
 * A simulated phone photo of the mother's on-screen QR: the code as generated (same options,
 * quiet zone included), small in a large frame, tilted, softly focused, unevenly lit and noisy.
 */
function phonePhoto(payload: string, { width = 2400, height = 1800, qrSide = 700, angle = 0.08, blur = 6 } = {}): ImagePixels {
  const qr = QRCode.create(payload, { errorCorrectionLevel: CARECIRCLE_QR_OPTIONS.errorCorrectionLevel });
  const n = qr.modules.size;
  const total = n + 2 * CARECIRCLE_QR_OPTIONS.margin;
  let lum = new Float32Array(width * height).fill(55);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - width / 2;
      const dy = y - height / 2;
      const u = cos * dx + sin * dy + qrSide / 2;
      const v = -sin * dx + cos * dy + qrSide / 2;
      if (u < 0 || v < 0 || u >= qrSide || v >= qrSide) continue;
      const col = Math.floor((u / qrSide) * total) - CARECIRCLE_QR_OPTIONS.margin;
      const row = Math.floor((v / qrSide) * total) - CARECIRCLE_QR_OPTIONS.margin;
      lum[y * width + x] = col >= 0 && row >= 0 && col < n && row < n && qr.modules.get(row, col) ? 20 : 235;
    }
  }
  for (let pass = 0; pass < blur; pass += 1) {
    const next = new Float32Array(lum.length);
    for (let i = width + 1; i < lum.length - width - 1; i += 1) {
      next[i] = (lum[i] + lum[i - 1] + lum[i + 1] + lum[i - width] + lum[i + width]) / 5;
    }
    lum = next;
  }
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < lum.length; i += 1) {
    const shade = 1 - (0.25 * (i % width)) / width;
    const value = lum[i] * shade + rand() * 30;
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

describe("CareCircle QR generation", () => {
  it("is always black on white with a quiet zone, in light and dark theme", async () => {
    const toDataURL = vi.spyOn(QRCode, "toDataURL").mockResolvedValue("data:image/png;base64,AAAA" as never);
    for (const dark of [false, true]) {
      document.documentElement.classList.toggle("dark", dark);
      await renderCareCircleQr(PAYLOAD);
    }
    expect(toDataURL).toHaveBeenCalledTimes(2);
    for (const call of toDataURL.mock.calls) {
      expect(call[0]).toBe(PAYLOAD);
      expect(call[1]).toMatchObject({ margin: 4, color: { dark: "#000000ff", light: "#ffffffff" } });
    }
  });
});

describe("CareCircle QR decoding", () => {
  it("reads a full-resolution phone photo of the QR", () => {
    expect(decodeQrPixels(phonePhoto(PAYLOAD))).toBe(PAYLOAD);
  });

  it("returns null for a photo without a QR", () => {
    const blank = phonePhoto(PAYLOAD, { qrSide: 0 });
    expect(decodeQrPixels(blank)).toBeNull();
  });
});

describe("Caregiver Connect to Mother upload", () => {
  it("decodes the mother's QR from an uploaded phone photo and connects", async () => {
    loadImagePixels.mockResolvedValue(phonePhoto(PAYLOAD));
    const request = vi
      .spyOn(api, "requestCareCircleAccess")
      .mockResolvedValue({ id: "access-1", status: "approved", message: "Access approved" });
    const onApproved = vi.fn().mockResolvedValue(undefined);
    const { container } = render(<CareCircleConnect onApproved={onApproved} />);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const photo = new File([new Uint8Array([1, 2, 3])], "IMG_2041.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [photo] } });

    await waitFor(() => expect(request).toHaveBeenCalledWith(TOKEN, "Caregiver"));
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith("access-1"));
    expect(screen.queryByText("This image does not contain a readable CareCircle QR code.")).not.toBeInTheDocument();
  });

  it("still reports an unreadable image", async () => {
    loadImagePixels.mockResolvedValue(null);
    const request = vi.spyOn(api, "requestCareCircleAccess");
    const { container } = render(<CareCircleConnect onApproved={vi.fn()} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "photo.png", { type: "image/png" })] } });
    expect(await screen.findByText("This image does not contain a readable CareCircle QR code.")).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
