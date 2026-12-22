import * as THREE from "three";
import { LightingMood, RoomOpening, RoomShell, WallSide } from "./types";
import { getFloorTextures, getWallTextures } from "./textures";
import {
  DEFAULT_FLOOR_PBR_MAP,
  DEFAULT_WALL_PBR_MAP,
  loadCustomDataTexture,
  loadPbrMaterialSet,
} from "./pbrLibrary";

export interface BuiltRoom {
  group: THREE.Group;
  floorMesh: THREE.Mesh;
  wallGroups: Record<WallSide, THREE.Group>;
  ceilingMesh: THREE.Mesh;
  cadOverlayGroup: THREE.Group;
  raycastSurfaces: THREE.Object3D[];
}

let cachedAoStripTex: THREE.CanvasTexture | null = null;
function getAoStripTexture(): THREE.CanvasTexture {
  if (cachedAoStripTex) return cachedAoStripTex;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.34)");
  grad.addColorStop(0.28, "rgba(0, 0, 0, 0.12)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);
  cachedAoStripTex = new THREE.CanvasTexture(canvas);
  cachedAoStripTex.needsUpdate = true;
  return cachedAoStripTex;
}

const skyBackdropCache = new Map<LightingMood, THREE.CanvasTexture>();
function getWindowSkyTexture(mood: LightingMood): THREE.CanvasTexture {
  const existing = skyBackdropCache.get(mood);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);

  if (mood === "evening") {
    grad.addColorStop(0, "#1c2840");
    grad.addColorStop(0.55, "#4d556b");
    grad.addColorStop(0.85, "#c57f55");
    grad.addColorStop(1, "#6b5446");
  } else if (mood === "overcast") {
    grad.addColorStop(0, "#cfd9e3");
    grad.addColorStop(0.65, "#e6ecf0");
    grad.addColorStop(1, "#c8cfd4");
  } else if (mood === "forensic") {
    grad.addColorStop(0, "#dce8f4");
    grad.addColorStop(0.65, "#f3f7fa");
    grad.addColorStop(1, "#d8e0e6");
  } else {
    // Daylight
    grad.addColorStop(0, "#9bc5e8");
    grad.addColorStop(0.55, "#e2effa");
    grad.addColorStop(0.82, "#fff5e2");
    grad.addColorStop(1, "#cfd6cc");
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural exterior bokeh hint (distant trees/horizon softness)
  ctx.fillStyle = mood === "evening" ? "rgba(25, 32, 46, 0.35)" : "rgba(115, 134, 118, 0.14)";
  ctx.fillRect(0, 195, 256, 61);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  skyBackdropCache.set(mood, tex);
  return tex;
}

function createWallWithOpenings(
  wallLength: number,
  wallHeight: number,
  thickness: number,
  openings: RoomOpening[],
  wallMat: THREE.Material,
  trimMat: THREE.Material,
  glassMat: THREE.Material,
  woodMat: THREE.Material,
  blindMat: THREE.Material,
  metalMat: THREE.Material,
  lightingMood: LightingMood,
  isSoftwareGl: boolean
): { group: THREE.Group; wallMesh: THREE.Mesh } {
  const group = new THREE.Group();

  const shape = new THREE.Shape();
  shape.moveTo(-wallLength / 2, 0);
  shape.lineTo(wallLength / 2, 0);
  shape.lineTo(wallLength / 2, wallHeight);
  shape.lineTo(-wallLength / 2, wallHeight);
  shape.closePath();

  const clampedOpenings = openings.map((op) => {
    const w = Math.min(op.width, wallLength - 0.5);
    const h = Math.min(op.height, wallHeight - 0.25);
    const sill = op.kind === "door" ? 0 : Math.min(op.sillHeight, wallHeight - h - 0.15);
    const maxCenter = wallLength / 2 - w / 2 - 0.2;
    const cx = Math.max(-maxCenter, Math.min(maxCenter, op.offset * wallLength));
    return { ...op, w, h, sill, cx };
  });

  for (const op of clampedOpenings) {
    const hole = new THREE.Path();
    const x0 = op.cx - op.w / 2;
    const x1 = op.cx + op.w / 2;
    const y0 = op.sill;
    const y1 = op.sill + op.h;
    hole.moveTo(x0, y0);
    hole.lineTo(x1, y0);
    hole.lineTo(x1, y1);
    hole.lineTo(x0, y1);
    hole.closePath();
    shape.holes.push(hole);
  }

  const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 4,
  });
  extrudeGeom.translate(0, 0, -thickness / 2);

  // Normalize UVs for clean architectural plaster/brick scaling (meters per repeat tile)
  const uv = extrudeGeom.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) / 2.6, uv.getY(i) / 2.6);
    }
    uv.needsUpdate = true;
  }

  const wallMesh = new THREE.Mesh(extrudeGeom, wallMat);
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData.surfaceType = "wall";
  group.add(wallMesh);

  // Subtle floor-wall perimeter ambient occlusion strip inside wall face
  const aoStripMat = new THREE.MeshBasicMaterial({
    map: getAoStripTexture(),
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const aoFloorStrip = new THREE.Mesh(new THREE.PlaneGeometry(wallLength - 0.04, 0.34), aoStripMat);
  aoFloorStrip.rotation.x = -Math.PI / 2;
  aoFloorStrip.position.set(0, 0.004, thickness / 2 + 0.17);
  aoFloorStrip.userData.excludeFromSplat = true;
  aoFloorStrip.userData.nonInteractive = true;
  group.add(aoFloorStrip);

  // Interior baseboard molding segments (avoiding doors)
  const doorIntervals = clampedOpenings
    .filter((o) => o.kind === "door")
    .map((o) => [o.cx - o.w / 2 - 0.04, o.cx + o.w / 2 + 0.04] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  let cursor = -wallLength / 2;
  const intervals: Array<[number, number]> = [];
  for (const [d0, d1] of doorIntervals) {
    if (d0 > cursor + 0.05) intervals.push([cursor, d0]);
    cursor = Math.max(cursor, d1);
  }
  if (wallLength / 2 > cursor + 0.05) intervals.push([cursor, wallLength / 2]);

  for (const [s0, s1] of intervals) {
    const segW = s1 - s0;
    const base = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.11, 0.02), trimMat);
    base.position.set((s0 + s1) / 2, 0.055, thickness / 2 + 0.01);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);
  }

  // Crown molding strip
  const crown = new THREE.Mesh(new THREE.BoxGeometry(wallLength, 0.068, 0.028), trimMat);
  crown.position.set(0, wallHeight - 0.034, thickness / 2 + 0.014);
  group.add(crown);

  const skyTex = getWindowSkyTexture(lightingMood);
  const windowLightColor =
    lightingMood === "evening"
      ? 0x7a96c2
      : lightingMood === "overcast"
        ? 0xe8eff5
        : lightingMood === "forensic"
          ? 0xf4f8fc
          : 0xfff4e0;
  const windowLightIntensity =
    lightingMood === "evening" ? 1.4 : lightingMood === "overcast" ? 2.6 : 3.4;

  // Build detailed window & door assemblies
  for (const op of clampedOpenings) {
    const opGroup = new THREE.Group();
    opGroup.position.set(op.cx, op.sill, 0);

    const frameT = 0.058;
    const frameD = thickness + 0.032;

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(op.w + frameT * 2, frameT, frameD), trimMat);
    topBar.position.set(0, op.h + frameT / 2, 0);
    topBar.castShadow = true;
    topBar.receiveShadow = true;
    opGroup.add(topBar);

    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, op.h, frameD), trimMat);
    leftBar.position.set(-op.w / 2 - frameT / 2, op.h / 2, 0);
    leftBar.castShadow = true;
    leftBar.receiveShadow = true;
    opGroup.add(leftBar);

    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, op.h, frameD), trimMat);
    rightBar.position.set(op.w / 2 + frameT / 2, op.h / 2, 0);
    rightBar.castShadow = true;
    rightBar.receiveShadow = true;
    opGroup.add(rightBar);

    if (op.kind === "window") {
      // Deep architectural sill ledge
      const sill = new THREE.Mesh(
        new THREE.BoxGeometry(op.w + frameT * 2.5, 0.042, frameD + 0.07),
        trimMat
      );
      sill.position.set(0, -0.021, 0.028);
      sill.castShadow = true;
      sill.receiveShadow = true;
      opGroup.add(sill);

      // Mullion + transom sash detail
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.036, op.h, 0.042), trimMat);
      mullion.position.set(0, op.h / 2, 0);
      mullion.castShadow = true;
      opGroup.add(mullion);

      const transom = new THREE.Mesh(new THREE.BoxGeometry(op.w, 0.026, 0.032), trimMat);
      transom.position.set(0, op.h * 0.68, 0);
      opGroup.add(transom);

      // Luminous photographic sky backdrop right outside the glass (eliminates dark void!)
      const backdropMat = new THREE.MeshBasicMaterial({
        map: skyTex,
        side: THREE.FrontSide,
      });
      const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(op.w + 0.02, op.h + 0.02), backdropMat);
      backdrop.position.set(0, op.h / 2, -thickness / 2 - 0.008);
      backdrop.userData.excludeFromSplat = true;
      backdrop.userData.nonInteractive = true;
      opGroup.add(backdrop);

      // Physical reflective glass pane
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(op.w, op.h), glassMat);
      glass.position.set(0, op.h / 2, 0.006);
      glass.userData.excludeFromSplat = true;
      glass.userData.nonInteractive = true;
      opGroup.add(glass);

      // Real RectAreaLight daylight portal pouring soft light onto floor & furniture
      if (!isSoftwareGl) {
        const portalLight = new THREE.RectAreaLight(
          windowLightColor,
          windowLightIntensity,
          op.w,
          op.h
        );
        portalLight.position.set(0, op.h / 2, thickness / 2 + 0.06);
        portalLight.lookAt(0, op.h * 0.35, thickness / 2 + 2.5);
        opGroup.add(portalLight);
      }

      // Generalized swappable window treatment
      if (op.treatment === "blinds") {
        const valance = new THREE.Mesh(new THREE.BoxGeometry(op.w + 0.04, 0.06, 0.05), blindMat);
        valance.position.set(0, op.h - 0.03, thickness / 2 + 0.035);
        valance.castShadow = true;
        opGroup.add(valance);

        const slats = 12;
        const dropH = op.h * 0.4;
        for (let s = 0; s < slats; s++) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(op.w - 0.02, 0.011, 0.032), blindMat);
          slat.position.set(
            0,
            op.h - 0.075 - (s / Math.max(1, slats - 1)) * dropH,
            thickness / 2 + 0.028
          );
          slat.rotation.x = 0.28;
          slat.castShadow = true;
          opGroup.add(slat);
        }
      } else if (op.treatment === "curtains") {
        const rod = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.012, op.w + 0.52, 12),
          metalMat
        );
        rod.rotation.z = Math.PI / 2;
        rod.position.set(0, op.h + 0.1, thickness / 2 + 0.075);
        opGroup.add(rod);

        const drapeH = op.h + op.sill - 0.05;
        for (const side of [-1, 1]) {
          // Layered pleated curtain folds for photoreal silhouette
          for (let f = 0; f < 3; f++) {
            const fold = new THREE.Mesh(
              new THREE.CylinderGeometry(0.048, 0.056, drapeH, 10),
              blindMat
            );
            fold.position.set(
              side * (op.w / 2 + 0.02 + f * 0.072),
              op.h + 0.08 - drapeH / 2,
              thickness / 2 + 0.068 + (f % 2) * 0.012
            );
            fold.castShadow = true;
            fold.receiveShadow = true;
            opGroup.add(fold);
          }
        }
      }
    } else {
      // Hinged architectural recessed-panel interior door slightly ajar
      const doorPivot = new THREE.Group();
      doorPivot.position.set(-op.w / 2 + 0.02, 0, thickness / 2 - 0.02);
      doorPivot.rotation.y = 0.24;

      const leafW = op.w - 0.04;
      const leafH = op.h - 0.03;
      const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 0.042), woodMat);
      doorLeaf.position.set(leafW / 2, leafH / 2, 0);
      doorLeaf.castShadow = true;
      doorLeaf.receiveShadow = true;
      doorPivot.add(doorLeaf);

      // Subtle architectural door panel trim bevels
      for (const py of [leafH * 0.28, leafH * 0.72]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(leafW * 0.68, leafH * 0.3, 0.05), woodMat);
        panel.position.set(leafW / 2, py, 0);
        doorPivot.add(panel);
      }

      const handleBase = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.06, 12), metalMat);
      handleBase.rotation.x = Math.PI / 2;
      handleBase.position.set(op.w - 0.14, 0.96, 0);
      doorPivot.add(handleBase);

      for (const side of [-1, 1]) {
        const lever = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.018), metalMat);
        lever.position.set(op.w - 0.18, 0.96, side * 0.046);
        doorPivot.add(lever);
      }

      opGroup.add(doorPivot);
    }

    group.add(opGroup);
  }

  return { group, wallMesh };
}

export function buildRoomArchitecture(room: RoomShell, maxAniso: number, isSoftwareGl: boolean): BuiltRoom {
  const group = new THREE.Group();
  group.name = "RoomArchitecture";

  const thickness = 0.14;
  const fallbackFloor = getFloorTextures(room.floorFinish, maxAniso);
  const fallbackWall = getWallTextures(room.wallFinish, maxAniso);

  // Resolve real 1K CC0 Photogrammetry PBR textures (or custom uploaded texture)
  const floorPbrId = room.floorPbrId || DEFAULT_FLOOR_PBR_MAP[room.floorFinish];
  const floorPbr = loadPbrMaterialSet(floorPbrId, maxAniso);
  const floorCustom = room.floorCustomTex
    ? loadCustomDataTexture(room.floorCustomTex, [2.6, 2.6], maxAniso)
    : null;

  const floorRoughness: Record<RoomShell["floorFinish"], number> = {
    oak: 0.76,
    walnut: 0.68,
    concrete: 0.84,
    tile: 0.62,
    carpet: 0.96,
  };

  const allowFloorRoughMap =
    !floorCustom &&
    Boolean(floorPbr?.roughnessMap) &&
    floorPbr?.preset.useRoughnessMap !== false;

  const floorMat = new THREE.MeshPhysicalMaterial({
    color: floorCustom
      ? 0xffffff
      : floorPbr?.map && floorPbr.preset.tintHex
        ? new THREE.Color(floorPbr.preset.tintHex)
        : 0xffffff,
    map: floorCustom ?? floorPbr?.map ?? fallbackFloor.map,
    normalMap: !floorCustom && floorPbr?.normalMap ? floorPbr.normalMap : null,
    normalScale: new THREE.Vector2(
      floorPbr?.preset.normalScale ?? 0.3,
      floorPbr?.preset.normalScale ?? 0.3
    ),
    bumpMap: floorCustom || !floorPbr?.normalMap ? fallbackFloor.bumpMap : null,
    bumpScale: room.floorFinish === "carpet" ? 0.008 : 0.003,
    roughnessMap: allowFloorRoughMap ? floorPbr!.roughnessMap : null,
    roughness: allowFloorRoughMap
      ? 1.0
      : floorPbr?.preset.defaultRoughness ?? floorRoughness[room.floorFinish],
    metalness: 0.01,
    clearcoat: floorPbr?.preset.clearcoat ?? 0,
    clearcoatRoughness: 0.42,
    sheen: floorPbr?.preset.sheen ?? 0,
    sheenRoughness: 0.88,
    envMapIntensity: floorPbr?.preset.envMapIntensity ?? 0.32,
  });

  const floorW = room.width + thickness * 2;
  const floorD = room.depth + thickness * 2;
  const floorGeom = new THREE.BoxGeometry(floorW, 0.12, floorD);
  // Scale floor UVs proportionally to physical room footprint so wood planks never stretch
  const floorUv = floorGeom.attributes.uv;
  if (floorUv) {
    const scaleU = floorW / 5.4;
    const scaleV = floorD / 4.6;
    for (let i = 0; i < floorUv.count; i++) {
      floorUv.setXY(i, floorUv.getX(i) * scaleU, floorUv.getY(i) * scaleV);
    }
    floorUv.needsUpdate = true;
  }
  const floorMesh = new THREE.Mesh(floorGeom, floorMat);
  floorMesh.position.set(0, -0.06, 0);
  floorMesh.receiveShadow = true;
  floorMesh.userData.surfaceType = "floor";
  group.add(floorMesh);

  const wallPbrId = room.wallPbrId || DEFAULT_WALL_PBR_MAP[room.wallFinish];
  const wallPbr = loadPbrMaterialSet(wallPbrId, maxAniso);
  const wallCustom = room.wallCustomTex
    ? loadCustomDataTexture(room.wallCustomTex, [2.0, 1.5], maxAniso)
    : null;

  const wallMat = new THREE.MeshStandardMaterial({
    color: wallCustom
      ? 0xffffff
      : wallPbr?.map && wallPbr.preset.tintHex
        ? new THREE.Color(wallPbr.preset.tintHex)
        : 0xffffff,
    map: wallCustom ?? wallPbr?.map ?? fallbackWall.map,
    normalMap: !wallCustom && wallPbr?.normalMap ? wallPbr.normalMap : null,
    normalScale: new THREE.Vector2(
      wallPbr?.preset.normalScale ?? 0.26,
      wallPbr?.preset.normalScale ?? 0.26
    ),
    bumpMap: wallCustom || !wallPbr?.normalMap ? fallbackWall.bumpMap : null,
    bumpScale: room.wallFinish === "brick" ? 0.012 : 0.0025,
    roughnessMap: !wallCustom && wallPbr?.roughnessMap ? wallPbr.roughnessMap : null,
    roughness:
      !wallCustom && wallPbr?.roughnessMap
        ? 1.0
        : wallPbr?.preset.defaultRoughness ?? (room.wallFinish === "brick" ? 0.92 : 0.88),
    metalness: 0.01,
    envMapIntensity: wallPbr?.preset.envMapIntensity ?? 0.26,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: room.wallFinish === "charcoal" ? 0xd8d5ce : 0xf4f1ea,
    roughness: 0.46,
    metalness: 0.01,
    envMapIntensity: 0.35,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6f4ff,
    roughness: 0.06,
    metalness: 0.04,
    reflectivity: 0.85,
    transparent: true,
    opacity: isSoftwareGl ? 0.18 : 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const doorWoodPbr = loadPbrMaterialSet("ph-walnut-veneer", maxAniso);
  const woodDoorMat = new THREE.MeshStandardMaterial({
    color: doorWoodPbr?.map ? 0xdcc7b2 : 0x7b563a,
    map: doorWoodPbr?.map ?? null,
    normalMap: doorWoodPbr?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: doorWoodPbr?.roughnessMap ?? null,
    roughness: doorWoodPbr?.roughnessMap ? 0.92 : 0.56,
    metalness: 0.01,
    envMapIntensity: 0.38,
  });

  const blindFabricPbr = loadPbrMaterialSet("ph-linen-cotton", maxAniso);
  const blindMat = new THREE.MeshPhysicalMaterial({
    color: 0xeeeae2,
    map: blindFabricPbr?.map ?? null,
    normalMap: blindFabricPbr?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.86,
    metalness: 0.01,
    sheen: 0.3,
    sheenRoughness: 0.8,
    envMapIntensity: 0.28,
  });

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x2b2d30,
    roughness: 0.28,
    metalness: 0.85,
    envMapIntensity: 0.65,
  });

  const byWall = (side: WallSide) => room.openings.filter((o) => o.wall === side);

  const north = createWallWithOpenings(
    room.width + thickness,
    room.height,
    thickness,
    byWall("north"),
    wallMat,
    trimMat,
    glassMat,
    woodDoorMat,
    blindMat,
    metalMat,
    room.lightingMood,
    isSoftwareGl
  );
  north.group.position.set(0, 0, -room.depth / 2 - thickness / 2);

  const south = createWallWithOpenings(
    room.width + thickness,
    room.height,
    thickness,
    byWall("south"),
    wallMat,
    trimMat,
    glassMat,
    woodDoorMat,
    blindMat,
    metalMat,
    room.lightingMood,
    isSoftwareGl
  );
  south.group.position.set(0, 0, room.depth / 2 + thickness / 2);
  south.group.rotation.y = Math.PI;

  const west = createWallWithOpenings(
    room.depth + thickness,
    room.height,
    thickness,
    byWall("west"),
    wallMat,
    trimMat,
    glassMat,
    woodDoorMat,
    blindMat,
    metalMat,
    room.lightingMood,
    isSoftwareGl
  );
  west.group.position.set(-room.width / 2 - thickness / 2, 0, 0);
  west.group.rotation.y = Math.PI / 2;

  const east = createWallWithOpenings(
    room.depth + thickness,
    room.height,
    thickness,
    byWall("east"),
    wallMat,
    trimMat,
    glassMat,
    woodDoorMat,
    blindMat,
    metalMat,
    room.lightingMood,
    isSoftwareGl
  );
  east.group.position.set(room.width / 2 + thickness / 2, 0, 0);
  east.group.rotation.y = -Math.PI / 2;

  group.add(north.group, south.group, west.group, east.group);

  // Architectural ceiling slab (hidden in cutaway orbit, visible in interior eye-level)
  const ceilingMat = new THREE.MeshStandardMaterial({
    color: 0xf4f2ed,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.22,
    side: THREE.DoubleSide,
  });
  const ceilingMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(room.width + thickness * 2, room.depth + thickness * 2),
    ceilingMat
  );
  ceilingMesh.rotation.x = Math.PI / 2;
  ceilingMesh.position.set(0, room.height, 0);
  ceilingMesh.visible = false;
  group.add(ceilingMesh);

  const fixtureMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff5e4,
    emissiveIntensity: 0.85,
    roughness: 0.35,
  });
  for (const fx of [-room.width * 0.24, room.width * 0.24]) {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 20), fixtureMat);
    can.position.set(fx, -0.01, 0);
    ceilingMesh.add(can);
  }

  // Optional CAD / Blueprint drafting overlay group (OFF by default)
  const cadOverlayGroup = new THREE.Group();
  cadOverlayGroup.visible = false;
  cadOverlayGroup.userData.excludeFromSplat = true;
  cadOverlayGroup.userData.nonInteractive = true;

  const gridLineMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.42,
  });
  const gridSubMat = new THREE.LineBasicMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.24,
  });

  const majorPts: number[] = [];
  const minorPts: number[] = [];
  const step = 0.5;
  const halfW = room.width / 2;
  const halfD = room.depth / 2;
  for (let x = -Math.floor(halfW / step) * step; x <= halfW + 0.001; x += step) {
    const isMajor = Math.abs(Math.round(x) - x) < 0.01;
    const arr = isMajor ? majorPts : minorPts;
    arr.push(x, 0.012, -halfD, x, 0.012, halfD);
  }
  for (let z = -Math.floor(halfD / step) * step; z <= halfD + 0.001; z += step) {
    const isMajor = Math.abs(Math.round(z) - z) < 0.01;
    const arr = isMajor ? majorPts : minorPts;
    arr.push(-halfW, 0.012, z, halfW, 0.012, z);
  }
  const majorGeom = new THREE.BufferGeometry();
  majorGeom.setAttribute("position", new THREE.Float32BufferAttribute(majorPts, 3));
  const minorGeom = new THREE.BufferGeometry();
  minorGeom.setAttribute("position", new THREE.Float32BufferAttribute(minorPts, 3));
  cadOverlayGroup.add(
    new THREE.LineSegments(majorGeom, gridLineMat),
    new THREE.LineSegments(minorGeom, gridSubMat)
  );

  const boxWire = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(room.width, room.height, room.depth)),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65 })
  );
  boxWire.position.set(0, room.height / 2, 0);
  cadOverlayGroup.add(boxWire);

  const northShape = new THREE.Shape();
  northShape.moveTo(0, -0.26);
  northShape.lineTo(0.14, 0.14);
  northShape.lineTo(0, 0.05);
  northShape.lineTo(-0.14, 0.14);
  northShape.closePath();
  const northMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(northShape),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
  );
  northMesh.rotation.x = Math.PI / 2;
  northMesh.position.set(0, 0.015, -halfD + 0.42);
  cadOverlayGroup.add(northMesh);

  group.add(cadOverlayGroup);

  return {
    group,
    floorMesh,
    wallGroups: {
      north: north.group,
      south: south.group,
      east: east.group,
      west: west.group,
    },
    ceilingMesh,
    cadOverlayGroup,
    raycastSurfaces: [floorMesh, north.wallMesh, south.wallMesh, east.wallMesh, west.wallMesh],
  };
}
