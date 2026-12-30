import * as THREE from "three";
import { FACTORY_CRCI_GLB_URI } from "./crciQuad.site";

export const FACTORY_CRCI_GLB_SHA256 =
  "41d6c7fd65d4ddd5f3d6411c459c76f56204c49289c5356a08d7dc986a034126";
export const FACTORY_CRCI_GLB_FETCH_PATH = "/assets/factory/CRCI_DORM_UNIT.glb";
export const LEGACY_MM_SCALE = 0.001;

const UNSAFE_URI = /(?:^file:)|(?:\.\.)|(?:\\)/i;

/** Maps the Gate 1 Factory fixture URI onto the read-only browser asset route. */
export function resolveCadGlbFetchUrl(uri: string): string {
  if (typeof uri !== "string" || uri.trim().length === 0 || UNSAFE_URI.test(uri)) {
    throw new Error(`Unsafe CAD GLB URI '${String(uri)}'.`);
  }
  if (uri === FACTORY_CRCI_GLB_URI || uri === FACTORY_CRCI_GLB_FETCH_PATH) {
    return FACTORY_CRCI_GLB_FETCH_PATH;
  }
  throw new Error(`Unknown CAD GLB URI '${uri}'.`);
}

/** Applies LEGACY_MM_SCALE_0_001 once on the loaded Factory root. */
export function applyLegacyMmScaleOnce(root: THREE.Object3D): void {
  if (root.userData.legacyMmScaled === true) {
    throw new Error("Millimeter scale was already applied.");
  }
  root.scale.setScalar(LEGACY_MM_SCALE);
  root.userData.legacyMmScaled = true;
  root.updateMatrixWorld(true);
}

export function markSharedCadBuffers(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
      obj.geometry.userData.sharedAsset = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat) mat.userData.sharedAsset = true;
      }
    }
  });
}

/** Clone that keeps the source geometry and material buffers. */
export function cloneSharedCadAsset(source: THREE.Object3D, zoneId: string): THREE.Object3D {
  const clone = source.clone(true);
  clone.name = zoneId;
  clone.userData.zoneId = zoneId;
  clone.userData.sharedAsset = true;
  markSharedCadBuffers(clone);
  return clone;
}
