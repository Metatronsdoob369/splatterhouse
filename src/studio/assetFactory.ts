import * as THREE from "three";
import {
  AssetPalette,
  ChalkOutline3D,
  EvidenceMarker3D,
  MeasurementRecord,
  PALETTE_SWATCHES,
  PoliceTapeSpan,
  SceneAsset,
  SpatialPin3D,
  TrajectoryRod3D,
} from "./types";
import {
  getChalkOutlineTexture,
  getContactShadowTexture,
  getEvidenceMarkerTexture,
  getFabricTexture,
  getPoliceTapeTexture,
} from "./textures";
import { loadCustomDataTexture, loadPbrMaterialSet } from "./pbrLibrary";
import {
  instantiateBundledModel,
  requestBundledModel,
  resolveModelSpec,
} from "./modelLibrary";

function getPaletteColors(palette: AssetPalette) {
  const entry = PALETTE_SWATCHES.find((p) => p.id === palette) ?? PALETTE_SWATCHES[0];
  return {
    primary: new THREE.Color(entry.primary),
    secondary: new THREE.Color(entry.secondary),
    accent: new THREE.Color(entry.accent),
    primaryHex: entry.primary,
    secondaryHex: entry.secondary,
  };
}

function addContactShadow(parent: THREE.Group, width: number, depth: number, opacity = 0.42) {
  const mat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.22, depth * 1.22), mat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
  shadow.userData.excludeFromSplat = true;
  shadow.userData.nonInteractive = true;
  parent.add(shadow);
}

function makeMesh(
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true
): THREE.Mesh {
  const m = new THREE.Mesh(geom, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  return m;
}

/**
 * Builds a multi-part photorealistic PBR furniture or fixture THREE.Group
 * grounded at bottom-center (y = 0) with generalized-first geometry and swappable style variants.
 */
export function buildModularAssetGroup(asset: SceneAsset, maxAniso = 8): THREE.Group {
  const group = new THREE.Group();
  group.name = asset.label;
  group.userData.entityKind = "asset";
  group.userData.entityId = asset.id;

  // Use real bundled CC0 GLTF/GLB 3D models where available (upholstered sofa & potted plants)
  const modelSpec = resolveModelSpec(asset.assetType, asset.variant);
  if (modelSpec) {
    const entry = requestBundledModel(modelSpec, maxAniso);
    if (entry.state === "ready") {
      const inst = instantiateBundledModel(modelSpec, {
        entityId: asset.id,
        palette: asset.palette,
        pbrMaterialId: asset.pbrMaterialId,
        customTexUrl: asset.customTexUrl,
        maxAniso,
      });
      if (inst) {
        group.add(inst.group);
        addContactShadow(
          group,
          inst.size[0],
          inst.size[2],
          asset.assetType === "plant" ? 0.34 : 0.42
        );
        group.userData.modelId = modelSpec.id;
        group.userData.modelState = "ready";
        group.position.set(...asset.position);
        group.rotation.y = asset.rotationY;
        group.scale.set(...asset.scale);
        return group;
      }
    } else if (entry.state === "loading") {
      const [mw, mh, md] = modelSpec.normalizedSize;
      const proxyMat = new THREE.MeshStandardMaterial({
        color: 0x64748b,
        roughness: 0.7,
        metalness: 0.05,
        transparent: true,
        opacity: 0.32,
      });
      const proxy = makeMesh(new THREE.BoxGeometry(mw, mh, md), proxyMat, 0, mh / 2, 0, false);
      proxy.userData.entityKind = "asset";
      proxy.userData.entityId = asset.id;
      proxy.userData.isLoadingProxy = true;
      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(mw, mh, md)),
        new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.75 })
      );
      wire.position.set(0, mh / 2, 0);
      wire.userData.nonInteractive = true;
      group.add(proxy, wire);
      addContactShadow(group, mw, md, 0.25);
      group.userData.modelId = modelSpec.id;
      group.userData.modelState = "loading";
      group.position.set(...asset.position);
      group.rotation.y = asset.rotationY;
      group.scale.set(...asset.scale);
      return group;
    } else if (entry.state === "error") {
      group.userData.modelId = modelSpec.id;
      group.userData.modelState = "error";
      group.userData.modelError = entry.error;
      // Fall through to procedural fallback geometry visibly
    }
  }

  const { primary, secondary, accent, primaryHex, secondaryHex } = getPaletteColors(asset.palette);
  const v = asset.variant;

  // Real CC0 Photogrammetry PBR textures for upholstery & architectural timber
  const overridePbr = asset.pbrMaterialId ? loadPbrMaterialSet(asset.pbrMaterialId, maxAniso) : null;
  const customTex = asset.customTexUrl
    ? loadCustomDataTexture(asset.customTexUrl, [2, 2], maxAniso)
    : null;
  const woolPbr = loadPbrMaterialSet("ph-wool-fabric", maxAniso);
  const linenPbr = loadPbrMaterialSet("ph-linen-cotton", maxAniso);
  const woodPbr = loadPbrMaterialSet("ph-walnut-veneer", maxAniso);

  const activeFabricPbr =
    overridePbr &&
    (overridePbr.preset.id === "ph-wool-fabric" ||
      overridePbr.preset.id === "ph-linen-cotton" ||
      overridePbr.preset.id === "ph-brown-leather")
      ? overridePbr
      : woolPbr;

  const fabricPrimary = new THREE.MeshPhysicalMaterial({
    color: customTex
      ? 0xffffff
      : activeFabricPbr?.preset.id === "ph-brown-leather"
        ? 0xffffff
        : primary,
    map:
      customTex ??
      (activeFabricPbr?.preset.id === "ph-brown-leather" && activeFabricPbr.map
        ? activeFabricPbr.map
        : getFabricTexture(primaryHex)),
    normalMap: !customTex && activeFabricPbr?.normalMap ? activeFabricPbr.normalMap : null,
    normalScale: new THREE.Vector2(
      activeFabricPbr?.preset.normalScale ?? 0.45,
      activeFabricPbr?.preset.normalScale ?? 0.45
    ),
    roughnessMap: !customTex && activeFabricPbr?.roughnessMap ? activeFabricPbr.roughnessMap : null,
    roughness: activeFabricPbr?.preset.id === "ph-brown-leather" ? 0.56 : 0.92,
    metalness: 0.01,
    sheen: activeFabricPbr?.preset.id === "ph-brown-leather" ? 0.04 : 0.42,
    sheenRoughness: 0.82,
    sheenColor: primary.clone().lerp(new THREE.Color(0xffffff), 0.25),
    clearcoat: activeFabricPbr?.preset.id === "ph-brown-leather" ? 0.08 : 0,
    envMapIntensity: activeFabricPbr?.preset.envMapIntensity ?? 0.36,
  });

  const fabricSecondary = new THREE.MeshPhysicalMaterial({
    color: secondary,
    map: getFabricTexture(secondaryHex),
    normalMap: linenPbr?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap: linenPbr?.roughnessMap ?? null,
    roughness: 0.92,
    metalness: 0.01,
    sheen: 0.38,
    sheenRoughness: 0.82,
    sheenColor: secondary.clone().lerp(new THREE.Color(0xffffff), 0.24),
    envMapIntensity: 0.36,
  });

  const activeWoodPbr =
    overridePbr &&
    (overridePbr.preset.id === "ph-walnut-veneer" ||
      overridePbr.preset.id === "ph-marble-surface" ||
      overridePbr.preset.id === "ph-oak-planks" ||
      overridePbr.preset.id === "ph-wood-paneling")
      ? overridePbr
      : woodPbr;

  const woodTint =
    activeWoodPbr?.preset.id === "ph-marble-surface"
      ? 0xffffff
      : asset.palette === "walnut"
        ? 0x8a6448
        : asset.palette === "charcoal"
          ? 0x52565e
          : 0xd9be9c;

  const woodMat = new THREE.MeshPhysicalMaterial({
    color: customTex ? 0xffffff : woodTint,
    map: customTex ?? activeWoodPbr?.map ?? null,
    normalMap: !customTex && activeWoodPbr?.normalMap ? activeWoodPbr.normalMap : null,
    normalScale: new THREE.Vector2(
      activeWoodPbr?.preset.normalScale ?? 0.34,
      activeWoodPbr?.preset.normalScale ?? 0.34
    ),
    roughnessMap: !customTex && activeWoodPbr?.roughnessMap ? activeWoodPbr.roughnessMap : null,
    roughness: activeWoodPbr?.roughnessMap ? 0.92 : 0.72,
    metalness: 0.0,
    clearcoat: 0,
    envMapIntensity: Math.min(0.34, activeWoodPbr?.preset.envMapIntensity ?? 0.34),
  });

  const darkMetal = new THREE.MeshStandardMaterial({
    color: accent,
    roughness: 0.3,
    metalness: 0.82,
    envMapIntensity: 0.6,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc9a65e,
    roughness: 0.26,
    metalness: 0.88,
    envMapIntensity: 0.72,
  });
  const screenMat = new THREE.MeshPhysicalMaterial({
    color: 0x0d1015,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
  });

  switch (asset.assetType) {
    case "bed": {
      const w = 1.65;
      const d = 2.08;
      const frameH = v === "minimal" ? 0.18 : 0.26;
      const frameMat = v === "modern" ? fabricPrimary : woodMat;

      // Bed base frame + legs
      group.add(makeMesh(new THREE.BoxGeometry(w, frameH, d), frameMat, 0, frameH / 2 + 0.08, 0));
      for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
        for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
          group.add(makeMesh(new THREE.CylinderGeometry(0.028, 0.022, 0.1, 10), darkMetal, lx, 0.05, lz));
        }
      }

      // Headboard variants (swappable on demand without stalling room layout)
      if (v === "classic") {
        // Slatted timber headboard
        group.add(makeMesh(new THREE.BoxGeometry(w + 0.06, 0.06, 0.06), woodMat, 0, 1.08, -d / 2 + 0.03));
        for (let i = -3; i <= 3; i++) {
          group.add(makeMesh(new THREE.BoxGeometry(0.14, 0.72, 0.03), woodMat, i * 0.22, 0.68, -d / 2 + 0.03));
        }
      } else if (v === "modern") {
        // Cushioned tufted upholstered headboard
        group.add(makeMesh(new THREE.BoxGeometry(w + 0.12, 0.96, 0.12), fabricPrimary, 0, 0.62, -d / 2 + 0.04));
      } else if (v === "minimal") {
        // Low horizontal headboard
        group.add(makeMesh(new THREE.BoxGeometry(w + 0.04, 0.44, 0.06), woodMat, 0, 0.56, -d / 2 + 0.03));
      } else {
        // Standard generalized headboard panel
        group.add(makeMesh(new THREE.BoxGeometry(w + 0.06, 0.88, 0.08), woodMat, 0, 0.64, -d / 2 + 0.04));
      }

      // Mattress + folded duvet comforter + 2 pillows
      const mattressY = frameH + 0.08 + 0.12;
      group.add(
        makeMesh(
          new THREE.BoxGeometry(w - 0.08, 0.24, d - 0.14),
          new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.9 }),
          0,
          mattressY,
          0.03
        )
      );
      group.add(
        makeMesh(new THREE.BoxGeometry(w - 0.04, 0.11, d * 0.64), fabricSecondary, 0, mattressY + 0.08, 0.26)
      );
      group.add(
        makeMesh(new THREE.BoxGeometry(w - 0.02, 0.06, 0.42), fabricPrimary, 0, mattressY + 0.11, 0.62)
      );
      for (const px of [-0.42, 0.42]) {
        const pillow = makeMesh(new THREE.BoxGeometry(0.62, 0.16, 0.38), fabricPrimary, px, mattressY + 0.18, -0.66);
        pillow.rotation.x = 0.2;
        group.add(pillow);
      }
      addContactShadow(group, w, d);
      break;
    }

    case "sofa": {
      const w = 2.2;
      const d = 0.92;
      // Plinth base & tapered legs
      group.add(makeMesh(new THREE.BoxGeometry(w, 0.18, d), fabricPrimary, 0, 0.22, 0));
      for (const lx of [-w / 2 + 0.12, w / 2 - 0.12]) {
        for (const lz of [-d / 2 + 0.12, d / 2 - 0.12]) {
          group.add(makeMesh(new THREE.CylinderGeometry(0.026, 0.018, 0.14, 10), woodMat, lx, 0.07, lz));
        }
      }
      // 3 distinct seat cushions
      const cushW = (w - (v === "minimal" ? 0.08 : 0.3)) / 3;
      for (let i = -1; i <= 1; i++) {
        group.add(
          makeMesh(new THREE.BoxGeometry(cushW - 0.02, 0.16, d - 0.14), fabricPrimary, i * cushW, 0.39, 0.04)
        );
        const backCush = makeMesh(
          new THREE.BoxGeometry(cushW - 0.03, 0.38, 0.18),
          fabricPrimary,
          i * cushW,
          0.64,
          -d / 2 + 0.2
        );
        backCush.rotation.x = -0.14;
        group.add(backCush);
      }
      // Back structural frame
      group.add(makeMesh(new THREE.BoxGeometry(w, 0.56, 0.14), fabricPrimary, 0, 0.52, -d / 2 + 0.07));
      // Armrests (omitted for minimal bench variant)
      if (v !== "minimal") {
        const armH = v === "modern" ? 0.36 : 0.46;
        for (const side of [-1, 1]) {
          group.add(
            makeMesh(new THREE.BoxGeometry(0.15, armH, d), fabricPrimary, side * (w / 2 - 0.075), 0.22 + armH / 2, 0)
          );
        }
      }
      // Accent throw pillows
      for (const side of [-1, 1]) {
        const throwP = makeMesh(
          new THREE.BoxGeometry(0.32, 0.32, 0.11),
          fabricSecondary,
          side * (w / 2 - 0.34),
          0.6,
          -0.14
        );
        throwP.rotation.y = side * -0.4;
        throwP.rotation.z = side * 0.12;
        group.add(throwP);
      }
      addContactShadow(group, w, d);
      break;
    }

    case "armchair": {
      const w = 0.84;
      const d = 0.84;
      for (const lx of [-0.32, 0.32]) {
        for (const lz of [-0.32, 0.32]) {
          group.add(makeMesh(new THREE.CylinderGeometry(0.022, 0.016, 0.24, 10), woodMat, lx, 0.12, lz));
        }
      }
      group.add(makeMesh(new THREE.BoxGeometry(w - 0.06, 0.18, d - 0.06), fabricPrimary, 0, 0.33, 0));
      const back = makeMesh(new THREE.BoxGeometry(w - 0.08, 0.48, 0.16), fabricPrimary, 0, 0.62, -0.3);
      back.rotation.x = -0.15;
      group.add(back);
      if (v !== "minimal") {
        for (const side of [-1, 1]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.12, 0.34, d - 0.08), fabricPrimary, side * 0.37, 0.48, 0));
        }
      }
      addContactShadow(group, w, d);
      break;
    }

    case "coffee-table": {
      if (v === "modern") {
        group.add(makeMesh(new THREE.CylinderGeometry(0.48, 0.44, 0.34, 28), woodMat, 0, 0.17, 0));
        group.add(makeMesh(new THREE.CylinderGeometry(0.52, 0.52, 0.05, 28), fabricSecondary, 0, 0.365, 0));
        addContactShadow(group, 1.05, 1.05);
      } else {
        const w = 1.2;
        const d = 0.65;
        const topMat =
          v === "minimal"
            ? new THREE.MeshPhysicalMaterial({
                color: 0xdce6ea,
                roughness: 0.1,
                metalness: 0.05,
                transparent: true,
                opacity: 0.6,
              })
            : woodMat;
        group.add(makeMesh(new THREE.BoxGeometry(w, 0.045, d), topMat, 0, 0.4, 0));
        if (v === "classic" || v === "standard") {
          group.add(makeMesh(new THREE.BoxGeometry(w - 0.16, 0.025, d - 0.14), woodMat, 0, 0.16, 0));
        }
        const legMat = v === "minimal" ? darkMetal : woodMat;
        for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
          for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
            group.add(makeMesh(new THREE.CylinderGeometry(0.022, 0.016, 0.38, 10), legMat, lx, 0.19, lz));
          }
        }
        addContactShadow(group, w, d);
      }
      break;
    }

    case "dining-table": {
      const w = 1.62;
      const d = 0.94;
      group.add(makeMesh(new THREE.BoxGeometry(w, 0.05, d), woodMat, 0, 0.74, 0));
      group.add(makeMesh(new THREE.BoxGeometry(w - 0.18, 0.06, d - 0.18), woodMat, 0, 0.69, 0));
      for (const lx of [-w / 2 + 0.1, w / 2 - 0.1]) {
        for (const lz of [-d / 2 + 0.1, d / 2 - 0.1]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.06, 0.72, 0.06), woodMat, lx, 0.36, lz));
        }
      }
      // 4 tucked generalized dining chairs
      for (const cx of [-0.42, 0.42]) {
        for (const side of [-1, 1]) {
          const cz = side * 0.56;
          group.add(makeMesh(new THREE.BoxGeometry(0.44, 0.05, 0.42), fabricPrimary, cx, 0.46, cz));
          group.add(makeMesh(new THREE.BoxGeometry(0.44, 0.4, 0.045), fabricPrimary, cx, 0.66, cz + side * 0.19));
          for (const clx of [-0.18, 0.18]) {
            for (const clz of [-0.16, 0.16]) {
              group.add(makeMesh(new THREE.CylinderGeometry(0.015, 0.012, 0.45, 8), darkMetal, cx + clx, 0.225, cz + clz));
            }
          }
        }
      }
      addContactShadow(group, w + 0.4, d + 0.6);
      break;
    }

    case "desk": {
      const w = 1.4;
      const d = 0.68;
      group.add(makeMesh(new THREE.BoxGeometry(w, 0.045, d), woodMat, 0, 0.74, 0));
      // Left leg frame & right drawer pedestal
      for (const lz of [-d / 2 + 0.07, d / 2 - 0.07]) {
        group.add(makeMesh(new THREE.BoxGeometry(0.045, 0.72, 0.045), darkMetal, -w / 2 + 0.08, 0.36, lz));
      }
      if (v === "minimal") {
        for (const lz of [-d / 2 + 0.07, d / 2 - 0.07]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.045, 0.72, 0.045), darkMetal, w / 2 - 0.08, 0.36, lz));
        }
      } else {
        group.add(makeMesh(new THREE.BoxGeometry(0.42, 0.68, d - 0.08), woodMat, w / 2 - 0.24, 0.36, 0));
        for (const dy of [0.22, 0.44, 0.62]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.14, 0.014, 0.02), brassMat, w / 2 - 0.24, dy, d / 2 - 0.03));
        }
      }
      // Subtle monitor silhouette + desk chair
      group.add(makeMesh(new THREE.BoxGeometry(0.56, 0.34, 0.028), screenMat, -0.1, 1.04, -0.18));
      group.add(makeMesh(new THREE.BoxGeometry(0.08, 0.14, 0.04), darkMetal, -0.1, 0.83, -0.2));
      group.add(makeMesh(new THREE.BoxGeometry(0.24, 0.015, 0.16), darkMetal, -0.1, 0.77, -0.18));
      addContactShadow(group, w, d);
      break;
    }

    case "nightstand": {
      const w = 0.54;
      const d = 0.44;
      group.add(makeMesh(new THREE.BoxGeometry(w, 0.44, d), woodMat, 0, 0.34, 0));
      for (const lx of [-0.21, 0.21]) {
        for (const lz of [-0.16, 0.16]) {
          group.add(makeMesh(new THREE.CylinderGeometry(0.018, 0.014, 0.14, 8), darkMetal, lx, 0.07, lz));
        }
      }
      group.add(makeMesh(new THREE.BoxGeometry(0.14, 0.015, 0.02), brassMat, 0, 0.44, d / 2 + 0.01));
      group.add(makeMesh(new THREE.BoxGeometry(0.14, 0.015, 0.02), brassMat, 0, 0.24, d / 2 + 0.01));
      // Small bedside lamp
      group.add(makeMesh(new THREE.CylinderGeometry(0.06, 0.075, 0.14, 14), fabricSecondary, 0, 0.63, -0.04));
      group.add(
        makeMesh(
          new THREE.CylinderGeometry(0.1, 0.13, 0.17, 16),
          new THREE.MeshStandardMaterial({ color: 0xf7f2e8, emissive: 0xffe4b5, emissiveIntensity: 0.28, roughness: 0.8 }),
          0,
          0.77,
          -0.04
        )
      );
      addContactShadow(group, w, d);
      break;
    }

    case "bookshelf": {
      const w = 1.02;
      const h = v === "minimal" ? 1.1 : 1.88;
      const d = 0.36;
      const frameMat = v === "modern" ? darkMetal : woodMat;
      group.add(makeMesh(new THREE.BoxGeometry(0.04, h, d), frameMat, -w / 2 + 0.02, h / 2, 0));
      group.add(makeMesh(new THREE.BoxGeometry(0.04, h, d), frameMat, w / 2 - 0.02, h / 2, 0));
      if (v === "classic") {
        group.add(makeMesh(new THREE.BoxGeometry(w, h, 0.02), woodMat, 0, h / 2, -d / 2 + 0.01));
      }
      const tiers = v === "minimal" ? 3 : 5;
      for (let i = 0; i < tiers; i++) {
        const y = 0.08 + (i / (tiers - 1)) * (h - 0.12);
        group.add(makeMesh(new THREE.BoxGeometry(w, 0.032, d), woodMat, 0, y, 0));
        // Stylized book blocks on inner shelves
        if (i > 0 && i < tiers - 1) {
          group.add(makeMesh(new THREE.BoxGeometry(0.28, 0.22, 0.2), fabricPrimary, -0.22 + (i % 2) * 0.35, y + 0.12, 0));
          group.add(makeMesh(new THREE.BoxGeometry(0.18, 0.19, 0.18), fabricSecondary, 0.24 - (i % 2) * 0.38, y + 0.11, 0));
        }
      }
      addContactShadow(group, w, d);
      break;
    }

    case "tv-console": {
      const w = 1.72;
      const d = 0.44;
      const bodyH = 0.42;
      group.add(makeMesh(new THREE.BoxGeometry(w, bodyH, d), woodMat, 0, bodyH / 2 + 0.12, 0));
      for (const lx of [-w / 2 + 0.12, w / 2 - 0.12]) {
        for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
          group.add(makeMesh(new THREE.CylinderGeometry(0.018, 0.014, 0.14, 8), darkMetal, lx, 0.07, lz));
        }
      }
      // Subtle cabinet vertical divider lines
      for (const dx of [-0.55, 0, 0.55]) {
        group.add(makeMesh(new THREE.BoxGeometry(0.012, bodyH - 0.06, 0.01), darkMetal, dx, bodyH / 2 + 0.12, d / 2 + 0.005));
      }
      if (v !== "minimal") {
        // Mounted flatscreen TV
        group.add(makeMesh(new THREE.BoxGeometry(1.24, 0.72, 0.036), screenMat, 0, bodyH + 0.12 + 0.45, -0.02));
        group.add(makeMesh(new THREE.BoxGeometry(0.26, 0.02, 0.2), darkMetal, 0, bodyH + 0.13, -0.02));
        group.add(makeMesh(new THREE.BoxGeometry(0.08, 0.12, 0.04), darkMetal, 0, bodyH + 0.18, -0.04));
      }
      addContactShadow(group, w, d);
      break;
    }

    case "cabinet": {
      const w = 1.24;
      const h = 0.84;
      const d = 0.46;
      group.add(makeMesh(new THREE.BoxGeometry(w, h - 0.12, d), woodMat, 0, (h - 0.12) / 2 + 0.12, 0));
      for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
        for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.04, 0.12, 0.04), darkMetal, lx, 0.06, lz));
        }
      }
      for (const rx of [-0.3, 0.3]) {
        for (const ry of [0.28, 0.5, 0.72]) {
          group.add(makeMesh(new THREE.BoxGeometry(0.16, 0.015, 0.02), brassMat, rx, ry, d / 2 + 0.01));
        }
      }
      addContactShadow(group, w, d);
      break;
    }

    case "rug": {
      const w = 2.6;
      const d = 1.9;
      const rugMesh = makeMesh(new THREE.BoxGeometry(w, 0.016, d), fabricPrimary, 0, 0.008, 0, false);
      group.add(rugMesh);
      if (v === "classic" || v === "standard") {
        const border = makeMesh(new THREE.BoxGeometry(w - 0.22, 0.018, d - 0.22), fabricSecondary, 0, 0.009, 0, false);
        group.add(border);
      }
      break;
    }

    case "floor-lamp": {
      group.add(makeMesh(new THREE.CylinderGeometry(0.16, 0.17, 0.035, 22), darkMetal, 0, 0.018, 0));
      group.add(makeMesh(new THREE.CylinderGeometry(0.014, 0.018, 1.48, 12), darkMetal, 0, 0.76, 0));
      const shadeMat = new THREE.MeshStandardMaterial({
        color: 0xf7f1e6,
        emissive: 0xffe4b8,
        emissiveIntensity: 0.42,
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      group.add(makeMesh(new THREE.CylinderGeometry(0.17, 0.21, 0.28, 24, 1, true), shadeMat, 0, 1.52, 0));
      addContactShadow(group, 0.42, 0.42, 0.32);
      break;
    }

    case "plant": {
      const potMat = new THREE.MeshStandardMaterial({ color: secondary, roughness: 0.55, metalness: 0.04 });
      group.add(makeMesh(new THREE.CylinderGeometry(0.2, 0.15, 0.36, 20), potMat, 0, 0.18, 0));
      group.add(
        makeMesh(
          new THREE.CylinderGeometry(0.18, 0.18, 0.04, 16),
          new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.95 }),
          0,
          0.35,
          0
        )
      );
      group.add(makeMesh(new THREE.CylinderGeometry(0.018, 0.028, 0.68, 8), woodMat, 0, 0.66, 0));
      const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f6442, roughness: 0.62, metalness: 0.02 });
      const foliageOffsets: Array<[number, number, number, number]> = [
        [0, 1.06, 0, 0.22],
        [0.14, 0.94, 0.1, 0.17],
        [-0.15, 0.92, 0.09, 0.16],
        [0.09, 0.84, -0.14, 0.16],
        [-0.12, 1.02, -0.11, 0.15],
        [0.04, 1.18, -0.02, 0.14],
      ];
      for (const [fx, fy, fz, r] of foliageOffsets) {
        const crown = makeMesh(new THREE.DodecahedronGeometry(r, 1), leafMat, fx, fy, fz);
        crown.scale.set(1.1, 0.78, 1.05);
        group.add(crown);
      }
      addContactShadow(group, 0.52, 0.52);
      break;
    }
  }

  group.traverse((child) => {
    if (!child.userData.nonInteractive) {
      child.userData.entityKind = "asset";
      child.userData.entityId = asset.id;
    }
  });
  group.position.set(...asset.position);
  group.rotation.y = asset.rotationY;
  group.scale.set(...asset.scale);
  return group;
}

/**
 * Builds a 3D folded yellow forensic evidence tent marker grounded at y = 0.
 */
export function buildEvidenceMarker3D(marker: EvidenceMarker3D): THREE.Group {
  const group = new THREE.Group();
  group.name = `Evidence #${marker.number}`;
  group.userData.entityKind = "marker";
  group.userData.entityId = marker.id;

  const tex = getEvidenceMarkerTexture(marker.number);
  const faceMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.36,
    metalness: 0.06,
  });
  const sideMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.42,
    metalness: 0.06,
  });

  const tentW = 0.135;
  const tentH = 0.16;
  const plateGeom = new THREE.BoxGeometry(tentW, tentH, 0.008);

  const front = new THREE.Mesh(plateGeom, [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat]);
  front.position.set(0, tentH * 0.46, 0.036);
  front.rotation.x = -0.34;
  front.castShadow = true;
  front.receiveShadow = true;

  const back = new THREE.Mesh(plateGeom, [sideMat, sideMat, sideMat, sideMat, sideMat, faceMat]);
  back.position.set(0, tentH * 0.46, -0.036);
  back.rotation.x = 0.34;
  back.castShadow = true;
  back.receiveShadow = true;

  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, tentW, 8), sideMat);
  ridge.rotation.z = Math.PI / 2;
  ridge.position.set(0, tentH * 0.89, 0);

  group.add(front, back, ridge);
  addContactShadow(group, 0.18, 0.16, 0.45);

  group.position.set(...marker.position);
  group.rotation.y = marker.rotationY;
  return group;
}

/**
 * Builds a 3D forensic barrier tape span with stanchion posts and catenary-sagged yellow tape.
 */
export function buildPoliceTapeSpan3D(span: PoliceTapeSpan): THREE.Group {
  const group = new THREE.Group();
  group.name = "Police Tape Barrier";
  group.userData.entityKind = "tape";
  group.userData.entityId = span.id;

  const start = new THREE.Vector3(...span.start);
  const end = new THREE.Vector3(...span.end);
  const len = Math.max(0.2, start.distanceTo(end));
  const h = span.height || 0.92;

  const postMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.35, metalness: 0.75 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.1 });

  for (const pt of [start, end]) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.125, 0.035, 16), postMat);
    base.position.set(pt.x, 0.018, pt.z);
    base.castShadow = true;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, h + 0.06, 12), postMat);
    pole.position.set(pt.x, (h + 0.06) / 2, pt.z);
    pole.castShadow = true;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.09, 12), bandMat);
    collar.position.set(pt.x, h - 0.04, pt.z);
    group.add(base, pole, collar);
  }

  // Build catenary-sagged ribbon geometry
  const segs = 20;
  const tapeH = 0.075;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sag = Math.min(0.14, len * 0.038);

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = THREE.MathUtils.lerp(start.x, end.x, t);
    const z = THREE.MathUtils.lerp(start.z, end.z, t);
    const yCenter = h - Math.sin(t * Math.PI) * sag;
    positions.push(x, yCenter + tapeH / 2, z);
    positions.push(x, yCenter - tapeH / 2, z);
    uvs.push(t * Math.max(1, len * 0.75), 1);
    uvs.push(t * Math.max(1, len * 0.75), 0);
    if (i < segs) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const ribbonGeom = new THREE.BufferGeometry();
  ribbonGeom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  ribbonGeom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  ribbonGeom.setIndex(indices);
  ribbonGeom.computeVertexNormals();

  const tapeTex = getPoliceTapeTexture();
  const ribbonMat = new THREE.MeshStandardMaterial({
    map: tapeTex,
    roughness: 0.42,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const ribbon = new THREE.Mesh(ribbonGeom, ribbonMat);
  ribbon.castShadow = true;
  group.add(ribbon);

  return group;
}

/**
 * Builds a floor-projected dusty forensic chalk outline decal.
 */
export function buildChalkOutline3D(chalk: ChalkOutline3D): THREE.Group {
  const group = new THREE.Group();
  group.name = "Chalk Outline";
  group.userData.entityKind = "chalk";
  group.userData.entityId = chalk.id;

  const mat = new THREE.MeshBasicMaterial({
    map: getChalkOutlineTexture(),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 1.78), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.022;
  group.add(plane);

  group.position.set(chalk.position[0], 0, chalk.position[2]);
  group.rotation.y = chalk.rotationY;
  group.scale.setScalar(chalk.scale);
  return group;
}

/**
 * Builds a 3D ballistic/sightline trajectory rod with angle protractor arc, optional laser cone, and plumb line.
 */
export function buildTrajectoryRod3D(rod: TrajectoryRod3D): THREE.Group {
  const group = new THREE.Group();
  group.name = rod.label;
  group.userData.entityKind = "trajectory";
  group.userData.entityId = rod.id;

  const origin = new THREE.Vector3(...rod.origin);
  const impact = new THREE.Vector3(...rod.impact);
  const dir = new THREE.Vector3().subVectors(impact, origin);
  const len = Math.max(0.05, dir.length());
  const mid = new THREE.Vector3().addVectors(origin, impact).multiplyScalar(0.5);

  const rodMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.2,
  });
  const rodMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, len, 10), rodMat);
  rodMesh.position.copy(mid);
  rodMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  group.add(rodMesh);

  // Origin & impact target nodes
  const nodeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xef4444,
    emissiveIntensity: 0.4,
    roughness: 0.3,
  });
  const originSphere = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 14), nodeMat);
  originSphere.position.copy(origin);
  const impactSphere = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 14), rodMat);
  impactSphere.position.copy(impact);
  group.add(originSphere, impactSphere);

  // Horizontal reference protractor arc at origin
  const horiz = new THREE.Vector3(dir.x, 0, dir.z);
  if (horiz.length() > 0.05) {
    const refLen = Math.min(0.65, len * 0.45);
    const refEnd = origin.clone().add(horiz.clone().normalize().multiplyScalar(refLen));
    const refGeom = new THREE.BufferGeometry().setFromPoints([origin, refEnd]);
    const refLine = new THREE.Line(
      refGeom,
      new THREE.LineDashedMaterial({ color: 0xfca5a5, dashSize: 0.05, gapSize: 0.04 })
    );
    refLine.computeLineDistances();
    refLine.userData.nonInteractive = true;
    group.add(refLine);

    // Protractor arc curve between horizontal reference and rod
    const arcPts: THREE.Vector3[] = [];
    const arcR = Math.min(0.38, refLen * 0.85);
    const hNorm = horiz.clone().normalize();
    const dNorm = dir.clone().normalize();
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const v = new THREE.Vector3().lerpVectors(hNorm, dNorm, t).normalize().multiplyScalar(arcR).add(origin);
      arcPts.push(v);
    }
    const arcLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(arcPts),
      new THREE.LineBasicMaterial({ color: 0xfef08a })
    );
    arcLine.userData.nonInteractive = true;
    group.add(arcLine);
  }

  // Optional uncertainty/sightline dispersion cone
  if (rod.showCone) {
    const coneRadius = Math.min(0.45, len * 0.09);
    const coneGeom = new THREE.ConeGeometry(coneRadius, len, 20, 1, true);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cone = new THREE.Mesh(coneGeom, coneMat);
    cone.position.copy(mid);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    cone.userData.excludeFromSplat = true;
    cone.userData.nonInteractive = true;
    group.add(cone);
  }

  // Optional vertical plumb-line drops to floor
  if (rod.showPlumb) {
    const plumbMat = new THREE.LineDashedMaterial({ color: 0xf87171, dashSize: 0.06, gapSize: 0.05 });
    for (const pt of [origin, impact]) {
      const g = new THREE.BufferGeometry().setFromPoints([pt, new THREE.Vector3(pt.x, 0.01, pt.z)]);
      const l = new THREE.Line(g, plumbMat);
      l.computeLineDistances();
      l.userData.nonInteractive = true;
      group.add(l);
    }
  }

  return group;
}

/**
 * Builds a 3D spatial annotation pin.
 */
export function buildSpatialPin3D(pin: SpatialPin3D): THREE.Group {
  const group = new THREE.Group();
  group.name = pin.title;
  group.userData.entityKind = "pin";
  group.userData.entityId = pin.id;

  const colorHex =
    pin.severity === "alert" ? 0xef4444 : pin.severity === "key" ? 0xf59e0b : 0x38bdf8;
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.003, 0.24, 8),
    new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.3, metalness: 0.8 })
  );
  stem.position.y = 0.12;

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.042, 16, 16),
    new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    })
  );
  head.position.y = 0.26;
  head.castShadow = true;

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.045, 0.068, 20),
    new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.015;

  group.add(stem, head, ring);
  group.position.set(...pin.position);
  return group;
}

/**
 * Builds 3D precision measurement geometry (distance, height, angle, area polygon).
 */
export function buildMeasurement3D(meas: MeasurementRecord): THREE.Group {
  const group = new THREE.Group();
  group.userData.entityKind = "measurement";
  group.userData.entityId = meas.id;
  group.userData.excludeFromSplat = true;
  group.userData.nonInteractive = true;

  const pts = meas.points.map((p) => new THREE.Vector3(...p));
  if (pts.length === 0) return group;

  const accentColor =
    meas.kind === "height"
      ? 0x38bdf8
      : meas.kind === "angle"
        ? 0xfacc15
        : meas.kind === "area"
          ? 0x34d399
          : 0xf97316;

  const nodeMat = new THREE.MeshBasicMaterial({ color: accentColor });
  for (const pt of pts) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 12), nodeMat);
    dot.position.copy(pt);
    group.add(dot);
  }

  if (pts.length >= 2) {
    const linePts = meas.kind === "area" && pts.length >= 3 ? [...pts, pts[0]] : pts;
    const geom = new THREE.BufferGeometry().setFromPoints(linePts);
    const mat = new THREE.LineBasicMaterial({ color: accentColor });
    group.add(new THREE.Line(geom, mat));
  }

  // Translucent floor area polygon fill
  if (meas.kind === "area" && pts.length >= 3) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i].x, -pts[i].z);
    }
    shape.closePath();
    const areaGeom = new THREE.ShapeGeometry(shape);
    const areaMesh = new THREE.Mesh(
      areaGeom,
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    areaMesh.rotation.x = -Math.PI / 2;
    areaMesh.position.y = 0.024;
    group.add(areaMesh);
  }

  return group;
}

export function computeMeasurementValue(meas: MeasurementRecord): {
  numeric: number;
  anchor: [number, number, number];
} {
  const pts = meas.points.map((p) => new THREE.Vector3(...p));
  if (pts.length < 2) {
    return { numeric: 0, anchor: meas.points[0] ?? [0, 0, 0] };
  }

  if (meas.kind === "distance") {
    const d = pts[0].distanceTo(pts[1]);
    const mid = pts[0].clone().add(pts[1]).multiplyScalar(0.5);
    return { numeric: d, anchor: [mid.x, mid.y + 0.14, mid.z] };
  }

  if (meas.kind === "height") {
    const dy = Math.abs(pts[1].y - pts[0].y);
    const mid = pts[0].clone().add(pts[1]).multiplyScalar(0.5);
    return { numeric: dy, anchor: [mid.x, mid.y, mid.z] };
  }

  if (meas.kind === "angle" && pts.length >= 3) {
    const v1 = pts[0].clone().sub(pts[1]).normalize();
    const v2 = pts[2].clone().sub(pts[1]).normalize();
    const deg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(v1.dot(v2), -1, 1)));
    return { numeric: deg, anchor: [pts[1].x, pts[1].y + 0.18, pts[1].z] };
  }

  // Floor area (Shoelace on XZ plane)
  let sum = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
    cx += a.x;
    cz += a.z;
  }
  const area = Math.abs(sum) * 0.5;
  return {
    numeric: area,
    anchor: [cx / pts.length, 0.16, cz / pts.length],
  };
}

export function computeTrajectoryMetrics(rod: TrajectoryRod3D): {
  length: number;
  elevationDeg: number;
  azimuthDeg: number;
  midpoint: [number, number, number];
} {
  const o = new THREE.Vector3(...rod.origin);
  const imp = new THREE.Vector3(...rod.impact);
  const d = imp.clone().sub(o);
  const len = d.length();
  const horiz = Math.hypot(d.x, d.z);
  const elevationDeg = THREE.MathUtils.radToDeg(Math.atan2(d.y, Math.max(0.0001, horiz)));
  const azimuthDeg = (THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) + 360) % 360;
  const mid = o.clone().add(imp).multiplyScalar(0.5);
  return { length: len, elevationDeg, azimuthDeg, midpoint: [mid.x, mid.y + 0.16, mid.z] };
}
