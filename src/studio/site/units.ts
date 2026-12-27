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

// TODO(Q6): plan default is max(0.05 m, 0.5 %) per axis instead of the spec's flat 0.35 m; confirm with the user.
export const BBOX_GATE_TOLERANCE = { minMeters: 0.05, relative: 0.005 } as const;

export function bboxAxisToleranceMeters(expectedMeters: number): number {
  return Math.max(BBOX_GATE_TOLERANCE.minMeters, Math.abs(expectedMeters) * BBOX_GATE_TOLERANCE.relative);
}
