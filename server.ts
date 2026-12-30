import "dotenv/config";
import { createHash } from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import { FACTORY_CRCI_GLB_URI } from "./src/studio/site/crciQuad.site";
import {
  FACTORY_CRCI_GLB_FETCH_PATH,
  FACTORY_CRCI_GLB_SHA256,
} from "./src/studio/site/vaultResolve";

export type FactoryGlbReadDeps = {
  uri?: string;
  expectedSha256?: string;
  existsSync?: (path: string) => boolean;
  readFileSync?: (path: string) => Buffer;
};

export type FactoryGlbReadResult =
  | { status: 200; bytes: Buffer; sha256: string }
  | { status: 404 | 409 | 500; error: string };

export function readFactoryCrciGlb(deps: FactoryGlbReadDeps = {}): FactoryGlbReadResult {
  const uri = deps.uri ?? FACTORY_CRCI_GLB_URI;
  const expectedSha256 = deps.expectedSha256 ?? FACTORY_CRCI_GLB_SHA256;
  const existsSync = deps.existsSync ?? fs.existsSync;
  const readFileSync = deps.readFileSync ?? fs.readFileSync;
  try {
    if (!existsSync(uri)) {
      return { status: 404, error: "Factory CRCI GLB is missing." };
    }
    const bytes = readFileSync(uri);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== expectedSha256) {
      return { status: 409, error: "Factory CRCI GLB hash mismatch." };
    }
    return { status: 200, bytes, sha256 };
  } catch {
    return { status: 500, error: "Factory CRCI GLB could not be read." };
  }
}

function stripHttpOptions(val: any): any {
  if (!val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stripHttpOptions);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === "httpOptions" ||
      k === "http_options" ||
      k === "abortSignal" ||
      k === "abort_signal" ||
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      k === "cachedContent" ||
      k === "cached_content" ||
      k === "fileSearch" ||
      k === "file_search" ||
      k === "fileSearchStoreNames" ||
      k === "file_search_store_names" ||
      k === "corpora" ||
      k === "semanticRetriever" ||
      k === "semantic_retriever" ||
      k === "previous_interaction_id" ||
      k === "previousInteractionId" ||
      k === "environment" ||
      k === "environment_id" ||
      k === "environmentId" ||
      k === "safetySettings" ||
      k === "safety_settings" ||
      k === "fileData" ||
      k === "file_data"
    ) {
      continue;
    }
    out[k] = stripHttpOptions(v);
  }
  return out;
}

const EXACT_SHOWCASE_HOST_RE =
  /^(?:[a-z0-9-]+-853813963450|ais-(?:dev|pre)-[a-z0-9-]+-73428471351)\.[a-z0-9-]+\.run\.app$/;

function isCloudRunRuntime(): boolean {
  return typeof process.env.K_SERVICE === "string" && process.env.K_SERVICE.trim().length > 0;
}

function getConfiguredAppHostname(): string {
  const raw = (process.env.APP_URL || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function getRequestHostname(req: express.Request): string {
  const rawHost =
    (typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"] : "") ||
    (typeof req.headers.host === "string" ? req.headers.host : "");
  const first = rawHost.split(",")[0]?.trim() || "";
  if (!first) return "";
  try {
    return new URL(`http://${first}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isAllowedOriginUrl(rawUrl: string, inCloudRun: boolean, requestHost = ""): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const hostname = parsed.hostname.toLowerCase();
    const isLoopback = hostname === "localhost" || hostname === "127.0.0.1";
    if (inCloudRun && !isLoopback && parsed.protocol !== "https:") return false;
    if (requestHost && hostname === requestHost) {
      return true;
    }
    const configuredHost = getConfiguredAppHostname();
    if (configuredHost && hostname === configuredHost) {
      return true;
    }
    if (
      (!inCloudRun || process.env.NODE_ENV !== "production") &&
      (isLoopback || hostname.endsWith(".usercontent.goog"))
    ) {
      return true;
    }
    return (
      hostname === "aistudio.google.com" ||
      hostname === "ai.studio" ||
      hostname.endsWith(".ai.studio") ||
      EXACT_SHOWCASE_HOST_RE.test(hostname)
    );
  } catch {
    return false;
  }
}

function isAllowedRequestOrigin(req: express.Request): boolean {
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }
  const rawOrigin = req.headers.origin;
  const origin = typeof rawOrigin === "string" ? rawOrigin.trim() : "";
  const inCloudRun = isCloudRunRuntime();
  const requestHost = getRequestHostname(req);

  if (!origin) {
    if (secFetchSite === "same-origin") {
      return true;
    }
    if (req.method === "GET") {
      const referer = typeof req.headers.referer === "string" ? req.headers.referer.trim() : "";
      if (referer) {
        return isAllowedOriginUrl(referer, inCloudRun, requestHost);
      }
    }
    return false;
  }
  if (origin === "null") return false;
  return isAllowedOriginUrl(origin, inCloudRun, requestHost);
}

function isInternalOrLoopbackIp(ip: string): boolean {
  const clean = ip.toLowerCase().startsWith("::ffff:") ? ip.slice(7) : ip.toLowerCase();
  if (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean.startsWith("127.") ||
    clean.startsWith("10.") ||
    clean.startsWith("169.254.") ||
    clean.startsWith("192.168.") ||
    clean.startsWith("fe80:") ||
    clean.startsWith("fc") ||
    clean.startsWith("fd")
  ) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(clean);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function getClientIpKey(req: express.Request): string {
  const rawXff = req.headers["x-forwarded-for"];
  const xffStr = Array.isArray(rawXff)
    ? rawXff.join(",")
    : typeof rawXff === "string"
      ? rawXff
      : "";
  if (xffStr) {
    const hops = xffStr
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    while (hops.length > 1 && isInternalOrLoopbackIp(hops[hops.length - 1])) {
      hops.pop();
    }
    if (hops.length > 0 && isCloudRunRuntime()) {
      return `ip:${hops[hops.length - 1].toLowerCase()}`;
    }
  }
  return `ip:${(req.ip || req.socket?.remoteAddress || "unknown").toLowerCase()}`;
}

function requireClientKey(req: express.Request): string | null {
  const raw = req?.headers?.["x-client-id"];
  if (typeof raw === "string" && /^[a-zA-Z0-9._-]{8,128}$/.test(raw.trim())) {
    return `cid:${raw.trim()}`;
  }
  return null;
}

interface RateBucket {
  timestamps: number[];
  active: number;
}

interface MultiRateLimits {
  ipMaxConcurrent: number;
  ipMaxPerMinute: number;
  clientMaxConcurrent: number;
  clientMaxPerMinute: number;
  globalMaxConcurrent: number;
  globalMaxPerMinute: number;
}

const MAX_RATE_BUCKETS = 4096;
const rateBuckets = new Map<string, RateBucket>();

function pruneIdleRateBuckets(cutoff: number): void {
  for (const [k, b] of rateBuckets.entries()) {
    while (b.timestamps.length > 0 && b.timestamps[0] <= cutoff) {
      b.timestamps.shift();
    }
    if (b.active === 0 && b.timestamps.length === 0) {
      rateBuckets.delete(k);
    }
  }
}

function tryAcquireSingleBucket(
  key: string,
  now: number,
  cutoff: number,
  maxConcurrent: number,
  maxPerMinute: number
): (() => void) | null {
  let bucket = rateBuckets.get(key);
  if (bucket) {
    rateBuckets.delete(key);
    rateBuckets.set(key, bucket);
  } else {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      pruneIdleRateBuckets(cutoff);
    }
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest !== undefined) rateBuckets.delete(oldest);
    }
    bucket = { timestamps: [], active: 0 };
    rateBuckets.set(key, bucket);
  }
  while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
    bucket.timestamps.shift();
  }
  if (bucket.active >= maxConcurrent || bucket.timestamps.length >= maxPerMinute) {
    return null;
  }
  bucket.timestamps.push(now);
  bucket.active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bucket!.active = Math.max(0, bucket!.active - 1);
  };
}

function acquireMultiRateSlot(
  scope: string,
  ipKey: string,
  clientKey: string | null,
  limits: MultiRateLimits
): (() => void) | null {
  const now = Date.now();
  const cutoff = now - 60_000;
  const releasers: Array<() => void> = [];

  const globalRelease = tryAcquireSingleBucket(
    `${scope}:global`,
    now,
    cutoff,
    limits.globalMaxConcurrent,
    limits.globalMaxPerMinute
  );
  if (!globalRelease) return null;
  releasers.push(globalRelease);

  const ipRelease = tryAcquireSingleBucket(
    `${scope}:${ipKey}`,
    now,
    cutoff,
    limits.ipMaxConcurrent,
    limits.ipMaxPerMinute
  );
  if (!ipRelease) {
    globalRelease();
    const gBucket = rateBuckets.get(`${scope}:global`);
    if (gBucket && gBucket.timestamps.length > 0) gBucket.timestamps.pop();
    return null;
  }
  releasers.push(ipRelease);

  if (clientKey) {
    const clientRelease = tryAcquireSingleBucket(
      `${scope}:${clientKey}`,
      now,
      cutoff,
      limits.clientMaxConcurrent,
      limits.clientMaxPerMinute
    );
    if (!clientRelease) {
      ipRelease();
      globalRelease();
      const ipBucket = rateBuckets.get(`${scope}:${ipKey}`);
      if (ipBucket && ipBucket.timestamps.length > 0) ipBucket.timestamps.pop();
      const gBucket = rateBuckets.get(`${scope}:global`);
      if (gBucket && gBucket.timestamps.length > 0) gBucket.timestamps.pop();
      return null;
    }
    releasers.push(clientRelease);
  }

  let allReleased = false;
  return () => {
    if (allReleased) return;
    allReleased = true;
    for (const fn of releasers) fn();
  };
}

function detectImageMimeFromBuffer(buf: Buffer): string | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_IMAGE_BASE64_CHARS = Math.ceil((MAX_INLINE_IMAGE_BYTES * 4) / 3) + 128;
const DATA_IMAGE_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const BASE64_ONLY_RE = /^[A-Za-z0-9+/=\s]+$/;

function parseValidatedBase64Image(
  rawBytes: unknown,
  rawMime?: unknown
): { mimeType: string; data: string } | null {
  if (
    typeof rawBytes !== "string" ||
    !rawBytes.trim() ||
    rawBytes.length > MAX_INLINE_IMAGE_BASE64_CHARS ||
    !BASE64_ONLY_RE.test(rawBytes)
  ) {
    return null;
  }
  const cleaned = rawBytes.replace(/\s+/g, "");
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length <= 0 || buf.length > MAX_INLINE_IMAGE_BYTES) {
    return null;
  }
  const detectedMime = detectImageMimeFromBuffer(buf);
  if (!detectedMime) return null;
  if (typeof rawMime === "string" && rawMime.trim()) {
    const norm = rawMime.trim().toLowerCase();
    if (
      norm !== "image/jpeg" &&
      norm !== "image/jpg" &&
      norm !== "image/png" &&
      norm !== "image/webp"
    ) {
      return null;
    }
  }
  return { mimeType: detectedMime, data: cleaned };
}

function parseValidatedDataImage(raw: unknown): { mimeType: string; data: string } | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX_INLINE_IMAGE_BASE64_CHARS + 64) {
    return null;
  }
  const match = DATA_IMAGE_RE.exec(raw.trim());
  if (!match) return null;
  return parseValidatedBase64Image(match[2], match[1]);
}

let aiClient: GoogleGenAI | null = null;
let cachedApiKey = "";
function getAiClient(): GoogleGenAI {
  const currentKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!currentKey) {
    throw new Error("GEMINI_API_KEY environment variable is missing");
  }
  if (!aiClient || cachedApiKey !== currentKey) {
    cachedApiKey = currentKey;
    aiClient = new GoogleGenAI({
      apiKey: currentKey,
      httpOptions: {
        timeout: 300000,
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

const ALLOWED_STYLE_NAMES = new Set<string>([
  "Japandi",
  "Industrial Modern",
  "Mid-Century Modern",
  "Biophilic",
  "Luxury Contemporary",
  "Bohemian Chic",
  "Pure Minimalist",
  "Modern Coastal",
  "Art Deco",
  "Modern Farmhouse",
]);

function mapSafeStatus(err: any): number {
  const rawStatus = Number(err?.status ?? err?.code);
  if (rawStatus === 429) return 429;
  const msg = String(err?.message || "");
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes('"code":429')) return 429;
  if (rawStatus === 403 || msg.includes("PERMISSION_DENIED")) return 403;
  return 500;
}

function mapGeminiErrorPayload(err: any, fallbackMessage: string): { status: number; body: { error: string; code?: string } } {
  const status = mapSafeStatus(err);
  const msg = String(err?.message || "");
  if (status === 429) {
    const isFreeTierLimitZero =
      msg.includes("free_tier") && msg.includes("limit: 0");
    return {
      status: 429,
      body: {
        code: "QUOTA_EXCEEDED",
        error: isFreeTierLimitZero
          ? "Image & video generation require a billing-enabled Gemini API key (Free Tier quota is 0). Select a paid key in Settings > Secrets, then retry."
          : "Gemini API quota exceeded. Please wait a moment or check your billing-enabled API key in Settings > Secrets.",
      },
    };
  }
  if (status === 403) {
    return {
      status: 403,
      body: {
        code: "API_KEY_INVALID",
        error: "Gemini API key permission denied. Please check your key in Settings > Secrets.",
      },
    };
  }
  return { status, body: { error: fallbackMessage } };
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 2);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.urlencoded({ limit: "64kb", extended: false }));
  app.use(express.json({ limit: "12mb" }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      req.body = stripHttpOptions(req.body);
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get(FACTORY_CRCI_GLB_FETCH_PATH, (_req, res) => {
    const result = readFactoryCrciGlb();
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader("Content-Type", "model/gltf-binary");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Factory-Sha256", result.sha256);
    res.send(result.bytes);
  });

  app.use("/api", (req, res, next) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(401).json({ error: "Untrusted request origin." });
      return;
    }
    next();
  });

  const STYLE_BRIEF_SCHEMA = {
    type: "object",
    properties: {
      headline: { type: "string", description: "One crisp sentence describing how this room adapts to the style." },
      lightingNote: { type: "string", description: "Recommended lighting temperature and fixture direction." },
      materials: {
        type: "array",
        items: { type: "string" },
        description: "3 concise finish/material pairings suited to this room.",
      },
      keyChanges: {
        type: "array",
        items: { type: "string" },
        description: "3 specific spatial/furniture changes while keeping the room shell intact.",
      },
    },
    required: ["headline", "lightingNote", "materials", "keyChanges"],
  };

  app.post("/api/style-brief", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("brief", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 16,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 12,
      globalMaxConcurrent: 16,
      globalMaxPerMinute: 120,
    });
    if (!release) {
      res.setHeader("Retry-After", "4");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const styleName = typeof req.body?.styleName === "string" ? req.body.styleName.trim() : "";
      if (!ALLOWED_STYLE_NAMES.has(styleName)) {
        return res.status(400).json({ error: "Invalid interior style preset." });
      }
      const parsedImg = parseValidatedDataImage(req.body?.imageBase64);
      if (!parsedImg) {
        return res.status(400).json({ error: "A valid room photo is required." });
      }

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "You are an architectural interior designer and spatial analyst. Given a room photograph and a target interior style, provide a concise, grounded material and layout brief that preserves the room's exact structural walls, windows, and proportions.",
        input: [
          {
            type: "image",
            mime_type: parsedImg.mimeType,
            data: parsedImg.data,
          },
          {
            type: "text",
            text: `Analyze this room and produce a concise ${styleName} redesign brief with material pairings, lighting direction, and key movable furniture adjustments.`,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: STYLE_BRIEF_SCHEMA,
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(500).json({ error: "Could not generate style brief." });
      }
      return res.json({ brief: JSON.parse(rawText) });
    } catch (error: any) {
      const { status, body } = mapGeminiErrorPayload(error, "Failed to analyze room style.");
      if (status === 429) res.setHeader("Retry-After", "5");
      else console.error("Error generating style brief:", error);
      return res.status(status).json(body);
    } finally {
      release();
    }
  });

  const ROOM_RECONSTRUCT_JSON_SCHEMA = {
    type: "object",
    properties: {
      summary: { type: "string", description: "One-sentence summary of the reconstructed room." },
      width: { type: "number", description: "Room width along X in meters (3.0 to 10.0)." },
      depth: { type: "number", description: "Room depth along Z in meters (3.0 to 10.0)." },
      height: { type: "number", description: "Ceiling height in meters (2.3 to 4.2)." },
      floorFinish: {
        type: "string",
        enum: ["oak", "walnut", "concrete", "tile", "carpet"],
      },
      wallFinish: {
        type: "string",
        enum: ["warm-plaster", "cool-white", "charcoal", "sage", "brick"],
      },
      lightingMood: {
        type: "string",
        enum: ["daylight", "overcast", "evening", "forensic"],
      },
      sunAngle: { type: "number", description: "Sun azimuth angle in degrees (0 to 360)." },
      openings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["window", "door"] },
            wall: { type: "string", enum: ["north", "south", "east", "west"] },
            offset: { type: "number", description: "Normalized offset along wall (-0.4 to 0.4)." },
            width: { type: "number", description: "Opening width in meters." },
            height: { type: "number", description: "Opening height in meters." },
            sillHeight: { type: "number", description: "Sill height from floor in meters (0 for doors)." },
            treatment: { type: "string", enum: ["blinds", "curtains", "none"] },
          },
          required: ["kind", "wall", "offset", "width", "height", "sillHeight", "treatment"],
        },
      },
      assets: {
        type: "array",
        items: {
          type: "object",
          properties: {
            assetType: {
              type: "string",
              enum: [
                "bed",
                "sofa",
                "armchair",
                "coffee-table",
                "dining-table",
                "desk",
                "nightstand",
                "bookshelf",
                "tv-console",
                "rug",
                "floor-lamp",
                "cabinet",
                "plant",
              ],
            },
            variant: { type: "string", enum: ["standard", "modern", "minimal", "classic"] },
            palette: {
              type: "string",
              enum: ["neutral", "warm-wood", "walnut", "charcoal", "linen", "navy", "slate"],
            },
            x: { type: "number", description: "X position in meters, 0 is room center." },
            z: { type: "number", description: "Z position in meters, 0 is room center." },
            rotationY: { type: "number", description: "Y rotation in radians." },
            label: { type: "string", description: "Short human label." },
          },
          required: ["assetType", "variant", "palette", "x", "z", "rotationY", "label"],
        },
      },
    },
    required: [
      "summary",
      "width",
      "depth",
      "height",
      "floorFinish",
      "wallFinish",
      "lightingMood",
      "sunAngle",
      "openings",
      "assets",
    ],
  };

  app.post("/api/reconstruct-room", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("recon", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 12,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 10,
      globalMaxConcurrent: 14,
      globalMaxPerMinute: 90,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const parsedImg = parseValidatedDataImage(req.body?.imageBase64);
      if (!parsedImg) {
        return res.status(400).json({ error: "A valid room photo or blueprint image is required." });
      }
      const notes =
        typeof req.body?.notes === "string" ? req.body.notes.trim().slice(0, 500) : "";

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "You are a spatial forensics architect. Analyze the uploaded room photograph or floor plan and reconstruct an accurate, cleanly proportioned 3D room layout in meters. " +
          "Keep coordinates centered at (0,0), with north wall at z = -depth/2, south wall at z = +depth/2, west wall at x = -width/2, east wall at x = +width/2. " +
          "Keep all placed furniture comfortably inside wall boundaries with no overlapping footprints. Use generalized asset types and realistic finishes matching the image.",
        input: [
          {
            type: "image",
            mime_type: parsedImg.mimeType,
            data: parsedImg.data,
          },
          {
            type: "text",
            text:
              "Reconstruct this space into our modular 3D room schema. Estimate realistic dimensions in meters, openings (windows/doors), finishes, lighting, and generalized furniture positions." +
              (notes ? ` Additional user notes: ${notes}` : ""),
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ROOM_RECONSTRUCT_JSON_SCHEMA,
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(500).json({ error: "Could not reconstruct room geometry from image." });
      }
      const parsed = JSON.parse(rawText);
      return res.json({ reconstruction: parsed });
    } catch (error: any) {
      const { status, body } = mapGeminiErrorPayload(error, "Failed to reconstruct 3D room from image.");
      if (status === 429) res.setHeader("Retry-After", "5");
      else console.error("Error reconstructing room:", error);
      return res.status(status).json(body);
    } finally {
      release();
    }
  });

  app.post("/api/assist-room", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("assist", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 16,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 12,
      globalMaxConcurrent: 16,
      globalMaxPerMinute: 120,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const instruction =
        typeof req.body?.instruction === "string" ? req.body.instruction.trim().slice(0, 800) : "";
      const currentRoom = req.body?.currentRoom;
      if (!instruction || !currentRoom || typeof currentRoom !== "object") {
        return res.status(400).json({ error: "Instruction and current room schema are required." });
      }

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "You are an AI spatial room customization assistant inside a photorealistic 3D forensics room suite. " +
          "Given the current room JSON and the user's customization request, output the complete updated room JSON preserving untouched items while applying the requested structural, furniture, finish, or lighting changes. " +
          "Keep all furniture cleanly inside room bounds [-width/2 + 0.4, width/2 - 0.4] and [-depth/2 + 0.4, depth/2 - 0.4].",
        input: `Current room JSON:\n${JSON.stringify(currentRoom).slice(0, 6000)}\n\nUser customization request:\n${instruction}`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ROOM_RECONSTRUCT_JSON_SCHEMA,
        },
        generation_config: { thinking_level: "low" },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(500).json({ error: "AI assistant returned an empty response." });
      }
      const parsed = JSON.parse(rawText);
      return res.json({ reconstruction: parsed });
    } catch (error: any) {
      const { status, body } = mapGeminiErrorPayload(error, "Failed to apply AI room customization.");
      if (status === 429) res.setHeader("Retry-After", "5");
      else console.error("Error in AI room assist:", error);
      return res.status(status).json(body);
    } finally {
      release();
    }
  });

  const distPath = path.join(process.cwd(), "dist");
  const distIndexPath = path.join(distPath, "index.html");
  const useStaticBuild =
    process.env.NODE_ENV === "production" && fs.existsSync(distIndexPath);

  app.use("/api", (_req: any, res: any) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  if (!useStaticBuild) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath, { dotfiles: "ignore" }));
    app.get("*", (_req, res) => {
      res.sendFile(distIndexPath);
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

const entry = process.argv[1] ?? "";
const launchedDirectly =
  entry.endsWith("server.ts") || entry.endsWith("server.cjs") || entry.endsWith(`${path.sep}server.js`);
if (launchedDirectly) {
  startServer().catch(console.error);
}
