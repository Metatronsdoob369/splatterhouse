export type FloorFinish = "oak" | "walnut" | "concrete" | "tile" | "carpet";
export type WallFinish = "warm-plaster" | "cool-white" | "charcoal" | "sage" | "brick";
export type LightingMood = "daylight" | "overcast" | "evening" | "forensic";
export type WallSide = "north" | "south" | "east" | "west";
export type OpeningKind = "window" | "door";
export type WindowTreatment = "blinds" | "curtains" | "none";

export type AssetType =
  | "bed"
  | "sofa"
  | "armchair"
  | "coffee-table"
  | "dining-table"
  | "desk"
  | "nightstand"
  | "bookshelf"
  | "tv-console"
  | "rug"
  | "floor-lamp"
  | "cabinet"
  | "plant";

export type AssetVariant = "standard" | "modern" | "minimal" | "classic";
export type AssetPalette =
  | "neutral"
  | "warm-wood"
  | "walnut"
  | "charcoal"
  | "linen"
  | "navy"
  | "slate";

export type ToolMode =
  | "select"
  | "place-asset"
  | "place-marker"
  | "place-tape"
  | "place-chalk"
  | "place-trajectory"
  | "place-pin"
  | "measure-distance"
  | "measure-height"
  | "measure-angle"
  | "measure-area"
  | "calibrate-scale";

export type UnitSystem = "metric" | "imperial";
export type ViewRenderMode = "photoreal" | "hybrid" | "splat-only";
export type ScaleProvenance =
  | "template-default"
  | "user-entered"
  | "ai-estimated"
  | "calibrated"
  | "cad-verified";

export interface CalibrationInfo {
  measuredSceneMeters: number;
  knownRealMeters: number;
  factor: number;
  calibratedAt: string;
  note?: string;
}

export interface RoomOpening {
  id: string;
  kind: OpeningKind;
  wall: WallSide;
  offset: number; // -0.4 to 0.4 normalized along wall
  width: number; // meters
  height: number; // meters
  sillHeight: number; // meters (0 for door)
  treatment: WindowTreatment;
}

export interface RoomShell {
  width: number; // meters (X)
  depth: number; // meters (Z)
  height: number; // meters (Y)
  floorFinish: FloorFinish;
  floorPbrId?: string;
  floorCustomTex?: string;
  wallFinish: WallFinish;
  wallPbrId?: string;
  wallCustomTex?: string;
  lightingMood: LightingMood;
  sunAngle: number; // degrees
  openings: RoomOpening[];
  scaleProvenance?: ScaleProvenance;
  calibrationInfo?: CalibrationInfo;
}

export interface SceneAsset {
  id: string;
  assetType: AssetType;
  variant: AssetVariant;
  palette: AssetPalette;
  pbrMaterialId?: string;
  customTexUrl?: string;
  position: [number, number, number];
  rotationY: number;
  scale: [number, number, number];
  label: string;
  locked?: boolean;
}

export interface EvidenceMarker3D {
  id: string;
  number: number;
  position: [number, number, number];
  rotationY: number;
  title: string;
  notes: string;
  category: "physical" | "biological" | "ballistic" | "trace" | "entry";
  timestamp: string;
}

export interface PoliceTapeSpan {
  id: string;
  start: [number, number, number];
  end: [number, number, number];
  height: number;
}

export interface ChalkOutline3D {
  id: string;
  position: [number, number, number];
  rotationY: number;
  scale: number;
}

export interface TrajectoryRod3D {
  id: string;
  origin: [number, number, number];
  impact: [number, number, number];
  label: string;
  notes: string;
  showCone: boolean;
  showPlumb: boolean;
}

export interface SpatialPin3D {
  id: string;
  position: [number, number, number];
  title: string;
  notes: string;
  severity: "note" | "key" | "alert";
  timestamp: string;
}

export type MeasurementKind = "distance" | "height" | "angle" | "area";

export interface MeasurementRecord {
  id: string;
  kind: MeasurementKind;
  points: Array<[number, number, number]>;
  label: string;
}

export interface CameraBookmark {
  id: string;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  orthographic?: boolean;
}

export interface SplatLayerConfig {
  enabled: boolean;
  sourceName: string;
  sourceKind: "none" | "file" | "photo-cloud" | "room-scan";
  splatCount: number;
  opacity: number;
  splatScale: number;
  offsetY: number;
  rotationY: number;
}

export interface CaseDocument {
  schemaVersion: "1.0.0";
  caseId: string;
  caseName: string;
  updatedAt: string;
  summary: string;
  room: RoomShell;
  assets: SceneAsset[];
  markers: EvidenceMarker3D[];
  tapes: PoliceTapeSpan[];
  chalks: ChalkOutline3D[];
  trajectories: TrajectoryRod3D[];
  pins: SpatialPin3D[];
  measurements: MeasurementRecord[];
  bookmarks: CameraBookmark[];
  scaleProvenance?: ScaleProvenance;
  calibration?: CalibrationInfo;
}

export interface CadPluginAdapter {
  id: string;
  name: string;
  extensions: string[];
  exportRoom: (doc: CaseDocument) => string;
  importRoom: (raw: string) => Partial<CaseDocument>;
}

export interface AssetCatalogEntry {
  type: AssetType;
  label: string;
  category: "Seating" | "Bedroom" | "Tables" | "Storage" | "Decor";
  defaultSize: [number, number, number];
  variantLabels: Record<AssetVariant, string>;
}

export const ASSET_CATALOG: AssetCatalogEntry[] = [
  {
    type: "bed",
    label: "Bed",
    category: "Bedroom",
    defaultSize: [1.65, 1.05, 2.1],
    variantLabels: {
      standard: "Platform",
      modern: "Upholstered",
      minimal: "Low Frame",
      classic: "Slatted Wood",
    },
  },
  {
    type: "sofa",
    label: "Sofa",
    category: "Seating",
    defaultSize: [1.95, 0.99, 0.82],
    variantLabels: {
      standard: "Sofa 01 (GLTF)",
      modern: "Sofa 02 Tufted",
      minimal: "Armless Bench",
      classic: "Sofa 01 Classic",
    },
  },
  {
    type: "armchair",
    label: "Armchair",
    category: "Seating",
    defaultSize: [0.85, 0.84, 0.85],
    variantLabels: {
      standard: "Lounge",
      modern: "Barrel",
      minimal: "Sling Frame",
      classic: "Wingback",
    },
  },
  {
    type: "coffee-table",
    label: "Coffee Table",
    category: "Tables",
    defaultSize: [1.2, 0.42, 0.65],
    variantLabels: {
      standard: "Rectangular",
      modern: "Round Drum",
      minimal: "Glass & Steel",
      classic: "Tiered Shelf",
    },
  },
  {
    type: "dining-table",
    label: "Dining Set",
    category: "Tables",
    defaultSize: [1.6, 0.76, 0.95],
    variantLabels: {
      standard: "4-Seat Rect",
      modern: "Trestle",
      minimal: "Slim Metal",
      classic: "Pedestal",
    },
  },
  {
    type: "desk",
    label: "Work Desk",
    category: "Tables",
    defaultSize: [1.4, 0.75, 0.7],
    variantLabels: {
      standard: "Drawer Desk",
      modern: "Floating Top",
      minimal: "Studio Table",
      classic: "Executive",
    },
  },
  {
    type: "nightstand",
    label: "Nightstand",
    category: "Bedroom",
    defaultSize: [0.54, 0.56, 0.44],
    variantLabels: {
      standard: "2-Drawer",
      modern: "Open Cubby",
      minimal: "Floating",
      classic: "Framed Base",
    },
  },
  {
    type: "bookshelf",
    label: "Bookshelf",
    category: "Storage",
    defaultSize: [1.0, 1.9, 0.36],
    variantLabels: {
      standard: "5-Tier Wood",
      modern: "Open Metal",
      minimal: "Low Credenza",
      classic: "Backed Case",
    },
  },
  {
    type: "tv-console",
    label: "Media Unit",
    category: "Storage",
    defaultSize: [1.7, 1.15, 0.44],
    variantLabels: {
      standard: "Slatted + TV",
      modern: "Floating + TV",
      minimal: "Low Console",
      classic: "Cabinet + TV",
    },
  },
  {
    type: "cabinet",
    label: "Dresser",
    category: "Storage",
    defaultSize: [1.2, 0.85, 0.48],
    variantLabels: {
      standard: "6-Drawer",
      modern: "Flush Front",
      minimal: "Sideboard",
      classic: "Paneled",
    },
  },
  {
    type: "rug",
    label: "Area Rug",
    category: "Decor",
    defaultSize: [2.6, 0.02, 1.9],
    variantLabels: {
      standard: "Woven Flat",
      modern: "Textured Loop",
      minimal: "Borderless",
      classic: "Framed Trim",
    },
  },
  {
    type: "floor-lamp",
    label: "Floor Lamp",
    category: "Decor",
    defaultSize: [0.42, 1.65, 0.42],
    variantLabels: {
      standard: "Drum Shade",
      modern: "Arc Stem",
      minimal: "Column Bar",
      classic: "Tripod",
    },
  },
  {
    type: "plant",
    label: "Plant",
    category: "Decor",
    defaultSize: [0.59, 1.34, 0.63],
    variantLabels: {
      standard: "Plant 01 (Urn)",
      modern: "Plant 02 (Clay)",
      minimal: "Low Planter",
      classic: "Terracotta Urn",
    },
  },
];

export const PALETTE_SWATCHES: Array<{
  id: AssetPalette;
  label: string;
  primary: string;
  secondary: string;
  accent: string;
}> = [
  { id: "neutral", label: "Warm Neutral", primary: "#D8D2C7", secondary: "#B8AA96", accent: "#3F3B36" },
  { id: "warm-wood", label: "Natural Oak", primary: "#C49A6C", secondary: "#E5DFD5", accent: "#4A3C31" },
  { id: "walnut", label: "Dark Walnut", primary: "#5B3E2B", secondary: "#C8BEB0", accent: "#261C15" },
  { id: "charcoal", label: "Charcoal", primary: "#35383D", secondary: "#6B7078", accent: "#181A1D" },
  { id: "linen", label: "Soft Linen", primary: "#EBE6DC", secondary: "#C9C0B1", accent: "#6F685F" },
  { id: "navy", label: "Deep Slate", primary: "#2E3D4F", secondary: "#D4CFC7", accent: "#1A222C" },
  { id: "slate", label: "Muted Sage", primary: "#6D786F", secondary: "#DFDCD4", accent: "#333A35" },
];

export function createDefaultCaseDocument(): CaseDocument {
  return {
    schemaVersion: "1.0.0",
    caseId: "CASE-2026-041",
    caseName: "Apartment 4B — Living Room Reconstruction",
    updatedAt: new Date().toISOString(),
    summary: "Photorealistic modular living room scene ready for forensic staging, measurement, and Gaussian Splat alignment.",
    room: {
      width: 5.8,
      depth: 4.8,
      height: 2.85,
      floorFinish: "oak",
      wallFinish: "warm-plaster",
      lightingMood: "daylight",
      sunAngle: 42,
      scaleProvenance: "template-default",
      openings: [
        {
          id: "op-win-1",
          kind: "window",
          wall: "north",
          offset: -0.08,
          width: 2.2,
          height: 1.55,
          sillHeight: 0.85,
          treatment: "blinds",
        },
        {
          id: "op-door-1",
          kind: "door",
          wall: "east",
          offset: 0.22,
          width: 0.92,
          height: 2.1,
          sillHeight: 0,
          treatment: "none",
        },
      ],
    },
    assets: [
      {
        id: "asset-rug-1",
        assetType: "rug",
        variant: "standard",
        palette: "linen",
        position: [-0.35, 0, 0.25],
        rotationY: 0,
        scale: [1.1, 1, 1.05],
        label: "Living Area Rug",
      },
      {
        id: "asset-sofa-1",
        assetType: "sofa",
        variant: "standard",
        palette: "neutral",
        position: [-0.45, 0, -1.2],
        rotationY: 0,
        scale: [1, 1, 1],
        label: "Upholstered Sofa",
      },
      {
        id: "asset-table-1",
        assetType: "coffee-table",
        variant: "standard",
        palette: "walnut",
        position: [-0.4, 0, 0.12],
        rotationY: 0,
        scale: [1, 1, 1],
        label: "Coffee Table",
      },
      {
        id: "asset-chair-1",
        assetType: "armchair",
        variant: "modern",
        palette: "charcoal",
        position: [-2.05, 0, 0.35],
        rotationY: 1.15,
        scale: [1, 1, 1],
        label: "Lounge Chair",
      },
      {
        id: "asset-tv-1",
        assetType: "tv-console",
        variant: "standard",
        palette: "walnut",
        position: [-0.35, 0, 1.98],
        rotationY: Math.PI,
        scale: [1, 1, 1],
        label: "Media Console",
      },
      {
        id: "asset-lamp-1",
        assetType: "floor-lamp",
        variant: "modern",
        palette: "charcoal",
        position: [1.15, 0, -1.55],
        rotationY: -0.6,
        scale: [1, 1, 1],
        label: "Floor Lamp",
      },
      {
        id: "asset-shelf-1",
        assetType: "bookshelf",
        variant: "standard",
        palette: "warm-wood",
        position: [-2.55, 0, -1.4],
        rotationY: Math.PI / 2,
        scale: [1, 1, 1],
        label: "West Bookshelf",
      },
      {
        id: "asset-plant-1",
        assetType: "plant",
        variant: "standard",
        palette: "neutral",
        position: [2.1, 0, -1.72],
        rotationY: 0.4,
        scale: [1, 1, 1],
        label: "Corner Potted Plant",
      },
    ],
    markers: [
      {
        id: "ev-1",
        number: 1,
        position: [0.55, 0, 0.72],
        rotationY: 0.3,
        title: "Spent Casing — Floor NE",
        notes: "9mm brass casing recovered 0.72m south of room centerline near rug edge.",
        category: "ballistic",
        timestamp: "09:14",
      },
      {
        id: "ev-2",
        number: 2,
        position: [-0.15, 0.43, 0.15],
        rotationY: -0.25,
        title: "Latent Print — Coffee Table",
        notes: "Partial ridge impression lifted from tabletop center quadrant.",
        category: "trace",
        timestamp: "09:22",
      },
      {
        id: "ev-3",
        number: 3,
        position: [2.25, 0, 0.92],
        rotationY: -1.1,
        title: "Threshold Scuff — East Door",
        notes: "Rubber sole transfer mark 0.65m inside east entry threshold.",
        category: "entry",
        timestamp: "09:31",
      },
    ],
    tapes: [],
    chalks: [],
    trajectories: [],
    pins: [],
    measurements: [
      {
        id: "meas-init-1",
        kind: "distance",
        points: [
          [0.55, 0.04, 0.72],
          [2.25, 0.04, 0.92],
        ],
        label: "Marker #1 to East Entry",
      },
    ],
    bookmarks: [
      {
        id: "cam-overview",
        name: "Overview",
        position: [4.6, 3.85, 4.9],
        target: [-0.1, 0.75, 0],
        fov: 45,
      },
      {
        id: "cam-eye",
        name: "Eye Level (1.7m)",
        position: [2.15, 1.68, 1.45],
        target: [-0.95, 1.05, -0.75],
        fov: 52,
      },
      {
        id: "cam-top",
        name: "Top-Down Plan",
        position: [0, 8.8, 0.01],
        target: [0, 0, 0],
        fov: 40,
        orthographic: true,
      },
      {
        id: "cam-corner",
        name: "NW Corner",
        position: [-2.45, 2.35, -1.95],
        target: [0.45, 0.75, 0.65],
        fov: 54,
      },
    ],
    scaleProvenance: "template-default",
  };
}

export function createBedroomPreset(): CaseDocument {
  const base = createDefaultCaseDocument();
  return {
    ...base,
    caseId: "CASE-2026-042",
    caseName: "Suite 2A — Bedroom Layout",
    summary: "Generalized photorealistic bedroom with swappable headboard, blinds, and nightstands.",
    room: {
      width: 4.8,
      depth: 4.4,
      height: 2.75,
      floorFinish: "walnut",
      wallFinish: "cool-white",
      lightingMood: "daylight",
      sunAngle: 58,
      openings: [
        {
          id: "op-bed-win",
          kind: "window",
          wall: "west",
          offset: 0,
          width: 1.8,
          height: 1.45,
          sillHeight: 0.9,
          treatment: "blinds",
        },
        {
          id: "op-bed-door",
          kind: "door",
          wall: "south",
          offset: 0.25,
          width: 0.88,
          height: 2.08,
          sillHeight: 0,
          treatment: "none",
        },
      ],
    },
    assets: [
      {
        id: "bed-rug",
        assetType: "rug",
        variant: "modern",
        palette: "linen",
        position: [0, 0, -0.35],
        rotationY: 0,
        scale: [1.05, 1, 1.1],
        label: "Bedroom Rug",
      },
      {
        id: "bed-main",
        assetType: "bed",
        variant: "standard",
        palette: "neutral",
        position: [0, 0, -1.0],
        rotationY: 0,
        scale: [1, 1, 1],
        label: "Queen Bed",
      },
      {
        id: "bed-ns-l",
        assetType: "nightstand",
        variant: "standard",
        palette: "warm-wood",
        position: [-1.2, 0, -1.85],
        rotationY: 0,
        scale: [1, 1, 1],
        label: "West Nightstand",
      },
      {
        id: "bed-ns-r",
        assetType: "nightstand",
        variant: "standard",
        palette: "warm-wood",
        position: [1.2, 0, -1.85],
        rotationY: 0,
        scale: [1, 1, 1],
        label: "East Nightstand",
      },
      {
        id: "bed-dresser",
        assetType: "cabinet",
        variant: "standard",
        palette: "walnut",
        position: [1.95, 0, 0.25],
        rotationY: -Math.PI / 2,
        scale: [1, 1, 1],
        label: "East Dresser",
      },
      {
        id: "bed-desk",
        assetType: "desk",
        variant: "modern",
        palette: "warm-wood",
        position: [-1.6, 0, 1.25],
        rotationY: Math.PI / 2,
        scale: [0.9, 1, 0.9],
        label: "Window Desk",
      },
    ],
    markers: [
      {
        id: "ev-b1",
        number: 1,
        position: [-1.32, 0, -0.45],
        rotationY: 0.4,
        title: "Floor Evidence — Bedside W",
        notes: "Item documented adjacent to west bedside perimeter.",
        category: "physical",
        timestamp: "10:05",
      },
    ],
    measurements: [],
  };
}

export function normalizeReconstructionToCase(
  recon: any,
  prev: CaseDocument,
  sourceLabel?: string
): CaseDocument {
  const clamp = (v: number, lo: number, hi: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

  const width = clamp(recon?.width, 3.0, 10.0, prev.room.width);
  const depth = clamp(recon?.depth, 3.0, 10.0, prev.room.depth);
  const height = clamp(recon?.height, 2.3, 4.2, prev.room.height);

  const validFloors: FloorFinish[] = ["oak", "walnut", "concrete", "tile", "carpet"];
  const validWalls: WallFinish[] = ["warm-plaster", "cool-white", "charcoal", "sage", "brick"];
  const validMoods: LightingMood[] = ["daylight", "overcast", "evening", "forensic"];
  const validWallsSide: WallSide[] = ["north", "south", "east", "west"];
  const validTreatments: WindowTreatment[] = ["blinds", "curtains", "none"];
  const validAssetTypes = new Set<string>(ASSET_CATALOG.map((c) => c.type));
  const validVariants: AssetVariant[] = ["standard", "modern", "minimal", "classic"];
  const validPalettes: AssetPalette[] = [
    "neutral",
    "warm-wood",
    "walnut",
    "charcoal",
    "linen",
    "navy",
    "slate",
  ];

  const openings: RoomOpening[] = Array.isArray(recon?.openings)
    ? recon.openings.slice(0, 8).map((op: any, idx: number) => {
        const kind: OpeningKind = op?.kind === "door" ? "door" : "window";
        const wall: WallSide = validWallsSide.includes(op?.wall) ? op.wall : "north";
        return {
          id: `op-ai-${Date.now()}-${idx}`,
          kind,
          wall,
          offset: clamp(op?.offset, -0.38, 0.38, 0),
          width: clamp(op?.width, 0.7, 3.2, kind === "door" ? 0.92 : 1.6),
          height: clamp(op?.height, 0.8, height - 0.3, kind === "door" ? 2.1 : 1.4),
          sillHeight: kind === "door" ? 0 : clamp(op?.sillHeight, 0.4, 1.3, 0.85),
          treatment:
            kind === "window" && validTreatments.includes(op?.treatment)
              ? op.treatment
              : kind === "window"
                ? "blinds"
                : "none",
        };
      })
    : prev.room.openings;

  const halfW = width / 2 - 0.35;
  const halfD = depth / 2 - 0.35;
  const assets: SceneAsset[] = Array.isArray(recon?.assets)
    ? recon.assets
        .filter((a: any) => validAssetTypes.has(a?.assetType))
        .slice(0, 20)
        .map((a: any, idx: number) => ({
          id: `asset-ai-${Date.now()}-${idx}`,
          assetType: a.assetType as AssetType,
          variant: validVariants.includes(a?.variant) ? a.variant : "standard",
          palette: validPalettes.includes(a?.palette) ? a.palette : "neutral",
          position: [
            clamp(a?.x, -halfW, halfW, 0),
            0,
            clamp(a?.z, -halfD, halfD, 0),
          ],
          rotationY: typeof a?.rotationY === "number" && Number.isFinite(a.rotationY) ? a.rotationY : 0,
          scale: [1, 1, 1],
          label: typeof a?.label === "string" && a.label.trim() ? a.label.trim().slice(0, 40) : a.assetType,
        }))
    : prev.assets;

  return {
    ...prev,
    caseName: sourceLabel || prev.caseName,
    updatedAt: new Date().toISOString(),
    summary:
      typeof recon?.summary === "string" && recon.summary.trim()
        ? recon.summary.trim()
        : prev.summary,
    room: {
      width,
      depth,
      height,
      floorFinish: validFloors.includes(recon?.floorFinish) ? recon.floorFinish : prev.room.floorFinish,
      wallFinish: validWalls.includes(recon?.wallFinish) ? recon.wallFinish : prev.room.wallFinish,
      lightingMood: validMoods.includes(recon?.lightingMood) ? recon.lightingMood : prev.room.lightingMood,
      sunAngle: clamp(recon?.sunAngle, 0, 360, prev.room.sunAngle),
      openings,
      scaleProvenance: "ai-estimated",
      calibrationInfo: undefined,
    },
    assets,
    scaleProvenance: "ai-estimated",
    calibration: undefined,
  };
}

export const METERS_PER_FOOT = 0.3048;

export function metersToDisplayNumber(meters: number, unit: UnitSystem): number {
  const val = unit === "imperial" ? meters / METERS_PER_FOOT : meters;
  return Number(val.toFixed(2));
}

export function displayNumberToMeters(val: number, unit: UnitSystem): number {
  return unit === "imperial" ? val * METERS_PER_FOOT : val;
}

export function unitShortLabel(unit: UnitSystem): string {
  return unit === "imperial" ? "ft" : "m";
}

export function formatScaleProvenance(
  prov?: ScaleProvenance,
  calibration?: CalibrationInfo
): string {
  switch (prov) {
    case "calibrated":
      return calibration
        ? `Calibrated real-world (×${calibration.factor.toFixed(2)})`
        : "Calibrated real-world scale";
    case "user-entered":
      return "Scene coords · User-entered";
    case "ai-estimated":
      return "Scene coords · AI-estimated (uncalibrated)";
    case "cad-verified":
      return "CAD-verified (bbox-gated)";
    default:
      return "Scene coords · Template default (uncalibrated)";
  }
}

export function formatLength(meters: number, unit: UnitSystem): string {
  if (unit === "imperial") {
    const totalInches = meters * 39.3701;
    const feet = Math.floor(totalInches / 12);
    const inches = totalInches - feet * 12;
    return `${feet}' ${inches.toFixed(1)}"`;
  }
  return meters >= 1 ? `${meters.toFixed(2)} m` : `${(meters * 100).toFixed(1)} cm`;
}

export function formatArea(sqMeters: number, unit: UnitSystem): string {
  if (unit === "imperial") {
    return `${(sqMeters * 10.7639).toFixed(1)} sq ft`;
  }
  return `${sqMeters.toFixed(2)} m²`;
}

/**
 * Pluggable CAD/JSON adapter interface designed for future DXF/IFC/Revit plugin automation.
 */
export const DEFAULT_CAD_JSON_ADAPTER: CadPluginAdapter = {
  id: "scenekit-modular-json-v1",
  name: "SceneKit Modular CAD Schema (.case.json)",
  extensions: [".json", ".case.json"],
  exportRoom: (doc) => JSON.stringify(doc, null, 2),
  importRoom: (raw) => {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.room) {
      throw new Error("Invalid SceneKit case file.");
    }
    return parsed as Partial<CaseDocument>;
  },
};
