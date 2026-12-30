import * as THREE from "three";
import type { CaseDocument } from "../types";
import { CRCI_QUAD_SITE_V2, FACTORY_CRCI_GLB_URI } from "./crciQuad.site";
import { adaptSiteV2ForViewport, createCaseDocResolver } from "./siteAdapter";
import type { CadGlbIngestPlan } from "./siteTypes";

export const FACTORY_CRCI_GLB_SHA256 =
  "41d6c7fd65d4ddd5f3d6411c459c76f56204c49289c5356a08d7dc986a034126";
export const FACTORY_CRCI_GLB_FETCH_PATH = "/assets/factory/CRCI_DORM_UNIT.glb";
export const LEGACY_MM_SCALE = 0.001;
export const DEFAULT_VIEWPORT_SCOPE: ViewportScope = "room";

export type ViewportScope = "room" | "campus";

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

export function cadPlansForScope(
  scope: ViewportScope,
  hydrated: readonly CadGlbIngestPlan[]
): readonly CadGlbIngestPlan[] {
  return scope === "campus" ? hydrated : [];
}

export function retainRoomOnCadFailure(_scope: ViewportScope): ViewportScope {
  return "room";
}

export async function hydrateCrciCadPlans(room: CaseDocument): Promise<CadGlbIngestPlan[]> {
  const bundle = await adaptSiteV2ForViewport(
    CRCI_QUAD_SITE_V2,
    createCaseDocResolver([], async () => room)
  );
  return [...bundle.cadGlbPlans];
}

/** Owns the loaded Factory GLB buffers for the viewport lifetime. */
export class SharedCadAssetOwner {
  private source: THREE.Object3D | null = null;
  private disposed = false;

  hold(source: THREE.Object3D): void {
    if (this.disposed) {
      throw new Error("Shared CAD asset owner was already disposed.");
    }
    if (this.source && this.source !== source) {
      throw new Error("Shared CAD asset owner already holds a source.");
    }
    if (source.userData.legacyMmScaled !== true) {
      applyLegacyMmScaleOnce(source);
    }
    markSharedCadBuffers(source);
    this.source = source;
  }

  clone(zoneId: string): THREE.Object3D {
    if (!this.source) {
      throw new Error("Shared CAD asset owner has no source.");
    }
    return cloneSharedCadAsset(this.source, zoneId);
  }

  releaseClones(clones: readonly THREE.Object3D[]): void {
    for (const clone of clones) {
      clone.parent?.remove(clone);
    }
  }

  sourceIdentity(): THREE.Object3D | null {
    return this.source;
  }

  dispose(): void {
    if (this.disposed || !this.source) {
      this.disposed = true;
      this.source = null;
      return;
    }
    this.source.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          mat?.dispose();
        }
      }
    });
    this.source = null;
    this.disposed = true;
  }
}
