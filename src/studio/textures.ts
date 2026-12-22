import * as THREE from "three";
import { FloorFinish, WallFinish } from "./types";

interface TexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const floorCache = new Map<FloorFinish, TexturePair>();
const wallCache = new Map<WallFinish, TexturePair>();
const fabricCache = new Map<string, THREE.CanvasTexture>();
const markerTexCache = new Map<number, THREE.CanvasTexture>();
let policeTapeTex: THREE.CanvasTexture | null = null;
let chalkOutlineTex: THREE.CanvasTexture | null = null;
let contactShadowTex: THREE.CanvasTexture | null = null;

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 8
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function seededRandom(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function getFloorTextures(finish: FloorFinish, maxAniso = 8): TexturePair {
  const existing = floorCache.get(finish);
  if (existing) return existing;

  const size = 512;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d")!;

  const rand = seededRandom(finish.charCodeAt(0) * 131 + 17);

  if (finish === "oak" || finish === "walnut") {
    const baseHue = finish === "oak" ? 31 : 22;
    const baseSat = finish === "oak" ? 34 : 36;
    const baseLight = finish === "oak" ? 56 : 26;
    const planks = 8;
    const plankH = size / planks;

    bCtx.fillStyle = "#888888";
    bCtx.fillRect(0, 0, size, size);

    for (let row = 0; row < planks; row++) {
      const y = row * plankH;
      const toneShift = (rand() - 0.5) * 9;
      cCtx.fillStyle = `hsl(${baseHue + (rand() - 0.5) * 3}, ${baseSat}%, ${baseLight + toneShift}%)`;
      cCtx.fillRect(0, y, size, plankH);

      // Fine wood grain fibers
      for (let g = 0; g < 36; g++) {
        const gy = y + rand() * plankH;
        const alpha = 0.04 + rand() * 0.09;
        cCtx.strokeStyle =
          rand() > 0.45 ? `rgba(42, 24, 10, ${alpha})` : `rgba(255, 236, 210, ${alpha * 0.6})`;
        cCtx.lineWidth = 0.6 + rand() * 1.6;
        cCtx.beginPath();
        cCtx.moveTo(0, gy);
        cCtx.bezierCurveTo(
          size * 0.33,
          gy + (rand() - 0.5) * 4,
          size * 0.66,
          gy + (rand() - 0.5) * 4,
          size,
          gy
        );
        cCtx.stroke();

        bCtx.strokeStyle = `rgba(110, 110, 110, ${alpha * 1.4})`;
        bCtx.lineWidth = 1;
        bCtx.beginPath();
        bCtx.moveTo(0, gy);
        bCtx.lineTo(size, gy);
        bCtx.stroke();
      }

      // Plank seams (horizontal + staggered vertical joint)
      cCtx.fillStyle = "rgba(25, 16, 8, 0.42)";
      cCtx.fillRect(0, y, size, 1.5);
      bCtx.fillStyle = "#222222";
      bCtx.fillRect(0, y, size, 2);

      const jointX = ((row * 173 + 64) % (size - 80)) + 40;
      cCtx.fillRect(jointX, y, 1.5, plankH);
      bCtx.fillRect(jointX, y, 2, plankH);
    }
  } else if (finish === "concrete") {
    cCtx.fillStyle = "#A5A29B";
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#808080";
    bCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 450; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 8 + rand() * 48;
      const shade = 140 + Math.floor(rand() * 46);
      cCtx.fillStyle = `rgba(${shade}, ${shade - 2}, ${shade - 5}, 0.08)`;
      cCtx.beginPath();
      cCtx.arc(x, y, r, 0, Math.PI * 2);
      cCtx.fill();

      const bShade = 110 + Math.floor(rand() * 35);
      bCtx.fillStyle = `rgba(${bShade}, ${bShade}, ${bShade}, 0.1)`;
      bCtx.beginPath();
      bCtx.arc(x, y, r * 0.6, 0, Math.PI * 2);
      bCtx.fill();
    }
    // Expansion joints
    cCtx.strokeStyle = "rgba(65, 62, 58, 0.25)";
    cCtx.lineWidth = 2;
    cCtx.strokeRect(1, 1, size - 2, size - 2);
  } else if (finish === "tile") {
    const cells = 4;
    const step = size / cells;
    cCtx.fillStyle = "#D8D4CB";
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#969696";
    bCtx.fillRect(0, 0, size, size);

    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        const shade = 212 + Math.floor((rand() - 0.5) * 14);
        cCtx.fillStyle = `rgb(${shade}, ${shade - 3}, ${shade - 8})`;
        cCtx.fillRect(c * step + 3, r * step + 3, step - 6, step - 6);
      }
    }
    cCtx.strokeStyle = "#9F9A90";
    cCtx.lineWidth = 4;
    bCtx.strokeStyle = "#2A2A2A";
    bCtx.lineWidth = 5;
    for (let i = 0; i <= cells; i++) {
      cCtx.beginPath();
      cCtx.moveTo(i * step, 0);
      cCtx.lineTo(i * step, size);
      cCtx.moveTo(0, i * step);
      cCtx.lineTo(size, i * step);
      cCtx.stroke();

      bCtx.beginPath();
      bCtx.moveTo(i * step, 0);
      bCtx.lineTo(i * step, size);
      bCtx.moveTo(0, i * step);
      bCtx.lineTo(size, i * step);
      bCtx.stroke();
    }
  } else {
    // Woven low-pile carpet
    cCtx.fillStyle = "#C6C0B6";
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#808080";
    bCtx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        const v = 184 + Math.floor((rand() - 0.5) * 26);
        cCtx.fillStyle = `rgb(${v}, ${v - 4}, ${v - 10})`;
        cCtx.fillRect(x, y, 3, 3);
        const bv = 100 + Math.floor(rand() * 60);
        bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
        bCtx.fillRect(x, y, 3, 3);
      }
    }
  }

  const pair: TexturePair = {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, 3, 3, maxAniso),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), false, 3, 3, maxAniso),
  };
  floorCache.set(finish, pair);
  return pair;
}

export function getWallTextures(finish: WallFinish, maxAniso = 8): TexturePair {
  const existing = wallCache.get(finish);
  if (existing) return existing;

  const size = 512;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d")!;

  const rand = seededRandom(finish.length * 97 + finish.charCodeAt(0));

  if (finish === "brick") {
    cCtx.fillStyle = "#B8B0A4"; // Mortar
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#303030";
    bCtx.fillRect(0, 0, size, size);

    const rows = 12;
    const cols = 6;
    const rh = size / rows;
    const cw = size / cols;
    for (let r = 0; r < rows; r++) {
      const xOffset = r % 2 === 0 ? 0 : cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const bx = c * cw + xOffset + 3;
        const by = r * rh + 3;
        const red = 138 + Math.floor((rand() - 0.5) * 34);
        const grn = 76 + Math.floor((rand() - 0.5) * 20);
        const blu = 60 + Math.floor((rand() - 0.5) * 18);
        cCtx.fillStyle = `rgb(${red}, ${grn}, ${blu})`;
        cCtx.fillRect(bx, by, cw - 6, rh - 6);
        bCtx.fillStyle = "#B8B8B8";
        bCtx.fillRect(bx, by, cw - 6, rh - 6);
      }
    }
  } else {
    const baseColors: Record<Exclude<WallFinish, "brick">, string> = {
      "warm-plaster": "#ECE7DE",
      "cool-white": "#F2F4F6",
      charcoal: "#3B3F46",
      sage: "#CBD2C6",
    };
    cCtx.fillStyle = baseColors[finish];
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#808080";
    bCtx.fillRect(0, 0, size, size);

    // Subtle architectural plaster mottling
    for (let i = 0; i < 320; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 10 + rand() * 38;
      const light = rand() > 0.5 ? 255 : 0;
      cCtx.fillStyle = `rgba(${light}, ${light}, ${light}, 0.018)`;
      cCtx.beginPath();
      cCtx.arc(x, y, r, 0, Math.PI * 2);
      cCtx.fill();

      const bv = 115 + Math.floor(rand() * 26);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.14)`;
      bCtx.beginPath();
      bCtx.arc(x, y, r * 0.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const rep = finish === "brick" ? 2.5 : 2;
  const pair: TexturePair = {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, rep, rep, maxAniso),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), false, rep, rep, maxAniso),
  };
  wallCache.set(finish, pair);
  return pair;
}

export function getFabricTexture(hexColor: string, maxAniso = 4): THREE.CanvasTexture {
  const existing = fabricCache.get(hexColor);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, size, size);

  const rand = seededRandom(hexColor.split("").reduce((a, b) => a + b.charCodeAt(0), 19));
  for (let i = 0; i < size; i += 3) {
    ctx.fillStyle = `rgba(255,255,255,${0.02 + rand() * 0.04})`;
    ctx.fillRect(0, i, size, 1);
    ctx.fillStyle = `rgba(0,0,0,${0.02 + rand() * 0.045})`;
    ctx.fillRect(i, 0, 1, size);
  }

  const tex = configureTexture(new THREE.CanvasTexture(canvas), true, 4, 4, maxAniso);
  fabricCache.set(hexColor, tex);
  return tex;
}

export function getEvidenceMarkerTexture(num: number, maxAniso = 8): THREE.CanvasTexture {
  const existing = markerTexCache.get(num);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  // Vivid forensic tent yellow
  ctx.fillStyle = "#FACC15";
  ctx.fillRect(0, 0, 256, 256);

  // Crisp black outer border frame
  ctx.strokeStyle = "#18181B";
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 240);

  // Number
  ctx.fillStyle = "#18181B";
  ctx.font = "800 132px 'Plus Jakarta Sans', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), 128, 120);

  // Forensic cm scale strip along base
  ctx.fillStyle = "#18181B";
  ctx.fillRect(24, 214, 208, 4);
  for (let i = 0; i <= 8; i++) {
    const x = 24 + i * 26;
    const h = i % 2 === 0 ? 16 : 10;
    ctx.fillRect(x - 1.5, 214 - h, 3, h);
  }

  const tex = configureTexture(new THREE.CanvasTexture(canvas), true, 1, 1, maxAniso);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  markerTexCache.set(num, tex);
  return tex;
}

export function getPoliceTapeTexture(maxAniso = 8): THREE.CanvasTexture {
  if (policeTapeTex) return policeTapeTex;

  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#FACC15";
  ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = "#18181B";
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillRect(0, 114, 1024, 14);

  ctx.fillStyle = "#18181B";
  ctx.font = "900 58px 'Plus Jakarta Sans', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("POLICE LINE DO NOT CROSS  •  CRIME SCENE  •", 512, 66);

  policeTapeTex = configureTexture(new THREE.CanvasTexture(canvas), true, 2.2, 1, maxAniso);
  return policeTapeTex;
}

export function getChalkOutlineTexture(maxAniso = 8): THREE.CanvasTexture {
  if (chalkOutlineTex) return chalkOutlineTex;

  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, 512, 768);

  const traceBody = () => {
    ctx.beginPath();
    // Head & upper shoulders
    ctx.moveTo(256, 70);
    ctx.bezierCurveTo(304, 70, 316, 138, 286, 166);
    // Right arm outstretched
    ctx.bezierCurveTo(318, 178, 396, 224, 444, 276);
    ctx.bezierCurveTo(462, 296, 442, 326, 418, 310);
    ctx.bezierCurveTo(372, 276, 332, 246, 310, 242);
    // Right torso & hip
    ctx.bezierCurveTo(312, 306, 318, 368, 324, 424);
    // Right leg bent outward
    ctx.bezierCurveTo(356, 496, 396, 588, 412, 672);
    ctx.bezierCurveTo(418, 702, 372, 712, 360, 680);
    ctx.bezierCurveTo(334, 608, 302, 534, 266, 474);
    // Left leg angled
    ctx.bezierCurveTo(234, 540, 206, 616, 184, 692);
    ctx.bezierCurveTo(174, 722, 126, 712, 136, 676);
    ctx.bezierCurveTo(162, 584, 186, 498, 198, 420);
    // Left torso & raised arm
    ctx.bezierCurveTo(202, 356, 206, 294, 206, 240);
    ctx.bezierCurveTo(172, 248, 128, 206, 82, 168);
    ctx.bezierCurveTo(60, 148, 82, 118, 108, 136);
    ctx.bezierCurveTo(154, 166, 194, 186, 226, 166);
    ctx.bezierCurveTo(196, 138, 208, 70, 256, 70);
    ctx.closePath();
  };

  // Dusty chalk halo
  ctx.save();
  ctx.lineWidth = 22;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  traceBody();
  ctx.stroke();

  // Primary chalk dashed line
  ctx.lineWidth = 10;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
  ctx.setLineDash([42, 9, 26, 7, 54, 10]);
  traceBody();
  ctx.stroke();

  // Chalk registration cross marks
  ctx.setLineDash([]);
  ctx.lineWidth = 5;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
  const crosses = [
    [256, 36],
    [454, 344],
    [72, 212],
  ];
  for (const [cx, cy] of crosses) {
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy + 12);
    ctx.stroke();
  }
  ctx.restore();

  chalkOutlineTex = configureTexture(new THREE.CanvasTexture(canvas), true, 1, 1, maxAniso);
  chalkOutlineTex.wrapS = THREE.ClampToEdgeWrapping;
  chalkOutlineTex.wrapT = THREE.ClampToEdgeWrapping;
  return chalkOutlineTex;
}

export function getContactShadowTexture(): THREE.CanvasTexture {
  if (contactShadowTex) return contactShadowTex;

  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.42)");
  grad.addColorStop(0.58, "rgba(0, 0, 0, 0.18)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  contactShadowTex = new THREE.CanvasTexture(canvas);
  contactShadowTex.needsUpdate = true;
  return contactShadowTex;
}
