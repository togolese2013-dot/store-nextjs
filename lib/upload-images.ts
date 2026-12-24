/** Longest side 1200px, JPEG: phone photos are too heavy to be sent as they are. */
function compress(file: File, maxDim = 1200, quality = 0.85): Promise<File> {
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const ratio  = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width  = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) { resolve(file); return; }
      // JPEG has no transparency: without this, it would turn black
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => {
        resolve(blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file);
      }, "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

function toBase64(file: File): Promise<{ data: string; type: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve({ data: reader.result as string, type: file.type });
    reader.onerror = () => reject(new Error("Photo illisible."));
    reader.readAsDataURL(file);
  });
}

/** Sends the photos and returns their addresses. Throws an Error with a message for the user. */
export async function uploadImages(files: File[]): Promise<string[]> {
  const body = await Promise.all(files.map(async f => toBase64(await compress(f))));
  const res  = await fetch("/api/admin/upload", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ files: body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.errors?.[0] || data.error || "La photo n'a pas été envoyée.");
  const urls = ((data.urls ?? []) as unknown[]).filter((u): u is string => typeof u === "string" && u.trim() !== "");
  if (!urls.length) throw new Error(data.errors?.[0] || "La photo n'a pas été envoyée : vérifiez sa taille ou son format.");
  return urls;
}
