import { LinkedInAvatar } from "@amicited/cloud-client/linkedinDirectory";
import * as Schema from "effect/Schema";

const decodeThumbnail = Schema.decodeUnknownSync(LinkedInAvatar);

export async function thumbnail(input: Blob | string) {
  const file = typeof input === "string" ? fromProvider(input) : input;
  if (!file || file.size > 8388608) throw new Error("Invalid photo");
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const magic =
    file.type === "image/png"
      ? [137, 80, 78, 71, 13, 10, 26, 10]
      : file.type === "image/jpeg"
        ? [255, 216, 255]
        : null;
  if (!magic || !magic.every((b, i) => header[i] === b)) throw new Error("Invalid photo");

  const image = await createImageBitmap(file);
  try {
    const { width, height } = image;
    const edge = Math.min(width, height);
    if (!edge || width * height > 40000000) throw new Error("Invalid photo");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Image processing unavailable");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 96, 96);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (width - edge) / 2, (height - edge) / 2, edge, edge, 0, 0, 96, 96);
    const jpeg = canvas.toDataURL("image/jpeg", 0.83).split(",")[1];
    return decodeThumbnail(jpeg);
  } finally {
    image.close();
  }
}

function fromProvider(data: string) {
  const [header, bytes] = data.split(",");
  if (!bytes || (header !== "data:image/jpeg;base64" && header !== "data:image/png;base64")) return;
  return new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], {
    type: header.slice(5, -7),
  });
}
