import * as THREE from "three";
import { FloorFinish, WallFinish } from "./types";

export type PbrCategory = "floor" | "wall" | "surface";

export interface PbrMaterialPreset {
  id: string;
  name: string;
  category: PbrCategory;
  source: "Poly Haven CC0";
  polyHavenId: string;
  thumbnail: string;
  diffUrl: string;
  norUrl: string;
  roughUrl: string;
  repeat: [number, number];
  defaultRoughness: number;
  normalScale: number;
  tintHex?: string;
  clearcoat?: number;
  sheen?: number;
  envMapIntensity?: number;
  useRoughnessMap?: boolean;
}

const PH_BASE = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k";
const PH_THUMB = "https://cdn.polyhaven.com/asset_img/thumbs";

function makePreset(
  id: string,
  name: string,
  category: PbrCategory,
  polyHavenId: string,
  opts: {
    diffSuffix?: string;
    repeat?: [number, number];
    defaultRoughness?: number;
    normalScale?: number;
    tintHex?: string;
    clearcoat?: number;
    sheen?: number;
    envMapIntensity?: number;
    useRoughnessMap?: boolean;
  } = {}
): PbrMaterialPreset {
  const diffSuffix = opts.diffSuffix ?? "diff";
  return {
    id,
    name,
    category,
    source: "Poly Haven CC0",
    polyHavenId,
    thumbnail: `${PH_THUMB}/${polyHavenId}.png?width=160&height=160`,
    diffUrl: `${PH_BASE}/${polyHavenId}/${polyHavenId}_${diffSuffix}_1k.jpg`,
    norUrl: `${PH_BASE}/${polyHavenId}/${polyHavenId}_nor_gl_1k.jpg`,
    roughUrl: `${PH_BASE}/${polyHavenId}/${polyHavenId}_rough_1k.jpg`,
    repeat: opts.repeat ?? [2.4, 2.4],
    defaultRoughness: opts.defaultRoughness ?? 0.78,
    normalScale: opts.normalScale ?? 0.4,
    tintHex: opts.tintHex,
    clearcoat: opts.clearcoat,
    sheen: opts.sheen,
    envMapIntensity: opts.envMapIntensity,
    useRoughnessMap: opts.useRoughnessMap,
  };
}

/**
 * Curated CC0 Photogrammetry PBR Material Library (Poly Haven 1K Albedo + OpenGL Normal + Roughness).
 * All URLs serve with Access-Control-Allow-Origin: * and degrade gracefully to procedural canvas PBR maps.
 */
export const PBR_LIBRARY: PbrMaterialPreset[] = [
  // FLOORS (calibrated for natural satin-matte indoor reflection without wet/plastic sheen)
  makePreset("ph-oak-planks", "European Oak Planks", "floor", "laminate_floor_02", {
    repeat: [2.2, 2.2],
    defaultRoughness: 0.76,
    normalScale: 0.28,
    clearcoat: 0,
    envMapIntensity: 0.32,
    useRoughnessMap: false,
  }),
  makePreset("ph-herringbone", "Walnut Herringbone", "floor", "herringbone_parquet", {
    repeat: [2.4, 2.4],
    defaultRoughness: 0.68,
    normalScale: 0.34,
    tintHex: "#C7A688",
    clearcoat: 0,
    envMapIntensity: 0.35,
    useRoughnessMap: false,
  }),
  makePreset("ph-wood-deck", "Reclaimed Timber Planks", "floor", "wood_floor_deck", {
    repeat: [2.2, 2.2],
    defaultRoughness: 0.82,
    normalScale: 0.42,
    envMapIntensity: 0.28,
  }),
  makePreset("ph-concrete", "Troweled Concrete", "floor", "concrete_floor_02", {
    repeat: [2.0, 2.0],
    defaultRoughness: 0.84,
    normalScale: 0.36,
    envMapIntensity: 0.28,
  }),
  makePreset("ph-stone-tile", "Architectural Stone Tile", "floor", "floor_tiles_06", {
    repeat: [2.6, 2.6],
    defaultRoughness: 0.62,
    normalScale: 0.36,
    clearcoat: 0.04,
    envMapIntensity: 0.36,
  }),
  makePreset("ph-marble-floor", "Honed Travertine Marble", "floor", "marble_01", {
    repeat: [2.0, 2.0],
    defaultRoughness: 0.44,
    normalScale: 0.25,
    clearcoat: 0.14,
    envMapIntensity: 0.45,
  }),
  makePreset("ph-carpet-weave", "Woven Low-Pile Carpet", "floor", "dirty_carpet", {
    repeat: [3.0, 3.0],
    defaultRoughness: 0.96,
    normalScale: 0.48,
    tintHex: "#DDD7CE",
    sheen: 0.35,
    envMapIntensity: 0.22,
  }),

  // WALLS
  makePreset("ph-warm-plaster", "Warm Venetian Plaster", "wall", "beige_wall_001", {
    repeat: [1.8, 1.4],
    defaultRoughness: 0.9,
    normalScale: 0.24,
    tintHex: "#F2EDE4",
    envMapIntensity: 0.26,
  }),
  makePreset("ph-white-plaster", "Gallery White Plaster", "wall", "white_plaster_02", {
    repeat: [1.8, 1.4],
    defaultRoughness: 0.88,
    normalScale: 0.22,
    tintHex: "#F5F6F7",
    envMapIntensity: 0.26,
  }),
  makePreset("ph-charcoal-plaster", "Architectural Charcoal", "wall", "grey_plaster", {
    repeat: [1.8, 1.4],
    defaultRoughness: 0.88,
    normalScale: 0.28,
    tintHex: "#555B64",
    envMapIntensity: 0.26,
  }),
  makePreset("ph-sage-plaster", "Muted Sage Plaster", "wall", "plastered_wall", {
    repeat: [1.8, 1.4],
    defaultRoughness: 0.9,
    normalScale: 0.25,
    tintHex: "#C6D0C0",
    envMapIntensity: 0.26,
  }),
  makePreset("ph-red-brick", "Exposed Red Brick", "wall", "red_brick", {
    repeat: [2.2, 1.8],
    defaultRoughness: 0.92,
    normalScale: 0.62,
    envMapIntensity: 0.26,
  }),
  makePreset("ph-wood-paneling", "Aged Timber Paneling", "wall", "wood_cabinet_worn_long", {
    repeat: [2.0, 1.5],
    defaultRoughness: 0.78,
    normalScale: 0.42,
    envMapIntensity: 0.32,
  }),

  // FURNITURE & UPHOLSTERY SURFACES
  makePreset("ph-walnut-veneer", "American Walnut Veneer", "surface", "american_walnut_veneer", {
    repeat: [1.6, 1.6],
    defaultRoughness: 0.58,
    normalScale: 0.36,
    clearcoat: 0.06,
    envMapIntensity: 0.42,
  }),
  makePreset("ph-brown-leather", "Distressed Saddle Leather", "surface", "brown_leather", {
    diffSuffix: "albedo",
    repeat: [2.2, 2.2],
    defaultRoughness: 0.56,
    normalScale: 0.48,
    clearcoat: 0.08,
    envMapIntensity: 0.45,
  }),
  makePreset("ph-wool-fabric", "Heavy Woven Wool", "surface", "caban", {
    repeat: [3.4, 3.4],
    defaultRoughness: 0.94,
    normalScale: 0.48,
    sheen: 0.45,
    envMapIntensity: 0.34,
  }),
  makePreset("ph-linen-cotton", "Soft Cotton Linen", "surface", "cotton_jersey", {
    repeat: [3.6, 3.6],
    defaultRoughness: 0.92,
    normalScale: 0.4,
    sheen: 0.4,
    envMapIntensity: 0.34,
  }),
  makePreset("ph-marble-surface", "Veined Stone Marble", "surface", "marble_01", {
    repeat: [1.4, 1.4],
    defaultRoughness: 0.38,
    normalScale: 0.24,
    clearcoat: 0.2,
    envMapIntensity: 0.5,
  }),
];

export const DEFAULT_FLOOR_PBR_MAP: Record<FloorFinish, string> = {
  oak: "ph-oak-planks",
  walnut: "ph-herringbone",
  concrete: "ph-concrete",
  tile: "ph-stone-tile",
  carpet: "ph-carpet-weave",
};

export const DEFAULT_WALL_PBR_MAP: Record<WallFinish, string> = {
  "warm-plaster": "ph-warm-plaster",
  "cool-white": "ph-white-plaster",
  charcoal: "ph-charcoal-plaster",
  sage: "ph-sage-plaster",
  brick: "ph-red-brick",
};

export const HDRI_STUDIO_URL =
  "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/brown_photostudio_02_1k.hdr";

export interface LoadedPbrSet {
  preset: PbrMaterialPreset;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  ready: boolean;
}

const pbrCache = new Map<string, LoadedPbrSet>();
const customTexCache = new Map<string, THREE.Texture>();
const listeners = new Set<() => void>();
const loader = new THREE.TextureLoader();
loader.setCrossOrigin("anonymous");

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function subscribePbrReady(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getPbrPresetById(id?: string): PbrMaterialPreset | undefined {
  if (!id) return undefined;
  return PBR_LIBRARY.find((p) => p.id === id);
}

function configureLoadedTex(
  tex: THREE.Texture,
  isColor: boolean,
  repeat: [number, number],
  maxAniso: number
) {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = maxAniso;
  tex.userData.sharedAsset = true;
  tex.needsUpdate = true;
}

/**
 * Initiates or returns cached 1K CC0 Photogrammetry PBR textures (Diffuse + Normal + Roughness).
 * Automatically fires subscribed viewport callbacks as soon as maps finish downloading.
 */
export function loadPbrMaterialSet(id: string, maxAniso = 8): LoadedPbrSet | null {
  const preset = getPbrPresetById(id);
  if (!preset) return null;

  const existing = pbrCache.get(id);
  if (existing) return existing;

  const entry: LoadedPbrSet = {
    preset,
    map: null,
    normalMap: null,
    roughnessMap: null,
    ready: false,
  };
  pbrCache.set(id, entry);

  let loadedCount = 0;
  const onOneLoaded = () => {
    loadedCount += 1;
    if (loadedCount >= 1) entry.ready = true;
    notifyListeners();
  };

  loader.load(
    preset.diffUrl,
    (tex) => {
      configureLoadedTex(tex, true, preset.repeat, maxAniso);
      entry.map = tex;
      onOneLoaded();
    },
    undefined,
    () => {
      // Fall back quietly to procedural texture
    }
  );

  loader.load(
    preset.norUrl,
    (tex) => {
      configureLoadedTex(tex, false, preset.repeat, maxAniso);
      entry.normalMap = tex;
      onOneLoaded();
    },
    undefined,
    () => {}
  );

  loader.load(
    preset.roughUrl,
    (tex) => {
      configureLoadedTex(tex, false, preset.repeat, maxAniso);
      entry.roughnessMap = tex;
      onOneLoaded();
    },
    undefined,
    () => {}
  );

  return entry;
}

/**
 * Loads a user-uploaded custom image (data URL) as a tileable PBR albedo texture.
 */
export function loadCustomDataTexture(
  dataUrl: string,
  repeat: [number, number] = [2.5, 2.5],
  maxAniso = 8
): THREE.Texture {
  const key = `${dataUrl.slice(0, 64)}:${repeat[0]}:${repeat[1]}`;
  const existing = customTexCache.get(key);
  if (existing) return existing;

  const tex = loader.load(dataUrl, () => {
    configureLoadedTex(tex, true, repeat, maxAniso);
    notifyListeners();
  });
  configureLoadedTex(tex, true, repeat, maxAniso);
  customTexCache.set(key, tex);
  return tex;
}
