import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CRCI_QUAD_SITE_V2 } from "./site/crciQuad.site";
import { adaptSiteV2ForViewport, createCaseDocResolver } from "./site/siteAdapter";
import type { CadGlbIngestPlan } from "./site/siteTypes";
import {
  applyLegacyMmScaleOnce,
  cloneSharedCadAsset,
  markSharedCadBuffers,
  resolveCadGlbFetchUrl,
} from "./site/vaultResolve";
import { HDRI_STUDIO_URL, subscribePbrReady } from "./pbrLibrary";
import {
  ModelStatusSnapshot,
  getAllModelStatuses,
  retryFailedModels,
  subscribeModelStatus,
} from "./modelLibrary";
import {
  AssetType,
  CameraBookmark,
  CaseDocument,
  SplatLayerConfig,
  ToolMode,
  UnitSystem,
  ViewRenderMode,
  formatArea,
  formatLength,
} from "./types";
import { BuiltRoom, buildRoomArchitecture } from "./roomBuilder";
import {
  buildChalkOutline3D,
  buildEvidenceMarker3D,
  buildMeasurement3D,
  buildModularAssetGroup,
  buildPoliceTapeSpan3D,
  buildSpatialPin3D,
  buildTrajectoryRod3D,
  computeMeasurementValue,
  computeTrajectoryMetrics,
} from "./assetFactory";
import {
  GaussianSplatData,
  GaussianSplatObject,
  generateSyntheticRoomSplat,
} from "./gaussianSplat";

export interface SelectedEntity {
  kind: "asset" | "marker" | "tape" | "chalk" | "trajectory" | "pin" | "measurement";
  id: string;
}

export interface ForensicsViewportHandle {
  focusCamera: (bookmark: CameraBookmark) => void;
  getCurrentCamera: () => CameraBookmark;
  captureSnapshot: (bookmark?: CameraBookmark) => string | null;
  captureMultiAngleSnapshots: (bookmarks: CameraBookmark[]) => Array<{ name: string; dataUrl: string }>;
  generateRoomSplat: () => GaussianSplatData | null;
  exportGlb: () => Promise<Blob>;
}

interface ForensicsViewportProps {
  caseDoc: CaseDocument;
  toolMode: ToolMode;
  transformMode: "translate" | "rotate" | "scale";
  activeAssetType: AssetType;
  selected: SelectedEntity | null;
  onSelect: (sel: SelectedEntity | null) => void;
  onUpdateAssetTransform: (
    id: string,
    pos: [number, number, number],
    rotY: number,
    scale: [number, number, number]
  ) => void;
  onUpdateMarkerPosition: (id: string, pos: [number, number, number], rotY: number) => void;
  onUpdateChalkTransform: (id: string, pos: [number, number, number], rotY: number, scale: number) => void;
  onUpdatePinPosition: (id: string, pos: [number, number, number]) => void;
  onPlaceAsset: (pos: [number, number, number]) => void;
  onPlaceMarker: (pos: [number, number, number]) => void;
  onPlaceChalk: (pos: [number, number, number]) => void;
  onPlaceTape: (start: [number, number, number], end: [number, number, number]) => void;
  onPlaceTrajectory: (origin: [number, number, number], impact: [number, number, number]) => void;
  onPlacePin: (pos: [number, number, number]) => void;
  onAddMeasurement: (kind: "distance" | "height" | "angle" | "area", points: Array<[number, number, number]>) => void;
  onCalibrationPointsPicked?: (p1: [number, number, number], p2: [number, number, number]) => void;
  cadOverlay: boolean;
  smartCutaway: boolean;
  snapEnabled: boolean;
  unitSystem: UnitSystem;
  renderMode: ViewRenderMode;
  splatData: GaussianSplatData | null;
  splatConfig: SplatLayerConfig;
  cadGlbPlans?: readonly CadGlbIngestPlan[];
}

interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  text: string;
  subtext?: string;
  tone: "measure" | "trajectory" | "pin" | "draft";
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
      if (obj.geometry && !obj.geometry.userData?.sharedAsset) {
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && typeof m.dispose === "function" && !m.userData?.sharedAsset) {
          m.dispose();
        }
      }
    }
  });
}

function isNonInteractive(obj: THREE.Object3D | null): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.nonInteractive === true) return true;
    cur = cur.parent;
  }
  return false;
}

function getEntityMeta(obj: THREE.Object3D | null): { kind: SelectedEntity["kind"]; id: string } | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.entityId && cur.userData?.entityKind) {
      return { kind: cur.userData.entityKind, id: cur.userData.entityId };
    }
    cur = cur.parent;
  }
  return null;
}

function snapCoord(v: number, enabled: boolean, step = 0.05): number {
  return enabled ? Math.round(v / step) * step : v;
}

const _projVec = new THREE.Vector3();

export const ForensicsViewport = forwardRef<ForensicsViewportHandle, ForensicsViewportProps>(
  function ForensicsViewport(props, ref) {
    const mountRef = useRef<HTMLDivElement>(null);
    const [contextLost, setContextLost] = useState(false);
    const [draftPoints, setDraftPoints] = useState<Array<[number, number, number]>>([]);
    const [labels, setLabels] = useState<ProjectedLabel[]>([]);
    const [pbrRevision, setPbrRevision] = useState(0);
    const [modelRevision, setModelRevision] = useState(0);
    const [modelStatuses, setModelStatuses] = useState<ModelStatusSnapshot[]>(() =>
      getAllModelStatuses()
    );
    const [campusView, setCampusView] = useState(true);
    const [engineReady, setEngineReady] = useState(0);
    const [hydratedCadPlans, setHydratedCadPlans] = useState<readonly CadGlbIngestPlan[]>([]);
    const cadGlbPlans = props.cadGlbPlans ?? (campusView ? hydratedCadPlans : []);

    useEffect(() => {
      if (props.cadGlbPlans) return;
      let cancelled = false;
      void (async () => {
        try {
          const bundle = await adaptSiteV2ForViewport(
            CRCI_QUAD_SITE_V2,
            createCaseDocResolver([], async () => props.caseDoc)
          );
          if (!cancelled) setHydratedCadPlans(bundle.cadGlbPlans);
        } catch {
          if (!cancelled) {
            setHydratedCadPlans([]);
            setCampusView(false);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [props.cadGlbPlans, props.caseDoc]);

    // Re-sync room & furniture meshes automatically as 1K CC0 PBR textures stream in
    useEffect(() => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const unsub = subscribePbrReady(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => setPbrRevision((r) => r + 1), 80);
      });
      return () => {
        unsub();
        if (timer) clearTimeout(timer);
      };
    }, []);

    // Re-sync entities as bundled CC0 GLTF models load or report errors
    useEffect(() => {
      const unsub = subscribeModelStatus(() => {
        setModelStatuses(getAllModelStatuses());
        setModelRevision((r) => r + 1);
      });
      return unsub;
    }, []);

    const propsRef = useRef(props);
    propsRef.current = props;
    const draftRef = useRef(draftPoints);
    draftRef.current = draftPoints;

    // Reset multi-click draft points whenever switching tools
    useEffect(() => {
      setDraftPoints([]);
    }, [props.toolMode]);

    const engineRef = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      perspCamera: THREE.PerspectiveCamera;
      orthoCamera: THREE.OrthographicCamera;
      activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
      isOrtho: boolean;
      orbit: OrbitControls;
      transform: TransformControls;
      isSoftwareGl: boolean;
      maxAniso: number;
      roomRoot: THREE.Group;
      cadRoot: THREE.Group;
      entitiesRoot: THREE.Group;
      draftRoot: THREE.Group;
      splatRoot: THREE.Group;
      studioFloor: THREE.Mesh;
      builtRoom: BuiltRoom | null;
      splatObj: GaussianSplatObject | null;
      keyLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      bounceLight: THREE.PointLight;
      entityMap: Map<string, THREE.Object3D>;
      camGoal: {
        pos: THREE.Vector3;
        target: THREE.Vector3;
        fov: number;
      } | null;
      fitOrthoToRoom: () => void;
      setCameraMode: (ortho: boolean) => void;
      updateCutawayWalls: () => void;
      requestRender: () => void;
      updateLabels: () => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      focusCamera(bookmark: CameraBookmark) {
        const eng = engineRef.current;
        if (!eng) return;
        const campus = eng.cadRoot.children.length > 0;
        const campusPos: [number, number, number] = [42, 32, 46];
        const campusTarget: [number, number, number] = [4.8, 4, 0];
        if (bookmark.orthographic && !campus) {
          eng.setCameraMode(true);
          eng.fitOrthoToRoom();
          eng.camGoal = null;
          eng.orbit.update();
          eng.orthoCamera.updateMatrixWorld(true);
          eng.updateCutawayWalls();
          eng.requestRender();
        } else {
          eng.setCameraMode(false);
          const position = campus ? campusPos : bookmark.position;
          const target = campus ? campusTarget : bookmark.target;
          if (eng.isSoftwareGl) {
            eng.perspCamera.position.set(...position);
            eng.orbit.target.set(...target);
            eng.perspCamera.fov = bookmark.fov || 45;
            eng.perspCamera.updateProjectionMatrix();
            eng.camGoal = null;
            eng.orbit.update();
            eng.perspCamera.updateMatrixWorld(true);
            eng.updateCutawayWalls();
          } else {
            eng.camGoal = {
              pos: new THREE.Vector3(...position),
              target: new THREE.Vector3(...target),
              fov: campus ? 45 : bookmark.fov || 45,
            };
          }
          eng.requestRender();
        }
      },
      getCurrentCamera(): CameraBookmark {
        const eng = engineRef.current;
        if (!eng) {
          return {
            id: `cam-${Date.now()}`,
            name: "Custom View",
            position: [4.6, 3.8, 4.8],
            target: [0, 0.7, 0],
            fov: 45,
          };
        }
        const cam = eng.activeCamera;
        return {
          id: `cam-${Date.now()}`,
          name: eng.isOrtho
            ? "Top-Down Plan"
            : `Angle ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
          position: [
            Number(cam.position.x.toFixed(2)),
            Number(cam.position.y.toFixed(2)),
            Number(cam.position.z.toFixed(2)),
          ],
          target: [
            Number(eng.orbit.target.x.toFixed(2)),
            Number(eng.orbit.target.y.toFixed(2)),
            Number(eng.orbit.target.z.toFixed(2)),
          ],
          fov: eng.isOrtho ? 36 : Math.round(eng.perspCamera.fov),
          orthographic: eng.isOrtho,
        };
      },
      captureSnapshot(bookmark?: CameraBookmark): string | null {
        const eng = engineRef.current;
        if (!eng) return null;

        const prevIsOrtho = eng.isOrtho;
        const prevPos = eng.perspCamera.position.clone();
        const prevTarget = eng.orbit.target.clone();
        const prevFov = eng.perspCamera.fov;
        const prevOrthoZoom = eng.orthoCamera.zoom;
        const prevOrthoPos = eng.orthoCamera.position.clone();
        const prevHelper = eng.transform.getHelper().visible;

        eng.transform.getHelper().visible = false;
        if (bookmark) {
          if (bookmark.orthographic) {
            eng.setCameraMode(true);
            eng.fitOrthoToRoom();
          } else {
            eng.setCameraMode(false);
            eng.perspCamera.position.set(...bookmark.position);
            eng.orbit.target.set(...bookmark.target);
            eng.perspCamera.fov = bookmark.fov || 45;
            eng.perspCamera.updateProjectionMatrix();
          }
          eng.orbit.update();
          eng.updateCutawayWalls();
          eng.splatObj?.sortIfNeeded(eng.activeCamera);
        }

        eng.renderer.render(eng.scene, eng.activeCamera);
        const dataUrl = eng.renderer.domElement.toDataURL("image/png");

        if (bookmark) {
          eng.setCameraMode(prevIsOrtho);
          eng.perspCamera.position.copy(prevPos);
          eng.perspCamera.fov = prevFov;
          eng.perspCamera.updateProjectionMatrix();
          eng.orthoCamera.position.copy(prevOrthoPos);
          eng.orthoCamera.zoom = prevOrthoZoom;
          eng.orthoCamera.updateProjectionMatrix();
          eng.orbit.target.copy(prevTarget);
          eng.orbit.update();
          eng.updateCutawayWalls();
        }
        eng.transform.getHelper().visible = prevHelper;
        eng.requestRender();
        return dataUrl;
      },
      captureMultiAngleSnapshots(bookmarks: CameraBookmark[]) {
        const eng = engineRef.current;
        if (!eng) return [];
        const prevIsOrtho = eng.isOrtho;
        const prevPos = eng.perspCamera.position.clone();
        const prevTarget = eng.orbit.target.clone();
        const prevFov = eng.perspCamera.fov;
        const prevOrthoZoom = eng.orthoCamera.zoom;
        const prevOrthoPos = eng.orthoCamera.position.clone();
        const prevHelper = eng.transform.getHelper().visible;

        eng.transform.getHelper().visible = false;

        const out: Array<{ name: string; dataUrl: string }> = [];
        for (const bm of bookmarks.slice(0, 4)) {
          if (bm.orthographic) {
            eng.setCameraMode(true);
            eng.fitOrthoToRoom();
          } else {
            eng.setCameraMode(false);
            eng.perspCamera.position.set(...bm.position);
            eng.orbit.target.set(...bm.target);
            eng.perspCamera.fov = bm.fov || 45;
            eng.perspCamera.updateProjectionMatrix();
          }
          eng.orbit.update();
          eng.updateCutawayWalls();
          eng.splatObj?.sortIfNeeded(eng.activeCamera);
          eng.renderer.render(eng.scene, eng.activeCamera);
          out.push({ name: bm.name, dataUrl: eng.renderer.domElement.toDataURL("image/png") });
        }

        eng.setCameraMode(prevIsOrtho);
        eng.perspCamera.position.copy(prevPos);
        eng.perspCamera.fov = prevFov;
        eng.perspCamera.updateProjectionMatrix();
        eng.orthoCamera.position.copy(prevOrthoPos);
        eng.orthoCamera.zoom = prevOrthoZoom;
        eng.orthoCamera.updateProjectionMatrix();
        eng.orbit.target.copy(prevTarget);
        eng.orbit.update();
        eng.updateCutawayWalls();
        eng.transform.getHelper().visible = prevHelper;
        eng.requestRender();
        return out;
      },
      generateRoomSplat(): GaussianSplatData | null {
        const eng = engineRef.current;
        if (!eng) return null;
        const combined = new THREE.Group();
        combined.add(eng.roomRoot.clone(true));
        combined.add(eng.entitiesRoot.clone(true));
        const data = generateSyntheticRoomSplat(
          combined,
          `${propsRef.current.caseDoc.caseId} Sampled Point Cloud`
        );
        disposeObject3D(combined);
        return data;
      },
      exportGlb(): Promise<Blob> {
        return new Promise((resolve, reject) => {
          const eng = engineRef.current;
          if (!eng) {
            reject(new Error("3D engine not ready."));
            return;
          }
          const exporter = new GLTFExporter();
          const exportGroup = new THREE.Group();
          exportGroup.name = propsRef.current.caseDoc.caseId || "SceneKit3D";

          const cloneClean = (src: THREE.Group) => {
            const c = src.clone(true);
            const toRemove: THREE.Object3D[] = [];
            c.traverse((obj) => {
              if (
                obj.userData?.nonInteractive === true ||
                obj.userData?.excludeFromSplat === true ||
                obj.userData?.isLoadingProxy === true
              ) {
                toRemove.push(obj);
              }
            });
            for (const r of toRemove) {
              r.parent?.remove(r);
            }
            return c;
          };

          exportGroup.add(cloneClean(eng.roomRoot));
          exportGroup.add(cloneClean(eng.entitiesRoot));

          exporter.parse(
            exportGroup,
            (result) => {
              disposeObject3D(exportGroup);
              if (result instanceof ArrayBuffer) {
                resolve(new Blob([result], { type: "model/gltf-binary" }));
              } else {
                resolve(new Blob([JSON.stringify(result)], { type: "application/json" }));
              }
            },
            (err) => {
              disposeObject3D(exportGroup);
              reject(err);
            },
            { binary: true }
          );
        });
      },
    }));

    // 1. Initialize WebGLRenderer & Core Scene ONCE
    useEffect(() => {
      const mount = mountRef.current;
      if (!mount) return;

      const isSoftwareGl = (() => {
        try {
          const probe = document.createElement("canvas").getContext("webgl2");
          if (!probe) return true;
          const ext = probe.getExtension("WEBGL_debug_renderer_info");
          const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
          const gpu = String(probe.getParameter(param) || "");
          probe.getExtension("WEBGL_lose_context")?.loseContext();
          return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
        } catch {
          return true;
        }
      })();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.94;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.setSize(mount.clientWidth || 960, mount.clientHeight || 640);
      renderer.domElement.style.display = "block";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      mount.appendChild(renderer.domElement);

      RectAreaLightUniformsLib.init();

      const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x181a1e);
      scene.fog = new THREE.Fog(0x181a1e, 16, 38);

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      let activeEnvTex: THREE.Texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = activeEnvTex;
      scene.environmentIntensity = 0.56;

      // Asynchronously upgrade to real 1K CC0 photographic interior HDRI using HDRLoader
      let disposed = false;
      const hdrLoader = new HDRLoader();
      hdrLoader.setCrossOrigin("anonymous");
      hdrLoader.load(
        HDRI_STUDIO_URL,
        (hdrTex) => {
          if (disposed) {
            hdrTex.dispose();
            return;
          }
          const envRT = pmrem.fromEquirectangular(hdrTex);
          hdrTex.dispose();
          const prevEnv = activeEnvTex;
          activeEnvTex = envRT.texture;
          scene.environment = activeEnvTex;
          prevEnv.dispose();
          engineRef.current?.requestRender();
        },
        undefined,
        () => {
          // Keep RoomEnvironment fallback silently if offline
        }
      );

      // Subtle architectural studio pedestal plane beneath room
      const studioFloor = new THREE.Mesh(
        new THREE.CircleGeometry(18, 48),
        new THREE.MeshStandardMaterial({
          color: 0x1d2025,
          roughness: 0.94,
          metalness: 0.02,
          envMapIntensity: 0.25,
        })
      );
      studioFloor.rotation.x = -Math.PI / 2;
      studioFloor.position.y = -0.13;
      studioFloor.receiveShadow = true;
      studioFloor.userData.excludeFromSplat = true;
      studioFloor.userData.nonInteractive = true;
      scene.add(studioFloor);

      // Balanced 3-Point Warm/Cool Photographic Interior Lighting Rig
      const hemiLight = new THREE.HemisphereLight(0xdcebff, 0x826d56, 0.62);
      hemiLight.position.set(0, 12, 0);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.55);
      keyLight.position.set(5.5, 7.8, 4.2);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.radius = 3;
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 24;
      keyLight.shadow.camera.left = -7.5;
      keyLight.shadow.camera.right = 7.5;
      keyLight.shadow.camera.top = 7.5;
      keyLight.shadow.camera.bottom = -7.5;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.022;
      scene.add(keyLight);

      const bounceLight = new THREE.PointLight(0xffedd5, 0.42, 11, 2);
      bounceLight.position.set(0, 2.4, 0);
      scene.add(bounceLight);

      const initAspect = (mount.clientWidth || 960) / Math.max(1, mount.clientHeight || 640);
      const perspCamera = new THREE.PerspectiveCamera(45, initAspect, 0.08, 60);
      perspCamera.position.set(4.6, 3.85, 4.9);

      const orthoCamera = new THREE.OrthographicCamera(
        -4 * initAspect,
        4 * initAspect,
        4,
        -4,
        0.1,
        40
      );
      orthoCamera.position.set(0, 12, 0.02);
      orthoCamera.up.set(0, 1, 0);
      orthoCamera.lookAt(0, 0, 0);

      const orbit = new OrbitControls(perspCamera, renderer.domElement);
      orbit.target.set(-0.1, 0.75, 0);
      orbit.enableDamping = !isSoftwareGl;
      orbit.dampingFactor = 0.07;
      orbit.maxPolarAngle = Math.PI * 0.495;
      orbit.minDistance = 0.9;
      orbit.maxDistance = 18;
      orbit.update();

      const transform = new TransformControls(perspCamera, renderer.domElement);
      transform.setSize(0.75);
      const transformHelper = transform.getHelper();
      transformHelper.userData.excludeFromSplat = true;
      transformHelper.userData.nonInteractive = true;
      scene.add(transformHelper);

      const roomRoot = new THREE.Group();
      const cadRoot = new THREE.Group();
      cadRoot.name = "crciCampusRoot";
      const entitiesRoot = new THREE.Group();
      const draftRoot = new THREE.Group();
      const splatRoot = new THREE.Group();
      scene.add(roomRoot, cadRoot, entitiesRoot, draftRoot, splatRoot);

      // Coalesced on-demand renderer with software-GL fence-sync pacing
      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let lastTime = performance.now();

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl || typeof gl.fenceSync !== "function") {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      const fitOrthoToRoom = () => {
        const eng = engineRef.current;
        const w = renderer.domElement.clientWidth || 960;
        const h = renderer.domElement.clientHeight || 640;
        const aspect = w / Math.max(1, h);
        const { room } = propsRef.current.caseDoc;
        // Include wall thickness + generous clearance so the full plan fits cleanly above the bottom dock
        const neededH = room.depth + 2.5;
        const neededW = room.width + 2.2;
        const halfH = Math.max(neededH / 2, neededW / (2 * Math.max(0.5, aspect)));
        const halfW = halfH * aspect;

        orthoCamera.left = -halfW;
        orthoCamera.right = halfW;
        orthoCamera.top = halfH;
        orthoCamera.bottom = -halfH;
        orthoCamera.zoom = 1;
        // Slight +Z shift moves the floor plan slightly upward so south wall clears the bottom dock
        const zShift = halfH * 0.14;
        orthoCamera.up.set(0, 1, 0);
        orthoCamera.position.set(0, 12, zShift + 0.02);
        orthoCamera.lookAt(0, 0, zShift);
        orthoCamera.updateProjectionMatrix();

        if (eng && eng.isOrtho) {
          eng.orbit.target.set(0, 0, zShift);
          eng.orbit.update();
        }
      };

      const setCameraMode = (ortho: boolean) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.isOrtho = ortho;
        eng.activeCamera = ortho ? orthoCamera : perspCamera;
        eng.orbit.object = eng.activeCamera;
        eng.orbit.enableRotate = !ortho;
        eng.orbit.enablePan = true;
        eng.orbit.maxPolarAngle = ortho ? Math.PI : Math.PI * 0.495;
        eng.transform.camera = eng.activeCamera;
      };

      const updateCutawayWalls = () => {
        const eng = engineRef.current;
        if (!eng?.builtRoom) return;
        const { room } = propsRef.current.caseDoc;
        const cutaway = propsRef.current.smartCutaway;
        const halfW = room.width / 2;
        const halfD = room.depth / 2;
        const { wallGroups, ceilingMesh } = eng.builtRoom;

        // Top-Down Plan shows all 4 perimeter walls cleanly without ceiling obstruction
        if (eng.isOrtho) {
          wallGroups.north.visible = true;
          wallGroups.south.visible = true;
          wallGroups.east.visible = true;
          wallGroups.west.visible = true;
          ceilingMesh.visible = false;
          return;
        }

        const cam = perspCamera;
        const camInside =
          Math.abs(cam.position.x) < halfW - 0.1 &&
          Math.abs(cam.position.z) < halfD - 0.1 &&
          cam.position.y < room.height - 0.05;

        if (!cutaway || camInside) {
          wallGroups.north.visible = true;
          wallGroups.south.visible = true;
          wallGroups.east.visible = true;
          wallGroups.west.visible = true;
          ceilingMesh.visible = camInside || !cutaway;
          return;
        }

        ceilingMesh.visible = false;
        wallGroups.south.visible = cam.position.z < halfD + 0.25;
        wallGroups.north.visible = cam.position.z > -halfD - 0.25;
        wallGroups.east.visible = cam.position.x < halfW + 0.25;
        wallGroups.west.visible = cam.position.x > -halfW - 0.25;
      };

      const updateLabels = () => {
        const eng = engineRef.current;
        if (!eng) return;
        const w = renderer.domElement.clientWidth;
        const h = renderer.domElement.clientHeight;
        if (w <= 0 || h <= 0) return;

        const { caseDoc, unitSystem, toolMode } = propsRef.current;
        const cam = eng.activeCamera;
        const next: ProjectedLabel[] = [];

        const project = (pt: [number, number, number]) => {
          _projVec.set(pt[0], pt[1], pt[2]).project(cam);
          if (_projVec.z < -1 || _projVec.z > 1) return null;
          return {
            x: ((_projVec.x + 1) / 2) * w,
            y: ((-_projVec.y + 1) / 2) * h,
          };
        };

        for (const m of caseDoc.measurements) {
          const { numeric, anchor } = computeMeasurementValue(m);
          const sc = project(anchor);
          if (!sc) continue;
          const text =
            m.kind === "angle"
              ? `${numeric.toFixed(1)}°`
              : m.kind === "area"
                ? formatArea(numeric, unitSystem)
                : formatLength(numeric, unitSystem);
          next.push({
            id: m.id,
            x: sc.x,
            y: sc.y,
            text,
            subtext: m.kind === "height" ? "Height" : undefined,
            tone: "measure",
          });
        }

        for (const rod of caseDoc.trajectories) {
          const { length, elevationDeg, azimuthDeg, midpoint } = computeTrajectoryMetrics(rod);
          const sc = project(midpoint);
          if (!sc) continue;
          next.push({
            id: rod.id,
            x: sc.x,
            y: sc.y,
            text: `${formatLength(length, unitSystem)} · Elv ${elevationDeg >= 0 ? "+" : ""}${elevationDeg.toFixed(1)}°`,
            subtext: `Az ${azimuthDeg.toFixed(0)}°`,
            tone: "trajectory",
          });
        }

        for (const pin of caseDoc.pins) {
          const sc = project([pin.position[0], pin.position[1] + 0.36, pin.position[2]]);
          if (!sc) continue;
          next.push({
            id: pin.id,
            x: sc.x,
            y: sc.y,
            text: pin.title,
            tone: "pin",
          });
        }

        const draft = draftRef.current;
        if (draft.length > 0) {
          const last = draft[draft.length - 1];
          const sc = project([last[0], last[1] + 0.2, last[2]]);
          if (sc) {
            next.push({
              id: "draft-active",
              x: sc.x,
              y: sc.y,
              text:
                toolMode === "calibrate-scale"
                  ? "Calibration point 1 set — click second endpoint"
                  : `Point ${draft.length} set — click next point`,
              tone: "draft",
            });
          }
        }

        setLabels(next);
      };

      const requestRender = () => {
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min(0.05, (now - lastTime) / 1000);
          lastTime = now;

          let needsMore = false;
          const eng = engineRef.current;
          if (eng?.camGoal && !eng.isOrtho) {
            if (isSoftwareGl) {
              perspCamera.position.copy(eng.camGoal.pos);
              orbit.target.copy(eng.camGoal.target);
              perspCamera.fov = eng.camGoal.fov;
              perspCamera.updateProjectionMatrix();
              eng.camGoal = null;
            } else {
              const lambda = 7.5;
              perspCamera.position.x = THREE.MathUtils.damp(
                perspCamera.position.x,
                eng.camGoal.pos.x,
                lambda,
                dt
              );
              perspCamera.position.y = THREE.MathUtils.damp(
                perspCamera.position.y,
                eng.camGoal.pos.y,
                lambda,
                dt
              );
              perspCamera.position.z = THREE.MathUtils.damp(
                perspCamera.position.z,
                eng.camGoal.pos.z,
                lambda,
                dt
              );
              orbit.target.x = THREE.MathUtils.damp(orbit.target.x, eng.camGoal.target.x, lambda, dt);
              orbit.target.y = THREE.MathUtils.damp(orbit.target.y, eng.camGoal.target.y, lambda, dt);
              orbit.target.z = THREE.MathUtils.damp(orbit.target.z, eng.camGoal.target.z, lambda, dt);
              perspCamera.fov = THREE.MathUtils.damp(perspCamera.fov, eng.camGoal.fov, lambda, dt);
              perspCamera.updateProjectionMatrix();

              if (
                perspCamera.position.distanceTo(eng.camGoal.pos) < 0.02 &&
                orbit.target.distanceTo(eng.camGoal.target) < 0.02
              ) {
                perspCamera.position.copy(eng.camGoal.pos);
                orbit.target.copy(eng.camGoal.target);
                eng.camGoal = null;
              } else {
                needsMore = true;
              }
            }
          }

          const orbitChanged = orbit.update();
          if (orbitChanged && !isSoftwareGl) needsMore = true;

          updateCutawayWalls();
          const activeCam = eng?.activeCamera ?? perspCamera;
          eng?.splatObj?.sortIfNeeded(activeCam);
          renderer.render(scene, activeCam);
          updateLabels();

          const done = () => {
            renderBusy = false;
            if (renderDirty || needsMore) requestRender();
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      };

      orbit.addEventListener("start", () => {
        if (engineRef.current) engineRef.current.camGoal = null;
      });
      orbit.addEventListener("change", () => requestRender());

      // Track gizmo drags reliably so releasing a gizmo handle never fires a stray select click or orbit drag
      let justFinishedGizmoDrag = false;
      let downPos: { x: number; y: number } | null = null;

      transform.addEventListener("dragging-changed", (event) => {
        const dragging = Boolean(event.value);
        orbit.enabled = !dragging;
        if (dragging) {
          downPos = null;
          justFinishedGizmoDrag = true;
        } else {
          if (transform.object) {
            const obj = transform.object;
            const kind = obj.userData.entityKind;
            const id = obj.userData.entityId;
            const snap = propsRef.current.snapEnabled;
            const px = Number(snapCoord(obj.position.x, snap, 0.05).toFixed(3));
            const rawPy = Math.max(0, snapCoord(obj.position.y, snap, 0.05));
            // Keep floor contact clean when dragged near floor, while preserving deliberate Y elevation
            const py = rawPy < 0.03 ? 0 : Number(rawPy.toFixed(3));
            const pz = Number(snapCoord(obj.position.z, snap, 0.05).toFixed(3));
            const ry = snap
              ? Math.round(obj.rotation.y / (Math.PI / 12)) * (Math.PI / 12)
              : obj.rotation.y;

            if (kind === "asset") {
              propsRef.current.onUpdateAssetTransform(
                id,
                [px, py, pz],
                ry,
                [
                  Math.max(0.25, Math.min(3.0, Number(obj.scale.x.toFixed(2)))),
                  Math.max(0.25, Math.min(3.0, Number(obj.scale.y.toFixed(2)))),
                  Math.max(0.25, Math.min(3.0, Number(obj.scale.z.toFixed(2)))),
                ]
              );
            } else if (kind === "marker") {
              propsRef.current.onUpdateMarkerPosition(id, [px, py, pz], ry);
            } else if (kind === "chalk") {
              propsRef.current.onUpdateChalkTransform(
                id,
                [px, 0, pz],
                ry,
                Math.max(0.5, Math.min(1.8, Number(obj.scale.x.toFixed(2))))
              );
            } else if (kind === "pin") {
              propsRef.current.onUpdatePinPosition(id, [px, py, pz]);
            }
          }
          window.setTimeout(() => {
            justFinishedGizmoDrag = false;
          }, 80);
        }
        requestRender();
      });

      transform.addEventListener("change", () => requestRender());

      // Pointer raycasting for selection, placement, measurements, calibration, and trajectory plotting
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();

      const getSurfaceHit = (clientX: number, clientY: number, includeAssets: boolean) => {
        const eng = engineRef.current;
        if (!eng) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, eng.activeCamera);

        const targets: THREE.Object3D[] = [];
        if (includeAssets) targets.push(eng.entitiesRoot);
        if (eng.builtRoom) targets.push(...eng.builtRoom.raycastSurfaces);

        const hits = raycaster.intersectObjects(targets, true);
        for (const h of hits) {
          if (isNonInteractive(h.object)) continue;
          const meta = getEntityMeta(h.object);
          if (meta && (meta.kind === "measurement" || meta.kind === "trajectory")) continue;
          return h;
        }

        // Fallback floor plane intersection (essential in splat-only mode)
        const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        const pt = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(floorPlane, pt)) {
          return { point: pt, object: studioFloor };
        }
        return null;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        // Lock OrbitControls immediately if pointer lands on an active TransformControls gizmo axis
        if (transform.axis !== null || transform.dragging) {
          orbit.enabled = false;
          downPos = null;
          return;
        }
        downPos = { x: e.clientX, y: e.clientY };
      };

      const onPointerUp = (e: PointerEvent) => {
        if (!transform.dragging) {
          orbit.enabled = true;
        }
        if (!downPos || e.button !== 0) return;
        const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        downPos = null;
        if (moved > 6) return; // Ignore orbit drags
        if (transform.dragging || justFinishedGizmoDrag) return;

        const eng = engineRef.current;
        if (!eng) return;
        const p = propsRef.current;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, eng.activeCamera);

        if (p.toolMode === "select") {
          const hits = raycaster.intersectObjects([entitiesRoot], true);
          for (const hit of hits) {
            if (isNonInteractive(hit.object)) continue;
            const meta = getEntityMeta(hit.object);
            if (meta && meta.kind !== "measurement") {
              p.onSelect(meta);
              return;
            }
          }
          p.onSelect(null);
          return;
        }

        const allowFurniture =
          p.toolMode === "place-marker" ||
          p.toolMode === "place-trajectory" ||
          p.toolMode === "place-pin" ||
          p.toolMode === "measure-distance" ||
          p.toolMode === "measure-height" ||
          p.toolMode === "measure-angle" ||
          p.toolMode === "calibrate-scale";

        const hit = getSurfaceHit(e.clientX, e.clientY, allowFurniture);
        if (!hit) return;

        const snap = p.snapEnabled;
        const rawPt: [number, number, number] = [
          Number(snapCoord(hit.point.x, snap, 0.05).toFixed(3)),
          Math.max(0, Number(hit.point.y.toFixed(3))),
          Number(snapCoord(hit.point.z, snap, 0.05).toFixed(3)),
        ];
        const floorPt: [number, number, number] = [rawPt[0], 0, rawPt[2]];

        if (p.toolMode === "place-asset") {
          p.onPlaceAsset(floorPt);
        } else if (p.toolMode === "place-marker") {
          p.onPlaceMarker(rawPt);
        } else if (p.toolMode === "place-chalk") {
          p.onPlaceChalk(floorPt);
        } else if (p.toolMode === "place-pin") {
          p.onPlacePin(rawPt);
        } else if (p.toolMode === "place-tape") {
          const cur = draftRef.current;
          if (cur.length === 0) {
            setDraftPoints([floorPt]);
          } else {
            p.onPlaceTape(cur[0], floorPt);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "place-trajectory") {
          const cur = draftRef.current;
          const lifted: [number, number, number] = [
            rawPt[0],
            rawPt[1] < 0.06 ? 1.25 : rawPt[1],
            rawPt[2],
          ];
          if (cur.length === 0) {
            setDraftPoints([lifted]);
          } else {
            p.onPlaceTrajectory(cur[0], lifted);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "measure-distance") {
          const cur = draftRef.current;
          const pt: [number, number, number] = [rawPt[0], Math.max(0.02, rawPt[1]), rawPt[2]];
          if (cur.length === 0) setDraftPoints([pt]);
          else {
            p.onAddMeasurement("distance", [cur[0], pt]);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "calibrate-scale") {
          const cur = draftRef.current;
          const pt: [number, number, number] = [rawPt[0], Math.max(0.02, rawPt[1]), rawPt[2]];
          if (cur.length === 0) setDraftPoints([pt]);
          else {
            p.onCalibrationPointsPicked?.(cur[0], pt);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "measure-height") {
          const cur = draftRef.current;
          if (cur.length === 0) {
            setDraftPoints([rawPt]);
          } else {
            const p0 = cur[0];
            const verticalTop: [number, number, number] = [p0[0], rawPt[1], p0[2]];
            p.onAddMeasurement("height", [p0, verticalTop]);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "measure-angle") {
          const cur = draftRef.current;
          const pt: [number, number, number] = [rawPt[0], Math.max(0.02, rawPt[1]), rawPt[2]];
          if (cur.length < 2) setDraftPoints([...cur, pt]);
          else {
            p.onAddMeasurement("angle", [cur[0], cur[1], pt]);
            setDraftPoints([]);
          }
        } else if (p.toolMode === "measure-area") {
          const cur = draftRef.current;
          const pt: [number, number, number] = [floorPt[0], 0.03, floorPt[2]];
          if (cur.length >= 3) {
            const first = cur[0];
            const distToFirst = Math.hypot(pt[0] - first[0], pt[2] - first[2]);
            if (distToFirst < 0.35) {
              p.onAddMeasurement("area", cur);
              setDraftPoints([]);
              return;
            }
          }
          setDraftPoints([...cur, pt]);
        }
      };

      renderer.domElement.addEventListener("pointerdown", onPointerDown, true);
      renderer.domElement.addEventListener("pointerup", onPointerUp);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const onContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener("webglcontextlost", onContextLost);
      renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

      const resizeObserver = new ResizeObserver(() => {
        const w = mount.clientWidth;
        const h = mount.clientHeight;
        if (w <= 0 || h <= 0) return;
        perspCamera.aspect = w / h;
        perspCamera.updateProjectionMatrix();
        if (engineRef.current?.isOrtho) {
          fitOrthoToRoom();
        }
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(mount);

      engineRef.current = {
        renderer,
        scene,
        perspCamera,
        orthoCamera,
        activeCamera: perspCamera,
        isOrtho: false,
        orbit,
        transform,
        isSoftwareGl,
        maxAniso,
        roomRoot,
        cadRoot,
        entitiesRoot,
        draftRoot,
        splatRoot,
        studioFloor,
        builtRoom: null,
        splatObj: null,
        keyLight,
        hemiLight,
        bounceLight,
        entityMap: new Map(),
        camGoal: null,
        fitOrthoToRoom,
        setCameraMode,
        updateCutawayWalls,
        requestRender,
        updateLabels,
      };

      requestRender();
      setEngineReady((n) => n + 1);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener("pointerdown", onPointerDown, true);
        renderer.domElement.removeEventListener("pointerup", onPointerUp);
        renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
        renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
        transform.detach();
        transform.dispose();
        orbit.dispose();
        disposeObject3D(scene);
        activeEnvTex.dispose();
        pmrem.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === mount) {
          mount.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
    }, []);

    // 2. Sync Room Architecture & Balanced Lighting
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      while (eng.roomRoot.children.length > 0) {
        const child = eng.roomRoot.children[0];
        eng.roomRoot.remove(child);
        disposeObject3D(child);
      }

      const built = buildRoomArchitecture(props.caseDoc.room, eng.maxAniso, eng.isSoftwareGl);
      built.cadOverlayGroup.visible = props.cadOverlay;
      eng.roomRoot.add(built.group);
      eng.builtRoom = built;

      if (eng.isOrtho) {
        eng.fitOrthoToRoom();
      }

      // Apply calibrated photographic lighting mood & sun angle
      const rad = THREE.MathUtils.degToRad(props.caseDoc.room.sunAngle);
      eng.keyLight.position.set(Math.cos(rad) * 7.5, 7.6, Math.sin(rad) * 7.5);
      eng.bounceLight.position.set(0, Math.max(1.8, props.caseDoc.room.height - 0.35), 0);

      switch (props.caseDoc.room.lightingMood) {
        case "daylight":
          eng.scene.environmentIntensity = 0.56;
          eng.keyLight.color.setHex(0xfff2df);
          eng.keyLight.intensity = 1.55;
          eng.hemiLight.color.setHex(0xdbeafe);
          eng.hemiLight.groundColor.setHex(0x826f5a);
          eng.hemiLight.intensity = 0.62;
          eng.bounceLight.color.setHex(0xffedd5);
          eng.bounceLight.intensity = 0.42;
          break;
        case "overcast":
          eng.scene.environmentIntensity = 0.62;
          eng.keyLight.color.setHex(0xeef4fa);
          eng.keyLight.intensity = 1.05;
          eng.hemiLight.color.setHex(0xe2e8f0);
          eng.hemiLight.groundColor.setHex(0x78716c);
          eng.hemiLight.intensity = 0.8;
          eng.bounceLight.color.setHex(0xf1f5f9);
          eng.bounceLight.intensity = 0.34;
          break;
        case "evening":
          eng.scene.environmentIntensity = 0.34;
          eng.keyLight.color.setHex(0xffb570);
          eng.keyLight.intensity = 0.85;
          eng.hemiLight.color.setHex(0x475569);
          eng.hemiLight.groundColor.setHex(0x3f2e21);
          eng.hemiLight.intensity = 0.42;
          eng.bounceLight.color.setHex(0xffd29d);
          eng.bounceLight.intensity = 1.15;
          break;
        case "forensic":
          eng.scene.environmentIntensity = 0.68;
          eng.keyLight.color.setHex(0xffffff);
          eng.keyLight.intensity = 1.65;
          eng.hemiLight.color.setHex(0xf8fafc);
          eng.hemiLight.groundColor.setHex(0x94a3b8);
          eng.hemiLight.intensity = 0.78;
          eng.bounceLight.color.setHex(0xf8fafc);
          eng.bounceLight.intensity = 0.55;
          break;
      }

      if (cadGlbPlans.length > 0) {
        eng.hemiLight.intensity = 1.15;
        eng.keyLight.intensity = 2.1;
        eng.keyLight.position.set(28, 42, 22);
      }

      eng.requestRender();
    }, [props.caseDoc.room, props.cadOverlay, pbrRevision, cadGlbPlans]);

    // 2b. Mount CRCI CAD dorms from resolved fetch URLs
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      let cancelled = false;

      while (eng.cadRoot.children.length > 0) {
        const child = eng.cadRoot.children[0];
        eng.cadRoot.remove(child);
        disposeObject3D(child);
      }

      const plans = cadGlbPlans;
      const campus = plans.length > 0;
      eng.roomRoot.visible = !campus && props.renderMode !== "splat-only";
      eng.entitiesRoot.visible = !campus;
      eng.splatRoot.visible = !campus;
      eng.studioFloor.scale.setScalar(campus ? 4.2 : 1);
      const floorMat = eng.studioFloor.material;
      if (floorMat instanceof THREE.MeshStandardMaterial) {
        floorMat.color.setHex(campus ? 0x3a414c : 0x1d2025);
      }
      if (campus) {
        eng.hemiLight.intensity = 1.15;
        eng.keyLight.intensity = 2.1;
        eng.keyLight.position.set(28, 42, 22);
      }
      eng.perspCamera.far = campus ? 400 : 60;
      eng.perspCamera.updateProjectionMatrix();
      eng.orbit.maxDistance = campus ? 180 : 18;
      if (eng.scene.fog instanceof THREE.Fog) {
        eng.scene.fog.near = campus ? 90 : 16;
        eng.scene.fog.far = campus ? 240 : 38;
      }
      eng.keyLight.shadow.camera.far = campus ? 220 : 24;
      eng.keyLight.shadow.camera.left = campus ? -50 : -7.5;
      eng.keyLight.shadow.camera.right = campus ? 50 : 7.5;
      eng.keyLight.shadow.camera.top = campus ? 50 : 7.5;
      eng.keyLight.shadow.camera.bottom = campus ? -50 : -7.5;
      eng.keyLight.shadow.camera.updateProjectionMatrix();

      if (!campus) {
        eng.perspCamera.position.set(4.6, 3.85, 4.9);
        eng.orbit.target.set(-0.1, 0.75, 0);
        eng.orbit.update();
        eng.requestRender();
        return;
      }

      const fetchUrl = resolveCadGlbFetchUrl(plans[0].glbUri);
      const loader = new GLTFLoader();
      loader.load(
        fetchUrl,
        (gltf) => {
          if (cancelled) return;
          applyLegacyMmScaleOnce(gltf.scene);
          markSharedCadBuffers(gltf.scene);
          for (const plan of plans) {
            const clone = cloneSharedCadAsset(gltf.scene, plan.zoneId);
            clone.position.set(plan.positionM[0], plan.positionM[1], plan.positionM[2]);
            clone.rotation.y = plan.rotationYRad;
            eng.cadRoot.add(clone);
          }
          eng.perspCamera.position.set(42, 32, 46);
          eng.orbit.target.set(4.8, 4, 0);
          eng.orbit.update();
          eng.requestRender();
          let frames = 0;
          const pump = () => {
            if (cancelled || frames >= 24) return;
            frames += 1;
            eng.requestRender();
            requestAnimationFrame(pump);
          };
          requestAnimationFrame(pump);
        },
        undefined,
        () => {
          if (!cancelled) eng.requestRender();
        }
      );

      return () => {
        cancelled = true;
      };
    }, [cadGlbPlans, props.renderMode, engineReady]);

    // 3. Sync Render Mode (Photoreal / Hybrid / Splat-Only) & Cutaway
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const campus = cadGlbPlans.length > 0;
      const showRoom = !campus && props.renderMode !== "splat-only";
      eng.roomRoot.visible = showRoom;
      eng.entitiesRoot.visible = !campus;
      eng.requestRender();
    }, [props.renderMode, props.smartCutaway, cadGlbPlans]);

    // 4. Sync Modular Assets, Forensic Entities & Measurements
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.transform.detach();
      eng.entityMap.clear();
      while (eng.entitiesRoot.children.length > 0) {
        const child = eng.entitiesRoot.children[0];
        eng.entitiesRoot.remove(child);
        disposeObject3D(child);
      }

      const { caseDoc } = props;
      const showFurniture = props.renderMode !== "splat-only";

      if (showFurniture) {
        for (const asset of caseDoc.assets) {
          const grp = buildModularAssetGroup(asset, eng.maxAniso);
          eng.entitiesRoot.add(grp);
          eng.entityMap.set(`asset:${asset.id}`, grp);
        }
      }

      for (const marker of caseDoc.markers) {
        const grp = buildEvidenceMarker3D(marker);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`marker:${marker.id}`, grp);
      }

      for (const span of caseDoc.tapes) {
        const grp = buildPoliceTapeSpan3D(span);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`tape:${span.id}`, grp);
      }

      for (const chalk of caseDoc.chalks) {
        const grp = buildChalkOutline3D(chalk);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`chalk:${chalk.id}`, grp);
      }

      for (const rod of caseDoc.trajectories) {
        const grp = buildTrajectoryRod3D(rod);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`trajectory:${rod.id}`, grp);
      }

      for (const pin of caseDoc.pins) {
        const grp = buildSpatialPin3D(pin);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`pin:${pin.id}`, grp);
      }

      for (const meas of caseDoc.measurements) {
        const grp = buildMeasurement3D(meas);
        eng.entitiesRoot.add(grp);
        eng.entityMap.set(`measurement:${meas.id}`, grp);
      }

      // Re-attach TransformControls if selected entity is transformable
      if (props.selected && props.toolMode === "select") {
        const obj = eng.entityMap.get(`${props.selected.kind}:${props.selected.id}`);
        if (
          obj &&
          (props.selected.kind === "asset" ||
            props.selected.kind === "marker" ||
            props.selected.kind === "chalk" ||
            props.selected.kind === "pin")
        ) {
          eng.transform.setMode(props.transformMode);
          eng.transform.attach(obj);
        }
      }

      eng.requestRender();
    }, [
      props.caseDoc.assets,
      props.caseDoc.markers,
      props.caseDoc.tapes,
      props.caseDoc.chalks,
      props.caseDoc.trajectories,
      props.caseDoc.pins,
      props.caseDoc.measurements,
      props.renderMode,
      props.unitSystem,
      pbrRevision,
      modelRevision,
    ]);

    // 5. Sync Selection & Transform Mode without rebuilding scene
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.transform.detach();
      if (props.selected && props.toolMode === "select") {
        const obj = eng.entityMap.get(`${props.selected.kind}:${props.selected.id}`);
        if (
          obj &&
          (props.selected.kind === "asset" ||
            props.selected.kind === "marker" ||
            props.selected.kind === "chalk" ||
            props.selected.kind === "pin")
        ) {
          eng.transform.setMode(props.transformMode);
          eng.transform.attach(obj);
        }
      }
      eng.requestRender();
    }, [props.selected, props.transformMode, props.toolMode]);

    // 6. Sync Draft Multi-Click Points
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      while (eng.draftRoot.children.length > 0) {
        const c = eng.draftRoot.children[0];
        eng.draftRoot.remove(c);
        disposeObject3D(c);
      }

      if (draftPoints.length > 0) {
        const pts = draftPoints.map((p) => new THREE.Vector3(...p));
        const mat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
        for (const pt of pts) {
          const s = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), mat);
          s.position.copy(pt);
          s.userData.nonInteractive = true;
          eng.draftRoot.add(s);
        }
        if (pts.length >= 2) {
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0xfacc15 })
          );
          line.userData.nonInteractive = true;
          eng.draftRoot.add(line);
        }
      }
      eng.requestRender();
    }, [draftPoints]);

    // 7. Sync Gaussian Splat Data & Parameters
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      if (eng.splatObj) {
        eng.splatRoot.remove(eng.splatObj.mesh);
        eng.splatObj.dispose();
        eng.splatObj = null;
      }

      if (props.splatData && props.splatData.count > 0) {
        const splatObj = new GaussianSplatObject(props.splatData);
        splatObj.setParams(
          props.splatConfig.opacity,
          props.splatConfig.splatScale,
          props.splatConfig.offsetY,
          props.splatConfig.rotationY
        );
        splatObj.mesh.visible = props.splatConfig.enabled && props.renderMode !== "photoreal";
        eng.splatRoot.add(splatObj.mesh);
        eng.splatObj = splatObj;
      }
      eng.requestRender();
    }, [props.splatData]);

    useEffect(() => {
      const eng = engineRef.current;
      if (!eng?.splatObj) return;
      eng.splatObj.setParams(
        props.splatConfig.opacity,
        props.splatConfig.splatScale,
        props.splatConfig.offsetY,
        props.splatConfig.rotationY
      );
      eng.splatObj.mesh.visible = props.splatConfig.enabled && props.renderMode !== "photoreal";
      eng.requestRender();
    }, [props.splatConfig, props.renderMode]);

    const loadingModels = modelStatuses.filter((m) => m.state === "loading");
    const failedModels = modelStatuses.filter((m) => m.state === "error");

    const cursorClass =
      props.toolMode === "select" ? "cursor-default" : "cursor-crosshair";

    return (
      <div className={`relative w-full h-full overflow-hidden bg-[#1B1D21] ${cursorClass}`}>
        <div ref={mountRef} className="w-full h-full" />

        {props.cadGlbPlans === undefined && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-xl bg-[#14161A]/84 border border-white/10 px-3 py-1.5 text-[11px] text-white/85 shadow-md">
            <span>{campusView ? CRCI_QUAD_SITE_V2.name : "synthetic test data"}</span>
            <button
              type="button"
              className="rounded-md border border-white/15 px-1.5 py-0.5 uppercase tracking-wide hover:bg-white/10"
              onClick={() => setCampusView((v) => !v)}
            >
              {campusView ? "Room" : "Campus"}
            </button>
          </div>
        )}

        {/* Projected 3D Measurements, Trajectory & Pin Labels */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {(cadGlbPlans.length === 0 ? labels : []).map((lbl) => (
            <div
              key={lbl.id}
              style={{
                transform: `translate(${Math.round(lbl.x)}px, ${Math.round(lbl.y)}px) translate(-50%, -100%)`,
              }}
              className={`absolute left-0 top-0 px-2 py-1 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shadow-sm border ${
                lbl.tone === "trajectory"
                  ? "bg-[#14161A]/92 text-red-200 border-red-500/55"
                  : lbl.tone === "pin"
                    ? "bg-[#14161A]/92 text-sky-100 border-sky-400/50 font-sans font-medium"
                    : lbl.tone === "draft"
                      ? "bg-amber-400 text-[#14161A] border-amber-500 font-sans font-semibold"
                      : "bg-[#14161A]/92 text-amber-200 border-amber-400/50"
              }`}
            >
              <span>{lbl.text}</span>
              {lbl.subtext && (
                <span className="ml-1.5 text-white/65">{lbl.subtext}</span>
              )}
            </div>
          ))}
        </div>

        {/* Visible Bundled 3D Model Loading / Failure Indicator */}
        {loadingModels.length > 0 && (
          <div
            role="status"
            className="absolute top-16 left-4 z-20 flex items-center gap-2 rounded-lg bg-[#15171B]/92 border border-white/15 px-3 py-1.5 text-[11px] text-white/85 shadow-lg"
          >
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            Loading 3D asset{loadingModels.length > 1 ? "s" : ""}:{" "}
            {loadingModels.map((m) => m.name).join(", ")}
          </div>
        )}

        {failedModels.length > 0 && (
          <div
            role="alert"
            className="absolute top-16 left-4 z-20 flex items-center gap-2.5 rounded-lg bg-red-950/92 border border-red-500/45 px-3 py-2 text-[11px] text-red-100 shadow-lg max-w-md"
          >
            <span>
              3D model fallback active ({failedModels.map((m) => m.name).join(", ")} failed to load).
            </span>
            <button
              type="button"
              onClick={() => retryFailedModels(engineRef.current?.maxAniso ?? 8)}
              className="px-2 py-0.5 rounded bg-red-400/25 hover:bg-red-400/40 text-white font-medium shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Active multi-point area finish helper */}
        {props.toolMode === "measure-area" && draftPoints.length >= 3 && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-[#18181B]/92 border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white shadow-lg">
            <span className="font-mono tabular-nums">{draftPoints.length} vertices</span>
            <button
              type="button"
              onClick={() => {
                props.onAddMeasurement("area", draftPoints);
                setDraftPoints([]);
              }}
              className="px-3 py-1 rounded-lg bg-emerald-500 text-[#18181B] font-semibold hover:bg-emerald-400 transition-colors cursor-pointer"
            >
              Complete Area
            </button>
            <button
              type="button"
              onClick={() => setDraftPoints([])}
              className="px-2 py-1 text-white/65 hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {/* WebGL Context Loss Fallback */}
        {contextLost && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#18181B]/95 text-white p-6 text-center">
            <div className="max-w-sm">
              <p className="text-base font-semibold mb-2">3D Viewport Context Interrupted</p>
              <p className="text-sm text-white/65">
                Restoring WebGL rendering context automatically. Your case layout is preserved.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }
);
