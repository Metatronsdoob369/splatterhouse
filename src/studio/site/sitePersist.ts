import { readFile, writeFile } from "node:fs/promises";
import { canonicalJson, sha256Hex, sha256HexBytes } from "./hash";
import { parseSiteV2 } from "./siteAdapter";
import type { SiteWorkspaceDocumentV2 } from "./siteTypes";

export const FACTORY_CRCI_GLB_PATH =
  "/Users/joewales/Factory_runtime/crci-dorm/out/CRCI_DORM_UNIT.glb";
export const FACTORY_CRCI_GLB_SHA256 =
  "41d6c7fd65d4ddd5f3d6411c459c76f56204c49289c5356a08d7dc986a034126";
export const SYNTHETIC_V1_ROOM_PATH = "src/studio/site/fixtures/crci-room.case.json";
export const MAPPING_PATH = "/Users/joewales/Downloads/SiteWorkspace-v2-Grokbuild.md";
export const MAPPING_SHA256 = "d6da90843b8a81055c140723d51662fb17382287c1da9e5c336b50ec5ce0dc8e";

export interface ProvenanceSource {
  readonly role: "factoryCadGlb" | "syntheticV1Room";
  readonly path: string;
  readonly sha256: string;
  readonly syntheticTestData?: true;
}

/**
 * Deterministic provenanceHash input.
 *
 * SHA-256 is taken over canonicalJson(input), where input is:
 * {
 *   kind: "SiteWorkspaceProvenanceInput",
 *   schemaVersion: "2.0.0",
 *   masseSpecRelease: "2.0.1",
 *   document: <SiteWorkspaceDocumentV2 with provenanceHash omitted>,
 *   sources: [
 *     { role: "factoryCadGlb", path, sha256 },
 *     { role: "syntheticV1Room", path, sha256, syntheticTestData: true }
 *   ]
 * }
 *
 * Source sha256 values are hashes of the raw file bytes. The synthetic v1
 * room is Gate 1 test data, not a recovered CRCI investigation record.
 */
export interface SiteWorkspaceProvenanceInput {
  readonly kind: "SiteWorkspaceProvenanceInput";
  readonly schemaVersion: "2.0.0";
  readonly masseSpecRelease: "2.0.1";
  readonly document: Omit<SiteWorkspaceDocumentV2, "provenanceHash">;
  readonly sources: readonly [ProvenanceSource, ProvenanceSource];
}

export async function sha256File(path: string): Promise<string> {
  return sha256HexBytes(new Uint8Array(await readFile(path)));
}

function omitProvenanceHash(
  site: SiteWorkspaceDocumentV2
): Omit<SiteWorkspaceDocumentV2, "provenanceHash"> {
  const { provenanceHash: _omit, ...document } = site;
  return document;
}

export async function buildProvenanceInput(
  site: SiteWorkspaceDocumentV2
): Promise<SiteWorkspaceProvenanceInput> {
  return {
    kind: "SiteWorkspaceProvenanceInput",
    schemaVersion: "2.0.0",
    masseSpecRelease: "2.0.1",
    document: omitProvenanceHash(site),
    sources: [
      {
        role: "factoryCadGlb",
        path: FACTORY_CRCI_GLB_PATH,
        sha256: await sha256File(FACTORY_CRCI_GLB_PATH),
      },
      {
        role: "syntheticV1Room",
        path: SYNTHETIC_V1_ROOM_PATH,
        sha256: await sha256File(SYNTHETIC_V1_ROOM_PATH),
        syntheticTestData: true,
      },
    ],
  };
}

export async function computeSiteProvenanceHash(site: SiteWorkspaceDocumentV2): Promise<string> {
  return sha256Hex(canonicalJson(await buildProvenanceInput(site)));
}

export async function writeSiteWorkspace(path: string, site: SiteWorkspaceDocumentV2): Promise<void> {
  const parsed = parseSiteV2(site);
  if (parsed.ok === false) throw new Error(`Invalid site workspace: ${parsed.errors.join(" ")}`);
  await writeFile(path, `${JSON.stringify(parsed.site, null, 2)}\n`, "utf8");
}

export async function readSiteWorkspace(path: string): Promise<SiteWorkspaceDocumentV2> {
  const parsed = parseSiteV2(JSON.parse(await readFile(path, "utf8")));
  if (parsed.ok === false) throw new Error(`Invalid site workspace: ${parsed.errors.join(" ")}`);
  return parsed.site;
}
