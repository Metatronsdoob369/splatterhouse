import { CaseDocument, UnitSystem, formatLength, formatScaleProvenance } from "./types";
import { computeTrajectoryMetrics } from "./assetFactory";

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Composites up to 4 rendered camera angles plus case metadata and evidence log
 * onto a high-resolution downloadable forensic contact sheet PNG.
 */
export async function composeMultiAngleCaseSheet(
  snapshots: Array<{ name: string; dataUrl: string }>,
  caseDoc: CaseDocument,
  unitSystem: UnitSystem
): Promise<string> {
  const W = 1920;
  const H = 1320;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#141619";
  ctx.fillRect(0, 0, W, H);

  // Header strip
  ctx.fillStyle = "#1E2126";
  ctx.fillRect(0, 0, W, 110);
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "700 28px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText(caseDoc.caseName, 44, 50);

  ctx.fillStyle = "#94A3B8";
  ctx.font = "500 15px 'JetBrains Mono', monospace";
  const dims = `${formatLength(caseDoc.room.width, unitSystem)} × ${formatLength(
    caseDoc.room.depth,
    unitSystem
  )} × ${formatLength(caseDoc.room.height, unitSystem)} H`;
  const prov = formatScaleProvenance(caseDoc.scaleProvenance, caseDoc.calibration);
  ctx.fillText(
    `${caseDoc.caseId}  ·  ROOM: ${dims}  ·  SCALE: ${prov.toUpperCase()}  ·  MARKERS: ${caseDoc.markers.length}  ·  ${new Date().toLocaleDateString()}`,
    44,
    84
  );

  // 2x2 multi-angle grid
  const pad = 36;
  const gap = 24;
  const gridTop = 134;
  const gridW = W - pad * 2;
  const cellW = (gridW - gap) / 2;
  const cellH = 440;

  const loadedImgs = await Promise.all(
    snapshots.slice(0, 4).map(
      (s) =>
        new Promise<{ name: string; img: HTMLImageElement }>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve({ name: s.name, img });
          img.onerror = () => reject(new Error("Failed to load snapshot."));
          img.src = s.dataUrl;
        })
    )
  );

  loadedImgs.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = pad + col * (cellW + gap);
    const y = gridTop + row * (cellH + gap);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, cellW, cellH, 14);
    ctx.clip();

    // Cover-fit image
    const scale = Math.max(cellW / item.img.width, cellH / item.img.height);
    const dw = item.img.width * scale;
    const dh = item.img.height * scale;
    ctx.drawImage(item.img, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);

    // Subtle bottom label scrim
    const grad = ctx.createLinearGradient(0, y + cellH - 64, 0, y + cellH);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, "rgba(0,0,0,0.75)");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y + cellH - 64, cellW, 64);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "600 18px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(`Angle ${idx + 1} · ${item.name}`, x + 18, y + cellH - 20);
    ctx.restore();

    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, cellW, cellH, 14);
    ctx.stroke();
  });

  // Footer Evidence Log Summary
  const footerY = gridTop + cellH * 2 + gap + 28;
  ctx.fillStyle = "#1E2126";
  ctx.beginPath();
  ctx.roundRect(pad, footerY, gridW, H - footerY - 28, 14);
  ctx.fill();

  ctx.fillStyle = "#FACC15";
  ctx.font = "700 15px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText("EVIDENCE & TRAJECTORY SUMMARY", pad + 22, footerY + 34);

  ctx.fillStyle = "#E2E8F0";
  ctx.font = "400 14px 'JetBrains Mono', monospace";
  const rows: string[] = [];
  for (const m of caseDoc.markers.slice(0, 5)) {
    rows.push(
      `[#${m.number}] ${m.title} (${m.position[0].toFixed(2)}, ${m.position[1].toFixed(2)}, ${m.position[2].toFixed(2)}m) — ${m.notes || m.category}`
    );
  }
  for (const t of caseDoc.trajectories.slice(0, 3)) {
    const met = computeTrajectoryMetrics(t);
    rows.push(
      `[TRJ] ${t.label}: Len ${formatLength(met.length, unitSystem)} · Elv ${met.elevationDeg.toFixed(1)}° · Az ${met.azimuthDeg.toFixed(0)}°`
    );
  }
  if (rows.length === 0) {
    rows.push("No logged evidence items yet. Add markers or trajectory rods in the 3D Forensics Studio.");
  }

  rows.slice(0, 6).forEach((line, idx) => {
    const col = idx < 3 ? 0 : 1;
    const row = idx % 3;
    const lx = pad + 22 + col * (gridW / 2 - 12);
    const ly = footerY + 68 + row * 28;
    const clipped = line.length > 72 ? line.slice(0, 69) + "..." : line;
    ctx.fillText(clipped, lx, ly);
  });

  return canvas.toDataURL("image/png");
}
