/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { ForensicsStudio } from "./studio/ForensicsStudio";
import { StyleVisualizerView } from "./components/StyleVisualizerView";

type WorkspaceTab = "studio" | "styles";

let fallbackClientId = "";
const VALID_CLIENT_ID_RE = /^[a-zA-Z0-9._-]{8,128}$/;

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + "_" + Date.now().toString(36) + "_cid";
}

function getClientId(): string {
  try {
    const storage = window.sessionStorage;
    const existing = storage.getItem("__aistudio_client_id");
    if (existing && VALID_CLIENT_ID_RE.test(existing)) return existing;
    const created = createClientId();
    storage.setItem("__aistudio_client_id", created);
    return created;
  } catch {
    if (!fallbackClientId || !VALID_CLIENT_ID_RE.test(fallbackClientId)) {
      fallbackClientId = createClientId();
    }
    return fallbackClientId;
  }
}

export default function App() {
  const clientId = useMemo(() => getClientId(), []);
  const exportTriggerRef = useRef<HTMLButtonElement>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("studio");
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [cameFromStyles, setCameFromStyles] = useState(false);
  const [pendingPhotoImport, setPendingPhotoImport] = useState<{
    imageBase64: string;
    label: string;
  } | null>(null);

  const handleSendTo3DStudio = (imageBase64: string, label: string) => {
    setPendingPhotoImport({ imageBase64, label });
    setCameFromStyles(true);
    setActiveTab("studio");
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#15171B] font-sans">
      {/* 3-Zone Top Bar: Single Brand Mark — Workspace Switcher — Primary Case Action */}
      <header className="h-14 shrink-0 px-5 bg-[#121418] border-b border-white/10 flex items-center justify-between gap-8 z-30">
        <span className="text-sm font-bold tracking-tight text-white whitespace-nowrap shrink-0">
          SceneKit 3D
        </span>

        <nav className="flex items-center gap-6 text-xs font-medium" aria-label="Workspace views">
          <button
            type="button"
            onClick={() => setActiveTab("studio")}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === "studio"
                ? "border-amber-400 text-white"
                : "border-transparent text-white/55 hover:text-white"
            }`}
          >
            3D Forensics Studio
          </button>
          <button
            type="button"
            onClick={() => {
              setCameFromStyles(false);
              setActiveTab("styles");
            }}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === "styles"
                ? "border-amber-400 text-white"
                : "border-transparent text-white/55 hover:text-white"
            }`}
          >
            Style Visualizer
          </button>
        </nav>

        <button
          ref={exportTriggerRef}
          type="button"
          onClick={() => {
            if (activeTab !== "studio") setActiveTab("studio");
            setExportDialogOpen(true);
          }}
          className="h-9 px-3.5 rounded-lg bg-white text-[#121418] hover:bg-neutral-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Case & Export
        </button>
      </header>

      {/* Active Workspace Viewport */}
      <main className="flex-1 min-h-0 relative overflow-hidden">
        <div className={activeTab === "studio" ? "w-full h-full" : "hidden"}>
          <ForensicsStudio
            clientId={clientId}
            pendingPhotoImport={pendingPhotoImport}
            onConsumedPhotoImport={() => setPendingPhotoImport(null)}
            exportDialogOpen={exportDialogOpen}
            onCloseExportDialog={() => setExportDialogOpen(false)}
            exportTriggerRef={exportTriggerRef}
            cameFromStyles={cameFromStyles}
            onBackToStyles={() => {
              setCameFromStyles(false);
              setActiveTab("styles");
            }}
          />
        </div>
        {activeTab === "styles" && (
          <StyleVisualizerView
            clientId={clientId}
            onSendTo3DStudio={handleSendTo3DStudio}
          />
        )}
      </main>
    </div>
  );
}
