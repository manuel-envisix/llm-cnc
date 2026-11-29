import { callAction } from "@agent-native/core/client/hooks";

/** Longest side sent for tracing; the server traces at this resolution with sub-pixel edges. */
const MAX_SIDE = 1600;

export async function stagePastedArtwork(file: File) {
  if (file.size > 16 * 1024 * 1024) throw new Error("Paste an image under 16 MB.");
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot read image pixels.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("This browser cannot encode the image.");
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32_768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    }
    const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Pasted artwork";
    return await callAction<{ artworkId: string; name: string }>(
      "stage-engraving-artwork" as never,
      { name: name === "image" ? "Pasted artwork" : name, image: btoa(binary) } as never,
    );
  } finally {
    image.close();
  }
}
