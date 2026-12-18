export const PHOTO_ENCODING = { maxSide: 2800, qualities: [0.9, 0.8, 0.7] } as const;
export const SMALLER_ENCODING = { maxSide: 2000, qualities: [0.75] } as const;

// External (Browser HTMLCanvasElement / mobile memory): canvas.toBlob() returns null under memory pressure and browsers retain backing stores until resized to 0x0.
export async function prepareScanPhoto(file: File, encoding: { maxSide: number; qualities: readonly number[] } = PHOTO_ENCODING): Promise<Blob> {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error("size");
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  let canvas: HTMLCanvasElement | null = null;
  try {
    if (image.width * image.height > 48_000_000) throw new Error("image");
    const scale = Math.min(1, encoding.maxSide / Math.max(image.width, image.height));
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("unavailable");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of encoding.qualities) {
      const c = canvas;
      const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/jpeg", quality));
      if (!blob) throw new Error("unavailable");
      if (blob.size <= 3_500_000) return blob;
    }
    throw new Error("size");
  } finally {
    image.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

export const THUMB_WIDTH = 240;

// External (Mobile browsers): decode directly at thumbnail width via createImageBitmap({ resizeWidth }) so full-res camera bitmaps do not OOM mobile tabs.
export async function scanThumbnail(photo: Blob, width = THUMB_WIDTH): Promise<Blob | null> {
  let image: ImageBitmap | null = null, canvas: HTMLCanvasElement | null = null;
  try {
    image = await createImageBitmap(photo, { resizeWidth: width, resizeQuality: "medium", imageOrientation: "from-image" });
    canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0);
    const c = canvas;
    return await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/jpeg", 0.8));
  } catch { return null; } finally {
    image?.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

export function isPageCodeLink(link: string): boolean {
  let url: URL;
  try { url = new URL(link); } catch { return false; }
  return url.protocol === "https:" && url.hostname === "unicalearning.com" && /^\/tutor\/p\/[A-Za-z0-9_-]{16,64}$/.test(url.pathname) && !url.search && !url.hash;
}

export const PHONE_CODE_READS = [{ zoom: 1, x: 0, y: 0.5, part: 0.5 }, { zoom: 1, x: 0, y: 0, part: 1 }, ...([[0, 0.5], [0.5, 0.5], [0, 0], [0.5, 0]] as const).map(([x, y]) => ({ zoom: 2, x, y, part: 0.5 }))] as const;

export async function phoneCodeLooks(read: (r: (typeof PHONE_CODE_READS)[number]) => Promise<string | null>, budgetMs = 4000, now = () => Date.now()): Promise<"read" | "unread" | null> {
  const end = now() + budgetMs;
  for (const r of PHONE_CODE_READS) {
    if (now() > end) return null;
    let link: string | null;
    try { link = await read(r); } catch { return null; }
    if (link !== null && isPageCodeLink(link)) return "read";
  }
  return "unread";
}

export async function phoneCodeCheck(photo: Blob): Promise<"read" | "unread" | null> {
  let image: ImageBitmap;
  try { image = await createImageBitmap(photo); } catch { return null; }
  try {
    const { default: jsQR } = await import("jsqr");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    try { return await phoneCodeLooks(async ({ zoom, x, y, part }) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const sw = Math.round(image.width * part), sh = Math.round(image.height * part);
      canvas.width = sw * zoom; canvas.height = sh * zoom;
      context.drawImage(image, Math.round(x * image.width), Math.round(y * image.height), sw, sh, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
    }); } finally { canvas.width = 0; canvas.height = 0; }
  } catch { return null; } finally { image.close(); }
}
