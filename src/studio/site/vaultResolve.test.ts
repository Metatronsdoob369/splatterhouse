import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import * as THREE from "three";
import { CRCI_QUAD_SITE_V2, FACTORY_CRCI_GLB_URI } from "./crciQuad.site";
import { adaptSiteV2ForViewport, createCaseDocResolver } from "./siteAdapter";
import {
  DEFAULT_VIEWPORT_SCOPE,
  FACTORY_CRCI_GLB_FETCH_PATH,
  FACTORY_CRCI_GLB_SHA256,
  SharedCadAssetOwner,
  applyLegacyMmScaleOnce,
  cadPlansForScope,
  cloneSharedCadAsset,
  hydrateCrciCadPlans,
  markSharedCadBuffers,
  resolveCadGlbFetchUrl,
  retainRoomOnCadFailure,
} from "./vaultResolve";
import type { CaseDocument } from "../types";

async function loadSyntheticRoom(): Promise<CaseDocument> {
  return JSON.parse(await readFile("src/studio/site/fixtures/crci-room.case.json", "utf8")) as CaseDocument;
}

describe("resolveCadGlbFetchUrl", () => {
  test("maps the Factory Mac URI to a fetchable asset path", () => {
    assert.equal(resolveCadGlbFetchUrl(FACTORY_CRCI_GLB_URI), FACTORY_CRCI_GLB_FETCH_PATH);
    assert.equal(FACTORY_CRCI_GLB_FETCH_PATH.startsWith("/"), true);
    assert.equal(FACTORY_CRCI_GLB_FETCH_PATH.includes("file:"), false);
    assert.equal(FACTORY_CRCI_GLB_FETCH_PATH.includes("/Users/"), false);
  });

  test("rejects file URLs, traversal, and unknown GLB paths", () => {
    assert.throws(() => resolveCadGlbFetchUrl(`file://${FACTORY_CRCI_GLB_URI}`), /fetchable|unsafe|unknown/i);
    assert.throws(() => resolveCadGlbFetchUrl("/Users/joewales/Factory_runtime/../secrets.glb"), /unsafe|unknown/i);
    assert.throws(() => resolveCadGlbFetchUrl("/vault/other.glb"), /unknown/i);
  });
});

describe("Factory GLB integrity", () => {
  test("source bytes still match the Gate 1 Factory hash", async () => {
    const bytes = await readFile(FACTORY_CRCI_GLB_URI);
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(digest, FACTORY_CRCI_GLB_SHA256);
    assert.equal(CRCI_QUAD_SITE_V2.provenanceHash, "7ade3e636f6822a98c38e24ebd836cd809dbcd3883c8a1e568837c2202af0291");
  });
});

describe("CRCI campus CAD mount", () => {
  test("hydrates four DEC_11 placements that share one fetch URL", async () => {
    const bundle = await adaptSiteV2ForViewport(
      CRCI_QUAD_SITE_V2,
      createCaseDocResolver([], async () => loadSyntheticRoom())
    );
    assert.equal(bundle.cadGlbPlans.length, 4);
    const urls = bundle.cadGlbPlans.map((plan) => resolveCadGlbFetchUrl(plan.glbUri));
    assert.deepEqual(new Set(urls), new Set([FACTORY_CRCI_GLB_FETCH_PATH]));
    const byZone = new Map(bundle.cadGlbPlans.map((plan) => [plan.zoneId, plan]));
    assert.deepEqual(byZone.get("dorm_nw")?.positionM, [-17.1232, 0, -16]);
    assert.deepEqual(byZone.get("dorm_ne")?.positionM, [26.8768, 0, -16]);
    assert.deepEqual(byZone.get("dorm_sw")?.positionM, [-17.1232, 0, 16]);
    assert.deepEqual(byZone.get("dorm_se")?.positionM, [26.8768, 0, 16]);
    assert.ok(bundle.cadGlbPlans.every((plan) => plan.rotationYRad === 0));
    assert.ok(bundle.cadGlbPlans.every((plan) => plan.unitNormalization === "LEGACY_MM_SCALE_0_001"));
  });

  test("applies millimeter scale once and clones share geometry buffers", async () => {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const bytes = await readFile(FACTORY_CRCI_GLB_URI);
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
    const source = gltf.scene;
    applyLegacyMmScaleOnce(source);
    markSharedCadBuffers(source);

    const box = new THREE.Box3().setFromObject(source);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.x - 16.764) <= 0.35, `width ${size.x}`);
    assert.ok(Math.abs(size.z - 27.305) <= 0.35, `length ${size.z}`);
    assert.ok(Math.abs(size.y - 9.227) <= 0.35, `height ${size.y}`);

    const clones = ["dorm_nw", "dorm_ne", "dorm_sw", "dorm_se"].map((zoneId) => cloneSharedCadAsset(source, zoneId));
    const sourceGeom = new Set<THREE.BufferGeometry>();
    source.traverse((obj) => {
      if (obj instanceof THREE.Mesh) sourceGeom.add(obj.geometry);
    });
    for (const clone of clones) {
      clone.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          assert.equal(sourceGeom.has(obj.geometry), true);
          assert.equal(obj.geometry.userData.sharedAsset, true);
        }
      });
    }
    assert.equal(clones.length, 4);
  });
});

describe("viewport scope", () => {
  test("defaults to the v1 room and mounts campus only when selected", async () => {
    assert.equal(DEFAULT_VIEWPORT_SCOPE, "room");
    const room = await loadSyntheticRoom();
    const hydrated = await hydrateCrciCadPlans(room);
    assert.equal(hydrated.length, 4);
    assert.deepEqual(cadPlansForScope("room", hydrated), []);
    assert.equal(cadPlansForScope("campus", hydrated).length, 4);
  });

  test("hydrates CAD plans from the in-memory case document", async () => {
    const room = await loadSyntheticRoom();
    const hydrated = await hydrateCrciCadPlans(room);
    assert.equal(hydrated.every((plan) => plan.glbUri === FACTORY_CRCI_GLB_URI), true);
    assert.equal(
      hydrated.every((plan) => resolveCadGlbFetchUrl(plan.glbUri) === FACTORY_CRCI_GLB_FETCH_PATH),
      true
    );
  });

  test("retains room scope when CAD hydration or GLB loading fails", () => {
    assert.equal(retainRoomOnCadFailure("campus"), "room");
    assert.equal(retainRoomOnCadFailure("room"), "room");
  });
});

describe("shared CAD asset ownership", () => {
  test("reuses one source across transitions and disposes shared buffers once", async () => {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const bytes = await readFile(FACTORY_CRCI_GLB_URI);
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
    const owner = new SharedCadAssetOwner();
    owner.hold(gltf.scene);

    const first = ["dorm_nw", "dorm_ne", "dorm_sw", "dorm_se"].map((zoneId) => owner.clone(zoneId));
    const sourceGeom = new Set<THREE.BufferGeometry>();
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) sourceGeom.add(obj.geometry);
    });
    owner.releaseClones(first);

    const second = ["dorm_nw", "dorm_ne", "dorm_sw", "dorm_se"].map((zoneId) => owner.clone(zoneId));
    for (const clone of second) {
      clone.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          assert.equal(sourceGeom.has(obj.geometry), true);
        }
      });
    }
    assert.equal(owner.sourceIdentity(), gltf.scene);
    owner.releaseClones(second);

    let disposeCount = 0;
    for (const geom of sourceGeom) {
      const original = geom.dispose.bind(geom);
      geom.dispose = () => {
        disposeCount += 1;
        original();
      };
    }
    owner.dispose();
    assert.equal(disposeCount, sourceGeom.size);
    owner.dispose();
    assert.equal(disposeCount, sourceGeom.size);
  });
});

