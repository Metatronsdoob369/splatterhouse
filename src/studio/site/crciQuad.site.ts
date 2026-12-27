import type { SiteStructure, SiteWorkspaceDocumentV2 } from "./siteTypes";

// TODO(Q5): unknown whether Factory Runtime delivers raw millimeters or pre-baked meters, and from which VAULT_ROOT.
const DORM_UNIT: Pick<
  SiteStructure,
  "freecadMasterGlbUri" | "sourceUnits" | "unitNormalization" | "instancingStrategy" | "expectedBboxMeters"
> = {
  freecadMasterGlbUri: "/vault/projects/crci/cad/CRCI_DORM_UNIT.glb",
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
  // TODO(Q4): anchor values are unsourced; also unconfirmed whether pad offsets measure from the CAD origin or the bbox centre.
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
    { zoneId: "dorm_nw", localOffsetM: [-22, 0, -18], rotationYRad: 0, ...DORM_UNIT },
    { zoneId: "dorm_ne", localOffsetM: [22, 0, -18], rotationYRad: 0, ...DORM_UNIT },
    { zoneId: "dorm_sw", localOffsetM: [-22, 0, 18], rotationYRad: Math.PI, ...DORM_UNIT },
    // TODO(Q3): spec had [16, 17]; [22, 0, 18] is inferred from the quad's mirror symmetry.
    { zoneId: "dorm_se", localOffsetM: [22, 0, 18], rotationYRad: Math.PI, ...DORM_UNIT },
  ],
  // TODO(Q5): placeholder until the dorm GLB exists to hash.
  provenanceHash: "pending",
};
