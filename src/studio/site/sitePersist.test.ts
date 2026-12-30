import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { CRCI_QUAD_SITE_V2 } from "./crciQuad.site";
import { canonicalJson, sha256Hex } from "./hash";
import { parseAnyWorkspace, validateSiteV2 } from "./siteAdapter";
import {
  FACTORY_CRCI_GLB_PATH,
  FACTORY_CRCI_GLB_SHA256,
  MAPPING_PATH,
  MAPPING_SHA256,
  SYNTHETIC_V1_ROOM_PATH,
  buildProvenanceInput,
  computeSiteProvenanceHash,
  readSiteWorkspace,
  sha256File,
  writeSiteWorkspace,
} from "./sitePersist";
import { bboxAxisToleranceMeters, measureGlbWorldExtentsMeters } from "./units";

const DOWNLOADS_BUILD_GLB_SHA256 = "65bc641321263c9ce271a89299ff2d1508b8632437257cabf12b710259678f52";

describe("Gate 1 contract lock", () => {
  test("keeps DEC_11 field values and Factory-derived placements", () => {
    assert.equal(CRCI_QUAD_SITE_V2.schemaVersion, "2.0.0");
    assert.equal(CRCI_QUAD_SITE_V2.structures.every((s) =>
      s.unitNormalization === "BAKED_METERS_GLTF2" || s.unitNormalization === "LEGACY_MM_SCALE_0_001"
    ), true);
    assert.ok(CRCI_QUAD_SITE_V2.geoAnchor?.origin_utm);
    assert.equal(CRCI_QUAD_SITE_V2.geoAnchor?.origin_utm.zone, 17);
    const dorms = CRCI_QUAD_SITE_V2.structures.filter((s) => s.freecadMasterGlbUri);
    assert.equal(dorms.length, 4);
    assert.deepEqual(dorms.map((s) => s.localOffsetM), [
      [-17.1232, 0, -16],
      [26.8768, 0, -16],
      [-17.1232, 0, 16],
      [26.8768, 0, 16],
    ]);
    assert.ok(dorms.every((s) => s.rotationYRad === 0));
    assert.ok(dorms.every((s) => s.freecadMasterGlbUri === FACTORY_CRCI_GLB_PATH));
    assert.equal(validateSiteV2(CRCI_QUAD_SITE_V2).ok, true);
  });
});

describe("source asset identity", () => {
  test("hashes the Factory GLB and leaves the Downloads build identity unused", async () => {
    const glbHash = await sha256File(FACTORY_CRCI_GLB_PATH);
    assert.equal(glbHash, FACTORY_CRCI_GLB_SHA256);
    assert.notEqual(glbHash, DOWNLOADS_BUILD_GLB_SHA256);
    assert.equal(await sha256File(MAPPING_PATH), MAPPING_SHA256);
  });

  test("identifies the v1 room fixture as synthetic test data", async () => {
    const raw = await readFile(SYNTHETIC_V1_ROOM_PATH, "utf8");
    const doc = JSON.parse(raw) as {
      schemaVersion: string;
      caseId: string;
      caseName: string;
      summary: string;
      bookmarks: unknown[];
      scaleProvenance?: string;
    };
    assert.equal(doc.schemaVersion, "1.0.0");
    assert.equal(doc.caseId, "GATE1-SYNTHETIC-V1-ROOM");
    assert.match(doc.caseName, /synthetic test data/i);
    assert.match(doc.summary, /synthetic test data/i);
    assert.ok(Array.isArray(doc.bookmarks) && doc.bookmarks.length > 0);
    assert.equal(doc.scaleProvenance, "template-default");
    const roomStruct = CRCI_QUAD_SITE_V2.structures.find((s) => s.roomCaseRefUri);
    assert.equal(roomStruct?.roomCaseRefUri, SYNTHETIC_V1_ROOM_PATH);
  });
});

describe("provenanceHash", () => {
  test("is the SHA-256 of the documented canonical input", async () => {
    const input = await buildProvenanceInput(CRCI_QUAD_SITE_V2);
    assert.equal(input.kind, "SiteWorkspaceProvenanceInput");
    assert.equal(input.schemaVersion, "2.0.0");
    assert.equal(input.masseSpecRelease, "2.0.1");
    assert.equal("provenanceHash" in input.document, false);
    assert.equal(input.sources[0]?.role, "factoryCadGlb");
    assert.equal(input.sources[0]?.sha256, FACTORY_CRCI_GLB_SHA256);
    assert.equal(input.sources[1]?.role, "syntheticV1Room");
    assert.equal(input.sources[1]?.syntheticTestData, true);
    const expected = sha256Hex(canonicalJson(input));
    assert.equal(await computeSiteProvenanceHash(CRCI_QUAD_SITE_V2), expected);
    assert.equal(CRCI_QUAD_SITE_V2.provenanceHash, expected);
    assert.equal(
      expected,
      createHash("sha256").update(canonicalJson(input), "utf8").digest("hex")
    );
  });
});

describe("metric vertex and bounds", () => {
  test("loads Factory GLB vertices, applies 0.001, and stays within ±0.35 m", async () => {
    const measured = await measureGlbWorldExtentsMeters(FACTORY_CRCI_GLB_PATH, 0.001);
    const expected = [16.764, 27.305, 9.227] as const;
    assert.equal(measured.vertexCount > 0, true);
    expected.forEach((want, i) => {
      const delta = Math.abs(measured.extentsM[i] - want);
      assert.ok(
        delta <= bboxAxisToleranceMeters(want),
        `axis ${i}: ${measured.extentsM[i]} vs ${want} (delta ${delta})`
      );
    });
  });

  test("does not rescale a BAKED_METERS_GLTF2 declaration", async () => {
    const baked = await measureGlbWorldExtentsMeters(FACTORY_CRCI_GLB_PATH, 1);
    const legacy = await measureGlbWorldExtentsMeters(FACTORY_CRCI_GLB_PATH, 0.001);
    baked.extentsM.forEach((v, i) => {
      assert.ok(Math.abs(v - legacy.extentsM[i] * 1000) < 1e-6);
    });
  });
});

describe("persistent workspace round-trip", () => {
  test("writes, reloads, remeasures, and leaves source hashes unchanged", async () => {
    const glbBefore = await sha256File(FACTORY_CRCI_GLB_PATH);
    const roomBefore = await sha256File(SYNTHETIC_V1_ROOM_PATH);
    const mappingBefore = await sha256File(MAPPING_PATH);

    const dir = await mkdtemp(join(tmpdir(), "gate1-site-"));
    const workspacePath = join(dir, "site.workspace.json");
    await writeSiteWorkspace(workspacePath, CRCI_QUAD_SITE_V2);
    const reloaded = await readSiteWorkspace(workspacePath);

    assert.equal(reloaded.schemaVersion, "2.0.0");
    assert.equal(reloaded.workspaceId, CRCI_QUAD_SITE_V2.workspaceId);
    assert.equal(reloaded.provenanceHash, CRCI_QUAD_SITE_V2.provenanceHash);
    assert.deepEqual(
      reloaded.structures.map((s) => ({
        zoneId: s.zoneId,
        localOffsetM: s.localOffsetM,
        rotationYRad: s.rotationYRad,
        roomCaseRefUri: s.roomCaseRefUri,
        freecadMasterGlbUri: s.freecadMasterGlbUri,
      })),
      CRCI_QUAD_SITE_V2.structures.map((s) => ({
        zoneId: s.zoneId,
        localOffsetM: s.localOffsetM,
        rotationYRad: s.rotationYRad,
        roomCaseRefUri: s.roomCaseRefUri,
        freecadMasterGlbUri: s.freecadMasterGlbUri,
      }))
    );

    const parsed = parseAnyWorkspace(await readFile(workspacePath, "utf8"));
    assert.equal(parsed.kind, "site-v2");

    const first = await measureGlbWorldExtentsMeters(FACTORY_CRCI_GLB_PATH, 0.001);
    const afterReload = await measureGlbWorldExtentsMeters(FACTORY_CRCI_GLB_PATH, 0.001);
    assert.deepEqual(afterReload.extentsM, first.extentsM);
    assert.equal(afterReload.vertexCount, first.vertexCount);

    assert.equal(await sha256File(FACTORY_CRCI_GLB_PATH), glbBefore);
    assert.equal(await sha256File(SYNTHETIC_V1_ROOM_PATH), roomBefore);
    assert.equal(await sha256File(MAPPING_PATH), mappingBefore);
    assert.equal(glbBefore, FACTORY_CRCI_GLB_SHA256);
  });
});
