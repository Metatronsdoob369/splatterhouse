import { DEFAULT_CAD_JSON_ADAPTER, type CaseDocument } from "../types";
import { canonicalJson, sha256Hex } from "./hash";
import type {
  CadGlbIngestPlan,
  LegacyRoomPlacement,
  LocalCadAnchor,
  SiteStructure,
  SiteWorkspaceDocumentV2,
  StudioHydrationBundle,
  ValidationResult,
  Vec3,
} from "./siteTypes";
import { resolveDeclaredUnits } from "./units";

export const LEGACY_ROOM_ZONE_ID = "zone_main_room";
const INLINE_PREFIX = "inline:";
const SAFE_PATH = /^\/?[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const TOP_LEVEL_KEYS = new Set([
  "schemaVersion", "workspaceId", "name", "siteExtentAcres", "activeFocusScope",
  "geoAnchor", "terrain", "structures", "provenanceHash",
]);
const STRUCTURE_KEYS = new Set([
  "zoneId", "localOffsetM", "rotationYRad", "roomCaseRefUri", "freecadMasterGlbUri",
  "unitNormalization", "instancingStrategy", "levelSliceElevationsM", "structuralModelUri",
  "sourceUnits", "expectedBboxMeters", "materialOverridesByNodeOrSlot",
]);
const SPEC_RENAMES: Readonly<Record<string, string>> = {
  title: "name",
  glbUri: "freecadMasterGlbUri",
  caseDocRef: "roomCaseRefUri",
  structuralModelRef: "structuralModelUri",
  lodQuest2Uri: "quest2LodUri",
};
const FOCUS_SCOPES = new Set(["CAMPUS", "ACTIVE_ZONE"]);
const UNIT_NORMALIZATIONS = new Set(["BAKED_METERS_GLTF2", "LEGACY_MM_SCALE_0_001"]);
const INSTANCING = new Set(["SHARED_ASSET_GROUP_CLONE", "INSTANCED_MESH_STATIC"]);
const TERRAIN_KINDS = new Set(["flat_pad", "saga_mesh", "lidar_splat", "ue_mesh_terrain"]);
const TERRAIN_URI_KEYS = ["assetUri", "quest2LodUri", "collisionGlbUri"] as const;
const MAX_GROUP_CLONES = 16;

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isTuple = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every(isFiniteNum);

/** Replaces characters that are unsafe in a ref with "_". */
export function sanitizeRefId(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/g, "_");
}

export function inlineCaseRef(caseId: string): string {
  return `${INLINE_PREFIX}${sanitizeRefId(caseId)}`;
}

export function isSafeVaultPath(ref: string): boolean {
  return SAFE_PATH.test(ref) && !ref.split("/").some((seg) => seg === "." || seg === "..");
}

function isValidRoomRef(ref: string): boolean {
  if (ref.startsWith(INLINE_PREFIX)) {
    const id = ref.slice(INLINE_PREFIX.length);
    return id.length > 0 && sanitizeRefId(id) === id;
  }
  return isSafeVaultPath(ref);
}

function unknownKeyWarnings(obj: Rec, allowed: Set<string>, where: string): string[] {
  return Object.keys(obj)
    .filter((k) => !allowed.has(k))
    .map((k) =>
      SPEC_RENAMES[k]
        ? `${where}: '${k}' is not a v2 field; it was renamed to '${SPEC_RENAMES[k]}'.`
        : `${where}: unknown field '${k}' is ignored.`
    );
}

function validateAnchor(anchor: unknown, errors: string[], warnings: string[]): void {
  if (!isRec(anchor) || !isRec(anchor.origin_utm)) {
    errors.push("geoAnchor must have an origin_utm object.");
    return;
  }
  const utm = anchor.origin_utm;
  if (!Number.isInteger(utm.zone) || (utm.zone as number) < 1 || (utm.zone as number) > 60) {
    errors.push("geoAnchor.origin_utm.zone must be an integer in [1, 60].");
  }
  if (utm.hemisphere !== "N" && utm.hemisphere !== "S") {
    errors.push("geoAnchor.origin_utm.hemisphere must be 'N' or 'S'.");
  }
  for (const key of ["easting_m", "northing_m", "elevation_m"] as const) {
    if (!isFiniteNum(utm[key])) errors.push(`geoAnchor.origin_utm.${key} must be a finite number.`);
  }
  if (utm.datum !== "WGS84") warnings.push(`geoAnchor datum '${String(utm.datum)}' is not WGS84.`);
  if (anchor.target_units !== "m") errors.push("geoAnchor.target_units must be 'm'; the studio renders meters only.");
  if (!isFiniteNum(anchor.grid_rotation_deg)) errors.push("geoAnchor.grid_rotation_deg must be a finite number.");
}

function validateTerrain(terrain: unknown, errors: string[], warnings: string[]): void {
  if (!isRec(terrain) || !TERRAIN_KINDS.has(terrain.sourceKind as string)) {
    errors.push("terrain.sourceKind must be flat_pad, saga_mesh, lidar_splat or ue_mesh_terrain.");
    return;
  }
  warnings.push(...unknownKeyWarnings(terrain, new Set(["sourceKind", ...TERRAIN_URI_KEYS]), "terrain"));
  if (terrain.sourceKind !== "flat_pad" && terrain.assetUri === undefined) {
    errors.push(`terrain '${terrain.sourceKind}' needs a safe assetUri.`);
  }
  for (const key of TERRAIN_URI_KEYS) {
    const uri = terrain[key];
    if (uri !== undefined && (!isNonEmptyStr(uri) || !isSafeVaultPath(uri))) {
      errors.push(`terrain.${key} is not a safe vault path.`);
    }
  }
  if (terrain.sourceKind === "lidar_splat" || terrain.sourceKind === "ue_mesh_terrain") {
    warnings.push(`terrain '${terrain.sourceKind}' is not rendered by the studio yet.`);
  }
}

interface Footprint {
  readonly zoneId: string;
  readonly x: number;
  readonly z: number;
  readonly hx: number;
  readonly hz: number;
}

function footprintOf(s: Rec): Footprint | null {
  if (!isTuple(s.localOffsetM, 3) || !isTuple(s.expectedBboxMeters, 3) || !isFiniteNum(s.rotationYRad)) return null;
  const [w, l] = s.expectedBboxMeters;
  const c = Math.abs(Math.cos(s.rotationYRad));
  const sn = Math.abs(Math.sin(s.rotationYRad));
  return {
    zoneId: String(s.zoneId),
    x: s.localOffsetM[0],
    z: s.localOffsetM[2],
    hx: (c * w + sn * l) / 2,
    hz: (sn * w + c * l) / 2,
  };
}

/** Coarse: treats each expected bbox as centred on its origin, which CAD origin sockets need not be. */
function overlapWarnings(structures: readonly Rec[]): string[] {
  const prints = structures.map(footprintOf).filter((f): f is Footprint => f !== null);
  const out: string[] = [];
  for (let i = 0; i < prints.length; i++) {
    for (let j = i + 1; j < prints.length; j++) {
      const a = prints[i];
      const b = prints[j];
      if (Math.abs(a.x - b.x) < a.hx + b.hx && Math.abs(a.z - b.z) < a.hz + b.hz) {
        out.push(`Footprints of '${a.zoneId}' and '${b.zoneId}' overlap.`);
      }
    }
  }
  return out;
}

function validateStructure(s: unknown, index: number, total: number, errors: string[], warnings: string[]): void {
  if (!isRec(s)) {
    errors.push(`structures[${index}] must be an object.`);
    return;
  }
  const where = `structure '${isNonEmptyStr(s.zoneId) ? s.zoneId : `#${index}`}'`;
  warnings.push(...unknownKeyWarnings(s, STRUCTURE_KEYS, where));
  if (!isNonEmptyStr(s.zoneId)) errors.push(`structures[${index}].zoneId must be a non-empty string.`);
  if (!isTuple(s.localOffsetM, 3)) errors.push(`${where}: localOffsetM must be [x, y, z] finite meters.`);
  if (!isFiniteNum(s.rotationYRad)) errors.push(`${where}: rotationYRad must be a finite number.`);

  const roomRef = s.roomCaseRefUri;
  const glbRef = s.freecadMasterGlbUri;
  if (roomRef === undefined && glbRef === undefined) {
    errors.push(`${where}: must specify roomCaseRefUri or freecadMasterGlbUri.`);
  }
  if (roomRef !== undefined && (!isNonEmptyStr(roomRef) || !isValidRoomRef(roomRef))) {
    errors.push(`${where}: roomCaseRefUri is not a safe vault path or inline ref.`);
  }
  if (glbRef !== undefined && (!isNonEmptyStr(glbRef) || !isSafeVaultPath(glbRef))) {
    errors.push(`${where}: freecadMasterGlbUri is not a safe vault path.`);
  }
  if (s.structuralModelUri !== undefined && (!isNonEmptyStr(s.structuralModelUri) || !isSafeVaultPath(s.structuralModelUri))) {
    errors.push(`${where}: structuralModelUri is not a safe vault path.`);
  }

  if (!INSTANCING.has(s.instancingStrategy as string)) {
    errors.push(`${where}: instancingStrategy must be SHARED_ASSET_GROUP_CLONE or INSTANCED_MESH_STATIC.`);
  } else if (s.instancingStrategy === "INSTANCED_MESH_STATIC" && total <= MAX_GROUP_CLONES) {
    warnings.push(`${where}: INSTANCED_MESH_STATIC with <= ${MAX_GROUP_CLONES} buildings; SHARED_ASSET_GROUP_CLONE keeps buildings selectable.`);
  }

  if (!UNIT_NORMALIZATIONS.has(s.unitNormalization as string)) {
    errors.push(`${where}: unitNormalization must be BAKED_METERS_GLTF2 or LEGACY_MM_SCALE_0_001.`);
  } else if (s.sourceUnits !== undefined && s.sourceUnits !== "millimeter" && s.sourceUnits !== "meter") {
    errors.push(`${where}: sourceUnits must be 'millimeter' or 'meter'; feet sources must arrive baked to meters.`);
  } else {
    const units = resolveDeclaredUnits(s as unknown as SiteStructure);
    if ("reason" in units) errors.push(units.reason);
    if (glbRef !== undefined && s.unitNormalization === "LEGACY_MM_SCALE_0_001") {
      warnings.push(`${where}: relies on a millimeter source; the studio bakes it to meters at ingest.`);
    }
  }

  if (s.expectedBboxMeters !== undefined) {
    if (!isTuple(s.expectedBboxMeters, 3) || s.expectedBboxMeters.some((v) => v <= 0)) {
      errors.push(`${where}: expectedBboxMeters must be [width, length, height] positive meters.`);
    }
  }
  if (s.levelSliceElevationsM !== undefined) {
    if (!Array.isArray(s.levelSliceElevationsM) || !s.levelSliceElevationsM.every(isFiniteNum)) {
      errors.push(`${where}: levelSliceElevationsM must be finite numbers.`);
    }
  }
  if (s.materialOverridesByNodeOrSlot !== undefined) {
    const overrides = s.materialOverridesByNodeOrSlot;
    if (!isRec(overrides) || !Object.values(overrides).every(isNonEmptyStr)) {
      errors.push(`${where}: materialOverridesByNodeOrSlot must map names to non-empty strings.`);
    }
  }
}

/** Checks a candidate v2 document. Accepts untrusted input. */
export function validateSiteV2(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRec(input)) return { ok: false, errors: ["Site document must be an object."], warnings };

  warnings.push(...unknownKeyWarnings(input, TOP_LEVEL_KEYS, "site"));
  if (input.schemaVersion !== "2.0.0") errors.push("schemaVersion must be '2.0.0'.");
  if (!isNonEmptyStr(input.workspaceId)) errors.push("workspaceId must be a non-empty string.");
  if (!isNonEmptyStr(input.name)) errors.push("name must be a non-empty string.");
  if (!FOCUS_SCOPES.has(input.activeFocusScope as string)) errors.push("activeFocusScope must be CAMPUS or ACTIVE_ZONE.");
  if (input.siteExtentAcres !== undefined && (!isFiniteNum(input.siteExtentAcres) || input.siteExtentAcres <= 0)) {
    errors.push("siteExtentAcres must be a positive number.");
  }
  if (typeof input.provenanceHash !== "string") {
    errors.push("provenanceHash must be a string.");
  } else if (!SHA256_HEX.test(input.provenanceHash)) {
    warnings.push("provenanceHash is not a SHA-256 hex digest.");
  }
  if (input.geoAnchor !== undefined) validateAnchor(input.geoAnchor, errors, warnings);
  if (input.terrain !== undefined) validateTerrain(input.terrain, errors, warnings);

  if (!Array.isArray(input.structures) || input.structures.length === 0) {
    errors.push("structures must be a non-empty array.");
  } else {
    const structures = input.structures as unknown[];
    structures.forEach((s, i) => validateStructure(s, i, structures.length, errors, warnings));
    const ids = structures.map((s) => (isRec(s) ? s.zoneId : undefined)).filter(isNonEmptyStr);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    for (const id of new Set(dupes)) errors.push(`Duplicate zoneId '${id}'.`);
    warnings.push(...overlapWarnings(structures.filter(isRec)));
  }
  return { ok: errors.length === 0, errors, warnings };
}

export type ParsedSite =
  | { readonly ok: true; readonly site: SiteWorkspaceDocumentV2; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly errors: readonly string[]; readonly warnings: readonly string[] };

export function parseSiteV2(raw: unknown): ParsedSite {
  const result = validateSiteV2(raw);
  return result.ok
    ? { ok: true, site: raw as SiteWorkspaceDocumentV2, warnings: result.warnings }
    : { ok: false, errors: result.errors, warnings: result.warnings };
}

export type ParsedWorkspace =
  | { readonly kind: "case-v1"; readonly doc: Partial<CaseDocument> }
  | { readonly kind: "site-v2"; readonly site: SiteWorkspaceDocumentV2; readonly warnings: readonly string[] };

/**
 * Dispatches an imported JSON file on `schemaVersion`. Files without a version,
 * or with "1.0.0", go through the existing v1 adapter unchanged.
 */
export function parseAnyWorkspace(rawText: string): ParsedWorkspace {
  const parsed: unknown = JSON.parse(rawText);
  const version = isRec(parsed) ? parsed.schemaVersion : undefined;
  if (version === undefined || version === "1.0.0") {
    return { kind: "case-v1", doc: DEFAULT_CAD_JSON_ADAPTER.importRoom(rawText) };
  }
  if (version === "2.0.0") {
    const site = parseSiteV2(parsed);
    if ("errors" in site) throw new Error(`Invalid site workspace: ${site.errors.join(" ")}`);
    return { kind: "site-v2", site: site.site, warnings: site.warnings };
  }
  throw new Error(`Unsupported schemaVersion '${String(version)}'.`);
}

/** Wraps one v1 room as a v2 site without changing or copying the room. */
export function wrapLegacyCaseAsSiteV2(caseDoc: CaseDocument, anchor?: LocalCadAnchor): SiteWorkspaceDocumentV2 {
  return {
    schemaVersion: "2.0.0",
    workspaceId: caseDoc.caseId,
    name: caseDoc.caseName,
    activeFocusScope: "CAMPUS",
    ...(anchor ? { geoAnchor: anchor } : {}),
    structures: [
      {
        zoneId: LEGACY_ROOM_ZONE_ID,
        localOffsetM: [0, 0, 0],
        rotationYRad: 0,
        roomCaseRefUri: inlineCaseRef(caseDoc.caseId),
        unitNormalization: "BAKED_METERS_GLTF2",
        instancingStrategy: "SHARED_ASSET_GROUP_CLONE",
      },
    ],
    provenanceHash: sha256Hex(canonicalJson(caseDoc)),
  };
}

export type CaseDocResolver = (ref: string) => Promise<CaseDocument>;

/**
 * Resolves `inline:<caseId>` refs from the given documents and passes safe
 * vault paths to `fetchVaultCase`.
 */
export function createCaseDocResolver(
  inlineDocs: readonly CaseDocument[],
  fetchVaultCase?: (path: string) => Promise<CaseDocument>
): CaseDocResolver {
  const byRef = new Map<string, CaseDocument>();
  for (const doc of inlineDocs) {
    const ref = inlineCaseRef(doc.caseId);
    if (byRef.has(ref)) throw new Error(`Two inline case documents resolve to '${ref}'.`);
    byRef.set(ref, doc);
  }
  return async (ref) => {
    if (ref.startsWith(INLINE_PREFIX)) {
      const doc = byRef.get(ref);
      if (!doc) throw new Error(`No inline case document for '${ref}'.`);
      return doc;
    }
    if (!isSafeVaultPath(ref)) throw new Error(`Unsafe case document ref '${ref}'.`);
    if (!fetchVaultCase) throw new Error(`No vault fetcher configured for '${ref}'.`);
    return fetchVaultCase(ref);
  };
}

const copyVec3 = (v: Vec3): Vec3 => [v[0], v[1], v[2]];

function toIngestPlan(s: SiteStructure, glbUri: string): CadGlbIngestPlan {
  const units = resolveDeclaredUnits(s);
  if ("reason" in units) throw new Error(units.reason);
  return {
    zoneId: s.zoneId,
    glbUri,
    sourceUnits: units.units,
    unitNormalization: s.unitNormalization,
    instancingStrategy: s.instancingStrategy,
    ...(s.expectedBboxMeters ? { expectedBboxMeters: [...s.expectedBboxMeters] as [number, number, number] } : {}),
    ...(s.materialOverridesByNodeOrSlot ? { materialOverridesByNodeOrSlot: { ...s.materialOverridesByNodeOrSlot } } : {}),
    ...(s.levelSliceElevationsM ? { levelSliceElevationsM: [...s.levelSliceElevationsM] } : {}),
    positionM: copyVec3(s.localOffsetM),
    rotationYRad: s.rotationYRad,
  };
}

/** Validates a site and resolves it into what the viewport mounts. */
export async function adaptSiteV2ForViewport(
  site: SiteWorkspaceDocumentV2,
  resolveCaseDoc: CaseDocResolver
): Promise<StudioHydrationBundle> {
  const validation = validateSiteV2(site);
  if (!validation.ok) throw new Error(`Invalid site workspace: ${validation.errors.join(" ")}`);

  const legacyRoomDocs: LegacyRoomPlacement[] = [];
  const cadGlbPlans: CadGlbIngestPlan[] = [];
  for (const s of site.structures) {
    if (s.roomCaseRefUri) {
      const doc = await resolveCaseDoc(s.roomCaseRefUri);
      legacyRoomDocs.push({ zoneId: s.zoneId, doc, offsetM: copyVec3(s.localOffsetM), rotationYRad: s.rotationYRad });
    }
    if (s.freecadMasterGlbUri) cadGlbPlans.push(toIngestPlan(s, s.freecadMasterGlbUri));
  }
  return {
    workspaceId: site.workspaceId,
    name: site.name,
    activeFocusScope: site.activeFocusScope,
    ...(site.geoAnchor ? { geoAnchor: site.geoAnchor } : {}),
    ...(site.terrain ? { terrain: site.terrain } : {}),
    legacyRoomDocs,
    cadGlbPlans,
  };
}
