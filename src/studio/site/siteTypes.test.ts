import assert from "node:assert/strict";
import { test } from "node:test";
import { formatScaleProvenance, type ScaleProvenance } from "../types";
import type { SiteStructure, TerrainLayer } from "./siteTypes";

const structure: SiteStructure = {
  zoneId: "z",
  localOffsetM: [0, 0, 0],
  rotationYRad: 0,
  freecadMasterGlbUri: "/vault/z.glb",
  unitNormalization: "BAKED_METERS_GLTF2",
  instancingStrategy: "SHARED_ASSET_GROUP_CLONE",
};

const flatPad: TerrainLayer = { sourceKind: "flat_pad" };

// @ts-expect-error non-flat terrain needs assetUri
const sagaWithoutAsset: TerrainLayer = { sourceKind: "saga_mesh" };

// @ts-expect-error unitNormalization and instancingStrategy are required
const missingRequired: SiteStructure = { zoneId: "z", localOffsetM: [0, 0, 0], rotationYRad: 0 };

// @ts-expect-error raw feet are not a CAD source unit
const feet: SiteStructure = { ...structure, sourceUnits: "foot" };

// @ts-expect-error spec field renamed to freecadMasterGlbUri
const specGlb: SiteStructure = { ...structure, glbUri: "/vault/z.glb" };

// @ts-expect-error localOffsetM is a 3-tuple
const twoValueOffset: SiteStructure = { ...structure, localOffsetM: [16, 17] };

test("type fixtures compile as intended", () => {
  assert.ok([structure, flatPad, sagaWithoutAsset, missingRequired, feet, specGlb, twoValueOffset].length === 7);
});

test("formatScaleProvenance labels every ScaleProvenance member", () => {
  const all: Record<ScaleProvenance, true> = {
    "template-default": true,
    "user-entered": true,
    "ai-estimated": true,
    calibrated: true,
    "cad-verified": true,
  };
  const labels = (Object.keys(all) as ScaleProvenance[]).map((p) => formatScaleProvenance(p));
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(formatScaleProvenance("cad-verified"), "CAD-verified (bbox-gated)");
});
