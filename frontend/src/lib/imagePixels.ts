export type ImagePixels = { data: Uint8ClampedArray; width: number; height: number };

/** Largest side kept when reading an image; bigger phone photos are scaled down while drawing. */
const MAX_SIDE = 2400;

async function loadDrawable(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch {
      /* fall back to an <img> element */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => undefined };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Read an image file into RGBA pixels (EXIF orientation applied), or null if it cannot be decoded. */
export async function loadImagePixels(file: Blob): Promise<ImagePixels | null> {
  const drawable = await loadDrawable(file);
  if (!drawable || !drawable.width || !drawable.height) return null;
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(drawable.width, drawable.height));
    const width = Math.round(drawable.width * scale);
    const height = Math.round(drawable.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(drawable.source, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return { data, width, height };
  } finally {
    drawable.close();
  }
}
