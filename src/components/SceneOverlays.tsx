import React, { useId, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { AlertTriangle, Crosshair, RotateCcw, ShieldAlert, UserRound } from "lucide-react";

export type OverlayKey = "evidence" | "tape" | "chalk" | "trajectory";

export interface OverlayState {
  evidence: boolean;
  tape: boolean;
  chalk: boolean;
  trajectory: boolean;
}

export interface EvidenceMarker {
  id: string;
  number: number;
  x: number; // percentage 0..100
  y: number; // percentage 0..100
}

export const DEFAULT_OVERLAY_STATE: OverlayState = {
  evidence: false,
  tape: false,
  chalk: false,
  trajectory: false,
};

export const DEFAULT_EVIDENCE_MARKERS: EvidenceMarker[] = [
  { id: "m-1", number: 1, x: 24, y: 74 },
  { id: "m-2", number: 2, x: 54, y: 66 },
  { id: "m-3", number: 3, x: 76, y: 79 },
  { id: "m-4", number: 4, x: 39, y: 54 },
];

export const OVERLAY_ITEMS: Array<{
  key: OverlayKey;
  label: string;
  accentClass: string;
}> = [
  { key: "evidence", label: "Evidence Markers", accentClass: "text-amber-400" },
  { key: "tape", label: "Police Tape", accentClass: "text-yellow-400" },
  { key: "chalk", label: "Chalk Outline", accentClass: "text-neutral-200" },
  { key: "trajectory", label: "Trajectory", accentClass: "text-red-400" },
];

interface SceneOverlaysProps {
  overlays: OverlayState;
  markers: EvidenceMarker[];
  onAddMarker?: (x: number, y: number) => void;
  onRemoveMarker?: (id: string) => void;
}

export function SceneOverlays({
  overlays,
  markers,
  onAddMarker,
  onRemoveMarker,
}: SceneOverlaysProps) {
  const uid = useId().replace(/:/g, "");
  const chalkFilterId = `chalk-grain-${uid}`;
  const tapeShadowId = `tape-shadow-${uid}`;
  const markerShadowId = `marker-shadow-${uid}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);

  const hasAnyOverlay =
    overlays.evidence || overlays.tape || overlays.chalk || overlays.trajectory;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overlays.evidence) return;
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overlays.evidence || !onAddMarker || !pointerDownPos.current || !containerRef.current) {
      pointerDownPos.current = null;
      return;
    }
    const dx = Math.abs(e.clientX - pointerDownPos.current.x);
    const dy = Math.abs(e.clientY - pointerDownPos.current.y);
    pointerDownPos.current = null;

    // Only place a marker on deliberate taps/clicks, never during swipe drags
    if (dx > 8 || dy > 8) return;

    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(14, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    onAddMarker(xPct, yPct);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className={`absolute inset-0 z-20 overflow-hidden select-none ${
        overlays.evidence ? "cursor-crosshair" : "pointer-events-none"
      }`}
    >
      <AnimatePresence>
        {hasAnyOverlay && (
          <svg
            viewBox="0 0 800 600"
            preserveAspectRatio="xMidYMid slice"
            className="w-full h-full block pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              {/* Hand-drawn dusty chalk texture */}
              <filter id={chalkFilterId} x="-15%" y="-15%" width="130%" height="130%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.065"
                  numOctaves="3"
                  seed="7"
                  result="noise"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="noise"
                  scale="3.4"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>

              <filter id={tapeShadowId} x="-10%" y="-30%" width="120%" height="180%">
                <feDropShadow dx="0" dy="7" stdDeviation="6" floodColor="#000000" floodOpacity="0.48" />
              </filter>

              <filter id={markerShadowId} x="-30%" y="-30%" width="160%" height="170%">
                <feDropShadow dx="0" dy="5" stdDeviation="3.5" floodColor="#000000" floodOpacity="0.45" />
              </filter>
            </defs>

            {/* 1. CHALK OUTLINE (floor plane, lowest layer) */}
            {overlays.chalk && (
              <motion.g
                key="chalk"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                <g
                  transform="translate(410, 448) rotate(-11) scale(1.12, 0.56)"
                  filter={`url(#${chalkFilterId})`}
                >
                  {/* Soft chalk dust halo */}
                  <path
                    d="M -148,-42 C -172,-44 -188,-24 -186,-2 C -184,22 -164,38 -140,34 C -124,32 -114,20 -110,10 C -104,24 -96,42 -118,62 C -144,86 -178,108 -196,126 C -206,136 -196,154 -180,148 C -152,136 -112,102 -80,74 C -68,64 -58,64 -44,68 C -10,78 24,80 54,74 C 76,88 118,128 156,154 C 174,166 196,152 184,132 C 162,96 122,58 96,34 C 118,22 152,26 198,28 C 218,30 226,6 206,-2 C 162,-18 114,-22 82,-20 C 66,-36 32,-52 -12,-54 C -38,-56 -56,-52 -72,-44 C -84,-64 -108,-98 -134,-126 C -148,-140 -170,-128 -160,-108 C -144,-78 -124,-54 -116,-36 C -126,-42 -136,-42 -148,-42 Z"
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.24)"
                    strokeWidth="13"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Primary broken chalk contour */}
                  <path
                    d="M -148,-42 C -172,-44 -188,-24 -186,-2 C -184,22 -164,38 -140,34 C -124,32 -114,20 -110,10 C -104,24 -96,42 -118,62 C -144,86 -178,108 -196,126 C -206,136 -196,154 -180,148 C -152,136 -112,102 -80,74 C -68,64 -58,64 -44,68 C -10,78 24,80 54,74 C 76,88 118,128 156,154 C 174,166 196,152 184,132 C 162,96 122,58 96,34 C 118,22 152,26 198,28 C 218,30 226,6 206,-2 C 162,-18 114,-22 82,-20 C 66,-36 32,-52 -12,-54 C -38,-56 -56,-52 -72,-44 C -84,-64 -108,-98 -134,-126 C -148,-140 -170,-128 -160,-108 C -144,-78 -124,-54 -116,-36 C -126,-42 -136,-42 -148,-42 Z"
                    fill="rgba(255, 255, 255, 0.04)"
                    stroke="rgba(255, 255, 255, 0.92)"
                    strokeWidth="5.2"
                    strokeDasharray="28 6 16 4 38 7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Forensic chalk floor ticks */}
                  <path
                    d="M -226,-8 L -208,-8 M -217,-17 L -217,1 M 234,12 L 252,12 M 243,3 L 243,21"
                    stroke="rgba(255, 255, 255, 0.78)"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                </g>
              </motion.g>
            )}

            {/* 2. TRAJECTORY RECONSTRUCTION STRINGS */}
            {overlays.trajectory && (
              <motion.g
                key="trajectory"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                {/* Floor reference projection dashed lines */}
                <line
                  x1="168"
                  y1="212"
                  x2="168"
                  y2="468"
                  stroke="rgba(248, 113, 113, 0.45)"
                  strokeWidth="1.75"
                  strokeDasharray="6 6"
                />
                <line
                  x1="628"
                  y1="312"
                  x2="628"
                  y2="494"
                  stroke="rgba(248, 113, 113, 0.45)"
                  strokeWidth="1.75"
                  strokeDasharray="6 6"
                />

                {/* Primary trajectory rods */}
                <g stroke="#EF4444" strokeLinecap="round">
                  <line x1="168" y1="212" x2="628" y2="312" strokeWidth="2.8" opacity="0.92" />
                  <line x1="168" y1="212" x2="546" y2="452" strokeWidth="2.4" opacity="0.88" />
                  <line x1="168" y1="212" x2="386" y2="492" strokeWidth="2" opacity="0.8" />
                </g>

                {/* Subtle angle arc at origin */}
                <path
                  d="M 232,226 A 66,66 0 0,1 215,259"
                  fill="none"
                  stroke="rgba(254, 202, 202, 0.85)"
                  strokeWidth="1.8"
                  strokeDasharray="4 3"
                />

                {/* Origin target reticle */}
                <g transform="translate(168, 212)">
                  <circle r="18" fill="rgba(239, 68, 68, 0.14)" stroke="#EF4444" strokeWidth="2" />
                  <circle r="5" fill="#EF4444" stroke="#FFFFFF" strokeWidth="1.5" />
                  <line x1="-26" y1="0" x2="-10" y2="0" stroke="#FECACA" strokeWidth="1.5" />
                  <line x1="10" y1="0" x2="26" y2="0" stroke="#FECACA" strokeWidth="1.5" />
                  <line x1="0" y1="-26" x2="0" y2="-10" stroke="#FECACA" strokeWidth="1.5" />
                  <line x1="0" y1="10" x2="0" y2="26" stroke="#FECACA" strokeWidth="1.5" />
                </g>

                {/* Impact points & clean numeric readouts */}
                {[
                  { x: 628, y: 312, label: "12.4°" },
                  { x: 546, y: 452, label: "32.8°" },
                  { x: 386, y: 492, label: "51.2°" },
                ].map((pt, idx) => (
                  <g key={idx} transform={`translate(${pt.x}, ${pt.y})`}>
                    <circle r="7" fill="#18181B" stroke="#EF4444" strokeWidth="2.5" />
                    <circle r="2.2" fill="#FFFFFF" />
                    <rect
                      x="12"
                      y="-12"
                      width="48"
                      height="22"
                      rx="5"
                      fill="rgba(24, 24, 27, 0.84)"
                      stroke="rgba(239, 68, 68, 0.65)"
                      strokeWidth="1"
                    />
                    <text
                      x="36"
                      y="3"
                      textAnchor="middle"
                      fill="#FEE2E2"
                      fontSize="11.5"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fontWeight="600"
                    >
                      {pt.label}
                    </text>
                  </g>
                ))}
              </motion.g>
            )}

            {/* 3. POLICE TAPE (foreground barrier ribbons) */}
            {overlays.tape && (
              <motion.g
                key="tape"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                {/* Lower back-plane ribbon */}
                <g transform="translate(400, 466) rotate(7.5)" filter={`url(#${tapeShadowId})`} opacity="0.94">
                  <rect x="-470" y="-22" width="940" height="44" fill="#EAB308" />
                  <rect x="-470" y="-22" width="940" height="4.5" fill="#18181B" />
                  <rect x="-470" y="17.5" width="940" height="4.5" fill="#18181B" />
                  <rect x="-470" y="-17.5" width="940" height="12" fill="rgba(255,255,255,0.16)" />
                  <text
                    x="0"
                    y="7"
                    textAnchor="middle"
                    fill="#18181B"
                    fontSize="21"
                    fontWeight="800"
                    letterSpacing="2.4"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    CRIME SCENE DO NOT CROSS  •  CRIME SCENE DO NOT CROSS  •  CRIME SCENE
                  </text>
                </g>

                {/* Upper foreground ribbon */}
                <g transform="translate(400, 142) rotate(-6.5)" filter={`url(#${tapeShadowId})`}>
                  <rect x="-470" y="-25" width="940" height="50" fill="#FACC15" />
                  <rect x="-470" y="-25" width="940" height="5" fill="#18181B" />
                  <rect x="-470" y="20" width="940" height="5" fill="#18181B" />
                  <rect x="-470" y="-20" width="940" height="14" fill="rgba(255,255,255,0.22)" />
                  <text
                    x="0"
                    y="8"
                    textAnchor="middle"
                    fill="#18181B"
                    fontSize="23"
                    fontWeight="900"
                    letterSpacing="2.6"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    POLICE LINE DO NOT CROSS  •  POLICE LINE DO NOT CROSS  •  POLICE LINE
                  </text>
                </g>
              </motion.g>
            )}
          </svg>
        )}
      </AnimatePresence>

      {/* 4. INTERACTIVE EVIDENCE MARKER TENTS (HTML/SVG layer for tap-to-remove + perspective scale) */}
      <AnimatePresence>
        {overlays.evidence &&
          markers.map((marker) => {
            // Perspective scaling: deeper (smaller y) = smaller tent; foreground (larger y) = larger tent
            const depthScale = 0.62 + (marker.y / 100) * 0.52;
            return (
              <div
                key={marker.id}
                style={{
                  left: `${marker.x}%`,
                  top: `${marker.y}%`,
                }}
                className="absolute z-30 -translate-x-1/2 -translate-y-[88%]"
              >
                <motion.button
                  type="button"
                  aria-label={`Remove evidence marker ${marker.number}`}
                  title={`Evidence marker #${marker.number} (click to remove)`}
                  initial={{ opacity: 0, scale: 0.6, y: -8 }}
                  animate={{ opacity: 1, scale: depthScale, y: 0 }}
                  exit={{ opacity: 0, scale: 0.5 }}
                  transition={{ duration: 0.16 }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveMarker?.(marker.id);
                  }}
                  className="block origin-bottom group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-md cursor-pointer"
                >
                <svg
                  width="46"
                  height="52"
                  viewBox="0 0 46 52"
                  className="drop-shadow-[0_4px_5px_rgba(0,0,0,0.48)] transition-transform duration-150 group-hover:scale-110"
                >
                  {/* Ground shadow */}
                  <ellipse cx="23" cy="47" rx="18" ry="4" fill="rgba(0,0,0,0.36)" />
                  {/* Back folded leg */}
                  <polygon
                    points="26,5 38,44 31,45 22,12"
                    fill="#B45309"
                    stroke="#18181B"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  {/* Front A-frame tent face */}
                  <polygon
                    points="12,5 28,5 34,45 6,45"
                    fill="#FACC15"
                    stroke="#18181B"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                  {/* Subtle top highlight ridge */}
                  <line x1="12.5" y1="7" x2="27.5" y2="7" stroke="#FEF08A" strokeWidth="1.8" />
                  {/* Evidence numeral */}
                  <text
                    x="20"
                    y="32"
                    textAnchor="middle"
                    fill="#18181B"
                    fontSize="20"
                    fontWeight="900"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {marker.number}
                  </text>
                  {/* Forensic metric scale ticks along bottom edge */}
                  <line x1="10" y1="41" x2="30" y2="41" stroke="#18181B" strokeWidth="1.2" />
                  <line x1="12" y1="39" x2="12" y2="42.5" stroke="#18181B" strokeWidth="1" />
                  <line x1="16" y1="39.5" x2="16" y2="42.5" stroke="#18181B" strokeWidth="1" />
                  <line x1="20" y1="38.5" x2="20" y2="42.5" stroke="#18181B" strokeWidth="1" />
                  <line x1="24" y1="39.5" x2="24" y2="42.5" stroke="#18181B" strokeWidth="1" />
                  <line x1="28" y1="39" x2="28" y2="42.5" stroke="#18181B" strokeWidth="1" />
                </svg>
                </motion.button>
              </div>
            );
          })}
      </AnimatePresence>
    </div>
  );
}

interface OverlayControlsProps {
  overlays: OverlayState;
  onToggle: (key: OverlayKey) => void;
  onClearAll: () => void;
  markersModified: boolean;
  onResetMarkers: () => void;
}

export function OverlayControls({
  overlays,
  onToggle,
  onClearAll,
  markersModified,
  onResetMarkers,
}: OverlayControlsProps) {
  const activeCount = Object.values(overlays).filter(Boolean).length;

  const renderIcon = (key: OverlayKey, active: boolean) => {
    const cls = `w-3.5 h-3.5 shrink-0 ${active ? "" : "text-[#222222]/60"}`;
    switch (key) {
      case "evidence":
        return <AlertTriangle className={`${cls} ${active ? "text-amber-300" : ""}`} />;
      case "tape":
        return <ShieldAlert className={`${cls} ${active ? "text-yellow-300" : ""}`} />;
      case "chalk":
        return <UserRound className={`${cls} ${active ? "text-white" : ""}`} />;
      case "trajectory":
        return <Crosshair className={`${cls} ${active ? "text-red-400" : ""}`} />;
    }
  };

  return (
    <div
      className="px-4 pt-1 pb-2"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-1 mb-2">
        <span className="text-[11px] font-medium text-[#222222]/55 tracking-wide">
          Scene Overlays
          {activeCount > 0 && (
            <span className="text-[#222222]/85 tabular-nums"> · {activeCount} active</span>
          )}
        </span>
        <div className="flex items-center gap-3">
          {overlays.evidence && markersModified && (
            <button
              type="button"
              onClick={onResetMarkers}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#222222]/60 hover:text-[#222222] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset markers
            </button>
          )}
          {activeCount > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="text-[11px] font-medium text-[#222222]/60 hover:text-[#222222] transition-colors cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {OVERLAY_ITEMS.map((item) => {
          const isActive = overlays[item.key];
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={isActive}
              onClick={() => onToggle(item.key)}
              className={`min-h-[38px] px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#222222] ${
                isActive
                  ? "bg-[#222222] text-white shadow-xs"
                  : "bg-[#EAE9E4]/75 text-[#222222]/80 hover:bg-[#EAE9E4]"
              }`}
            >
              {renderIcon(item.key, isActive)}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {overlays.evidence && (
        <p className="mt-1.5 px-1 text-[11px] text-[#222222]/50 leading-snug">
          Tap room image to place markers · tap a marker to remove
        </p>
      )}
    </div>
  );
}
