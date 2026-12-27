import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Crosshair,
  Download,
  Eye,
  FileJson,
  Grid3X3,
  Layers,
  Loader2,
  MapPin,
  MousePointer2,
  Move,
  Palette,
  Plus,
  Redo2,
  RotateCw,
  Ruler,
  Scaling,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import {
  ASSET_CATALOG,
  AssetPalette,
  AssetType,
  AssetVariant,
  CameraBookmark,
  CaseDocument,
  DEFAULT_CAD_JSON_ADAPTER,
  FloorFinish,
  LightingMood,
  PALETTE_SWATCHES,
  RoomOpening,
  SplatLayerConfig,
  ToolMode,
  UnitSystem,
  ViewRenderMode,
  WallFinish,
  WallSide,
  WindowTreatment,
  createBedroomPreset,
  createDefaultCaseDocument,
  displayNumberToMeters,
  formatArea,
  formatLength,
  formatScaleProvenance,
  metersToDisplayNumber,
  normalizeReconstructionToCase,
  unitShortLabel,
} from "./types";
import {
  ForensicsViewport,
  ForensicsViewportHandle,
  SelectedEntity,
} from "./ForensicsViewport";
import {
  GaussianSplatData,
  generatePhotoSplatCloud,
  parsePlyGaussian,
  parseSplatBinary,
} from "./gaussianSplat";
import {
  computeMeasurementValue,
  computeTrajectoryMetrics,
} from "./assetFactory";
import {
  composeMultiAngleCaseSheet,
  downloadBlob,
  downloadDataUrl,
} from "./exportUtils";
import {
  DEFAULT_FLOOR_PBR_MAP,
  DEFAULT_WALL_PBR_MAP,
  PBR_LIBRARY,
  PbrCategory,
} from "./pbrLibrary";
import {
  BUNDLED_MODELS,
  getNormalizedModelSize,
  resolveModelSpec,
} from "./modelLibrary";

type DockTab = "select" | "place" | "forensics" | "measure" | "splat" | "assist";
type DrawerMode = "none" | "inspector" | "log" | "room" | "materials";

const DRAWER_LABELS: Record<DrawerMode, string> = {
  none: "",
  inspector: "Item Inspector",
  log: "Evidence Log",
  room: "Room Shell",
  materials: "PBR Textures",
};

const STORAGE_KEY = "scenekit3d_case_v1";

function NumericField({
  label,
  ariaLabel,
  value,
  unit,
  step = 0.05,
  min,
  max,
  decimals = 2,
  onCommit,
}: {
  label: string;
  ariaLabel: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  decimals?: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(() => value.toFixed(decimals));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value.toFixed(decimals));
    }
  }, [value, decimals, focused]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setDraft(value.toFixed(decimals));
      return;
    }
    let clamped = parsed;
    if (typeof min === "number") clamped = Math.max(min, clamped);
    if (typeof max === "number") clamped = Math.min(max, clamped);
    setDraft(clamped.toFixed(decimals));
    if (Math.abs(clamped - value) > 1e-4) {
      onCommit(clamped);
    }
  };

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] text-white/55 font-medium flex items-center justify-between">
        <span>{label}</span>
        {unit && <span className="font-mono text-white/35">{unit}</span>}
      </span>
      <input
        type="number"
        aria-label={ariaLabel}
        step={step}
        min={min}
        max={max}
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setDraft(e.target.value);
          // Also commit live when using browser steppers or typing valid numbers cleanly
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed) && e.target.value.trim() !== "" && !e.target.value.endsWith(".")) {
            let clamped = parsed;
            if (typeof min === "number") clamped = Math.max(min, clamped);
            if (typeof max === "number") clamped = Math.min(max, clamped);
            if (Math.abs(clamped - value) > 1e-4) {
              onCommit(clamped);
            }
          }
        }}
        onBlur={(e) => {
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit((e.target as HTMLInputElement).value);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="w-full bg-white/8 border border-white/14 rounded-lg px-2 py-1.5 text-[11px] font-mono tabular-nums text-white focus:outline-none focus:border-amber-400/70"
      />
    </label>
  );
}

interface ForensicsStudioProps {
  clientId: string;
  pendingPhotoImport: { imageBase64: string; label: string } | null;
  onConsumedPhotoImport: () => void;
  exportDialogOpen: boolean;
  onCloseExportDialog: () => void;
  exportTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  cameFromStyles?: boolean;
  onBackToStyles?: () => void;
}

export function ForensicsStudio({
  clientId,
  pendingPhotoImport,
  onConsumedPhotoImport,
  exportDialogOpen,
  onCloseExportDialog,
  exportTriggerRef,
  cameFromStyles = false,
  onBackToStyles,
}: ForensicsStudioProps) {
  const viewportRef = useRef<ForensicsViewportHandle>(null);
  const splatInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const caseImportRef = useRef<HTMLInputElement>(null);
  const customTexInputRef = useRef<HTMLInputElement>(null);
  const customTexTargetRef = useRef<"floor" | "wall" | "asset">("floor");
  const exportCloseBtnRef = useRef<HTMLButtonElement>(null);
  const prevExportOpenRef = useRef(false);

  const [caseDoc, setCaseDoc] = useState<CaseDocument>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.room && Array.isArray(parsed.assets)) {
          return parsed as CaseDocument;
        }
      }
    } catch {
      // ignore invalid storage
    }
    return createDefaultCaseDocument();
  });

  const [history, setHistory] = useState<CaseDocument[]>([]);
  const [future, setFuture] = useState<CaseDocument[]>([]);
  const [cameraHistory, setCameraHistory] = useState<CameraBookmark[]>([]);

  const [dockTab, setDockTab] = useState<DockTab>("select");
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("none");
  const [drawerHistory, setDrawerHistory] = useState<DrawerMode[]>([]);
  const [pbrTab, setPbrTab] = useState<PbrCategory>("floor");

  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [transformMode, setTransformMode] = useState<"translate" | "rotate" | "scale">("translate");
  const [activeAssetType, setActiveAssetType] = useState<AssetType>("bed");
  const [selected, setSelected] = useState<SelectedEntity | null>(null);

  const [cadOverlay, setCadOverlay] = useState(false);
  const [smartCutaway, setSmartCutaway] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [unitSystem, setUnitSystem] = useState<UnitSystem>("metric");
  const [renderMode, setRenderMode] = useState<ViewRenderMode>("photoreal");

  const [splatData, setSplatData] = useState<GaussianSplatData | null>(null);
  const [splatConfig, setSplatConfig] = useState<SplatLayerConfig>({
    enabled: true,
    sourceName: "No splat loaded",
    sourceKind: "none",
    splatCount: 0,
    opacity: 0.88,
    splatScale: 1.0,
    offsetY: 0,
    rotationY: 0,
  });

  const [aiPrompt, setAiPrompt] = useState("");
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [pendingCalibration, setPendingCalibration] = useState<{
    p1: [number, number, number];
    p2: [number, number, number];
    measuredMeters: number;
  } | null>(null);
  const [calibKnownInput, setCalibKnownInput] = useState("");

  const showToast = useCallback((text: string, tone: "info" | "error" = "info") => {
    setToast({ text, tone });
  }, []);

  // Accessible dialog focus management: move focus in on open, restore to trigger button on close
  useEffect(() => {
    if (exportDialogOpen && !prevExportOpenRef.current) {
      requestAnimationFrame(() => exportCloseBtnRef.current?.focus());
    } else if (!exportDialogOpen && prevExportOpenRef.current) {
      requestAnimationFrame(() => exportTriggerRef?.current?.focus());
    }
    prevExportOpenRef.current = exportDialogOpen;
  }, [exportDialogOpen, exportTriggerRef]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Auto-persist locally in browser
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(caseDoc));
    } catch {
      // ignore quota errors
    }
  }, [caseDoc]);

  const commitCase = useCallback((updater: (prev: CaseDocument) => CaseDocument) => {
    setCaseDoc((prev) => {
      const next = updater(prev);
      setHistory((h) => [...h.slice(-24), prev]);
      setFuture([]);
      return { ...next, updatedAt: new Date().toISOString() };
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setFuture((f) => [caseDoc, ...f.slice(0, 24)]);
      setCaseDoc(previous);
      return h.slice(0, -1);
    });
  }, [caseDoc]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setHistory((h) => [...h.slice(-24), caseDoc]);
      setCaseDoc(next);
      return f.slice(1);
    });
  }, [caseDoc]);

  // Keyboard shortcuts for transform modes, Escape (modal first!), Delete, Undo/Redo, Hide HUD
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (exportDialogOpen) {
          e.preventDefault();
          onCloseExportDialog();
          return;
        }
        if (pendingCalibration) {
          e.preventDefault();
          setPendingCalibration(null);
          setToolMode("select");
          return;
        }
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "g" || e.key === "G") {
        setToolMode("select");
        setTransformMode("translate");
      } else if (e.key === "r" || e.key === "R") {
        setToolMode("select");
        setTransformMode("rotate");
      } else if (e.key === "s" || e.key === "S") {
        setToolMode("select");
        setTransformMode("scale");
      } else if (e.key === "h" || e.key === "H") {
        setDockCollapsed((v) => !v);
      } else if (e.key === "Escape") {
        setToolMode("select");
        setSelected(null);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        deleteSelectedEntity(selected);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, handleUndo, handleRedo, exportDialogOpen, onCloseExportDialog, pendingCalibration]);

  // Apply 2-point Known-Length Calibration uniformly across the entire scene
  const applyKnownLengthCalibration = () => {
    if (!pendingCalibration) return;
    const entered = parseFloat(calibKnownInput);
    if (!Number.isFinite(entered) || entered <= 0.05) {
      showToast("Enter a positive known real-world length.", "error");
      return;
    }
    const knownMeters = displayNumberToMeters(entered, unitSystem);
    const factor = knownMeters / Math.max(0.01, pendingCalibration.measuredMeters);
    if (factor < 0.25 || factor > 4.0) {
      showToast("Calibration factor out of safe range (0.25× to 4.0×). Re-pick points.", "error");
      return;
    }

    const scaleVec = (v: [number, number, number]): [number, number, number] => [
      Number((v[0] * factor).toFixed(3)),
      Number((v[1] * factor).toFixed(3)),
      Number((v[2] * factor).toFixed(3)),
    ];

    commitCase((prev) => ({
      ...prev,
      scaleProvenance: "calibrated",
      calibration: {
        measuredSceneMeters: Number(pendingCalibration.measuredMeters.toFixed(3)),
        knownRealMeters: Number(knownMeters.toFixed(3)),
        factor: Number(factor.toFixed(4)),
        calibratedAt: new Date().toISOString(),
      },
      room: {
        ...prev.room,
        width: Number(Math.max(2.5, Math.min(18, prev.room.width * factor)).toFixed(2)),
        depth: Number(Math.max(2.5, Math.min(18, prev.room.depth * factor)).toFixed(2)),
        height: Number(Math.max(2.1, Math.min(6, prev.room.height * factor)).toFixed(2)),
        openings: prev.room.openings.map((o) => ({
          ...o,
          width: Number((o.width * factor).toFixed(2)),
          height: Number((o.height * factor).toFixed(2)),
          sillHeight: Number((o.sillHeight * factor).toFixed(2)),
        })),
      },
      assets: prev.assets.map((a) => ({
        ...a,
        position: scaleVec(a.position),
        scale: [
          Number((a.scale[0] * factor).toFixed(3)),
          Number((a.scale[1] * factor).toFixed(3)),
          Number((a.scale[2] * factor).toFixed(3)),
        ],
      })),
      markers: prev.markers.map((m) => ({ ...m, position: scaleVec(m.position) })),
      tapes: prev.tapes.map((t) => ({
        ...t,
        start: scaleVec(t.start),
        end: scaleVec(t.end),
      })),
      chalks: prev.chalks.map((c) => ({
        ...c,
        position: scaleVec(c.position),
        scale: Number((c.scale * factor).toFixed(3)),
      })),
      trajectories: prev.trajectories.map((tr) => ({
        ...tr,
        origin: scaleVec(tr.origin),
        impact: scaleVec(tr.impact),
      })),
      pins: prev.pins.map((p) => ({ ...p, position: scaleVec(p.position) })),
      measurements: prev.measurements.map((m) => ({
        ...m,
        points: m.points.map(scaleVec),
      })),
    }));

    setPendingCalibration(null);
    setCalibKnownInput("");
    setToolMode("measure-distance");
    showToast(
      `Scene calibrated (${factor.toFixed(3)}×) to ${formatLength(knownMeters, unitSystem)}. Measurements now reflect calibrated scale.`
    );
  };

  const deleteSelectedEntity = (sel: SelectedEntity) => {
    commitCase((prev) => {
      switch (sel.kind) {
        case "asset":
          return { ...prev, assets: prev.assets.filter((a) => a.id !== sel.id) };
        case "marker":
          return { ...prev, markers: prev.markers.filter((m) => m.id !== sel.id) };
        case "tape":
          return { ...prev, tapes: prev.tapes.filter((t) => t.id !== sel.id) };
        case "chalk":
          return { ...prev, chalks: prev.chalks.filter((c) => c.id !== sel.id) };
        case "trajectory":
          return { ...prev, trajectories: prev.trajectories.filter((t) => t.id !== sel.id) };
        case "pin":
          return { ...prev, pins: prev.pins.filter((p) => p.id !== sel.id) };
        case "measurement":
          return { ...prev, measurements: prev.measurements.filter((m) => m.id !== sel.id) };
      }
    });
    setSelected(null);
  };

  // Photo-to-3D Reconstruction + Gaussian Splat Projection
  const runPhotoTo3D = useCallback(
    async (imageBase64: string, label: string) => {
      setBusyMessage("Reconstructing photorealistic 3D room & Gaussian Splat depth cloud...");
      try {
        const res = await fetch("/api/reconstruct-room", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-client-id": clientId },
          body: JSON.stringify({ imageBase64 }),
        });
        const data = await res.json();
        if (!res.ok || !data.reconstruction) {
          throw new Error(data.error || "Room reconstruction failed.");
        }

        const updatedDoc = normalizeReconstructionToCase(data.reconstruction, caseDoc, label);
        commitCase(() => updatedDoc);

        // Simultaneously synthesize a photo-projected depth point cloud aligned to the AI-estimated layout
        const cloud = await generatePhotoSplatCloud(imageBase64, updatedDoc.room, `${label} (Depth Cloud)`);
        setSplatData(cloud);
        setSplatConfig({
          enabled: true,
          sourceName: cloud.name,
          sourceKind: "photo-cloud",
          splatCount: cloud.count,
          opacity: 0.55,
          splatScale: 1.0,
          offsetY: 0,
          rotationY: 0,
        });
        setRenderMode("photoreal");
        showToast(
          updatedDoc.summary ||
            "AI-estimated modular layout built with a photo-derived depth point cloud. Calibrate scale before real-world measurement."
        );
      } catch (err: any) {
        showToast(err?.message || "Failed to estimate 3D layout from image.", "error");
      } finally {
        setBusyMessage(null);
      }
    },
    [clientId, caseDoc, commitCase, showToast]
  );

  // Consume photo sent from the Style Visualizer tab
  useEffect(() => {
    if (pendingPhotoImport) {
      const { imageBase64, label } = pendingPhotoImport;
      onConsumedPhotoImport();
      runPhotoTo3D(imageBase64, label);
    }
  }, [pendingPhotoImport, onConsumedPhotoImport, runPhotoTo3D]);

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        runPhotoTo3D(reader.result, file.name.replace(/\.[^.]+$/, ""));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSamplePhotoTo3D = async () => {
    try {
      setBusyMessage("Loading sample room photo...");
      const resp = await fetch("/test-image2.jpeg");
      const blob = await resp.blob();
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      await runPhotoTo3D(base64, "Sample Room — AI Layout");
    } catch {
      setBusyMessage(null);
      showToast("Could not load sample room photo.", "error");
    }
  };

  // Import native .splat or .ply Gaussian Splat scan
  const handleSplatFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyMessage(`Parsing external Gaussian Splat (${file.name})...`);
    try {
      const buf = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith(".ply")
        ? parsePlyGaussian(buf, file.name)
        : parseSplatBinary(buf, file.name);
      setSplatData(parsed);
      setSplatConfig({
        enabled: true,
        sourceName: parsed.name,
        sourceKind: "file",
        splatCount: parsed.count,
        opacity: 0.92,
        splatScale: 1.0,
        offsetY: 0,
        rotationY: 0,
      });
      setRenderMode("hybrid");
      showToast(`Loaded ${parsed.count.toLocaleString()} external Gaussian splats from ${parsed.name}.`);
    } catch (err: any) {
      showToast(err?.message || "Unsupported or corrupted .splat/.ply file.", "error");
    } finally {
      setBusyMessage(null);
      e.target.value = "";
    }
  };

  const handleCaptureRoomSplat = () => {
    const data = viewportRef.current?.generateRoomSplat();
    if (!data) return;
    setSplatData(data);
    setSplatConfig({
      enabled: true,
      sourceName: data.name,
      sourceKind: "room-scan",
      splatCount: data.count,
      opacity: 0.82,
      splatScale: 1.05,
      offsetY: 0,
      rotationY: 0,
    });
    setRenderMode("hybrid");
    showToast(`Sampled ${data.count.toLocaleString()} mesh points for point-cloud preview (Hybrid view).`);
  };

  // Natural-language AI Room Assist
  const runAiAssist = async (promptText?: string) => {
    const query = (promptText ?? aiPrompt).trim();
    if (!query) return;
    setBusyMessage("Applying AI room customization...");
    try {
      const compactRoom = {
        ...caseDoc.room,
        assets: caseDoc.assets.map((a) => ({
          assetType: a.assetType,
          variant: a.variant,
          palette: a.palette,
          x: Number(a.position[0].toFixed(2)),
          z: Number(a.position[2].toFixed(2)),
          rotationY: Number(a.rotationY.toFixed(2)),
          label: a.label,
        })),
      };
      const res = await fetch("/api/assist-room", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-id": clientId },
        body: JSON.stringify({ instruction: query, currentRoom: compactRoom }),
      });
      const data = await res.json();
      if (!res.ok || !data.reconstruction) {
        throw new Error(data.error || "AI assist failed.");
      }
      commitCase((prev) => normalizeReconstructionToCase(data.reconstruction, prev));
      setAiPrompt("");
      showToast(data.reconstruction.summary || "Room updated via AI Assist.");
    } catch (err: any) {
      showToast(err?.message || "Failed to apply AI room assist.", "error");
    } finally {
      setBusyMessage(null);
    }
  };

  // Multi-angle contact sheet & portable exports
  const handleExportMultiAngleSheet = async () => {
    const snaps = viewportRef.current?.captureMultiAngleSnapshots(caseDoc.bookmarks);
    if (!snaps || snaps.length === 0) return;
    setBusyMessage("Composing multi-angle forensic case sheet...");
    try {
      const sheetUrl = await composeMultiAngleCaseSheet(snaps, caseDoc, unitSystem);
      downloadDataUrl(sheetUrl, `${caseDoc.caseId.toLowerCase()}-multi-angle-sheet.png`);
      showToast("Exported 4-angle forensic contact sheet PNG.");
    } catch {
      showToast("Failed to compose contact sheet.", "error");
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExportSingleSnapshot = () => {
    const url = viewportRef.current?.captureSnapshot();
    if (url) {
      downloadDataUrl(url, `${caseDoc.caseId.toLowerCase()}-view.png`);
      showToast("Saved current viewport snapshot PNG.");
    }
  };

  const handleExportGlb = async () => {
    setBusyMessage("Exporting 3D scene as GLB...");
    try {
      const blob = await viewportRef.current?.exportGlb();
      if (blob) {
        downloadBlob(blob, `${caseDoc.caseId.toLowerCase()}-scene.glb`);
        showToast("Exported 3D scene (.glb).");
      }
    } catch {
      showToast("Failed to export GLB.", "error");
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExportCaseJson = () => {
    const serialized = DEFAULT_CAD_JSON_ADAPTER.exportRoom(caseDoc);
    downloadBlob(
      new Blob([serialized], { type: "application/json" }),
      `${caseDoc.caseId.toLowerCase()}.case.json`
    );
    showToast("Saved portable modular case schema (.case.json).");
  };

  const handleImportCaseJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      try {
        const imported = DEFAULT_CAD_JSON_ADAPTER.importRoom(String(reader.result));
        commitCase((prev) => ({
          ...prev,
          ...imported,
          room: { ...prev.room, ...(imported.room || {}) },
        }));
        showToast(`Loaded case schema from ${file.name}.`);
        onCloseExportDialog();
      } catch (err: any) {
        showToast(err?.message || "Invalid .case.json file.", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const openDrawer = useCallback((next: DrawerMode) => {
    setDrawerMode((prev) => {
      if (prev === next) return next;
      if (prev !== "none" && next !== "none") {
        setDrawerHistory((h) => [...h.slice(-6), prev]);
      } else if (next === "none") {
        setDrawerHistory([]);
      }
      return next;
    });
  }, []);

  const handleDrawerBack = useCallback(() => {
    setDrawerHistory((h) => {
      if (h.length === 0) {
        setDrawerMode("none");
        return h;
      }
      const prev = h[h.length - 1];
      setDrawerMode(prev);
      return h.slice(0, -1);
    });
  }, []);

  const focusCameraWithHistory = useCallback((targetBm: CameraBookmark) => {
    const current = viewportRef.current?.getCurrentCamera();
    if (current) {
      setCameraHistory((h) => [...h.slice(-12), current]);
    }
    viewportRef.current?.focusCamera(targetBm);
  }, []);

  const handleCameraBack = useCallback(() => {
    setCameraHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      viewportRef.current?.focusCamera(prev);
      return h.slice(0, -1);
    });
  }, []);

  const handleCustomTextureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) return;
      const target = customTexTargetRef.current;
      if (target === "floor") {
        commitCase((prev) => ({
          ...prev,
          room: { ...prev.room, floorCustomTex: dataUrl, floorPbrId: undefined },
        }));
        showToast(`Applied custom floor texture (${file.name}).`);
      } else if (target === "wall") {
        commitCase((prev) => ({
          ...prev,
          room: { ...prev.room, wallCustomTex: dataUrl, wallPbrId: undefined },
        }));
        showToast(`Applied custom wall texture (${file.name}).`);
      } else if (target === "asset" && selected?.kind === "asset") {
        commitCase((prev) => ({
          ...prev,
          assets: prev.assets.map((a) =>
            a.id === selected.id ? { ...a, customTexUrl: dataUrl, pbrMaterialId: undefined } : a
          ),
        }));
        showToast(`Applied custom texture to selected item.`);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSelectEntity = (sel: SelectedEntity | null) => {
    setSelected(sel);
    if (sel) {
      openDrawer("inspector");
    } else if (drawerMode === "inspector") {
      setDrawerMode("none");
      setDrawerHistory([]);
    }
  };

  // Focus camera directly on any logged item
  const focusOnPoint = (pt: [number, number, number], dist = 2.1) => {
    focusCameraWithHistory({
      id: "focus",
      name: "Focus",
      position: [pt[0] + dist * 0.72, Math.max(1.15, pt[1] + dist * 0.58), pt[2] + dist * 0.72],
      target: pt,
      fov: 44,
    });
  };

  const focusDownTrajectory = (origin: [number, number, number], impact: [number, number, number]) => {
    const dx = origin[0] - impact[0];
    const dy = origin[1] - impact[1];
    const dz = origin[2] - impact[2];
    const len = Math.max(0.1, Math.hypot(dx, dy, dz));
    const back = 0.65;
    focusCameraWithHistory({
      id: "traj-sight",
      name: "Trajectory Sightline",
      position: [
        origin[0] + (dx / len) * back,
        Math.max(0.35, origin[1] + (dy / len) * back + 0.08),
        origin[2] + (dz / len) * back,
      ],
      target: impact,
      fov: 42,
    });
  };

  // Resolve currently selected entity record
  const selectedAsset =
    selected?.kind === "asset" ? caseDoc.assets.find((a) => a.id === selected.id) : null;
  const selectedMarker =
    selected?.kind === "marker" ? caseDoc.markers.find((m) => m.id === selected.id) : null;
  const selectedTrajectory =
    selected?.kind === "trajectory"
      ? caseDoc.trajectories.find((t) => t.id === selected.id)
      : null;
  const selectedPin =
    selected?.kind === "pin" ? caseDoc.pins.find((p) => p.id === selected.id) : null;
  const selectedChalk =
    selected?.kind === "chalk" ? caseDoc.chalks.find((c) => c.id === selected.id) : null;
  const selectedTape =
    selected?.kind === "tape" ? caseDoc.tapes.find((t) => t.id === selected.id) : null;

  const toolHint: Record<ToolMode, string> = {
    select: "Orbit drag to inspect · Click any object to move, rotate, or swap variants",
    "place-asset": `Click floor to place ${ASSET_CATALOG.find((a) => a.type === activeAssetType)?.label || "asset"}`,
    "place-marker": "Click floor or surface to drop a numbered evidence tent",
    "place-tape": "Click two floor points to stretch a 3D police barrier tape span",
    "place-chalk": "Click floor to place a forensic chalk outline",
    "place-trajectory": "Click trajectory origin, then impact point to plot 3D laser rod",
    "place-pin": "Click any 3D surface to drop a forensic annotation pin",
    "measure-distance": "Click start and end points to measure 3D distance",
    "measure-height": "Click floor/base and upper point to measure vertical height",
    "measure-angle": "Click 3 points (A → Vertex → B) to measure angle in degrees",
    "measure-area": "Click 3+ floor corners, then click first point or Complete Area",
    "calibrate-scale": "Click 2 endpoints of a known real-world span to calibrate scene scale",
  };

  const totalEvidenceCount =
    caseDoc.markers.length +
    caseDoc.trajectories.length +
    caseDoc.pins.length +
    caseDoc.measurements.length;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#1B1D21] text-white select-none">
      {/* Hidden file inputs */}
      <input
        ref={splatInputRef}
        type="file"
        accept=".splat,.ply"
        className="hidden"
        onChange={handleSplatFileChange}
      />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePhotoFileChange}
      />
      <input
        ref={caseImportRef}
        type="file"
        accept=".json,.case.json"
        className="hidden"
        onChange={handleImportCaseJson}
      />
      <input
        ref={customTexInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleCustomTextureUpload}
      />

      {/* Full-Bleed Unobstructed 3D Photorealistic Viewport */}
      <ForensicsViewport
        ref={viewportRef}
        caseDoc={caseDoc}
        toolMode={toolMode}
        transformMode={transformMode}
        activeAssetType={activeAssetType}
        selected={selected}
        onSelect={handleSelectEntity}
        onUpdateAssetTransform={(id, pos, rotY, scale) => {
          commitCase((prev) => ({
            ...prev,
            assets: prev.assets.map((a) =>
              a.id === id ? { ...a, position: pos, rotationY: rotY, scale } : a
            ),
          }));
        }}
        onUpdateMarkerPosition={(id, pos, rotY) => {
          commitCase((prev) => ({
            ...prev,
            markers: prev.markers.map((m) =>
              m.id === id ? { ...m, position: pos, rotationY: rotY } : m
            ),
          }));
        }}
        onUpdateChalkTransform={(id, pos, rotY, scale) => {
          commitCase((prev) => ({
            ...prev,
            chalks: prev.chalks.map((c) =>
              c.id === id ? { ...c, position: pos, rotationY: rotY, scale } : c
            ),
          }));
        }}
        onUpdatePinPosition={(id, pos) => {
          commitCase((prev) => ({
            ...prev,
            pins: prev.pins.map((p) => (p.id === id ? { ...p, position: pos } : p)),
          }));
        }}
        onPlaceAsset={(pos) => {
          const entry = ASSET_CATALOG.find((c) => c.type === activeAssetType);
          const newId = `asset-${Date.now()}`;
          commitCase((prev) => ({
            ...prev,
            assets: [
              ...prev.assets,
              {
                id: newId,
                assetType: activeAssetType,
                variant: "standard",
                palette: "neutral",
                position: pos,
                rotationY: 0,
                scale: [1, 1, 1],
                label: entry?.label || activeAssetType,
              },
            ],
          }));
          setSelected({ kind: "asset", id: newId });
          setToolMode("select");
          setDrawerMode("inspector");
        }}
        onPlaceMarker={(pos) => {
          const nextNum =
            caseDoc.markers.reduce((max, m) => Math.max(max, m.number), 0) + 1;
          const newId = `ev-${Date.now()}`;
          commitCase((prev) => ({
            ...prev,
            markers: [
              ...prev.markers,
              {
                id: newId,
                number: nextNum,
                position: pos,
                rotationY: 0,
                title: `Evidence Item #${nextNum}`,
                notes: "",
                category: "physical",
                timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              },
            ],
          }));
          setSelected({ kind: "marker", id: newId });
          setDrawerMode("inspector");
        }}
        onPlaceChalk={(pos) => {
          const newId = `chalk-${Date.now()}`;
          commitCase((prev) => ({
            ...prev,
            chalks: [...prev.chalks, { id: newId, position: pos, rotationY: 0.2, scale: 1 }],
          }));
          setSelected({ kind: "chalk", id: newId });
          setToolMode("select");
        }}
        onPlaceTape={(start, end) => {
          const newId = `tape-${Date.now()}`;
          commitCase((prev) => ({
            ...prev,
            tapes: [...prev.tapes, { id: newId, start, end, height: 0.92 }],
          }));
          setSelected({ kind: "tape", id: newId });
        }}
        onPlaceTrajectory={(origin, impact) => {
          const newId = `traj-${Date.now()}`;
          const idx = caseDoc.trajectories.length + 1;
          commitCase((prev) => ({
            ...prev,
            trajectories: [
              ...prev.trajectories,
              {
                id: newId,
                origin,
                impact,
                label: `Trajectory ${String.fromCharCode(64 + idx)}`,
                notes: "",
                showCone: true,
                showPlumb: true,
              },
            ],
          }));
          setSelected({ kind: "trajectory", id: newId });
          setDrawerMode("inspector");
        }}
        onPlacePin={(pos) => {
          const newId = `pin-${Date.now()}`;
          const idx = caseDoc.pins.length + 1;
          commitCase((prev) => ({
            ...prev,
            pins: [
              ...prev.pins,
              {
                id: newId,
                position: pos,
                title: `Note Pin #${idx}`,
                notes: "",
                severity: "key",
                timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              },
            ],
          }));
          setSelected({ kind: "pin", id: newId });
          setDrawerMode("inspector");
        }}
        onAddMeasurement={(kind, points) => {
          const newId = `meas-${Date.now()}`;
          commitCase((prev) => ({
            ...prev,
            measurements: [
              ...prev.measurements,
              { id: newId, kind, points, label: `${kind[0].toUpperCase()}${kind.slice(1)} #${prev.measurements.length + 1}` },
            ],
          }));
        }}
        onCalibrationPointsPicked={(p1, p2) => {
          const dx = p2[0] - p1[0];
          const dy = p2[1] - p1[1];
          const dz = p2[2] - p1[2];
          const measuredMeters = Math.hypot(dx, dy, dz);
          if (measuredMeters < 0.05) {
            showToast("Pick two distinct points further apart to calibrate scale.", "error");
            return;
          }
          setPendingCalibration({ p1, p2, measuredMeters });
          setCalibKnownInput(metersToDisplayNumber(measuredMeters, unitSystem).toFixed(2));
        }}
        cadOverlay={cadOverlay}
        smartCutaway={smartCutaway}
        snapEnabled={snapEnabled}
        unitSystem={unitSystem}
        renderMode={renderMode}
        splatData={splatData}
        splatConfig={splatConfig}
      />

      {/* Top-Left Scene Spec (with high-contrast scrim) + Clear Undo / Redo / Previous View Controls */}
      <div className="absolute top-3.5 left-4 z-20 flex flex-col gap-1.5 max-w-[58vw]">
        <div className="pointer-events-none inline-flex flex-col gap-0.5 rounded-xl bg-[#14161A]/84 backdrop-blur-sm border border-white/10 px-3 py-1.5 shadow-md w-fit max-w-full">
          <div className="text-xs font-semibold text-white tracking-tight truncate">
            {caseDoc.caseName}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-white/75 flex items-center gap-2 flex-wrap">
            <span>{caseDoc.caseId}</span>
            <span aria-hidden="true">·</span>
            <span>
              {formatLength(caseDoc.room.width, unitSystem)} ×{" "}
              {formatLength(caseDoc.room.depth, unitSystem)} ×{" "}
              {formatLength(caseDoc.room.height, unitSystem)}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={
                caseDoc.scaleProvenance === "calibrated" ||
                caseDoc.scaleProvenance === "cad-verified"
                  ? "text-emerald-300"
                  : caseDoc.scaleProvenance === "ai-estimated"
                    ? "text-amber-300"
                    : "text-white/65"
              }
            >
              {formatScaleProvenance(caseDoc.scaleProvenance, caseDoc.calibration)}
            </span>
            {splatData && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300/90">
                  Cloud {splatData.count.toLocaleString()} pts ({renderMode})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {cameFromStyles && onBackToStyles && (
            <button
              type="button"
              onClick={onBackToStyles}
              className="h-7 px-2.5 rounded-lg bg-[#15171B]/92 border border-white/15 hover:bg-[#1E2127] text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
              Back to Styles
            </button>
          )}
          <button
            type="button"
            disabled={history.length === 0}
            onClick={handleUndo}
            title="Undo last room change (Ctrl+Z)"
            className="h-7 px-2.5 rounded-lg bg-[#15171B]/92 border border-white/15 hover:bg-[#1E2127] disabled:opacity-35 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Undo2 className="w-3 h-3" />
            Undo{history.length > 0 ? ` (${history.length})` : ""}
          </button>
          <button
            type="button"
            aria-label="Redo"
            disabled={future.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Shift+Z)"
            className="h-7 px-2 rounded-lg bg-[#15171B]/92 border border-white/15 hover:bg-[#1E2127] disabled:opacity-35 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Redo2 className="w-3 h-3" />
          </button>
          {cameraHistory.length > 0 && (
            <button
              type="button"
              onClick={handleCameraBack}
              title="Return to previous camera view"
              className="h-7 px-2.5 rounded-lg bg-[#15171B]/92 border border-amber-400/35 hover:bg-[#1E2127] text-[11px] font-medium text-amber-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
              Previous View
            </button>
          )}
        </div>
      </div>

      {/* Top-Right Compact Utility Triggers (PBR Materials, Room Shell & Evidence Log) */}
      <div className="absolute top-3.5 right-4 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => openDrawer(drawerMode === "materials" ? "none" : "materials")}
          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
            drawerMode === "materials"
              ? "bg-white text-[#15171B] border-white"
              : "bg-[#15171B]/90 text-white/85 border-white/15 hover:bg-[#1E2127]"
          }`}
        >
          <Palette className="w-3.5 h-3.5" />
          PBR Textures
        </button>
        <button
          type="button"
          onClick={() => openDrawer(drawerMode === "room" ? "none" : "room")}
          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
            drawerMode === "room"
              ? "bg-white text-[#15171B] border-white"
              : "bg-[#15171B]/90 text-white/85 border-white/15 hover:bg-[#1E2127]"
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          Room Shell
        </button>
        <button
          type="button"
          onClick={() => openDrawer(drawerMode === "log" ? "none" : "log")}
          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
            drawerMode === "log"
              ? "bg-amber-400 text-[#15171B] border-amber-400"
              : "bg-[#15171B]/90 text-white/85 border-white/15 hover:bg-[#1E2127]"
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          Evidence Log
          <span className="font-mono tabular-nums opacity-75">({totalEvidenceCount})</span>
        </button>
      </div>

      {/* On-Demand Right Slide-Over Drawer (Inspector / Evidence Log / Room Shell / PBR Textures) */}
      {drawerMode !== "none" && (
        <aside className="absolute top-16 right-4 bottom-32 w-[328px] max-w-[calc(100vw-2rem)] z-20 bg-[#15171B]/95 border border-white/12 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {drawerHistory.length > 0 && (
                <button
                  type="button"
                  onClick={handleDrawerBack}
                  title={`Return to ${DRAWER_LABELS[drawerHistory[drawerHistory.length - 1]] || "previous panel"}`}
                  className="h-6 px-2 rounded-md bg-white/10 hover:bg-white/18 text-[11px] text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  {DRAWER_LABELS[drawerHistory[drawerHistory.length - 1]] || "Previous Panel"}
                </button>
              )}
              <span className="text-xs font-semibold tracking-wide text-white truncate">
                {drawerMode === "inspector"
                  ? "Item Inspector"
                  : drawerMode === "log"
                    ? "Forensic Evidence Log"
                    : drawerMode === "materials"
                      ? "CC0 PBR Texture Library"
                      : "Room Shell & Finishes"}
              </span>
            </div>
            <button
              type="button"
              aria-label="Close panel"
              onClick={() => {
                setDrawerMode("none");
                setDrawerHistory([]);
              }}
              className="p-1 text-white/55 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {/* INSPECTOR DRAWER */}
            {drawerMode === "inspector" && (
              <>
                {!selected && (
                  <p className="text-white/55 leading-relaxed">
                    Select any furniture item, evidence marker, chalk outline, trajectory rod, or pin in the 3D scene to inspect coordinates or swap variants.
                  </p>
                )}

                {selectedAsset && (() => {
                  const catalogEntry = ASSET_CATALOG.find((c) => c.type === selectedAsset.assetType);
                  const modelSpec = resolveModelSpec(selectedAsset.assetType, selectedAsset.variant);
                  const baseSize =
                    getNormalizedModelSize(selectedAsset.assetType, selectedAsset.variant) ??
                    catalogEntry?.defaultSize ??
                    [1, 1, 1];
                  const unitLbl = unitShortLabel(unitSystem);
                  const posXDisp = metersToDisplayNumber(selectedAsset.position[0], unitSystem);
                  const posYDisp = metersToDisplayNumber(selectedAsset.position[1], unitSystem);
                  const posZDisp = metersToDisplayNumber(selectedAsset.position[2], unitSystem);
                  const widthDisp = metersToDisplayNumber(baseSize[0] * selectedAsset.scale[0], unitSystem);
                  const heightDisp = metersToDisplayNumber(baseSize[1] * selectedAsset.scale[1], unitSystem);
                  const depthDisp = metersToDisplayNumber(baseSize[2] * selectedAsset.scale[2], unitSystem);
                  const rotDeg = Math.round((selectedAsset.rotationY * 180) / Math.PI);

                  const updateAssetPos = (axis: 0 | 1 | 2, displayVal: number) => {
                    const meters = Number(displayNumberToMeters(displayVal, unitSystem).toFixed(3));
                    const nextPos: [number, number, number] = [
                      selectedAsset.position[0],
                      selectedAsset.position[1],
                      selectedAsset.position[2],
                    ];
                    nextPos[axis] = axis === 1 ? Math.max(0, meters) : meters;
                    commitCase((prev) => ({
                      ...prev,
                      assets: prev.assets.map((a) =>
                        a.id === selectedAsset.id ? { ...a, position: nextPos } : a
                      ),
                    }));
                  };

                  const updateAssetDim = (axis: 0 | 1 | 2, displayVal: number) => {
                    const meters = displayNumberToMeters(displayVal, unitSystem);
                    const nextScaleFactor = Math.max(
                      0.25,
                      Math.min(3.0, Number((meters / Math.max(0.05, baseSize[axis])).toFixed(3)))
                    );
                    const nextScale: [number, number, number] = [
                      selectedAsset.scale[0],
                      selectedAsset.scale[1],
                      selectedAsset.scale[2],
                    ];
                    nextScale[axis] = nextScaleFactor;
                    commitCase((prev) => ({
                      ...prev,
                      assets: prev.assets.map((a) =>
                        a.id === selectedAsset.id ? { ...a, scale: nextScale } : a
                      ),
                    }));
                  };

                  const updateAssetRotDeg = (deg: number) => {
                    const normalized = ((deg % 360) + 360) % 360;
                    const rad = Number(((normalized * Math.PI) / 180).toFixed(4));
                    commitCase((prev) => ({
                      ...prev,
                      assets: prev.assets.map((a) =>
                        a.id === selectedAsset.id ? { ...a, rotationY: rad } : a
                      ),
                    }));
                  };

                  const hasMaterialOverride =
                    selectedAsset.palette !== "neutral" ||
                    Boolean(selectedAsset.pbrMaterialId) ||
                    Boolean(selectedAsset.customTexUrl);

                  return (
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[11px] text-white/50 mb-1">Asset Label</label>
                        <input
                          type="text"
                          value={selectedAsset.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCaseDoc((prev) => ({
                              ...prev,
                              assets: prev.assets.map((a) =>
                                a.id === selectedAsset.id ? { ...a, label: val } : a
                              ),
                            }));
                          }}
                          className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-white/40"
                        />
                      </div>

                      {modelSpec && (
                        <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/25 px-2.5 py-2 text-[10px] text-emerald-200/90 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-100">
                              GLTF Model: {modelSpec.name}
                            </span>
                            <span className="font-mono text-emerald-300/80">{modelSpec.license}</span>
                          </div>
                          <div className="text-white/60">
                            By {modelSpec.author} (Poly Haven) ·{" "}
                            {modelSpec.finishTarget === "pot-only"
                              ? "Finish targets pot only (foliage preserved)"
                              : "Finish preserves upholstery seams"}
                          </div>
                          {hasMaterialOverride && (
                            <button
                              type="button"
                              onClick={() =>
                                commitCase((prev) => ({
                                  ...prev,
                                  assets: prev.assets.map((a) =>
                                    a.id === selectedAsset.id
                                      ? {
                                          ...a,
                                          palette: "neutral",
                                          pbrMaterialId: undefined,
                                          customTexUrl: undefined,
                                        }
                                      : a
                                  ),
                                }))
                              }
                              className="mt-1 px-2 py-1 rounded bg-white/12 hover:bg-white/20 text-white text-[10px] font-medium cursor-pointer"
                            >
                              Restore Original Model Material
                            </button>
                          )}
                        </div>
                      )}

                      {/* Precision Numeric Coordinates, Rotation & Dimensions */}
                      <div className="pt-2 border-t border-white/10 space-y-3">
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-medium text-white/75">
                              Position ({unitLbl})
                            </span>
                            {selectedAsset.position[1] > 0.001 && (
                              <button
                                type="button"
                                onClick={() => updateAssetPos(1, 0)}
                                className="text-[10px] text-amber-300 hover:text-amber-200 cursor-pointer"
                              >
                                Snap to Floor (Y=0)
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            <NumericField
                              label="X"
                              ariaLabel="Position X"
                              value={posXDisp}
                              unit={unitLbl}
                              step={0.05}
                              onCommit={(v) => updateAssetPos(0, v)}
                            />
                            <NumericField
                              label="Y"
                              ariaLabel="Position Y"
                              value={posYDisp}
                              unit={unitLbl}
                              step={0.05}
                              min={0}
                              onCommit={(v) => updateAssetPos(1, v)}
                            />
                            <NumericField
                              label="Z"
                              ariaLabel="Position Z"
                              value={posZDisp}
                              unit={unitLbl}
                              step={0.05}
                              onCommit={(v) => updateAssetPos(2, v)}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-medium text-white/75">Rotation</span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateAssetRotDeg(rotDeg - 90)}
                                className="px-1.5 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[10px] font-mono text-white/80 cursor-pointer"
                              >
                                -90°
                              </button>
                              <button
                                type="button"
                                onClick={() => updateAssetRotDeg(rotDeg + 90)}
                                className="px-1.5 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[10px] font-mono text-white/80 cursor-pointer"
                              >
                                +90°
                              </button>
                            </div>
                          </div>
                          <NumericField
                            label="Yaw (Y Axis)"
                            ariaLabel="Rotation Y Degrees"
                            value={rotDeg}
                            unit="°"
                            step={5}
                            decimals={0}
                            onCommit={(v) => updateAssetRotDeg(v)}
                          />
                        </div>

                        <div>
                          <div className="text-[11px] font-medium text-white/75 mb-1.5">
                            Dimensions ({unitLbl})
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            <NumericField
                              label="Width"
                              ariaLabel="Width"
                              value={widthDisp}
                              unit={unitLbl}
                              step={0.05}
                              min={0.1}
                              onCommit={(v) => updateAssetDim(0, v)}
                            />
                            <NumericField
                              label="Height"
                              ariaLabel="Height"
                              value={heightDisp}
                              unit={unitLbl}
                              step={0.05}
                              min={0.05}
                              onCommit={(v) => updateAssetDim(1, v)}
                            />
                            <NumericField
                              label="Depth"
                              ariaLabel="Depth"
                              value={depthDisp}
                              unit={unitLbl}
                              step={0.05}
                              min={0.1}
                              onCommit={(v) => updateAssetDim(2, v)}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Generalized Style Variant Switcher (preserves ID & transform) */}
                      <div className="pt-2 border-t border-white/10">
                        <div className="text-[11px] text-white/50 mb-1.5">Swap Style Variant</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(["standard", "modern", "minimal", "classic"] as AssetVariant[]).map(
                            (variant) => {
                              const label = catalogEntry?.variantLabels[variant] || variant;
                              const active = selectedAsset.variant === variant;
                              return (
                                <button
                                  key={variant}
                                  type="button"
                                  onClick={() =>
                                    commitCase((prev) => ({
                                      ...prev,
                                      assets: prev.assets.map((a) =>
                                        a.id === selectedAsset.id ? { ...a, variant } : a
                                      ),
                                    }))
                                  }
                                  className={`px-2.5 py-2 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                                    active
                                      ? "bg-white text-[#15171B]"
                                      : "bg-white/7 text-white/75 hover:bg-white/12"
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>

                      {/* Broad Finish Palette */}
                      <div>
                        <div className="text-[11px] text-white/50 mb-1.5">
                          {modelSpec?.finishTarget === "pot-only"
                            ? "Pot Finish Tint"
                            : "Surface Finish Tint"}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {PALETTE_SWATCHES.map((sw) => {
                            const active = selectedAsset.palette === sw.id;
                            return (
                              <button
                                key={sw.id}
                                type="button"
                                onClick={() =>
                                  commitCase((prev) => ({
                                    ...prev,
                                    assets: prev.assets.map((a) =>
                                      a.id === selectedAsset.id
                                        ? {
                                            ...a,
                                            palette: sw.id as AssetPalette,
                                            pbrMaterialId: undefined,
                                            customTexUrl: undefined,
                                          }
                                        : a
                                    ),
                                  }))
                                }
                                className={`px-2 py-1.5 rounded-lg text-[11px] flex items-center gap-2 border transition-colors cursor-pointer ${
                                  active
                                    ? "border-white bg-white/15 text-white"
                                    : "border-white/10 bg-white/5 text-white/70 hover:bg-white/10"
                                }`}
                              >
                                <span
                                  className="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/25"
                                  style={{ backgroundColor: sw.primary }}
                                />
                                <span className="truncate">{sw.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Photogrammetry CC0 PBR Surface Override */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] text-white/50">CC0 PBR Texture</span>
                          <button
                            type="button"
                            onClick={() => {
                              customTexTargetRef.current = "asset";
                              customTexInputRef.current?.click();
                            }}
                            className="text-[10px] text-amber-300 hover:text-amber-200 cursor-pointer"
                          >
                            Upload Custom
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {PBR_LIBRARY.filter((p) => p.category === "surface").map((mat) => {
                            const active = selectedAsset.pbrMaterialId === mat.id;
                            return (
                              <button
                                key={mat.id}
                                type="button"
                                onClick={() =>
                                  commitCase((prev) => ({
                                    ...prev,
                                    assets: prev.assets.map((a) =>
                                      a.id === selectedAsset.id
                                        ? {
                                            ...a,
                                            pbrMaterialId: active ? undefined : mat.id,
                                            customTexUrl: undefined,
                                          }
                                        : a
                                    ),
                                  }))
                                }
                                className={`p-1.5 rounded-lg border text-left flex items-center gap-2 transition-colors cursor-pointer ${
                                  active
                                    ? "border-amber-400 bg-amber-400/15 text-white"
                                    : "border-white/10 bg-white/5 text-white/75 hover:bg-white/10"
                                }`}
                              >
                                <img
                                  src={mat.thumbnail}
                                  alt={mat.name}
                                  referrerPolicy="no-referrer"
                                  className="w-7 h-7 rounded object-cover shrink-0 bg-white/10"
                                />
                                <span className="text-[10px] leading-tight line-clamp-2">{mat.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-white/10">
                        <button
                          type="button"
                          onClick={() => {
                            const dupId = `asset-${Date.now()}`;
                            commitCase((prev) => ({
                              ...prev,
                              assets: [
                                ...prev.assets,
                                {
                                  ...selectedAsset,
                                  id: dupId,
                                  position: [
                                    Number((selectedAsset.position[0] + 0.4).toFixed(3)),
                                    selectedAsset.position[1],
                                    Number((selectedAsset.position[2] + 0.4).toFixed(3)),
                                  ],
                                },
                              ],
                            }));
                            setSelected({ kind: "asset", id: dupId });
                          }}
                          className="flex-1 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium cursor-pointer"
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSelectedEntity({ kind: "asset", id: selectedAsset.id })}
                          className="px-3 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {selectedMarker && (
                  <div className="space-y-3">
                    <div className="text-amber-300 font-mono text-xs font-semibold">
                      Evidence Tent #{selectedMarker.number}
                    </div>
                    <div>
                      <label className="block text-[11px] text-white/50 mb-1">Title</label>
                      <input
                        type="text"
                        value={selectedMarker.title}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCaseDoc((prev) => ({
                            ...prev,
                            markers: prev.markers.map((m) =>
                              m.id === selectedMarker.id ? { ...m, title: val } : m
                            ),
                          }));
                        }}
                        className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-white/50 mb-1">Category</label>
                      <select
                        value={selectedMarker.category}
                        onChange={(e) => {
                          const cat = e.target.value as typeof selectedMarker.category;
                          commitCase((prev) => ({
                            ...prev,
                            markers: prev.markers.map((m) =>
                              m.id === selectedMarker.id ? { ...m, category: cat } : m
                            ),
                          }));
                        }}
                        className="w-full bg-[#1E2127] border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white"
                      >
                        <option value="physical">Physical Evidence</option>
                        <option value="ballistic">Ballistic</option>
                        <option value="trace">Trace / Print</option>
                        <option value="biological">Biological</option>
                        <option value="entry">Point of Entry</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-white/50 mb-1">Forensic Notes</label>
                      <textarea
                        rows={3}
                        value={selectedMarker.notes}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCaseDoc((prev) => ({
                            ...prev,
                            markers: prev.markers.map((m) =>
                              m.id === selectedMarker.id ? { ...m, notes: val } : m
                            ),
                          }));
                        }}
                        placeholder="Record orientation, elevation, recovery notes..."
                        className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white resize-none"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([0, 1, 2] as const).map((axis) => (
                        <div key={axis}>
                          <NumericField
                            label={["X", "Y", "Z"][axis]}
                            ariaLabel={`Marker Position ${["X", "Y", "Z"][axis]}`}
                            value={metersToDisplayNumber(selectedMarker.position[axis], unitSystem)}
                            unit={unitShortLabel(unitSystem)}
                            min={axis === 1 ? 0 : undefined}
                            onCommit={(val) => {
                              const nextPos: [number, number, number] = [
                                selectedMarker.position[0],
                                selectedMarker.position[1],
                                selectedMarker.position[2],
                              ];
                              nextPos[axis] = Number(displayNumberToMeters(val, unitSystem).toFixed(3));
                              commitCase((prev) => ({
                                ...prev,
                                markers: prev.markers.map((m) =>
                                  m.id === selectedMarker.id ? { ...m, position: nextPos } : m
                                ),
                              }));
                            }}
                          />
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteSelectedEntity({ kind: "marker", id: selectedMarker.id })}
                      className="w-full py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Evidence Marker
                    </button>
                  </div>
                )}

                {selectedTrajectory && (() => {
                  const met = computeTrajectoryMetrics(selectedTrajectory);
                  return (
                    <div className="space-y-3">
                      <div className="text-red-300 font-semibold">{selectedTrajectory.label}</div>
                      <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums bg-white/5 rounded-lg p-2.5">
                        <div>
                          <div className="text-white/45 text-[10px]">Length</div>
                          <div>{formatLength(met.length, unitSystem)}</div>
                        </div>
                        <div>
                          <div className="text-white/45 text-[10px]">Elevation</div>
                          <div>{met.elevationDeg.toFixed(1)}°</div>
                        </div>
                        <div>
                          <div className="text-white/45 text-[10px]">Azimuth</div>
                          <div>{met.azimuthDeg.toFixed(0)}°</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          focusDownTrajectory(selectedTrajectory.origin, selectedTrajectory.impact)
                        }
                        className="w-full py-2 rounded-lg bg-red-500 text-white font-medium hover:bg-red-400 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Look Down Sightline
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            commitCase((prev) => ({
                              ...prev,
                              trajectories: prev.trajectories.map((t) =>
                                t.id === selectedTrajectory.id ? { ...t, showCone: !t.showCone } : t
                              ),
                            }))
                          }
                          className={`flex-1 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                            selectedTrajectory.showCone
                              ? "bg-white text-[#15171B] border-white"
                              : "bg-white/5 text-white/75 border-white/12"
                          }`}
                        >
                          Sightline Cone
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commitCase((prev) => ({
                              ...prev,
                              trajectories: prev.trajectories.map((t) =>
                                t.id === selectedTrajectory.id ? { ...t, showPlumb: !t.showPlumb } : t
                              ),
                            }))
                          }
                          className={`flex-1 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                            selectedTrajectory.showPlumb
                              ? "bg-white text-[#15171B] border-white"
                              : "bg-white/5 text-white/75 border-white/12"
                          }`}
                        >
                          Plumb Lines
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          deleteSelectedEntity({ kind: "trajectory", id: selectedTrajectory.id })
                        }
                        className="w-full py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 font-medium cursor-pointer"
                      >
                        Remove Trajectory
                      </button>
                    </div>
                  );
                })()}

                {selectedPin && (
                  <div className="space-y-3">
                    <label className="block text-[11px] text-white/50">Pin Title</label>
                    <input
                      type="text"
                      value={selectedPin.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCaseDoc((prev) => ({
                          ...prev,
                          pins: prev.pins.map((p) =>
                            p.id === selectedPin.id ? { ...p, title: val } : p
                          ),
                        }));
                      }}
                      className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white"
                    />
                    <textarea
                      rows={3}
                      value={selectedPin.notes}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCaseDoc((prev) => ({
                          ...prev,
                          pins: prev.pins.map((p) =>
                            p.id === selectedPin.id ? { ...p, notes: val } : p
                          ),
                        }));
                      }}
                      placeholder="Spatial observation note..."
                      className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white resize-none"
                    />
                    <button
                      type="button"
                      onClick={() => deleteSelectedEntity({ kind: "pin", id: selectedPin.id })}
                      className="w-full py-2 rounded-lg bg-red-500/20 text-red-300 font-medium cursor-pointer"
                    >
                      Remove Pin
                    </button>
                  </div>
                )}

                {(selectedChalk || selectedTape) && (
                  <div className="space-y-3">
                    <div className="font-medium text-white">
                      {selectedChalk ? "Forensic Chalk Outline" : "3D Police Tape Barrier"}
                    </div>
                    <p className="text-white/55">
                      Use Move (G), Rotate (R), or Scale (S) handles in the viewport to position accurately.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        deleteSelectedEntity(
                          selectedChalk
                            ? { kind: "chalk", id: selectedChalk.id }
                            : { kind: "tape", id: selectedTape!.id }
                        )
                      }
                      className="w-full py-2 rounded-lg bg-red-500/20 text-red-300 font-medium cursor-pointer"
                    >
                      Remove Item
                    </button>
                  </div>
                )}
              </>
            )}

            {/* EVIDENCE LOG DRAWER */}
            {drawerMode === "log" && (
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] font-semibold text-amber-300 mb-2">
                    Evidence Markers ({caseDoc.markers.length})
                  </div>
                  {caseDoc.markers.length === 0 ? (
                    <p className="text-white/45">No markers placed yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {caseDoc.markers.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelected({ kind: "marker", id: m.id });
                            openDrawer("inspector");
                            focusOnPoint(m.position, 1.6);
                          }}
                          className="w-full text-left p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-white truncate">
                              #{m.number} · {m.title}
                            </span>
                            <span className="font-mono text-[10px] text-white/45 shrink-0">
                              {m.timestamp}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-white/50 mt-0.5 tabular-nums">
                            {m.category} · ({m.position[0].toFixed(2)}, {m.position[1].toFixed(2)},{" "}
                            {m.position[2].toFixed(2)}m)
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-red-300 mb-2">
                    Trajectories ({caseDoc.trajectories.length})
                  </div>
                  {caseDoc.trajectories.length === 0 ? (
                    <p className="text-white/45">No trajectory rods plotted.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {caseDoc.trajectories.map((t) => {
                        const met = computeTrajectoryMetrics(t);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setSelected({ kind: "trajectory", id: t.id });
                              openDrawer("inspector");
                              focusDownTrajectory(t.origin, t.impact);
                            }}
                            className="w-full text-left p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 cursor-pointer"
                          >
                            <div className="font-semibold text-white">{t.label}</div>
                            <div className="font-mono text-[10px] text-red-200/80 mt-0.5 tabular-nums">
                              {formatLength(met.length, unitSystem)} · Elv{" "}
                              {met.elevationDeg.toFixed(1)}° · Az {met.azimuthDeg.toFixed(0)}°
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-sky-300 mb-2">
                    Measurements ({caseDoc.measurements.length})
                  </div>
                  {caseDoc.measurements.length === 0 ? (
                    <p className="text-white/45">No measurements recorded.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {caseDoc.measurements.map((m) => {
                        const { numeric, anchor } = computeMeasurementValue(m);
                        const formatted =
                          m.kind === "angle"
                            ? `${numeric.toFixed(1)}°`
                            : m.kind === "area"
                              ? formatArea(numeric, unitSystem)
                              : formatLength(numeric, unitSystem);
                        return (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white/5 border border-white/8"
                          >
                            <button
                              type="button"
                              onClick={() => focusOnPoint(anchor, 2.2)}
                              className="text-left flex-1 min-w-0 cursor-pointer"
                            >
                              <div className="text-white truncate">{m.label}</div>
                              <div className="font-mono text-[11px] text-amber-300 tabular-nums">
                                {formatted}
                              </div>
                            </button>
                            <button
                              type="button"
                              aria-label="Delete measurement"
                              onClick={() => deleteSelectedEntity({ kind: "measurement", id: m.id })}
                              className="p-1.5 text-white/45 hover:text-red-300 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {caseDoc.pins.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold text-white/75 mb-2">
                      Spatial Pins ({caseDoc.pins.length})
                    </div>
                    <div className="space-y-1.5">
                      {caseDoc.pins.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelected({ kind: "pin", id: p.id });
                            openDrawer("inspector");
                            focusOnPoint(p.position, 1.8);
                          }}
                          className="w-full text-left p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 cursor-pointer"
                        >
                          <div className="text-white font-medium">{p.title}</div>
                          {p.notes && <div className="text-white/55 truncate mt-0.5">{p.notes}</div>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ROOM SHELL & FINISHES DRAWER */}
            {drawerMode === "room" && (
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] text-white/50 mb-1.5">Quick Room Templates</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        commitCase(() => createDefaultCaseDocument());
                        setSelected(null);
                      }}
                      className="py-2 px-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-white font-medium cursor-pointer"
                    >
                      Living Room
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        commitCase(() => createBedroomPreset());
                        setSelected(null);
                      }}
                      className="py-2 px-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-white font-medium cursor-pointer"
                    >
                      Bedroom
                    </button>
                  </div>
                </div>

                {/* Room Dimensions & Scale Provenance */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-white/50">Room Dimensions</span>
                    <span className="text-[10px] font-mono text-white/60">
                      {formatScaleProvenance(caseDoc.scaleProvenance, caseDoc.calibration)}
                    </span>
                  </div>
                  {(
                    [
                      ["Width (X)", "width", 3.0, 9.5],
                      ["Depth (Z)", "depth", 3.0, 9.5],
                      ["Ceiling (Y)", "height", 2.3, 4.0],
                    ] as const
                  ).map(([label, field, min, max]) => (
                    <div key={field}>
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-white/75">{label}</span>
                        <span className="font-mono tabular-nums text-white">
                          {formatLength(caseDoc.room[field], unitSystem)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={0.1}
                        value={caseDoc.room[field]}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setCaseDoc((prev) => ({
                            ...prev,
                            scaleProvenance: "user-entered",
                            calibration: undefined,
                            room: { ...prev.room, [field]: val },
                          }));
                        }}
                        className="w-full accent-white"
                      />
                    </div>
                  ))}
                </div>

                {/* Generalized Finishes + Quick link to full CC0 PBR Texture Library */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-white/50">Floor Material</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPbrTab("floor");
                        openDrawer("materials");
                      }}
                      className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      Browse PBR Library →
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(["oak", "walnut", "concrete", "tile", "carpet"] as FloorFinish[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() =>
                          commitCase((prev) => ({
                            ...prev,
                            room: {
                              ...prev.room,
                              floorFinish: f,
                              floorPbrId: DEFAULT_FLOOR_PBR_MAP[f],
                              floorCustomTex: undefined,
                            },
                          }))
                        }
                        className={`py-1.5 rounded-lg capitalize text-[11px] cursor-pointer ${
                          caseDoc.room.floorFinish === f && !caseDoc.room.floorCustomTex
                            ? "bg-white text-[#15171B] font-semibold"
                            : "bg-white/7 text-white/75 hover:bg-white/12"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-white/50">Wall Surface</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPbrTab("wall");
                        openDrawer("materials");
                      }}
                      className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      Browse PBR Library →
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ["warm-plaster", "Plaster"],
                        ["cool-white", "White"],
                        ["charcoal", "Charcoal"],
                        ["sage", "Sage"],
                        ["brick", "Brick"],
                      ] as Array<[WallFinish, string]>
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() =>
                          commitCase((prev) => ({
                            ...prev,
                            room: {
                              ...prev.room,
                              wallFinish: id,
                              wallPbrId: DEFAULT_WALL_PBR_MAP[id],
                              wallCustomTex: undefined,
                            },
                          }))
                        }
                        className={`py-1.5 rounded-lg text-[11px] cursor-pointer ${
                          caseDoc.room.wallFinish === id && !caseDoc.room.wallCustomTex
                            ? "bg-white text-[#15171B] font-semibold"
                            : "bg-white/7 text-white/75 hover:bg-white/12"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Window Treatments & Openings */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-white/50">Windows & Doors</span>
                    <button
                      type="button"
                      onClick={() => {
                        const walls: WallSide[] = ["north", "east", "south", "west"];
                        const nextWall = walls[caseDoc.room.openings.length % 4];
                        const newOp: RoomOpening = {
                          id: `op-${Date.now()}`,
                          kind: "window",
                          wall: nextWall,
                          offset: 0,
                          width: 1.6,
                          height: 1.4,
                          sillHeight: 0.85,
                          treatment: "blinds",
                        };
                        commitCase((prev) => ({
                          ...prev,
                          room: { ...prev.room, openings: [...prev.room.openings, newOp] },
                        }));
                      }}
                      className="text-[11px] text-amber-300 hover:text-amber-200 inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add window
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {caseDoc.room.openings.map((op) => (
                      <div
                        key={op.id}
                        className="p-2 rounded-lg bg-white/5 border border-white/8 flex items-center justify-between gap-2"
                      >
                        <div className="capitalize text-white/85 text-[11px]">
                          {op.wall} {op.kind}
                        </div>
                        {op.kind === "window" && (
                          <select
                            value={op.treatment}
                            onChange={(e) => {
                              const treatment = e.target.value as WindowTreatment;
                              commitCase((prev) => ({
                                ...prev,
                                room: {
                                  ...prev.room,
                                  openings: prev.room.openings.map((o) =>
                                    o.id === op.id ? { ...o, treatment } : o
                                  ),
                                },
                              }));
                            }}
                            className="bg-[#1E2127] border border-white/12 rounded px-1.5 py-1 text-[11px] text-white"
                          >
                            <option value="blinds">Blinds</option>
                            <option value="curtains">Curtains</option>
                            <option value="none">Clear</option>
                          </select>
                        )}
                        <button
                          type="button"
                          aria-label="Remove opening"
                          onClick={() =>
                            commitCase((prev) => ({
                              ...prev,
                              room: {
                                ...prev.room,
                                openings: prev.room.openings.filter((o) => o.id !== op.id),
                              },
                            }))
                          }
                          className="p-1 text-white/45 hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Photorealistic Lighting Mood */}
                <div>
                  <div className="text-[11px] text-white/50 mb-1.5">Lighting Mood</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(["daylight", "overcast", "evening", "forensic"] as LightingMood[]).map(
                      (mood) => (
                        <button
                          key={mood}
                          type="button"
                          onClick={() =>
                            commitCase((prev) => ({
                              ...prev,
                              room: { ...prev.room, lightingMood: mood },
                            }))
                          }
                          className={`py-1.5 rounded-lg capitalize text-[11px] cursor-pointer ${
                            caseDoc.room.lightingMood === mood
                              ? "bg-white text-[#15171B] font-semibold"
                              : "bg-white/7 text-white/75 hover:bg-white/12"
                          }`}
                        >
                          {mood}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* CC0 PHOTOGRAMMETRY PBR TEXTURE LIBRARY DRAWER */}
            {drawerMode === "materials" && (
              <div className="space-y-3.5">
                <p className="text-[11px] text-white/60 leading-relaxed">
                  Real scanned Poly Haven CC0 photogrammetry textures with 1K Diffuse, OpenGL Normal, and Roughness maps.
                </p>

                <div className="grid grid-cols-3 gap-1 bg-white/6 p-1 rounded-lg">
                  {(
                    [
                      ["floor", "Floors"],
                      ["wall", "Walls"],
                      ["surface", "Furniture"],
                    ] as Array<[PbrCategory, string]>
                  ).map(([cat, lbl]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setPbrTab(cat)}
                      className={`py-1.5 rounded-md text-[11px] font-medium cursor-pointer ${
                        pbrTab === cat
                          ? "bg-white text-[#15171B] font-semibold"
                          : "text-white/70 hover:text-white"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {pbrTab === "surface" && !selectedAsset && (
                  <div className="rounded-lg bg-amber-400/12 border border-amber-400/30 p-2.5 text-[11px] text-amber-200 leading-snug">
                    Click any bed, sofa, table, or cabinet in the 3D room first to apply a scanned furniture PBR material to it.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  {PBR_LIBRARY.filter((m) => m.category === pbrTab).map((mat) => {
                    const activeFloorId =
                      caseDoc.room.floorPbrId || DEFAULT_FLOOR_PBR_MAP[caseDoc.room.floorFinish];
                    const activeWallId =
                      caseDoc.room.wallPbrId || DEFAULT_WALL_PBR_MAP[caseDoc.room.wallFinish];
                    const isActive =
                      (pbrTab === "floor" && activeFloorId === mat.id && !caseDoc.room.floorCustomTex) ||
                      (pbrTab === "wall" && activeWallId === mat.id && !caseDoc.room.wallCustomTex) ||
                      (pbrTab === "surface" && selectedAsset?.pbrMaterialId === mat.id);

                    return (
                      <button
                        key={mat.id}
                        type="button"
                        onClick={() => {
                          if (pbrTab === "floor") {
                            commitCase((prev) => ({
                              ...prev,
                              room: {
                                ...prev.room,
                                floorPbrId: mat.id,
                                floorCustomTex: undefined,
                              },
                            }));
                            showToast(`Applied ${mat.name} (1K PBR) to floor.`);
                          } else if (pbrTab === "wall") {
                            commitCase((prev) => ({
                              ...prev,
                              room: {
                                ...prev.room,
                                wallPbrId: mat.id,
                                wallCustomTex: undefined,
                              },
                            }));
                            showToast(`Applied ${mat.name} (1K PBR) to walls.`);
                          } else if (selectedAsset) {
                            commitCase((prev) => ({
                              ...prev,
                              assets: prev.assets.map((a) =>
                                a.id === selectedAsset.id
                                  ? { ...a, pbrMaterialId: mat.id, customTexUrl: undefined }
                                  : a
                              ),
                            }));
                            showToast(`Applied ${mat.name} (1K PBR) to ${selectedAsset.label}.`);
                          }
                        }}
                        className={`rounded-xl overflow-hidden border text-left transition-colors cursor-pointer bg-white/5 hover:bg-white/10 ${
                          isActive ? "border-amber-400 ring-1 ring-amber-400/40" : "border-white/10"
                        }`}
                      >
                        <div className="w-full aspect-[4/3] bg-black/40 overflow-hidden relative">
                          <img
                            src={mat.thumbnail}
                            alt={mat.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-2">
                          <div className="text-[11px] font-medium text-white truncate">
                            {mat.name}
                          </div>
                          <div className="text-[10px] text-white/45 mt-0.5">
                            Diffuse · Normal · Rough
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      customTexTargetRef.current =
                        pbrTab === "floor" ? "floor" : pbrTab === "wall" ? "wall" : "asset";
                      if (pbrTab === "surface" && !selectedAsset) {
                        showToast("Select a furniture item first to apply a custom texture.", "error");
                        return;
                      }
                      customTexInputRef.current?.click();
                    }}
                    className="w-full py-2.5 px-3 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Custom{" "}
                    {pbrTab === "floor" ? "Floor" : pbrTab === "wall" ? "Wall" : "Item"} Texture
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Collapsible Unified Bottom Control Dock (1280px Non-Scrolling Layout, Zero Center Occlusion) */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 w-[min(1160px,96vw)] flex flex-col items-center pointer-events-none">
        {/* Collapse Toggle + Back to Select + Live Tool Instruction */}
        <div className="pointer-events-auto flex items-center gap-2 mb-1.5">
          {toolMode !== "select" && (
            <button
              type="button"
              onClick={() => {
                setToolMode("select");
                setDockTab("select");
                setPendingCalibration(null);
              }}
              className="h-7 px-3 rounded-lg bg-amber-400 text-[#15171B] hover:bg-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Select
            </button>
          )}
          <button
            type="button"
            onClick={() => setDockCollapsed((v) => !v)}
            className="h-7 px-3 rounded-lg bg-[#15171B]/95 border border-white/12 text-[11px] font-medium text-white/80 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {dockCollapsed ? "Show Controls" : "Hide Controls"}
          </button>
          {!dockCollapsed && (
            <div className="hidden sm:block h-7 leading-7 px-3 rounded-lg bg-[#15171B]/88 border border-white/10 text-[11px] text-white/75 truncate max-w-[540px]">
              {toolHint[toolMode]}
            </div>
          )}
        </div>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full bg-[#15171B]/95 border border-white/14 rounded-2xl shadow-2xl overflow-hidden">
            {/* Dock Tab Row + Camera Presets (fits cleanly at 1280px without horizontal scroll) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-white/10">
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    ["select", "Select", MousePointer2],
                    ["place", "Place", Box],
                    ["forensics", "Forensics", ShieldAlert],
                    ["measure", "Measure", Ruler],
                    ["splat", "Splat & View", Layers],
                    ["assist", "AI Assist", Sparkles],
                  ] as const
                ).map(([id, label, Icon]) => {
                  const active = dockTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setDockTab(id);
                        if (id === "select") setToolMode("select");
                        if (id === "place") setToolMode("place-asset");
                        if (id === "forensics" && !toolMode.startsWith("place-"))
                          setToolMode("place-marker");
                        if (
                          id === "measure" &&
                          !toolMode.startsWith("measure-") &&
                          toolMode !== "calibrate-scale"
                        )
                          setToolMode("measure-distance");
                      }}
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? "bg-white text-[#15171B]"
                          : "text-white/75 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Quick Multi-Angle Camera Buttons */}
              <div className="flex items-center gap-1 flex-wrap pl-2 border-l border-white/10">
                {caseDoc.bookmarks.slice(0, 4).map((bm) => (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => focusCameraWithHistory(bm)}
                    className="h-8 px-2 rounded-lg text-[11px] font-medium text-white/80 hover:text-white hover:bg-white/10 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {bm.name}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Bookmark current camera angle"
                  title="Bookmark current camera angle"
                  onClick={() => {
                    const bm = viewportRef.current?.getCurrentCamera();
                    if (!bm) return;
                    commitCase((prev) => ({
                      ...prev,
                      bookmarks: [...prev.bookmarks.slice(0, 5), bm],
                    }));
                    showToast(`Saved camera angle "${bm.name}".`);
                  }}
                  className="h-8 w-8 rounded-lg text-white/70 hover:text-white hover:bg-white/10 inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Active Tab Control Strip (wraps cleanly with zero horizontal scroll clipping at 1280px) */}
            <div className="px-3 py-2 flex flex-wrap items-center gap-1.5 min-h-[50px]">
              {dockTab === "select" && (
                <>
                  {(
                    [
                      ["translate", "Move (G)", Move],
                      ["rotate", "Rotate (R)", RotateCw],
                      ["scale", "Scale (S)", Scaling],
                    ] as const
                  ).map(([mode, lbl, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setToolMode("select");
                        setTransformMode(mode);
                      }}
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        transformMode === mode && toolMode === "select"
                          ? "bg-white text-[#15171B]"
                          : "bg-white/8 text-white/80 hover:bg-white/14"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {lbl}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => setSnapEnabled((s) => !s)}
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      snapEnabled
                        ? "bg-sky-500/25 text-sky-200 border border-sky-400/40"
                        : "bg-white/8 text-white/70"
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                    Snap {snapEnabled ? "On" : "Off"}
                  </button>

                  <div className="h-5 w-px bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    disabled={history.length === 0}
                    onClick={handleUndo}
                    className="h-8 px-2.5 rounded-lg bg-white/8 text-white/80 hover:bg-white/14 disabled:opacity-35 inline-flex items-center gap-1 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Undo
                  </button>
                  <button
                    type="button"
                    disabled={future.length === 0}
                    onClick={handleRedo}
                    className="h-8 px-2.5 rounded-lg bg-white/8 text-white/80 hover:bg-white/14 disabled:opacity-35 inline-flex items-center gap-1 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                    Redo
                  </button>

                  <div className="h-5 w-px bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    title="AI-estimated editable modular layout + photo-derived depth point cloud"
                    onClick={() => photoInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-amber-400 text-[#15171B] hover:bg-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    AI Layout from Photo
                  </button>
                  <button
                    type="button"
                    title="Load an external Gaussian splat scan (.splat or .ply)"
                    onClick={() => splatInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/16 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Import .splat / .ply
                  </button>
                </>
              )}

              {dockTab === "place" && (
                <>
                  {ASSET_CATALOG.map((item) => {
                    const active = toolMode === "place-asset" && activeAssetType === item.type;
                    const hasGltf = item.type === "sofa" || item.type === "plant";
                    return (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => {
                          setActiveAssetType(item.type);
                          setToolMode("place-asset");
                        }}
                        className={`h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                          active
                            ? "bg-amber-400 text-[#15171B] font-semibold"
                            : "bg-white/8 text-white/85 hover:bg-white/15"
                        }`}
                      >
                        <span>{item.label}</span>
                        {hasGltf && (
                          <span
                            className={`text-[9px] font-mono px-1 py-0.2 rounded ${
                              active ? "bg-[#15171B]/20 text-[#15171B]" : "bg-emerald-400/20 text-emerald-300"
                            }`}
                          >
                            GLTF
                          </span>
                        )}
                      </button>
                    );
                  })}
                </>
              )}

              {dockTab === "forensics" && (
                <>
                  {(
                    [
                      ["place-marker", "Evidence Marker", AlertTriangle, "text-amber-300"],
                      ["place-tape", "3D Police Tape", ShieldAlert, "text-yellow-300"],
                      ["place-chalk", "Chalk Outline", UserRound, "text-white"],
                      ["place-trajectory", "Trajectory Laser", Crosshair, "text-red-400"],
                      ["place-pin", "Annotation Pin", MapPin, "text-sky-300"],
                    ] as const
                  ).map(([mode, lbl, Icon, accent]) => {
                    const active = toolMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setToolMode(mode)}
                        className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? "bg-white text-[#15171B] font-semibold"
                            : "bg-white/8 text-white/85 hover:bg-white/14"
                        }`}
                      >
                        <Icon className={`w-3.5 h-3.5 ${active ? "text-[#15171B]" : accent}`} />
                        {lbl}
                      </button>
                    );
                  })}
                </>
              )}

              {dockTab === "measure" && (
                <>
                  {(
                    [
                      ["measure-distance", "Distance (2-pt)"],
                      ["measure-height", "Height ΔY"],
                      ["measure-angle", "Angle (3-pt)"],
                      ["measure-area", "Floor Area"],
                    ] as const
                  ).map(([mode, lbl]) => {
                    const active = toolMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setToolMode(mode)}
                        className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? "bg-amber-400 text-[#15171B] font-semibold"
                            : "bg-white/8 text-white/80 hover:bg-white/14"
                        }`}
                      >
                        <Ruler className="w-3.5 h-3.5" />
                        {lbl}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    title="Pick two points across a known real-world span to calibrate scene measurements"
                    onClick={() => {
                      setPendingCalibration(null);
                      setToolMode("calibrate-scale");
                    }}
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                      toolMode === "calibrate-scale"
                        ? "bg-emerald-400 text-[#15171B] border-emerald-300 font-semibold"
                        : "bg-emerald-500/15 text-emerald-200 border-emerald-400/35 hover:bg-emerald-500/25"
                    }`}
                  >
                    <Scaling className="w-3.5 h-3.5" />
                    Calibrate Scale (2-pt)
                  </button>

                  <div className="h-5 w-px bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => setUnitSystem((u) => (u === "metric" ? "imperial" : "metric"))}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/16 text-xs font-mono whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Units: {unitSystem === "metric" ? "Metric (m)" : "Imperial (ft)"}
                  </button>

                  {caseDoc.measurements.length > 0 && (
                    <button
                      type="button"
                      onClick={() => commitCase((prev) => ({ ...prev, measurements: [] }))}
                      className="h-8 px-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </>
              )}

              {dockTab === "splat" && (
                <>
                  <div className="flex items-center gap-1 bg-white/6 p-0.5 rounded-lg shrink-0">
                    {(
                      [
                        ["photoreal", "Photoreal"],
                        ["hybrid", "Hybrid Cloud"],
                        ["splat-only", "Cloud Only"],
                      ] as const
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          if (m !== "photoreal" && !splatData) {
                            handleCaptureRoomSplat();
                          }
                          setRenderMode(m);
                        }}
                        className={`h-7 px-2 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                          renderMode === m
                            ? "bg-white text-[#15171B]"
                            : "text-white/70 hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    title="Import an external Gaussian Splat reconstruction (.splat or .ply)"
                    onClick={() => splatInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-amber-400 text-[#15171B] hover:bg-amber-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Import .splat / .ply Scan
                  </button>

                  <button
                    type="button"
                    title="AI-estimated editable modular layout + photo-derived depth point preview"
                    onClick={() => photoInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/16 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    AI Layout from Photo
                  </button>

                  <button
                    type="button"
                    title="Sample points across the current 3D scene meshes as a point-cloud preview"
                    onClick={handleCaptureRoomSplat}
                    className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/16 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Sample Scene Cloud
                  </button>

                  <button
                    type="button"
                    onClick={handleSamplePhotoTo3D}
                    className="h-8 px-2 rounded-lg bg-white/6 hover:bg-white/12 text-white/75 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Sample Photo
                  </button>

                  <div className="h-5 w-px bg-white/12 shrink-0" />

                  <button
                    type="button"
                    onClick={() => setCadOverlay((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      cadOverlay
                        ? "bg-sky-500/25 text-sky-200 border border-sky-400/40"
                        : "bg-white/8 text-white/75 hover:bg-white/14"
                    }`}
                  >
                    CAD Overlay
                  </button>

                  <button
                    type="button"
                    onClick={() => setSmartCutaway((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      smartCutaway
                        ? "bg-white/15 text-white"
                        : "bg-white/8 text-white/70"
                    }`}
                  >
                    {smartCutaway ? "Cutaway Walls" : "Full Enclosure"}
                  </button>

                  {splatData && (
                    <div className="flex items-center gap-2.5 pl-2 border-l border-white/12 shrink-0">
                      <label className="flex items-center gap-1.5 text-[11px] text-white/70 whitespace-nowrap">
                        Opacity
                        <input
                          type="range"
                          min={0.15}
                          max={1}
                          step={0.05}
                          value={splatConfig.opacity}
                          onChange={(e) =>
                            setSplatConfig((c) => ({ ...c, opacity: parseFloat(e.target.value) }))
                          }
                          className="w-14 accent-amber-400"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-[11px] text-white/70 whitespace-nowrap">
                        Scale
                        <input
                          type="range"
                          min={0.4}
                          max={2.2}
                          step={0.05}
                          value={splatConfig.splatScale}
                          onChange={(e) =>
                            setSplatConfig((c) => ({
                              ...c,
                              splatScale: parseFloat(e.target.value),
                            }))
                          }
                          className="w-14 accent-amber-400"
                        />
                      </label>
                    </div>
                  )}
                </>
              )}

              {dockTab === "assist" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAiAssist();
                  }}
                  className="flex items-center gap-2 w-full"
                >
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Describe a quick room change (e.g., 'Make it a 5x4.5m bedroom with walnut floor and north window blinds')..."
                    className="flex-1 min-w-[220px] h-8 bg-white/8 border border-white/14 rounded-lg px-3 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-white/40"
                  />
                  <button
                    type="submit"
                    disabled={!aiPrompt.trim() || Boolean(busyMessage)}
                    className="h-8 px-4 rounded-lg bg-white text-[#15171B] font-semibold text-xs hover:bg-neutral-200 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Apply Edit
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runAiAssist("Convert to a compact bedroom with queen bed, two nightstands, and window blinds")
                    }
                    className="hidden md:inline-flex h-8 px-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-[11px] text-white/80 whitespace-nowrap shrink-0 cursor-pointer items-center"
                  >
                    Quick Bedroom
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runAiAssist("Switch to evening lighting with warm walnut floors, dining set, and floor lamp")
                    }
                    className="hidden lg:inline-flex h-8 px-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-[11px] text-white/80 whitespace-nowrap shrink-0 cursor-pointer items-center"
                  >
                    Evening Dining
                  </button>
                </form>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inline Known-Length Calibration Bar (after picking 2 endpoints) */}
      {pendingCalibration && (
        <div
          role="dialog"
          aria-label="Known-length scale calibration"
          className="absolute top-16 left-1/2 -translate-x-1/2 z-40 bg-[#15171B]/96 border border-emerald-400/45 rounded-xl px-4 py-3 shadow-2xl flex flex-wrap items-center gap-3 text-xs text-white max-w-[92vw]"
        >
          <div className="space-y-0.5">
            <div className="font-semibold text-emerald-200">Known-Length Scale Calibration</div>
            <div className="text-[11px] text-white/65 font-mono tabular-nums">
              Scene span: {formatLength(pendingCalibration.measuredMeters, unitSystem)}
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-white/80">
            Real length ({unitShortLabel(unitSystem)}):
            <input
              type="number"
              aria-label="Known real-world length"
              step={0.05}
              min={0.1}
              value={calibKnownInput}
              onChange={(e) => setCalibKnownInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyKnownLengthCalibration();
              }}
              className="w-20 bg-white/10 border border-white/20 rounded-lg px-2 py-1 font-mono text-xs text-white focus:outline-none focus:border-emerald-400"
            />
          </label>
          <button
            type="button"
            onClick={applyKnownLengthCalibration}
            className="px-3 py-1.5 rounded-lg bg-emerald-400 text-[#15171B] hover:bg-emerald-300 font-semibold text-xs cursor-pointer"
          >
            Apply Scale
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingCalibration(null);
              setToolMode("measure-distance");
            }}
            className="px-2 py-1.5 text-white/65 hover:text-white text-xs cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Busy Processing Banner */}
      {busyMessage && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 bg-[#15171B]/95 border border-amber-400/40 rounded-xl px-4 py-2.5 shadow-2xl flex items-center gap-2.5 text-xs text-white">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
          <span>{busyMessage}</span>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`absolute top-16 left-1/2 -translate-x-1/2 z-40 rounded-xl px-4 py-2.5 shadow-2xl border text-xs font-medium max-w-[90vw] ${
            toast.tone === "error"
              ? "bg-red-950/95 border-red-500/50 text-red-100"
              : "bg-[#15171B]/95 border-white/15 text-white"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Accessible Case & Export Modal (Escape-dismissible, focus-restoring) */}
      {exportDialogOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={onCloseExportDialog}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-dialog-title"
            className="w-full max-w-md bg-[#181A1F] border border-white/15 rounded-2xl p-5 shadow-2xl space-y-4 text-white max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="export-dialog-title" className="text-base font-semibold">
                Case File & Multi-Angle Exports
              </h2>
              <button
                ref={exportCloseBtnRef}
                type="button"
                aria-label="Close export dialog"
                onClick={onCloseExportDialog}
                className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-white/55 mb-1">Case ID</label>
                <input
                  type="text"
                  value={caseDoc.caseId}
                  onChange={(e) => setCaseDoc((prev) => ({ ...prev, caseId: e.target.value }))}
                  className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/55 mb-1">Case Name</label>
                <input
                  type="text"
                  value={caseDoc.caseName}
                  onChange={(e) => setCaseDoc((prev) => ({ ...prev, caseName: e.target.value }))}
                  className="w-full bg-white/8 border border-white/12 rounded-lg px-2.5 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-[11px] text-white/70 flex items-center justify-between">
              <span>Measurement Scale</span>
              <span className="font-mono text-white">
                {formatScaleProvenance(caseDoc.scaleProvenance, caseDoc.calibration)}
              </span>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={handleExportMultiAngleSheet}
                className="w-full py-2.5 px-3.5 rounded-xl bg-amber-400 text-[#15171B] hover:bg-amber-300 font-semibold text-xs flex items-center justify-between cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Camera className="w-4 h-4" />
                  Export 4-Angle Case Sheet (PNG)
                </span>
                <Download className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleExportSingleSnapshot}
                className="w-full py-2.5 px-3.5 rounded-xl bg-white/8 hover:bg-white/14 text-white font-medium text-xs flex items-center justify-between cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Camera className="w-4 h-4 text-white/70" />
                  Snapshot Current View (PNG)
                </span>
                <Download className="w-4 h-4 text-white/60" />
              </button>

              <button
                type="button"
                onClick={handleExportGlb}
                className="w-full py-2.5 px-3.5 rounded-xl bg-white/8 hover:bg-white/14 text-white font-medium text-xs flex items-center justify-between cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Box className="w-4 h-4 text-white/70" />
                  Export 3D Scene Model (.glb)
                </span>
                <Download className="w-4 h-4 text-white/60" />
              </button>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleExportCaseJson}
                  className="py-2.5 px-3 rounded-xl bg-white/8 hover:bg-white/14 text-white font-medium text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  Save .case.json
                </button>
                <button
                  type="button"
                  onClick={() => caseImportRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl bg-white/8 hover:bg-white/14 text-white font-medium text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Load .case.json
                </button>
              </div>
            </div>

            {/* Bundled CC0 3D Model Attributions */}
            <div className="pt-2 border-t border-white/10 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                Bundled CC0 3D Assets (Poly Haven)
              </div>
              <div className="grid grid-cols-1 gap-0.5 text-[10px] text-white/60">
                {BUNDLED_MODELS.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {m.name} — {m.author}
                    </span>
                    <span className="font-mono text-white/45 shrink-0">{m.license}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[11px] text-white/50">
              <span>Auto-saved locally · Modular schema v1.0</span>
              <button
                type="button"
                onClick={() => {
                  commitCase(() => createDefaultCaseDocument());
                  setSplatData(null);
                  setRenderMode("photoreal");
                  setSelected(null);
                  onCloseExportDialog();
                }}
                className="text-red-300 hover:text-red-200 font-medium cursor-pointer"
              >
                Reset Scene
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
