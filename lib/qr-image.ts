import qrcode from "qrcode-generator";

/** Drawn here, as a PNG data address: nothing is asked of another site. */
export function qrImage(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const cell = 10, margin = 4, modules = qr.getModuleCount();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (modules + margin * 2) * cell;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let row = 0; row < modules; row++) for (let col = 0; col < modules; col++) {
    if (qr.isDark(row, col)) ctx.fillRect((col + margin) * cell, (row + margin) * cell, cell, cell);
  }
  return canvas.toDataURL("image/png");
}
