import sharp from "sharp";
import { isImageMime, MAX_PHOTO_BYTES } from "@/lib/drive/constants";

/** Verify an actual image before any new property is written. Existing edits are separate. */
export async function validateRequiredPropertyImage(formData: FormData): Promise<void> {
  const image = formData.get("required_image");
  if (!(image instanceof File) || !isImageMime(image.type) || image.size < 1) {
    throw new Error("Attach at least one property image before adding a new property.");
  }
  if (image.size > MAX_PHOTO_BYTES) throw new Error("The property image must be under 4 MB after resizing.");
  try {
    const metadata = await sharp(Buffer.from(await image.arrayBuffer()), { limitInputPixels: 100_000_000 }).metadata();
    if (!metadata.width || !metadata.height || !["jpeg", "png", "webp", "gif"].includes(metadata.format ?? "")) throw new Error("Invalid image");
  } catch {
    throw new Error("Attach a valid JPG, PNG, WebP or GIF property image.");
  }
}
