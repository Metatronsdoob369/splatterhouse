import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { AssetPalette, AssetType, AssetVariant, PALETTE_SWATCHES } from "./types";
import { loadCustomDataTexture, loadPbrMaterialSet } from "./pbrLibrary";

THREE.Cache.enabled = true;

export interface BundledModelSpec {
  id: string;
  name: string;
  author: string;
  sourceUrl: string;
  license: "CC0 1.0";
  url: string;
  assetType: AssetType;
  variants: AssetVariant[];
  /** Target uniform scale applied to raw GLTF meters to match natural real-world size */
  uniformScale: number;
  /** Y rotation offset in radians so the model faces +Z cleanly */
  frontRotationY: number;
  /** Expected normalized bounding dimensions [width, height, depth] in meters */
  normalizedSize: [number, number, number];
  /** Rule deciding which child meshes accept finish/palette overrides */
  finishTarget: "all-upholstery" | "pot-only";
}

export const BUNDLED_MODELS: BundledModelSpec[] = [
  {
    id: "ph-sofa-01",
    name: "Sofa 01 (Upholstered)",
    author: "Kirill Sannikov",
    sourceUrl: "https://polyhaven.com/a/Sofa_01",
    license: "CC0 1.0",
    url: "/models/Sofa_01/Sofa_01_1k.gltf",
    assetType: "sofa",
    variants: ["standard", "classic"],
    uniformScale: 1.24,
    frontRotationY: 0,
    normalizedSize: [1.95, 0.99, 0.82],
    finishTarget: "all-upholstery",
  },
  {
    id: "ph-sofa-02",
    name: "Sofa 02 (Tufted Leather)",
    author: "Kirill Sannikov",
    sourceUrl: "https://polyhaven.com/a/sofa_02",
    license: "CC0 1.0",
    url: "/models/sofa_02/sofa_02_1k.gltf",
    assetType: "sofa",
    variants: ["modern"],
    uniformScale: 1.04,
    frontRotationY: 0,
    normalizedSize: [1.88, 0.74, 0.85],
    finishTarget: "all-upholstery",
  },
  {
    id: "ph-potted-plant-01",
    name: "Potted Plant 01 (Tall Urn)",
    author: "Rico Cilliers",
    sourceUrl: "https://polyhaven.com/a/potted_plant_01",
    license: "CC0 1.0",
    url: "/models/potted_plant_01/potted_plant_01_1k.gltf",
    assetType: "plant",
    variants: ["standard", "classic"],
    uniformScale: 1.0,
    frontRotationY: 0,
    normalizedSize: [0.59, 1.34, 0.63],
    finishTarget: "pot-only",
  },
  {
    id: "ph-potted-plant-02",
    name: "Potted Plant 02 (Broadleaf Clay)",
    author: "Rico Cilliers",
    sourceUrl: "https://polyhaven.com/a/potted_plant_02",
    license: "CC0 1.0",
    url: "/models/potted_plant_02/potted_plant_02_1k.gltf",
    assetType: "plant",
    variants: ["modern", "minimal"],
    uniformScale: 1.08,
    frontRotationY: 0,
    normalizedSize: [0.76, 0.68, 0.7],
    finishTarget: "pot-only",
  },
];

export type ModelLoadState = "idle" | "loading" | "ready" | "error";

export interface ModelStatusSnapshot {
  id: string;
  name: string;
  state: ModelLoadState;
  error?: string;
}

interface CachedModelEntry {
  spec: BundledModelSpec;
  state: ModelLoadState;
  template: THREE.Group | null;
  measuredSize: [number, number, number];
  error?: string;
}

const modelCache = new Map<string, CachedModelEntry>();
const listeners = new Set<() => void>();
const gltfLoader = new GLTFLoader();

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function subscribeModelStatus(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getAllModelStatuses(): ModelStatusSnapshot[] {
  return BUNDLED_MODELS.map((spec) => {
    const entry = modelCache.get(spec.id);
    return {
      id: spec.id,
      name: spec.name,
      state: entry?.state ?? "idle",
      error: entry?.error,
    };
  });
}

export function resolveModelSpec(assetType: AssetType, variant: AssetVariant): BundledModelSpec | null {
  return (
    BUNDLED_MODELS.find((m) => m.assetType === assetType && m.variants.includes(variant)) ?? null
  );
}

export function getNormalizedModelSize(
  assetType: AssetType,
  variant: AssetVariant
): [number, number, number] | null {
  const spec = resolveModelSpec(assetType, variant);
  if (!spec) return null;
  const cached = modelCache.get(spec.id);
  return cached?.measuredSize ?? spec.normalizedSize;
}

/**
 * Initiates or retrieves a cached normalized GLTF template for the given model spec.
 * Guarantees bottom-center grounding at y = 0, facing +Z, shadows enabled, and shared resource tagging.
 */
export function requestBundledModel(spec: BundledModelSpec, maxAniso = 8): CachedModelEntry {
  const existing = modelCache.get(spec.id);
  if (existing && (existing.state === "loading" || existing.state === "ready")) {
    return existing;
  }

  const entry: CachedModelEntry = {
    spec,
    state: "loading",
    template: null,
    measuredSize: [...spec.normalizedSize],
  };
  modelCache.set(spec.id, entry);
  notifyListeners();

  gltfLoader.load(
    spec.url,
    (gltf) => {
      try {
        const rawRoot = gltf.scene;
        rawRoot.updateMatrixWorld(true);

        // Apply configured front rotation and uniform metric scale
        const holder = new THREE.Group();
        holder.name = `ModelTemplate_${spec.id}`;
        rawRoot.rotation.y += spec.frontRotationY;
        rawRoot.scale.multiplyScalar(spec.uniformScale);
        holder.add(rawRoot);
        holder.updateMatrixWorld(true);

        // Compute exact bounding box and ground bottom-center at (0, 0, 0)
        const box = new THREE.Box3().setFromObject(holder);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        rawRoot.position.x -= center.x;
        rawRoot.position.z -= center.z;
        rawRoot.position.y -= box.min.y;
        holder.updateMatrixWorld(true);

        // Configure shadows, color spaces, texture anisotropy, and realistic indoor PBR response
        holder.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.geometry.userData.sharedAsset = true;

            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const meshNameLower = (obj.name || "").toLowerCase();

            for (const mat of mats) {
              if (!mat) continue;
              const matNameLower = (mat.name || "").toLowerCase();
              const isLeaf =
                meshNameLower.includes("leaf") ||
                meshNameLower.includes("leaves") ||
                matNameLower.includes("leaf") ||
                matNameLower.includes("leaves");

              if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
                if (mat.map) {
                  mat.map.colorSpace = THREE.SRGBColorSpace;
                  mat.map.anisotropy = maxAniso;
                  mat.map.userData.sharedAsset = true;
                }
                if (mat.normalMap) {
                  mat.normalMap.anisotropy = maxAniso;
                  mat.normalMap.userData.sharedAsset = true;
                  mat.normalScale.set(0.85, 0.85);
                }
                if (mat.roughnessMap) {
                  mat.roughnessMap.anisotropy = maxAniso;
                  mat.roughnessMap.userData.sharedAsset = true;
                }
                if (mat.metalnessMap) {
                  mat.metalnessMap.anisotropy = maxAniso;
                  mat.metalnessMap.userData.sharedAsset = true;
                }
                if (mat.aoMap) {
                  mat.aoMap.userData.sharedAsset = true;
                }

                // Balanced indoor IBL intensity so fabrics, foliage, and terracotta look grounded
                mat.envMapIntensity = isLeaf ? 0.45 : 0.6;
                if (isLeaf) {
                  mat.side = THREE.DoubleSide;
                  // Natural matte-waxy foliage roughness
                  mat.roughness = Math.max(mat.roughness, 0.52);
                }
                mat.needsUpdate = true;
              }
            }
          }
        });

        entry.template = holder;
        entry.measuredSize = [
          Number(size.x.toFixed(2)),
          Number(size.y.toFixed(2)),
          Number(size.z.toFixed(2)),
        ];
        entry.state = "ready";
        entry.error = undefined;
        notifyListeners();
      } catch (err: any) {
        entry.state = "error";
        entry.error = err?.message || `Failed to normalize model ${spec.name}.`;
        notifyListeners();
      }
    },
    undefined,
    (err: any) => {
      entry.state = "error";
      entry.error =
        err?.message || `Could not load ${spec.name} (${spec.url}). Falling back to proxy geometry.`;
      notifyListeners();
    }
  );

  return entry;
}

export function retryFailedModels(maxAniso = 8) {
  for (const spec of BUNDLED_MODELS) {
    const entry = modelCache.get(spec.id);
    if (entry?.state === "error") {
      modelCache.delete(spec.id);
      requestBundledModel(spec, maxAniso);
    }
  }
}

function shouldTargetMeshForFinish(
  spec: BundledModelSpec,
  meshName: string,
  matName: string
): boolean {
  const m = meshName.toLowerCase();
  const mt = matName.toLowerCase();

  if (spec.finishTarget === "pot-only") {
    // Only tint/re-finish the planter pot itself — never leaves, stems, pebbles, or soil!
    if (
      m.includes("leaf") ||
      m.includes("leaves") ||
      m.includes("stem") ||
      m.includes("pebble") ||
      m.includes("dirt") ||
      mt.includes("leaf") ||
      mt.includes("leaves")
    ) {
      return false;
    }
    return m.includes("pot") || m.includes("circle.002") || m === "circle" || mt.includes("pot");
  }

  // Upholstery furniture (Sofa_01, sofa_02)
  return true;
}

/**
 * Clones a cached normalized GLTF model for an individual scene asset instance,
 * cloning materials per instance so finish/palette/PBR overrides stay isolated
 * and target only the appropriate surfaces while retaining original maps and seams.
 */
export function instantiateBundledModel(
  spec: BundledModelSpec,
  opts: {
    entityId: string;
    palette: AssetPalette;
    pbrMaterialId?: string;
    customTexUrl?: string;
    maxAniso?: number;
  }
): { group: THREE.Group; size: [number, number, number] } | null {
  const entry = requestBundledModel(spec, opts.maxAniso ?? 8);
  if (entry.state !== "ready" || !entry.template) return null;

  const clone = entry.template.clone(true);
  const swatch = PALETTE_SWATCHES.find((p) => p.id === opts.palette) ?? PALETTE_SWATCHES[0];
  const hasPaletteOverride = opts.palette !== "neutral";
  const pbrOverride = opts.pbrMaterialId ? loadPbrMaterialSet(opts.pbrMaterialId, opts.maxAniso ?? 8) : null;
  const customTex = opts.customTexUrl
    ? loadCustomDataTexture(opts.customTexUrl, [2.2, 2.2], opts.maxAniso ?? 8)
    : null;

  clone.traverse((obj) => {
    obj.userData.entityKind = "asset";
    obj.userData.entityId = opts.entityId;
    obj.userData.modelId = spec.id;

    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;

      const cloneMat = (orig: THREE.Material): THREE.Material => {
        const cloned = orig.clone();
        cloned.userData.isInstanceClone = true;

        if (
          (cloned instanceof THREE.MeshStandardMaterial ||
            cloned instanceof THREE.MeshPhysicalMaterial) &&
          shouldTargetMeshForFinish(spec, obj.name || "", orig.name || "")
        ) {
          if (customTex) {
            cloned.map = customTex;
            cloned.color.setHex(0xffffff);
            cloned.needsUpdate = true;
          } else if (pbrOverride && pbrOverride.map) {
            cloned.map = pbrOverride.map;
            if (pbrOverride.normalMap) {
              cloned.normalMap = pbrOverride.normalMap;
              cloned.normalScale.set(
                Math.min(0.65, pbrOverride.preset.normalScale),
                Math.min(0.65, pbrOverride.preset.normalScale)
              );
            }
            if (pbrOverride.roughnessMap) {
              cloned.roughnessMap = pbrOverride.roughnessMap;
              cloned.roughness = 1.0;
            }
            cloned.color.setHex(0xffffff);
            cloned.needsUpdate = true;
          } else if (hasPaletteOverride) {
            // Subtle realistic tinting that preserves original scanned seams, folds, and wood grain
            const tint = new THREE.Color(swatch.primary);
            if (spec.finishTarget === "pot-only") {
              cloned.color.copy(new THREE.Color(0xffffff).lerp(tint, 0.72));
            } else {
              cloned.color.copy(new THREE.Color(0xffffff).lerp(tint, 0.65));
            }
            cloned.needsUpdate = true;
          }
        }
        return cloned;
      };

      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(cloneMat);
      } else if (obj.material) {
        obj.material = cloneMat(obj.material);
      }
    }
  });

  return { group: clone, size: entry.measuredSize };
}
