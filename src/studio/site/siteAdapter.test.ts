import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { createBedroomPreset, createDefaultCaseDocument, type CaseDocument } from "../types";
import { CAD_CORE_CENTER_X_M, CRCI_QUAD_SITE_V2, FACTORY_DORM_PADS, cadOriginOffsetForPad } from "./crciQuad.site";
import { canonicalJson, sha256Hex } from "./hash";
import {
  LEGACY_ROOM_ZONE_ID,
  adaptSiteV2ForViewport,
  createCaseDocResolver,
  inlineCaseRef,
  isSafeVaultPath,
  parseAnyWorkspace,
  parseSiteV2,
  validateSiteV2,
  wrapLegacyCaseAsSiteV2,
} from "./siteAdapter";
import { bboxAxisToleranceMeters, resolveDeclaredUnits } from "./units";

const clone = <T>(v: T): T => structuredClone(v);

async function loadSyntheticRoom(): Promise<CaseDocument> {
  return JSON.parse(await readFile("src/studio/site/fixtures/crci-room.case.json", "utf8")) as CaseDocument;
}

function syntheticRoomResolver() {
  return createCaseDocResolver([], async () => loadSyntheticRoom());
}

function assertVec3Close(actual: readonly number[] | undefined, expected: readonly number[]): void {
  assert.ok(actual, "missing vector");
  expected.forEach((e, i) => assert.ok(Math.abs(actual[i] - e) < 1e-9, `[${i}] ${actual[i]} != ${e}`));
}

describe("sha256Hex", () => {
  test("matches known vectors and node:crypto", () => {
    assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const long = "Apartment 4B — Living Room ".repeat(40);
    assert.equal(sha256Hex(long), createHash("sha256").update(long, "utf8").digest("hex"));
  });

  test("canonicalJson is key-order independent", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe("wrapLegacyCaseAsSiteV2", () => {
  test("wraps the room at the origin and leaves the v1 doc untouched", () => {
    const doc = createDefaultCaseDocument();
    const before = clone(doc);
    const site = wrapLegacyCaseAsSiteV2(doc);

    assert.deepEqual(doc, before);
    assert.equal(site.workspaceId, doc.caseId);
    assert.equal(site.name, doc.caseName);
    assert.equal(site.structures.length, 1);
    assert.deepEqual(site.structures[0].localOffsetM, [0, 0, 0]);
    assert.equal(site.structures[0].roomCaseRefUri, inlineCaseRef(doc.caseId));
    assert.match(site.provenanceHash, /^[0-9a-f]{64}$/);
    assert.equal("geoAnchor" in site, false);

    const result = validateSiteV2(site);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  });

  test("sanitizes a user-edited caseId into the inline ref", () => {
    const doc = { ...createDefaultCaseDocument(), caseId: "../../etc/passwd" };
    const ref = wrapLegacyCaseAsSiteV2(doc).structures[0].roomCaseRefUri;
    assert.equal(ref, "inline:.._.._etc_passwd");
    assert.equal(validateSiteV2(wrapLegacyCaseAsSiteV2(doc)).ok, true);
  });

  test("round-trips through the adapter to the same document object", async () => {
    const doc = createBedroomPreset();
    const bundle = await adaptSiteV2ForViewport(wrapLegacyCaseAsSiteV2(doc), createCaseDocResolver([doc]));
    assert.equal(bundle.legacyRoomDocs.length, 1);
    assert.equal(bundle.legacyRoomDocs[0].doc, doc);
    assert.equal(bundle.legacyRoomDocs[0].zoneId, LEGACY_ROOM_ZONE_ID);
    assert.deepEqual(bundle.legacyRoomDocs[0].offsetM, [0, 0, 0]);
    assert.deepEqual(bundle.cadGlbPlans, []);
  });
});

describe("CRCI quad payload", () => {
  test("validates with zero errors", () => {
    const result = validateSiteV2(CRCI_QUAD_SITE_V2);
    assert.deepEqual(result.errors, []);
    assert.match(CRCI_QUAD_SITE_V2.provenanceHash, /^[0-9a-f]{64}$/);
    assert.equal(result.warnings.some((w) => w.includes("provenanceHash")), false);
    assert.equal(result.warnings.some((w) => w.includes("overlap")), false);
  });

  test("hydrates four ingest plans sharing one GLB", async () => {
    const bundle = await adaptSiteV2ForViewport(CRCI_QUAD_SITE_V2, syntheticRoomResolver());
    assert.equal(bundle.cadGlbPlans.length, 4);
    assert.equal(bundle.legacyRoomDocs.length, 1);
    assert.equal(bundle.legacyRoomDocs[0]?.doc.caseId, "GATE1-SYNTHETIC-V1-ROOM");
    assert.equal(new Set(bundle.cadGlbPlans.map((p) => p.glbUri)).size, 1);
    assert.ok(bundle.cadGlbPlans.every((p) => p.sourceUnits === "millimeter"));
    const se = bundle.cadGlbPlans.find((p) => p.zoneId === "dorm_se");
    assertVec3Close(se?.positionM, [26.8768, 0, 16]);
  });

  test("places each CAD origin from Factory's pads: 44 m x 32 m spacing, core centred on pad", () => {
    const byZone = new Map(CRCI_QUAD_SITE_V2.structures.map((s) => [s.zoneId, s]));
    assertVec3Close(byZone.get("dorm_nw")?.localOffsetM, [-17.1232, 0, -16]);
    assertVec3Close(byZone.get("dorm_ne")?.localOffsetM, [26.8768, 0, -16]);
    assertVec3Close(byZone.get("dorm_sw")?.localOffsetM, [-17.1232, 0, 16]);
    assertVec3Close(byZone.get("dorm_se")?.localOffsetM, [26.8768, 0, 16]);
    assert.ok(CRCI_QUAD_SITE_V2.structures.every((s) => s.rotationYRad === 0));

    for (const pad of FACTORY_DORM_PADS) {
      const [x, , z] = cadOriginOffsetForPad(pad);
      assert.ok(Math.abs(x - CAD_CORE_CENTER_X_M - (pad.x - 242)) < 1e-9, pad.zoneId);
      assert.ok(Math.abs(z - (pad.z + 170)) < 1e-9, pad.zoneId);
    }
  });

  test("rejects the spec's two-value dorm_se offset", () => {
    const bad = clone(CRCI_QUAD_SITE_V2) as unknown as { structures: Array<Record<string, unknown>> };
    bad.structures[3].localOffsetM = [16, 17];
    const result = validateSiteV2(bad);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("dorm_se") && e.includes("localOffsetM")));
  });
});

describe("validateSiteV2", () => {
  const base = () => clone(CRCI_QUAD_SITE_V2) as unknown as Record<string, unknown> & {
    structures: Array<Record<string, unknown>>;
  };

  test("rejects traversal and unsafe refs", () => {
    const site = base();
    site.structures[0].freecadMasterGlbUri = "/vault/../secrets.glb";
    site.structures[1].roomCaseRefUri = "inline:../x";
    const result = validateSiteV2(site);
    assert.ok(result.errors.some((e) => e.includes("dorm_nw") && e.includes("freecadMasterGlbUri")));
    assert.ok(result.errors.some((e) => e.includes("dorm_ne") && e.includes("roomCaseRefUri")));
  });

  test("rejects duplicate zone ids and missing geometry refs", () => {
    const site = base();
    site.structures[1].zoneId = "dorm_nw";
    delete site.structures[2].freecadMasterGlbUri;
    const result = validateSiteV2(site);
    assert.ok(result.errors.includes("Duplicate zoneId 'dorm_nw'."));
    assert.ok(result.errors.some((e) => e.includes("dorm_sw") && e.includes("must specify")));
  });

  test("rejects units that disagree with unitNormalization and raw feet", () => {
    const site = base();
    site.structures[0].sourceUnits = "meter";
    site.structures[1].sourceUnits = "foot";
    const result = validateSiteV2(site);
    assert.ok(result.errors.some((e) => e.includes("dorm_nw") && e.includes("implies 'millimeter'")));
    assert.ok(result.errors.some((e) => e.includes("dorm_ne") && e.includes("feet")));
  });

  test("rejects feet anchors and requires assetUri for non-flat terrain", () => {
    const site = base();
    (site.geoAnchor as Record<string, unknown>).target_units = "ft";
    site.terrain = { sourceKind: "saga_mesh" };
    const result = validateSiteV2(site);
    assert.ok(result.errors.some((e) => e.includes("target_units")));
    assert.ok(result.errors.some((e) => e.includes("saga_mesh")));
  });

  test("rejects every unsafe or non-string terrain URI, including on flat_pad", async () => {
    const site = base();
    site.terrain = { sourceKind: "flat_pad", assetUri: 42, quest2LodUri: "../secret.glb", collisionGlbUri: {} };
    const result = validateSiteV2(site);
    for (const key of ["assetUri", "quest2LodUri", "collisionGlbUri"]) {
      assert.ok(result.errors.includes(`terrain.${key} is not a safe vault path.`), key);
    }
    assert.equal(parseSiteV2(site).ok, false);
    await assert.rejects(adaptSiteV2ForViewport(site as never, createCaseDocResolver([])), /terrain\.quest2LodUri/);

    site.terrain = { sourceKind: "saga_mesh", assetUri: "" };
    assert.ok(validateSiteV2(site).errors.includes("terrain.assetUri is not a safe vault path."));
  });

  test("accepts safe terrain URIs and flat_pad without assetUri", async () => {
    const site = base();
    site.terrain = { sourceKind: "flat_pad" };
    assert.deepEqual(validateSiteV2(site).errors, []);

    const full = {
      sourceKind: "saga_mesh",
      assetUri: "/vault/projects/crci/terrain/site.glb",
      quest2LodUri: "/vault/projects/crci/terrain/site.quest2.glb",
      collisionGlbUri: "/vault/projects/crci/scans/collision/site.collision.glb",
    };
    site.terrain = full;
    assert.deepEqual(validateSiteV2(site).errors, []);
    const bundle = await adaptSiteV2ForViewport(site as never, syntheticRoomResolver());
    assert.deepEqual(bundle.terrain, full);

    site.terrain = { sourceKind: "flat_pad", collisionGlbUri: "/vault/pad.collision.glb" };
    assert.deepEqual(validateSiteV2(site).errors, []);
  });

  test("warns on overlapping footprints and instanced meshes", () => {
    const site = base();
    site.structures[1].localOffsetM = [-20, 0, -18];
    site.structures[2].instancingStrategy = "INSTANCED_MESH_STATIC";
    const result = validateSiteV2(site);
    assert.equal(result.ok, true);
    assert.ok(result.warnings.some((w) => w.includes("'dorm_nw' and 'dorm_ne' overlap")));
    assert.ok(result.warnings.some((w) => w.includes("INSTANCED_MESH_STATIC")));
  });

  test("points spec-shaped fields at their v2 names", () => {
    const site = base();
    site.title = "old";
    site.structures[0].glbUri = "/vault/x.glb";
    const result = validateSiteV2(site);
    assert.ok(result.warnings.some((w) => w.includes("'title'") && w.includes("'name'")));
    assert.ok(result.warnings.some((w) => w.includes("'glbUri'") && w.includes("'freecadMasterGlbUri'")));
  });

  test("adaptSiteV2ForViewport refuses an invalid site", async () => {
    const site = base();
    site.structures[0].localOffsetM = [0, 0];
    await assert.rejects(
      adaptSiteV2ForViewport(site as never, createCaseDocResolver([])),
      /localOffsetM/
    );
  });
});

describe("parseAnyWorkspace", () => {
  test("sends v1 and unversioned files through the existing v1 adapter", () => {
    const doc = createDefaultCaseDocument();
    const v1 = parseAnyWorkspace(JSON.stringify(doc));
    assert.equal(v1.kind, "case-v1");
    assert.deepEqual(v1.kind === "case-v1" && v1.doc, JSON.parse(JSON.stringify(doc)));

    const { schemaVersion: _omit, ...unversioned } = doc;
    assert.equal(parseAnyWorkspace(JSON.stringify(unversioned)).kind, "case-v1");
    assert.throws(() => parseAnyWorkspace(JSON.stringify({ schemaVersion: "1.0.0" })), /Invalid SceneKit case file/);
  });

  test("parses v2 and rejects unknown versions", () => {
    const parsed = parseAnyWorkspace(JSON.stringify(CRCI_QUAD_SITE_V2));
    assert.equal(parsed.kind, "site-v2");
    assert.throws(() => parseAnyWorkspace(JSON.stringify({ schemaVersion: "3.0.0" })), /Unsupported schemaVersion/);
    assert.equal(parseSiteV2({ schemaVersion: "2.0.0" }).ok, false);
  });
});

describe("resolver and units", () => {
  test("resolver handles inline refs, vault paths and unsafe refs", async () => {
    const doc = createDefaultCaseDocument();
    const fetched = createBedroomPreset();
    const resolve = createCaseDocResolver([doc], async () => fetched);
    assert.equal(await resolve(inlineCaseRef(doc.caseId)), doc);
    assert.equal(await resolve("/vault/rooms/a.case.json"), fetched);
    await assert.rejects(resolve("/vault/../a.json"), /Unsafe/);
    await assert.rejects(resolve("inline:missing"), /No inline/);
    assert.throws(() => createCaseDocResolver([doc, clone(doc)]), /Two inline/);
  });

  test("isSafeVaultPath", () => {
    assert.equal(isSafeVaultPath("/vault/projects/crci/cad/CRCI_DORM_UNIT.glb"), true);
    assert.equal(isSafeVaultPath("rooms/a.case.json"), true);
    for (const bad of ["../a", "/vault/./a", "/vault//a", "/vault/a b", "C:\\a"]) {
      assert.equal(isSafeVaultPath(bad), false, bad);
    }
  });

  test("resolveDeclaredUnits follows unitNormalization", () => {
    assert.deepEqual(resolveDeclaredUnits({ zoneId: "a", unitNormalization: "LEGACY_MM_SCALE_0_001" }), {
      ok: true,
      units: "millimeter",
      factor: 0.001,
    });
    assert.deepEqual(resolveDeclaredUnits({ zoneId: "a", unitNormalization: "BAKED_METERS_GLTF2", sourceUnits: "meter" }), {
      ok: true,
      units: "meter",
      factor: 1,
    });
    assert.equal(resolveDeclaredUnits({ zoneId: "a", unitNormalization: "BAKED_METERS_GLTF2", sourceUnits: "millimeter" }).ok, false);
  });

  test("bbox tolerance is ±0.35 m on every axis", () => {
    assert.equal(bboxAxisToleranceMeters(9.227), 0.35);
    assert.equal(bboxAxisToleranceMeters(27.305), 0.35);
    assert.equal(bboxAxisToleranceMeters(16.764), 0.35);
  });

  test("rejects a non-digest provenanceHash", () => {
    const site = clone(CRCI_QUAD_SITE_V2) as unknown as Record<string, unknown>;
    site.provenanceHash = "pending";
    const result = validateSiteV2(site);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("provenanceHash")));
  });
});
