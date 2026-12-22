import * as THREE from "three";
import { RoomShell } from "./types";

export interface GaussianSplatData {
  count: number;
  positions: Float32Array; // 3 * count
  scales: Float32Array; // 3 * count
  colors: Float32Array; // 4 * count (r,g,b,a in 0..1)
  name: string;
}

const MAX_RENDER_SPLATS = 120_000;
const SH_C0 = 0.28209479177387814;

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Parses standard antimatter15 32-byte `.splat` binary files into GPU-ready buffers
 * without requiring SharedArrayBuffer.
 */
export function parseSplatBinary(buffer: ArrayBuffer, name: string): GaussianSplatData {
  const bytesPerSplat = 32;
  const rawCount = Math.floor(buffer.byteLength / bytesPerSplat);
  if (rawCount <= 0) {
    throw new Error("Empty or invalid .splat file.");
  }

  const stride = Math.max(1, Math.ceil(rawCount / MAX_RENDER_SPLATS));
  const count = Math.ceil(rawCount / stride);

  const f32 = new Float32Array(buffer);
  const u8 = new Uint8Array(buffer);

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);

  let minY = Infinity;
  let sumX = 0;
  let sumZ = 0;

  let outIdx = 0;
  for (let i = 0; i < rawCount && outIdx < count; i += stride) {
    const fOff = i * 8;
    const bOff = i * 32;
    const x = f32[fOff];
    const y = -f32[fOff + 1]; // Standard 3DGS Y-down -> Three.js Y-up
    const z = -f32[fOff + 2];

    const sx = Math.min(0.6, Math.max(0.008, f32[fOff + 3]));
    const sy = Math.min(0.6, Math.max(0.008, f32[fOff + 4]));
    const sz = Math.min(0.6, Math.max(0.008, f32[fOff + 5]));

    positions[outIdx * 3] = x;
    positions[outIdx * 3 + 1] = y;
    positions[outIdx * 3 + 2] = z;

    scales[outIdx * 3] = sx;
    scales[outIdx * 3 + 1] = sy;
    scales[outIdx * 3 + 2] = sz;

    colors[outIdx * 4] = u8[bOff + 24] / 255;
    colors[outIdx * 4 + 1] = u8[bOff + 25] / 255;
    colors[outIdx * 4 + 2] = u8[bOff + 26] / 255;
    colors[outIdx * 4 + 3] = Math.max(0.08, u8[bOff + 27] / 255);

    if (y < minY) minY = y;
    sumX += x;
    sumZ += z;
    outIdx++;
  }

  // Center XZ and rest bottom plane at y = 0
  const meanX = outIdx > 0 ? sumX / outIdx : 0;
  const meanZ = outIdx > 0 ? sumZ / outIdx : 0;
  const floorShift = Number.isFinite(minY) ? -minY : 0;
  for (let i = 0; i < outIdx; i++) {
    positions[i * 3] -= meanX;
    positions[i * 3 + 1] += floorShift;
    positions[i * 3 + 2] -= meanZ;
  }

  return { count: outIdx, positions, scales, colors, name };
}

/**
 * Parses binary little-endian or ASCII `.ply` files (both INRIA 3D Gaussian Splatting
 * with f_dc_0..2/scale_0..2/opacity and standard colored RGB point clouds).
 */
export function parsePlyGaussian(buffer: ArrayBuffer, name: string): GaussianSplatData {
  const bytes = new Uint8Array(buffer);
  const headerProbe = new TextDecoder("ascii").decode(bytes.subarray(0, Math.min(bytes.length, 16384)));
  const endMarker = "end_header";
  const endIdx = headerProbe.indexOf(endMarker);
  if (endIdx < 0) {
    throw new Error("Invalid PLY file: missing end_header.");
  }

  let dataOffset = endIdx + endMarker.length;
  if (bytes[dataOffset] === 13 && bytes[dataOffset + 1] === 10) dataOffset += 2;
  else if (bytes[dataOffset] === 10) dataOffset += 1;

  const headerLines = headerProbe.slice(0, endIdx).split(/\r?\n/);
  let format: "ascii" | "binary_little_endian" = "binary_little_endian";
  let vertexCount = 0;
  let inVertex = false;

  const props: Array<{ name: string; type: string; size: number; offset: number }> = [];
  let rowStride = 0;

  const typeSize = (t: string): number => {
    switch (t) {
      case "float":
      case "float32":
      case "int":
      case "int32":
      case "uint":
      case "uint32":
        return 4;
      case "double":
      case "float64":
        return 8;
      case "short":
      case "int16":
      case "ushort":
      case "uint16":
        return 2;
      default:
        return 1;
    }
  };

  for (const rawLine of headerLines) {
    const line = rawLine.trim();
    if (line.startsWith("format ascii")) format = "ascii";
    if (line.startsWith("format binary_little_endian")) format = "binary_little_endian";
    if (line.startsWith("element ")) {
      const parts = line.split(/\s+/);
      if (parts[1] === "vertex") {
        inVertex = true;
        vertexCount = parseInt(parts[2], 10) || 0;
      } else {
        inVertex = false;
      }
    } else if (inVertex && line.startsWith("property ") && !line.startsWith("property list")) {
      const parts = line.split(/\s+/);
      const t = parts[1];
      const pName = parts[2];
      const sz = typeSize(t);
      props.push({ name: pName, type: t, size: sz, offset: rowStride });
      rowStride += sz;
    }
  }

  if (vertexCount <= 0) {
    throw new Error("PLY file contains no vertices.");
  }

  const propMap = new Map(props.map((p, idx) => [p.name, { ...p, idx }]));
  const step = Math.max(1, Math.ceil(vertexCount / MAX_RENDER_SPLATS));
  const count = Math.ceil(vertexCount / step);

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);

  const has3dgsColor = propMap.has("f_dc_0") && propMap.has("f_dc_1") && propMap.has("f_dc_2");
  const hasRgb = propMap.has("red") && propMap.has("green") && propMap.has("blue");
  const hasScale = propMap.has("scale_0") && propMap.has("scale_1") && propMap.has("scale_2");
  const hasOpacity = propMap.has("opacity");

  let minY = Infinity;
  let sumX = 0;
  let sumZ = 0;
  let outIdx = 0;

  if (format === "binary_little_endian") {
    const dv = new DataView(buffer, dataOffset);
    const readVal = (base: number, p: { type: string; offset: number } | undefined, fallback = 0): number => {
      if (!p) return fallback;
      const off = base + p.offset;
      if (off + 1 > dv.byteLength) return fallback;
      switch (p.type) {
        case "float":
        case "float32":
          return dv.getFloat32(off, true);
        case "double":
        case "float64":
          return dv.getFloat64(off, true);
        case "uchar":
        case "uint8":
          return dv.getUint8(off);
        case "char":
        case "int8":
          return dv.getInt8(off);
        case "ushort":
        case "uint16":
          return dv.getUint16(off, true);
        default:
          return dv.getInt32(off, true);
      }
    };

    const pX = propMap.get("x");
    const pY = propMap.get("y");
    const pZ = propMap.get("z");
    const pDc0 = propMap.get("f_dc_0");
    const pDc1 = propMap.get("f_dc_1");
    const pDc2 = propMap.get("f_dc_2");
    const pR = propMap.get("red");
    const pG = propMap.get("green");
    const pB = propMap.get("blue");
    const pS0 = propMap.get("scale_0");
    const pS1 = propMap.get("scale_1");
    const pS2 = propMap.get("scale_2");
    const pOp = propMap.get("opacity");

    for (let i = 0; i < vertexCount && outIdx < count; i += step) {
      const base = i * rowStride;
      const x = readVal(base, pX);
      const y = -readVal(base, pY);
      const z = -readVal(base, pZ);

      positions[outIdx * 3] = x;
      positions[outIdx * 3 + 1] = y;
      positions[outIdx * 3 + 2] = z;

      if (hasScale) {
        scales[outIdx * 3] = Math.min(0.45, Math.max(0.01, Math.exp(readVal(base, pS0, -3.5))));
        scales[outIdx * 3 + 1] = Math.min(0.45, Math.max(0.01, Math.exp(readVal(base, pS1, -3.5))));
        scales[outIdx * 3 + 2] = Math.min(0.45, Math.max(0.01, Math.exp(readVal(base, pS2, -3.5))));
      } else {
        scales[outIdx * 3] = 0.035;
        scales[outIdx * 3 + 1] = 0.035;
        scales[outIdx * 3 + 2] = 0.035;
      }

      if (has3dgsColor) {
        colors[outIdx * 4] = Math.max(0, Math.min(1, 0.5 + SH_C0 * readVal(base, pDc0)));
        colors[outIdx * 4 + 1] = Math.max(0, Math.min(1, 0.5 + SH_C0 * readVal(base, pDc1)));
        colors[outIdx * 4 + 2] = Math.max(0, Math.min(1, 0.5 + SH_C0 * readVal(base, pDc2)));
      } else if (hasRgb) {
        colors[outIdx * 4] = readVal(base, pR, 200) / 255;
        colors[outIdx * 4 + 1] = readVal(base, pG, 200) / 255;
        colors[outIdx * 4 + 2] = readVal(base, pB, 200) / 255;
      } else {
        colors[outIdx * 4] = 0.78;
        colors[outIdx * 4 + 1] = 0.76;
        colors[outIdx * 4 + 2] = 0.72;
      }
      colors[outIdx * 4 + 3] = hasOpacity ? Math.max(0.12, sigmoid(readVal(base, pOp, 1.5))) : 0.92;

      if (y < minY) minY = y;
      sumX += x;
      sumZ += z;
      outIdx++;
    }
  } else {
    const bodyText = new TextDecoder("ascii").decode(bytes.subarray(dataOffset));
    const lines = bodyText.split(/\r?\n/);
    const ix = propMap.get("x")?.idx ?? 0;
    const iy = propMap.get("y")?.idx ?? 1;
    const iz = propMap.get("z")?.idx ?? 2;
    const ir = propMap.get("red")?.idx ?? -1;
    const ig = propMap.get("green")?.idx ?? -1;
    const ib = propMap.get("blue")?.idx ?? -1;

    for (let i = 0; i < Math.min(vertexCount, lines.length) && outIdx < count; i += step) {
      const cols = lines[i].trim().split(/\s+/);
      if (cols.length < 3) continue;
      const x = parseFloat(cols[ix]) || 0;
      const y = parseFloat(cols[iy]) || 0;
      const z = parseFloat(cols[iz]) || 0;

      positions[outIdx * 3] = x;
      positions[outIdx * 3 + 1] = y;
      positions[outIdx * 3 + 2] = z;
      scales[outIdx * 3] = 0.04;
      scales[outIdx * 3 + 1] = 0.04;
      scales[outIdx * 3 + 2] = 0.04;

      colors[outIdx * 4] = ir >= 0 ? (parseFloat(cols[ir]) || 200) / 255 : 0.8;
      colors[outIdx * 4 + 1] = ig >= 0 ? (parseFloat(cols[ig]) || 200) / 255 : 0.78;
      colors[outIdx * 4 + 2] = ib >= 0 ? (parseFloat(cols[ib]) || 200) / 255 : 0.74;
      colors[outIdx * 4 + 3] = 0.9;

      if (y < minY) minY = y;
      sumX += x;
      sumZ += z;
      outIdx++;
    }
  }

  const meanX = outIdx > 0 ? sumX / outIdx : 0;
  const meanZ = outIdx > 0 ? sumZ / outIdx : 0;
  const floorShift = Number.isFinite(minY) ? -minY : 0;
  for (let i = 0; i < outIdx; i++) {
    positions[i * 3] -= meanX;
    positions[i * 3 + 1] += floorShift;
    positions[i * 3 + 2] -= meanZ;
  }

  return { count: outIdx, positions, scales, colors, name };
}

/**
 * Synthesizes a photo-projected 3D Gaussian Splat cloud from an uploaded room photograph
 * mapped onto the reconstructed room volume with luminance-guided depth relief.
 */
export async function generatePhotoSplatCloud(
  imageDataUrl: string,
  room: RoomShell,
  label = "Photo-to-Splat Cloud"
): Promise<GaussianSplatData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not decode image for splat projection."));
    el.src = imageDataUrl;
  });

  const sampleW = 140;
  const sampleH = 105;
  const canvas = document.createElement("canvas");
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const count = sampleW * sampleH;
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);

  const halfW = room.width * 0.5;
  const halfD = room.depth * 0.5;
  const h = room.height;

  let idx = 0;
  for (let py = 0; py < sampleH; py++) {
    const v = py / (sampleH - 1); // 0 = top, 1 = bottom
    for (let px = 0; px < sampleW; px++) {
      const u = px / (sampleW - 1); // 0 = left, 1 = right
      const pOff = (py * sampleW + px) * 4;
      const r = pixels[pOff] / 255;
      const g = pixels[pOff + 1] / 255;
      const b = pixels[pOff + 2] / 255;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      // Project image rays onto a room-box shell (floor, back wall, side walls, ceiling)
      // with subtle luminance-driven parallax relief so orbiting feels volumetric.
      let x = (u - 0.5) * room.width;
      let y = (1 - v) * h;
      let z = -halfD + 0.12;
      let splatR = 0.068;

      if (v > 0.64) {
        // Floor plane projection
        const floorT = (v - 0.64) / 0.36;
        z = -halfD + floorT * room.depth * 0.92;
        x = (u - 0.5) * room.width * (0.72 + floorT * 0.28);
        y = 0.03 + luma * 0.06;
        splatR = 0.082;
      } else if (v < 0.16) {
        // Ceiling plane projection
        const ceilT = (0.16 - v) / 0.16;
        z = -halfD + ceilT * room.depth * 0.75;
        y = h - 0.05;
        splatR = 0.085;
      } else if (u < 0.2) {
        // West side wall fold
        const wallT = (0.2 - u) / 0.2;
        x = -halfW + 0.08 + luma * 0.12;
        z = -halfD + wallT * room.depth * 0.84;
        y = Math.max(0.08, Math.min(h - 0.08, ((0.64 - v) / 0.48) * h));
        splatR = 0.078;
      } else if (u > 0.8) {
        // East side wall fold
        const wallT = (u - 0.8) / 0.2;
        x = halfW - 0.08 - luma * 0.12;
        z = -halfD + wallT * room.depth * 0.84;
        y = Math.max(0.08, Math.min(h - 0.08, ((0.64 - v) / 0.48) * h));
        splatR = 0.078;
      } else {
        // North/back interior plane with depth relief for furniture silhouettes
        const nx = (u - 0.2) / 0.6;
        x = (nx - 0.5) * room.width * 0.96;
        y = Math.max(0.05, Math.min(h - 0.05, ((0.64 - v) / 0.48) * h));
        const relief = (1 - luma) * 0.55 + Math.sin(nx * Math.PI) * 0.18;
        z = -halfD + 0.12 + relief;
        splatR = 0.068;
      }

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      scales[idx * 3] = splatR;
      scales[idx * 3 + 1] = splatR;
      scales[idx * 3 + 2] = splatR;

      colors[idx * 4] = r;
      colors[idx * 4 + 1] = g;
      colors[idx * 4 + 2] = b;
      colors[idx * 4 + 3] = 0.86;
      idx++;
    }
  }

  return { count, positions, scales, colors, name: label };
}

/**
 * Generates a realistic synthetic 3D Gaussian Splat LiDAR/photogrammetry scan
 * sampled directly from the current room meshes for immediate splat inspection.
 */
export function generateSyntheticRoomSplat(roomGroup: THREE.Object3D, label = "Room Splat Capture"): GaussianSplatData {
  const meshes: THREE.Mesh[] = [];
  roomGroup.updateMatrixWorld(true);
  roomGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible && !obj.userData.excludeFromSplat) {
      meshes.push(obj);
    }
  });

  const targetCount = 16000;
  const positions = new Float32Array(targetCount * 3);
  const scales = new Float32Array(targetCount * 3);
  const colors = new Float32Array(targetCount * 4);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  // Compute approximate surface weights by bounding box area
  const weights: number[] = [];
  let totalWeight = 0;
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  for (const m of meshes) {
    box.setFromObject(m);
    box.getSize(size);
    const area = Math.max(0.05, 2 * (size.x * size.y + size.y * size.z + size.x * size.z));
    weights.push(area);
    totalWeight += area;
  }

  let outIdx = 0;
  for (let mi = 0; mi < meshes.length && outIdx < targetCount; mi++) {
    const mesh = meshes[mi];
    const geom = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geom.getAttribute("position");
    if (!posAttr) continue;

    const index = geom.getIndex();
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount <= 0) continue;

    const meshSamples = Math.max(
      12,
      Math.min(targetCount - outIdx, Math.round((weights[mi] / totalWeight) * targetCount))
    );

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (mat && "color" in mat && mat.color instanceof THREE.Color) {
      tmpColor.copy(mat.color);
    } else {
      tmpColor.setHex(0xd4cfc6);
    }

    for (let s = 0; s < meshSamples && outIdx < targetCount; s++) {
      const t = Math.floor(Math.random() * triCount);
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(posAttr, i0);
      vB.fromBufferAttribute(posAttr, i1);
      vC.fromBufferAttribute(posAttr, i2);

      let r1 = Math.random();
      let r2 = Math.random();
      if (r1 + r2 > 1) {
        r1 = 1 - r1;
        r2 = 1 - r2;
      }
      const r0 = 1 - r1 - r2;
      pt.set(
        vA.x * r0 + vB.x * r1 + vC.x * r2,
        vA.y * r0 + vB.y * r1 + vC.y * r2,
        vA.z * r0 + vB.z * r1 + vC.z * r2
      ).applyMatrix4(mesh.matrixWorld);

      // Slight photogrammetry sensor micro-jitter
      positions[outIdx * 3] = pt.x + (Math.random() - 0.5) * 0.015;
      positions[outIdx * 3 + 1] = pt.y + (Math.random() - 0.5) * 0.015;
      positions[outIdx * 3 + 2] = pt.z + (Math.random() - 0.5) * 0.015;

      const rad = 0.042 + Math.random() * 0.032;
      scales[outIdx * 3] = rad;
      scales[outIdx * 3 + 1] = rad;
      scales[outIdx * 3 + 2] = rad;

      // Subtle lighting variation by elevation
      const shade = 0.82 + Math.min(0.28, pt.y * 0.09) + (Math.random() - 0.5) * 0.06;
      colors[outIdx * 4] = Math.min(1, tmpColor.r * shade);
      colors[outIdx * 4 + 1] = Math.min(1, tmpColor.g * shade);
      colors[outIdx * 4 + 2] = Math.min(1, tmpColor.b * shade);
      colors[outIdx * 4 + 3] = 0.82;
      outIdx++;
    }
  }

  return { count: outIdx, positions, scales, colors, name: label };
}

/**
 * Self-contained WebGL2 Instanced Gaussian Splat mesh with back-to-front depth sorting.
 * Works inside any iframe (no SharedArrayBuffer required) and depth-tests cleanly against PBR meshes.
 */
export class GaussianSplatObject {
  public readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly rawData: GaussianSplatData;
  private readonly sortedPositions: Float32Array;
  private readonly sortedScales: Float32Array;
  private readonly sortedColors: Float32Array;
  private readonly depthScratch: Float32Array;
  private readonly indices: Int32Array;
  private readonly lastCamDir = new THREE.Vector3(999, 999, 999);
  private readonly lastCamPos = new THREE.Vector3(999, 999, 999);

  private readonly posAttr: THREE.InstancedBufferAttribute;
  private readonly scaleAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;

  constructor(data: GaussianSplatData) {
    this.rawData = data;
    const n = data.count;

    this.sortedPositions = new Float32Array(data.positions);
    this.sortedScales = new Float32Array(data.scales);
    this.sortedColors = new Float32Array(data.colors);
    this.depthScratch = new Float32Array(n);
    this.indices = new Int32Array(n);
    for (let i = 0; i < n; i++) this.indices[i] = i;

    const baseQuad = new THREE.PlaneGeometry(2, 2);
    const geom = new THREE.InstancedBufferGeometry();
    geom.index = baseQuad.index;
    geom.attributes.position = baseQuad.attributes.position;
    geom.attributes.uv = baseQuad.attributes.uv;
    baseQuad.dispose();

    this.posAttr = new THREE.InstancedBufferAttribute(this.sortedPositions, 3);
    this.scaleAttr = new THREE.InstancedBufferAttribute(this.sortedScales, 3);
    this.colorAttr = new THREE.InstancedBufferAttribute(this.sortedColors, 4);

    geom.setAttribute("aCenter", this.posAttr);
    geom.setAttribute("aScale", this.scaleAttr);
    geom.setAttribute("aColor", this.colorAttr);
    geom.instanceCount = n;

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0.92 },
        uSplatScale: { value: 1.0 },
      },
      vertexShader: `
        attribute vec3 aCenter;
        attribute vec3 aScale;
        attribute vec4 aColor;

        uniform float uSplatScale;

        varying vec2 vLocal;
        varying vec4 vColor;

        void main() {
          vLocal = position.xy * 2.2;
          vColor = aColor;

          vec4 mvCenter = modelViewMatrix * vec4(aCenter, 1.0);
          float avgScale = (aScale.x + aScale.y + aScale.z) * 0.3333 * uSplatScale;
          vec2 quadOffset = position.xy * avgScale * 2.2;
          mvCenter.xy += quadOffset;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;

        varying vec2 vLocal;
        varying vec4 vColor;

        void main() {
          float r2 = dot(vLocal, vLocal);
          if (r2 > 4.8) discard;
          float gaussian = exp(-0.5 * r2 * 1.45);
          float alpha = gaussian * vColor.a * uOpacity;
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(vColor.rgb, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.mesh = new THREE.Mesh(geom, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.userData.excludeFromSplat = true;
  }

  public setParams(opacity: number, splatScale: number, offsetY: number, rotationY: number) {
    this.mesh.material.uniforms.uOpacity.value = opacity;
    this.mesh.material.uniforms.uSplatScale.value = splatScale;
    this.mesh.position.y = offsetY;
    this.mesh.rotation.y = rotationY;
  }

  public sortIfNeeded(camera: THREE.Camera) {
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    if (
      camDir.dot(this.lastCamDir) > 0.985 &&
      camera.position.distanceToSquared(this.lastCamPos) < 0.12
    ) {
      return;
    }
    this.lastCamDir.copy(camDir);
    this.lastCamPos.copy(camera.position);

    const n = this.rawData.count;
    const rawPos = this.rawData.positions;
    const rawScale = this.rawData.scales;
    const rawCol = this.rawData.colors;

    const dx = camDir.x;
    const dy = camDir.y;
    const dz = camDir.z;
    const cx = camera.position.x;
    const cy = camera.position.y - this.mesh.position.y;
    const cz = camera.position.z;

    // 16-bit counting/bucket sort (O(n) — silky smooth even for 80k splats)
    let minD = Infinity;
    let maxD = -Infinity;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const d = (rawPos[i3] - cx) * dx + (rawPos[i3 + 1] - cy) * dy + (rawPos[i3 + 2] - cz) * dz;
      this.depthScratch[i] = d;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }

    const buckets = 2048;
    const counts = new Int32Array(buckets);
    const invRange = maxD > minD ? (buckets - 1) / (maxD - minD) : 0;

    for (let i = 0; i < n; i++) {
      // Back-to-front: largest depth first
      const b = buckets - 1 - Math.min(buckets - 1, Math.max(0, Math.floor((this.depthScratch[i] - minD) * invRange)));
      counts[b]++;
    }

    let running = 0;
    for (let b = 0; b < buckets; b++) {
      const c = counts[b];
      counts[b] = running;
      running += c;
    }

    for (let i = 0; i < n; i++) {
      const b = buckets - 1 - Math.min(buckets - 1, Math.max(0, Math.floor((this.depthScratch[i] - minD) * invRange)));
      this.indices[counts[b]++] = i;
    }

    for (let out = 0; out < n; out++) {
      const src = this.indices[out];
      const o3 = out * 3;
      const s3 = src * 3;
      this.sortedPositions[o3] = rawPos[s3];
      this.sortedPositions[o3 + 1] = rawPos[s3 + 1];
      this.sortedPositions[o3 + 2] = rawPos[s3 + 2];

      this.sortedScales[o3] = rawScale[s3];
      this.sortedScales[o3 + 1] = rawScale[s3 + 1];
      this.sortedScales[o3 + 2] = rawScale[s3 + 2];

      const o4 = out * 4;
      const s4 = src * 4;
      this.sortedColors[o4] = rawCol[s4];
      this.sortedColors[o4 + 1] = rawCol[s4 + 1];
      this.sortedColors[o4 + 2] = rawCol[s4 + 2];
      this.sortedColors[o4 + 3] = rawCol[s4 + 3];
    }

    this.posAttr.needsUpdate = true;
    this.scaleAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
