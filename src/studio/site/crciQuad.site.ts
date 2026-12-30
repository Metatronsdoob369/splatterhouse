import type { SiteStructure, SiteWorkspaceDocumentV2, Vec3 } from "./siteTypes";

/**
 * Dorm pads from Factory_runtime `crci-dorm/index.html` (`DORM_PADS`), in that
 * campus frame's meters. Pad grade elevations there range 10.41-11.30 m; this
 * site sits every dorm on the flat pad at y = 0.
 */
export const FACTORY_DORM_PADS = [
  { zoneId: "dorm_nw", factoryName: "cad_dorm_1", x: 220, z: -186 },
  { zoneId: "dorm_ne", factoryName: "cad_dorm_2", x: 264, z: -186 },
  { zoneId: "dorm_sw", factoryName: "cad_dorm_3", x: 220, z: -154 },
  { zoneId: "dorm_se", factoryName: "cad_dorm_4", x: 264, z: -154 },
] as const;

/**
 * The CAD origin is SOCKET_DORM_SLAB_CENTER_FRONT (slab front-centre, at grade),
 * and the front faces +X. The 32 ft core centre sits 16 ft behind it, so the
 * origin goes 4.8768 m in +X of the pad to centre the core on the pad.
 */
export const CAD_CORE_CENTER_X_M = 4.8768;

const PAD_CENTROID = {
  x: FACTORY_DORM_PADS.reduce((sum, p) => sum + p.x, 0) / FACTORY_DORM_PADS.length,
  z: FACTORY_DORM_PADS.reduce((sum, p) => sum + p.z, 0) / FACTORY_DORM_PADS.length,
};

/** Site-local position of a dorm's CAD origin; the site origin is the pad centroid. */
export function cadOriginOffsetForPad(pad: { readonly x: number; readonly z: number }): Vec3 {
  return [pad.x - PAD_CENTROID.x + CAD_CORE_CENTER_X_M, 0, pad.z - PAD_CENTROID.z];
}

/** Factory Runtime GLB used as the Gate 1 CAD fixture. Hash 41d6c7fd…4126. */
export const FACTORY_CRCI_GLB_URI =
  "/Users/joewales/Factory_runtime/crci-dorm/out/CRCI_DORM_UNIT.glb";
export const SYNTHETIC_V1_ROOM_URI = "src/studio/site/fixtures/crci-room.case.json";

const DORM_UNIT: Pick<
  SiteStructure,
  "freecadMasterGlbUri" | "sourceUnits" | "unitNormalization" | "instancingStrategy" | "expectedBboxMeters"
> = {
  freecadMasterGlbUri: FACTORY_CRCI_GLB_URI,
  sourceUnits: "millimeter",
  unitNormalization: "LEGACY_MM_SCALE_0_001",
  instancingStrategy: "SHARED_ASSET_GROUP_CLONE",
  expectedBboxMeters: [16.764, 27.305, 9.227],
};

export const CRCI_QUAD_SITE_V2: SiteWorkspaceDocumentV2 = {
  schemaVersion: "2.0.0",
  workspaceId: "crci-newlondon-quad-01",
  name: "CRCI New London - 4x Dormitory Quad",
  activeFocusScope: "CAMPUS",
  // TODO(Q4): UTM origin and grid rotation are unsourced; the Factory campus frame is not yet tied to UTM.
  geoAnchor: {
    origin_utm: {
      zone: 17,
      hemisphere: "N",
      easting_m: 572985.0,
      northing_m: 3925190.0,
      elevation_m: 204.0,
      datum: "WGS84",
    },
    target_units: "m",
    grid_rotation_deg: 0,
  },
  terrain: { sourceKind: "flat_pad" },
  structures: [
    ...FACTORY_DORM_PADS.map((pad) => ({
      zoneId: pad.zoneId,
      localOffsetM: cadOriginOffsetForPad(pad),
      rotationYRad: 0,
      ...DORM_UNIT,
    })),
    {
      zoneId: "synthetic_v1_room",
      localOffsetM: [0, 0, 0],
      rotationYRad: 0,
      roomCaseRefUri: SYNTHETIC_V1_ROOM_URI,
      unitNormalization: "BAKED_METERS_GLTF2",
      instancingStrategy: "SHARED_ASSET_GROUP_CLONE",
    },
  ],
  provenanceHash: "7ade3e636f6822a98c38e24ebd836cd809dbcd3883c8a1e568837c2202af0291",
};
