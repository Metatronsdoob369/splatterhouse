import React, { useState, useEffect, useRef } from "react";
import { ArrowLeft, Box, ChevronDown, ChevronUp, Loader2, Sparkles } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import {
  DEFAULT_EVIDENCE_MARKERS,
  DEFAULT_OVERLAY_STATE,
  EvidenceMarker,
  OverlayControls,
  OverlayKey,
  OverlayState,
  SceneOverlays,
} from "./SceneOverlays";

type Screen = "welcome" | "cards";

interface StyleBrief {
  headline: string;
  lightingNote: string;
  materials: string[];
  keyChanges: string[];
}

interface StyleConfig {
  id: string;
  name: string;
  description: string;
  filter: string;
  tint: string;
  swatches: string[];
}

const STYLE_CONFIGS: StyleConfig[] = [
  {
    id: "japandi",
    name: "Japandi",
    description:
      "Japandi minimalism blends serene Scandinavian functionality with Japanese rustic warmth to create calm spatial balance.",
    filter: "saturate(0.84) contrast(0.98) sepia(0.14) brightness(1.03)",
    tint: "rgba(218, 200, 174, 0.14)",
    swatches: ["#E8E0D4", "#C9B194", "#8B745D", "#3B352E"],
  },
  {
    id: "industrial",
    name: "Industrial Modern",
    description:
      "Industrial Modern embraces raw architectural elements with charcoal tones, exposed brick, and crisp directional shadows.",
    filter: "saturate(0.72) contrast(1.16) brightness(0.92)",
    tint: "rgba(38, 44, 54, 0.2)",
    swatches: ["#35383E", "#7B4F3E", "#9DA3AA", "#1E2024"],
  },
  {
    id: "midcentury",
    name: "Mid-Century Modern",
    description:
      "Mid-Century Modern pairs warm walnut finishes with sleek lines, peg-leg silhouettes, and autumnal accent tones.",
    filter: "saturate(1.18) contrast(1.06) sepia(0.16) brightness(1.01)",
    tint: "rgba(198, 128, 56, 0.14)",
    swatches: ["#7A4E2D", "#D69E36", "#C45D32", "#EDE5D8"],
  },
  {
    id: "biophilic",
    name: "Biophilic",
    description:
      "Biophilic design brings the outdoors inside, layering natural daylight, botanical greens, rattan, and breathable linen.",
    filter: "saturate(1.14) contrast(1.02) hue-rotate(-6deg) brightness(1.04)",
    tint: "rgba(74, 124, 89, 0.12)",
    swatches: ["#4F7054", "#D8C8AE", "#F2EFE8", "#8A6D4D"],
  },
  {
    id: "luxury",
    name: "Luxury Contemporary",
    description:
      "Luxury Contemporary pairs sculpted boucle textures, veined marble surfaces, and refined warm brass hardware.",
    filter: "saturate(0.9) contrast(1.1) brightness(1.02)",
    tint: "rgba(190, 168, 130, 0.12)",
    swatches: ["#F1ECE3", "#B99A6B", "#524C44", "#242220"],
  },
  {
    id: "bohemian",
    name: "Bohemian Chic",
    description:
      "Bohemian Chic layers eclectic woven textures, terracotta accents, and warm diffused ambient lighting.",
    filter: "saturate(1.22) contrast(1.02) sepia(0.18) brightness(1.02)",
    tint: "rgba(186, 108, 72, 0.15)",
    swatches: ["#B96B49", "#D9AE73", "#6B4E3D", "#EFE5D6"],
  },
  {
    id: "minimalist",
    name: "Pure Minimalist",
    description:
      "Pure Minimalist emphasizes clean architectural planes, hidden storage, neutral monochrome surfaces, and open sightlines.",
    filter: "saturate(0.45) contrast(1.05) brightness(1.07)",
    tint: "rgba(240, 242, 245, 0.14)",
    swatches: ["#F7F7F5", "#DCDCD8", "#8E9094", "#222426"],
  },
  {
    id: "coastal",
    name: "Modern Coastal",
    description:
      "Modern Coastal blends airy daylight, pale coastal blues, whitewashed timber, and soft natural linen.",
    filter: "saturate(0.95) contrast(0.98) hue-rotate(8deg) brightness(1.07)",
    tint: "rgba(130, 175, 205, 0.15)",
    swatches: ["#D9E6EE", "#87ACC2", "#D9CCB8", "#F7F5F0"],
  },
  {
    id: "artdeco",
    name: "Art Deco",
    description:
      "Art Deco brings symmetrical geometry, deep jewel-toned upholstery, dark lacquered wood, and brass accents.",
    filter: "saturate(1.16) contrast(1.15) brightness(0.94)",
    tint: "rgba(24, 62, 74, 0.18)",
    swatches: ["#1D4D4F", "#C8A152", "#262834", "#E9E1D2"],
  },
  {
    id: "farmhouse",
    name: "Modern Farmhouse",
    description:
      "Modern Farmhouse pairs warm reclaimed wood, crisp matte plaster, and black iron hardware for grounded contrast.",
    filter: "saturate(0.88) contrast(1.05) sepia(0.1) brightness(1.02)",
    tint: "rgba(205, 192, 172, 0.12)",
    swatches: ["#EFECE5", "#9B7B5C", "#5B6359", "#282828"],
  },
];

interface StyleVisualizerViewProps {
  clientId: string;
  onSendTo3DStudio: (imageBase64: string, label: string) => void;
}

export function StyleVisualizerView({ clientId, onSendTo3DStudio }: StyleVisualizerViewProps) {
  const [screen, setScreen] = useState<Screen>("welcome");
  const [uploaded, setUploaded] = useState(false);
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);

  const [briefs, setBriefs] = useState<Record<string, StyleBrief>>({});
  const [briefLoading, setBriefLoading] = useState<Record<string, boolean>>({});
  const [briefError, setBriefError] = useState<string | null>(null);

  const [overlays, setOverlays] = useState<OverlayState>(DEFAULT_OVERLAY_STATE);
  const [evidenceMarkers, setEvidenceMarkers] =
    useState<EvidenceMarker[]>(DEFAULT_EVIDENCE_MARKERS);
  const [markersModified, setMarkersModified] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraActive]);

  const toggleOverlay = (key: OverlayKey) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const addEvidenceMarker = (x: number, y: number) => {
    setEvidenceMarkers((prev) => {
      if (prev.length >= 12) return prev;
      const nextNum = prev.reduce((max, m) => Math.max(max, m.number), 0) + 1;
      return [...prev, { id: `m-${Date.now()}-${nextNum}`, number: nextNum, x, y }];
    });
    setMarkersModified(true);
  };

  const removeEvidenceMarker = (id: string) => {
    setEvidenceMarkers((prev) => prev.filter((m) => m.id !== id));
    setMarkersModified(true);
  };

  const resetSession = () => {
    setUploaded(false);
    setUploadedImage(null);
    setCurrentIndex(0);
    setBriefs({});
    setBriefLoading({});
    setBriefError(null);
    setOverlays(DEFAULT_OVERLAY_STATE);
    setEvidenceMarkers(DEFAULT_EVIDENCE_MARKERS);
    setMarkersModified(false);
    setScreen("welcome");
  };

  const startCamera = async () => {
    try {
      setCameraError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      setCameraError("Could not access camera. Please check permissions or upload a photo.");
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const capturePhoto = () => {
    if (videoRef.current) {
      const canvas = document.createElement("canvas");
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        const base64 = canvas.toDataURL("image/jpeg");
        setUploadedImage(base64);
        setUploaded(true);
      }
    }
    stopCamera();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result as string;
      setUploadedImage(base64);
      setUploaded(true);
    };
    reader.readAsDataURL(file);
  };

  const handleDemoUpload = async () => {
    try {
      const response = await fetch("/test-image2.jpeg");
      const blob = await response.blob();
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = reader.result as string;
        setUploadedImage(base64);
        setUploaded(true);
      };
      reader.readAsDataURL(blob);
    } catch {
      setCameraError("Sample room image could not be loaded.");
    }
  };

  const requestStyleBrief = async (style: StyleConfig) => {
    if (!uploadedImage || briefLoading[style.id]) return;
    setBriefLoading((prev) => ({ ...prev, [style.id]: true }));
    setBriefError(null);
    try {
      const res = await fetch("/api/style-brief", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-id": clientId },
        body: JSON.stringify({
          styleName: style.name,
          imageBase64: uploadedImage,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.brief) {
        throw new Error(data?.error || "Could not generate style brief.");
      }
      setBriefs((prev) => ({ ...prev, [style.id]: data.brief }));
    } catch (err: any) {
      setBriefError(err?.message || "Could not analyze room style.");
    } finally {
      setBriefLoading((prev) => ({ ...prev, [style.id]: false }));
    }
  };

  const handleDragEnd = (
    _e: unknown,
    { offset, velocity }: { offset: { y: number }; velocity: { y: number } }
  ) => {
    if (offset.y < -100 || velocity.y < -500) {
      if (currentIndex < STYLE_CONFIGS.length) {
        setBriefError(null);
        setCurrentIndex((prev) => prev + 1);
      }
    } else if (offset.y > 100 || velocity.y > 500) {
      if (currentIndex > 0) {
        setBriefError(null);
        setCurrentIndex((prev) => prev - 1);
      }
    }
  };

  const currentStyle = currentIndex < STYLE_CONFIGS.length ? STYLE_CONFIGS[currentIndex] : null;
  const currentBrief = currentStyle ? briefs[currentStyle.id] : undefined;

  return (
    <div className="h-full w-full bg-[#EAE9E4] flex flex-col font-sans text-[#222222] overflow-y-auto relative">
      <AnimatePresence mode="wait">
        {screen === "welcome" && (
          <motion.div
            key="welcome"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="flex-1 flex flex-col items-center justify-center p-6 w-full"
          >
            {uploaded && uploadedImage ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full max-w-sm aspect-[4/3] rounded-[28px] overflow-hidden mb-5 shadow-sm border border-[#222222]/10"
              >
                <img src={uploadedImage} alt="Uploaded room" className="w-full h-full object-cover" />
              </motion.div>
            ) : (
              <div className="max-w-md text-center mb-6">
                <h1 className="text-3xl font-bold tracking-tight mb-2 text-[#222222]">
                  Room Style Visualizer
                </h1>
                <p className="text-sm text-[#222222]/65 leading-relaxed">
                  Preview color/lighting filter grades, material swatch palettes, forensic 2D overlays, and optional AI text briefs on your room photo, or estimate an editable 3D layout in Forensics Studio.
                </p>
              </div>
            )}

            {!uploaded && (
              <button
                type="button"
                onClick={startCamera}
                className="w-full max-w-sm rounded-2xl bg-[#222222] text-white py-3.5 text-sm font-medium shadow-sm active:scale-[0.98] transition-transform mb-3 cursor-pointer"
              >
                Capture room photo
              </button>
            )}

            {cameraError && (
              <div
                role="alert"
                className="w-full max-w-sm mb-3 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 flex items-center justify-between gap-2"
              >
                <span>{cameraError}</span>
                <button type="button" onClick={() => setCameraError(null)} className="underline">
                  Dismiss
                </button>
              </div>
            )}

            <input
              type="file"
              accept="image/*"
              className="hidden"
              ref={fileInputRef}
              onChange={handleFileUpload}
            />

            <button
              type="button"
              onClick={() => {
                if (uploaded) {
                  setScreen("cards");
                } else {
                  fileInputRef.current?.click();
                }
              }}
              className={`w-full max-w-sm rounded-2xl py-3.5 text-sm font-medium shadow-sm active:scale-[0.98] transition-transform cursor-pointer ${
                uploaded
                  ? "bg-[#222222] text-white"
                  : "border border-[#222222]/12 bg-white text-[#222222]"
              }`}
            >
              {uploaded ? "Open style cards" : "Upload room photo"}
            </button>

            {uploaded && uploadedImage && (
              <>
                <button
                  type="button"
                  onClick={() => onSendTo3DStudio(uploadedImage, "AI Layout from Photo")}
                  className="mt-2.5 w-full max-w-sm rounded-2xl border border-[#222222]/15 bg-white text-[#222222] py-3.5 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-neutral-50 transition-colors cursor-pointer"
                >
                  <Box className="w-4 h-4" />
                  Estimate 3D Layout in Studio
                </button>
                <button
                  type="button"
                  onClick={resetSession}
                  className="mt-2 text-xs font-medium text-[#222222]/65 hover:text-[#222222] inline-flex items-center gap-1.5 py-2 px-3 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back · Choose different photo
                </button>
              </>
            )}

            {!uploaded && (
              <button
                type="button"
                onClick={handleDemoUpload}
                className="mt-3 text-xs font-medium text-[#222222]/65 hover:text-[#222222] underline underline-offset-4 transition-colors cursor-pointer py-2 px-3"
              >
                Try with sample room
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {screen === "cards" && (
        <div className="flex-1 flex flex-col items-center justify-center p-4 relative">
          <div className="absolute top-4 left-5 z-30 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setScreen("welcome")}
              className="h-8 px-2.5 rounded-lg bg-white/90 border border-[#222222]/12 text-xs font-medium text-[#222222] hover:bg-white inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Photo
            </button>
            <button
              type="button"
              onClick={resetSession}
              className="text-xs font-medium text-[#222222]/60 hover:text-[#222222] transition-colors cursor-pointer"
            >
              Start Over
            </button>
          </div>

          <div className="w-full max-w-md relative grid">
            <AnimatePresence initial={false}>
              {currentStyle ? (
                <motion.div
                  key={currentIndex}
                  drag="y"
                  dragConstraints={{ top: 0, bottom: 0 }}
                  onDragEnd={handleDragEnd}
                  initial={{ y: 40, opacity: 0, scale: 0.96 }}
                  animate={{ y: 0, opacity: 1, scale: 1, zIndex: 10 }}
                  exit={{ y: -260, opacity: 0, scale: 0.92, zIndex: 0 }}
                  transition={{ type: "spring", damping: 26, stiffness: 210 }}
                  className="[grid-area:1/1] w-full bg-white rounded-[32px] flex flex-col shadow-sm cursor-grab active:cursor-grabbing pb-[18px] relative"
                  style={{ touchAction: "none" }}
                >
                  <div className="p-4 pb-2 relative flex-none">
                    <div className="w-full aspect-[4/3] rounded-[20px] overflow-hidden bg-[#EAE9E4]/60 flex items-center justify-center relative">
                      {uploadedImage && (
                        <>
                          <img
                            src={uploadedImage}
                            style={{ filter: currentStyle.filter }}
                            className="w-full h-full object-cover pointer-events-none transition-[filter] duration-300"
                            alt={currentStyle.name}
                          />
                          <div
                            className="absolute inset-0 pointer-events-none mix-blend-multiply"
                            style={{ backgroundColor: currentStyle.tint }}
                          />
                        </>
                      )}

                      {/* Material Finish Swatches + Honest Preview Mode Tag */}
                      <div className="absolute bottom-2.5 left-2.5 z-10 flex items-center gap-1.5 rounded-full bg-white/92 px-2.5 py-1 shadow-sm pointer-events-none">
                        {currentStyle.swatches.map((hex) => (
                          <span
                            key={hex}
                            className="w-3.5 h-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                        <span className="text-[10px] font-medium text-[#222222]/75 pl-0.5">
                          Filter Grade + Palette
                        </span>
                      </div>

                      <SceneOverlays
                        overlays={overlays}
                        markers={evidenceMarkers}
                        onAddMarker={addEvidenceMarker}
                        onRemoveMarker={removeEvidenceMarker}
                      />
                    </div>
                  </div>

                  <OverlayControls
                    overlays={overlays}
                    onToggle={toggleOverlay}
                    onClearAll={() => setOverlays(DEFAULT_OVERLAY_STATE)}
                    markersModified={markersModified}
                    onResetMarkers={() => {
                      setEvidenceMarkers(DEFAULT_EVIDENCE_MARKERS);
                      setMarkersModified(false);
                    }}
                  />

                  <div
                    className="px-6 flex-1 flex flex-col justify-center mt-1 pb-4 gap-2"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {briefError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-900"
                      >
                        {briefError}
                      </div>
                    )}

                    {currentBrief ? (
                      <div className="rounded-2xl bg-[#F6F5F1] border border-[#222222]/8 p-3 space-y-1.5 text-xs">
                        <p className="font-semibold text-[#222222] leading-snug">
                          {currentBrief.headline}
                        </p>
                        <p className="text-[#222222]/65 leading-snug">
                          <span className="font-medium text-[#222222]/85">Lighting:</span>{" "}
                          {currentBrief.lightingNote}
                        </p>
                        <p className="text-[#222222]/65 leading-snug">
                          <span className="font-medium text-[#222222]/85">Finishes:</span>{" "}
                          {currentBrief.materials.join(" · ")}
                        </p>
                        <ul className="list-disc pl-4 text-[#222222]/75 space-y-0.5 pt-0.5">
                          {currentBrief.keyChanges.slice(0, 3).map((change, idx) => (
                            <li key={idx}>{change}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <h2 className="text-[#222222] text-[16px] font-medium leading-snug tracking-tight">
                        {currentStyle.description}
                      </h2>
                    )}
                  </div>

                  <div
                    className="px-5 mt-auto flex items-center justify-between gap-2"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[#222222] text-sm font-semibold truncate">
                        {currentStyle.name}
                      </span>
                      <span className="text-xs text-[#222222]/45 tabular-nums whitespace-nowrap shrink-0">
                        · {currentIndex + 1}/{STYLE_CONFIGS.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => requestStyleBrief(currentStyle)}
                        disabled={briefLoading[currentStyle.id]}
                        title="Generate AI room material & layout brief"
                        className="h-10 px-3 rounded-full border border-[#222222]/15 bg-white hover:bg-[#F5F4F0] text-xs font-medium text-[#222222] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                      >
                        {briefLoading[currentStyle.id] ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        AI Brief
                      </button>
                      <button
                        type="button"
                        title="Send photo to 3D Studio to estimate an editable modular room layout"
                        onClick={() => {
                          if (uploadedImage) {
                            onSendTo3DStudio(
                              uploadedImage,
                              `${currentStyle.name} — AI Layout from Photo`
                            );
                          }
                        }}
                        className="h-10 px-3 rounded-full border border-[#222222]/15 bg-[#EAE9E4]/80 hover:bg-[#EAE9E4] text-xs font-medium text-[#222222] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Box className="w-3.5 h-3.5" />
                        3D Layout
                      </button>
                      <button
                        type="button"
                        aria-label="Previous room style"
                        title="Previous style"
                        disabled={currentIndex === 0}
                        onClick={() => {
                          setBriefError(null);
                          setCurrentIndex((prev) => Math.max(0, prev - 1));
                        }}
                        className="w-10 h-10 rounded-full flex items-center justify-center border border-[#222222]/15 bg-white text-[#222222] hover:bg-[#F5F4F0] disabled:opacity-35 shrink-0 cursor-pointer"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next room style"
                        title="Next style"
                        onClick={() => {
                          setBriefError(null);
                          setCurrentIndex((prev) => prev + 1);
                        }}
                        className="w-10 h-10 rounded-full flex items-center justify-center bg-[#222222] text-white shrink-0 cursor-pointer"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <div className="[grid-area:1/1] w-full h-[500px] flex flex-col items-center justify-center p-8 bg-white rounded-[32px] shadow-sm text-center">
                  <h2 className="text-[#222222] text-2xl font-semibold tracking-tight mb-2">
                    All styles explored
                  </h2>
                  <p className="text-[#222222]/60 text-sm mb-6">
                    Step back through styles, try another room photo, or jump into the 3D Forensics Studio.
                  </p>
                  <div className="w-full flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCurrentIndex(STYLE_CONFIGS.length - 1)}
                      className="w-full rounded-2xl border border-[#222222]/15 bg-white text-[#222222] py-3.5 text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-neutral-50 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to previous style
                    </button>
                    <button
                      type="button"
                      onClick={resetSession}
                      className="w-full rounded-2xl bg-[#222222] text-white py-3.5 text-sm font-medium cursor-pointer"
                    >
                      Upload another room
                    </button>
                  </div>
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {cameraActive && (
        <div className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-center">
          <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
          <div className="absolute bottom-10 left-0 right-0 flex justify-center items-center gap-8">
            <button
              type="button"
              onClick={stopCamera}
              className="px-6 py-3 rounded-full bg-white/20 text-white font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              aria-label="Capture photo"
              onClick={capturePhoto}
              className="w-20 h-20 rounded-full border-4 border-white bg-white/50 cursor-pointer"
            />
          </div>
        </div>
      )}
    </div>
  );
}
