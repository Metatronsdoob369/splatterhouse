import type { CadLinearUnit, SiteStructure, UnitNormalization } from "./siteTypes";

export const UNIT_FACTORS: Readonly<Record<CadLinearUnit, number>> = {
  millimeter: 0.001,
  meter: 1,
};

const UNITS_FOR_NORMALIZATION: Readonly<Record<UnitNormalization, CadLinearUnit>> = {
  BAKED_METERS_GLTF2: "meter",
  LEGACY_MM_SCALE_0_001: "millimeter",
};

export type DeclaredUnits =
  | { readonly ok: true; readonly units: CadLinearUnit; readonly factor: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Resolves the raw-file units of a CAD structure from its declarations.
 * `sourceUnits` must agree with `unitNormalization`; when absent, the units
 * follow `unitNormalization`.
 */
export function resolveDeclaredUnits(
  structure: Pick<SiteStructure, "zoneId" | "sourceUnits" | "unitNormalization">
): DeclaredUnits {
  const implied = UNITS_FOR_NORMALIZATION[structure.unitNormalization];
  if (!implied) {
    return {
      ok: false,
      reason: `Structure '${structure.zoneId}' has unknown unitNormalization '${String(structure.unitNormalization)}'.`,
    };
  }
  const declared = structure.sourceUnits ?? implied;
  if (declared !== implied) {
    return {
      ok: false,
      reason: `Structure '${structure.zoneId}' declares sourceUnits '${declared}' but unitNormalization '${structure.unitNormalization}' implies '${implied}'.`,
    };
  }
  return { ok: true, units: declared, factor: UNIT_FACTORS[declared] };
}

/** DEC_11: Gate 1 bounding-box acceptance is ±0.35 m on every axis. */
export const BBOX_GATE_TOLERANCE_M = 0.35;

export function bboxAxisToleranceMeters(_expectedMeters: number): number {
  return BBOX_GATE_TOLERANCE_M;
}

export interface GlbWorldExtents {
  readonly vertexCount: number;
  /** Packet order: [width X, length Z, height Y] in meters after the unit factor. */
  readonly extentsM: readonly [number, number, number];
}

type Mat4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out as unknown as Mat4;
}

function matFromNode(node: {
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}): Mat4 {
  if (node.matrix && node.matrix.length === 16) {
    return node.matrix as unknown as Mat4;
  }
  const t = node.translation ?? [0, 0, 0];
  const q = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * s[0], (2 * (xy + wz)) * s[0], (2 * (xz - wy)) * s[0], 0,
    (2 * (xy - wz)) * s[1], (1 - 2 * (xx + zz)) * s[1], (2 * (yz + wx)) * s[1], 0,
    (2 * (xz + wy)) * s[2], (2 * (yz - wx)) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function transformPoint(m: Mat4, x: number, y: number, z: number): readonly [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

interface GltfDoc {
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }>;
  meshes?: Array<{ primitives?: Array<{ attributes?: { POSITION?: number } }> }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }>;
  bufferViews?: Array<{ byteOffset?: number; byteStride?: number; byteLength: number }>;
}

function parseGlb(bytes: Uint8Array): { gltf: GltfDoc; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("Not a GLB file.");
  const jsonLen = view.getUint32(12, true);
  const jsonBytes = bytes.subarray(20, 20 + jsonLen);
  const gltf = JSON.parse(new TextDecoder().decode(jsonBytes).trim()) as GltfDoc;
  const binHeader = 20 + jsonLen;
  const binLen = view.getUint32(binHeader, true);
  const bin = bytes.subarray(binHeader + 8, binHeader + 8 + binLen);
  return { gltf, bin };
}

/**
 * Measures world-space mesh extents from actual POSITION vertices.
 * `unitFactor` is 0.001 for LEGACY_MM_SCALE_0_001 and 1 for BAKED_METERS_GLTF2.
 */
export async function measureGlbWorldExtentsMeters(
  glbPath: string,
  unitFactor: number
): Promise<GlbWorldExtents> {
  const { readFile } = await import("node:fs/promises");
  const bytes = new Uint8Array(await readFile(glbPath));
  const { gltf, bin } = parseGlb(bytes);
  const binView = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  let vertexCount = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  const walk = (index: number, parent: Mat4): void => {
    const node = gltf.nodes?.[index];
    if (!node) return;
    const world = mulMat4(parent, matFromNode(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      for (const prim of mesh?.primitives ?? []) {
        const accIndex = prim.attributes?.POSITION;
        if (accIndex === undefined) continue;
        const acc = gltf.accessors?.[accIndex];
        if (!acc || acc.componentType !== 5126 || acc.type !== "VEC3" || acc.bufferView === undefined) {
          throw new Error("POSITION accessor must be float32 VEC3.");
        }
        const bufView = gltf.bufferViews?.[acc.bufferView];
        if (!bufView) throw new Error("POSITION bufferView missing.");
        const stride = bufView.byteStride ?? 12;
        const base = (bufView.byteOffset ?? 0) + (acc.byteOffset ?? 0);
        for (let i = 0; i < acc.count; i++) {
          const o = base + i * stride;
          const [wx, wy, wz] = transformPoint(
            world,
            binView.getFloat32(o, true),
            binView.getFloat32(o + 4, true),
            binView.getFloat32(o + 8, true)
          );
          const p = [wx, wy, wz];
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a], p[a]);
            max[a] = Math.max(max[a], p[a]);
          }
          vertexCount += 1;
        }
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };

  const roots = gltf.scenes?.[0]?.nodes ?? [];
  for (const root of roots) walk(root, IDENTITY);
  if (vertexCount === 0) throw new Error(`No POSITION vertices in '${glbPath}'.`);
  return {
    vertexCount,
    extentsM: [
      (max[0] - min[0]) * unitFactor,
      (max[2] - min[2]) * unitFactor,
      (max[1] - min[1]) * unitFactor,
    ],
  };
}
