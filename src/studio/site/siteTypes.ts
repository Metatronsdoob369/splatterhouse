/**
 * SiteWorkspaceDocument v2.0.0: MASSE payload 2.0.1 field names plus the three
 * CAD ingest fields from the SceneKit adapter spec (`sourceUnits`,
 * `expectedBboxMeters`, `materialOverridesByNodeOrSlot`).
 *
 * A v2 site wraps v1 `CaseDocument` rooms; it never replaces them. Room
 * bookmarks and room scale provenance stay inside the referenced v1 document.
 */
import type { CaseDocument } from "../types";

export type Vec3 = readonly [x: number, y: number, z: number];

export type FocusScope = "CAMPUS" | "ACTIVE_ZONE";
export type Hemisphere = "N" | "S";
export type UnitNormalization = "BAKED_METERS_GLTF2" | "LEGACY_MM_SCALE_0_001";
export type InstancingStrategy = "SHARED_ASSET_GROUP_CLONE" | "INSTANCED_MESH_STATIC";
/** Raw feet are not accepted; feet sources must arrive baked to meters. */
export type CadLinearUnit = "millimeter" | "meter";

export interface UtmProjection {
  readonly zone: number;
  readonly hemisphere: Hemisphere;
  readonly easting_m: number;
  readonly northing_m: number;
  readonly elevation_m: number;
  readonly datum: string;
}

export interface LocalCadAnchor {
  readonly origin_utm: UtmProjection;
  /** MASSE allows "ft"; the studio only renders "m" and rejects "ft" at validation. */
  readonly target_units: "m" | "ft";
  readonly grid_rotation_deg: number;
}

interface TerrainLayerBase {
  readonly quest2LodUri?: string;
  readonly collisionGlbUri?: string;
}

export type TerrainLayer =
  | (TerrainLayerBase & { readonly sourceKind: "flat_pad"; readonly assetUri?: string })
  | (TerrainLayerBase & {
      readonly sourceKind: "saga_mesh" | "lidar_splat" | "ue_mesh_terrain";
      readonly assetUri: string;
    });

export type TerrainSourceKind = TerrainLayer["sourceKind"];

export interface SiteStructure {
  readonly zoneId: string;
  /** Site-local meters where the source's own origin lands (for CAD GLBs, the CAD origin socket, not the bbox centre). */
  readonly localOffsetM: Vec3;
  readonly rotationYRad: number;
  /** v1 room: a vault path, or `inline:<caseId>` for an in-memory document. */
  readonly roomCaseRefUri?: string;
  readonly freecadMasterGlbUri?: string;
  readonly unitNormalization: UnitNormalization;
  readonly instancingStrategy: InstancingStrategy;
  readonly levelSliceElevationsM?: readonly number[];
  readonly structuralModelUri?: string;
  readonly sourceUnits?: CadLinearUnit;
  /** Expected post-scale extent [width X, length Z, height Y] in meters. */
  readonly expectedBboxMeters?: readonly [widthM: number, lengthM: number, heightM: number];
  /** Keyed by Body* node name first, then M_* material slot name. */
  readonly materialOverridesByNodeOrSlot?: Readonly<Record<string, string>>;
}

export interface SiteWorkspaceDocumentV2 {
  readonly schemaVersion: "2.0.0";
  readonly workspaceId: string;
  readonly name: string;
  readonly siteExtentAcres?: number;
  readonly activeFocusScope: FocusScope;
  readonly geoAnchor?: LocalCadAnchor;
  readonly terrain?: TerrainLayer;
  readonly structures: readonly SiteStructure[];
  readonly provenanceHash: string;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface LegacyRoomPlacement {
  readonly zoneId: string;
  readonly doc: CaseDocument;
  readonly offsetM: Vec3;
  readonly rotationYRad: number;
}

export interface CadGlbIngestPlan {
  readonly zoneId: string;
  readonly glbUri: string;
  readonly sourceUnits: CadLinearUnit;
  readonly unitNormalization: UnitNormalization;
  readonly instancingStrategy: InstancingStrategy;
  readonly expectedBboxMeters?: readonly [number, number, number];
  readonly materialOverridesByNodeOrSlot?: Readonly<Record<string, string>>;
  readonly levelSliceElevationsM?: readonly number[];
  readonly positionM: Vec3;
  readonly rotationYRad: number;
}

export interface StudioHydrationBundle {
  readonly workspaceId: string;
  readonly name: string;
  readonly activeFocusScope: FocusScope;
  readonly geoAnchor?: LocalCadAnchor;
  readonly terrain?: TerrainLayer;
  readonly legacyRoomDocs: readonly LegacyRoomPlacement[];
  readonly cadGlbPlans: readonly CadGlbIngestPlan[];
}
