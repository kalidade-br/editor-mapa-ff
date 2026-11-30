import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  BERMUDA_GLB_WATER_Y,
  smoothTerrainMeshVertices,
} from './externalAssets';
import type { GlooVariantAssets } from './glooBuilder';
import {
  AssetThumbnailRenderer,
  base64ToArrayBuffer,
  buildMapEditorCatalog,
  createCustomGlbAssetFromBuffer,
  createCustomImageAssetFromDataUrl,
  CustomImageShape,
  EditorAssetDef,
  EditorSceneNodeSummary,
  EditorSelectedInfo,
  formatCleanAssetLabel,
  GizmoMode,
  GizmoSpace,
  importCustomGlbFile,
  importCustomImageFile,
  TerrainBrushMode,
} from './mapEditorAssets';
import type { WorldHandle } from './worldBuilder';
import {
  clearAllEditorStorage,
  loadCustomAssetsFromStorage,
  loadProjectFromLocalStorage,
  MapEditorProjectData,
  saveCustomAssetsToStorage,
  SavedBuiltinMod,
  SavedCustomAssetRecord,
  SavedPlacedRecord,
  SavedPromotedInstancedRecord,
  SavedTerrainMeshDelta,
  saveProjectToLocalStorage,
} from './mapEditorStorage';

export type { MapEditorProjectData };

export interface EditorUiSnapshot {
  enabled: boolean;
  gizmoMode: GizmoMode;
  gizmoSpace: GizmoSpace;
  snapEnabled: boolean;
  snapStep: number;
  snapAngleDeg: number;
  brushMode: TerrainBrushMode;
  brushRadius: number;
  brushStrength: number;
  placingAssetId: string | null;
  placingYawDeg: number;
  selected: EditorSelectedInfo | null;
  canUndo: boolean;
  canRedo: boolean;
  placedCount: number;
  hollowShellCount: number;
  catalogCount: number;
  customAssetCount: number;
  cameraTarget: { x: number; z: number };
  lastSavedAt: string | null;
  statusMessage: string | null;
  isExporting: boolean;
}

interface TransformSnapshot {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
}

interface TerrainVertexPatch {
  mesh: THREE.Mesh;
  indices: number[];
  beforeY: number[];
  afterY: number[];
}

type UndoAction =
  | {
      type: 'transform';
      target: THREE.Object3D;
      before: TransformSnapshot;
      after: TransformSnapshot;
    }
  | {
      type: 'add';
      object: THREE.Object3D;
      parent: THREE.Object3D;
    }
  | {
      type: 'delete';
      object: THREE.Object3D;
      prevVisible: boolean;
    }
  | {
      type: 'replace';
      oldObj: THREE.Object3D;
      newObj: THREE.Object3D;
      parent: THREE.Object3D;
    }
  | {
      type: 'terrain';
      patches: TerrainVertexPatch[];
    };

interface TerrainSpatialVertexGroup {
  indices: number[];
  wx: number;
  wz: number;
}

interface TerrainEditableEntry {
  mesh: THREE.Mesh;
  groups: TerrainSpatialVertexGroup[];
  invMat: THREE.Matrix4;
  worldMat: THREE.Matrix4;
}

const NON_SELECTABLE_RE =
  /main_large_terrain|b2_neoparadise_terrain|b2_neoparadise_water|b2_neoparadise_road|mainhighway|airport_road|p_road|unsurfacedroad|runway|ocean|sky|cloud|text_material/i;
const TERRAIN_EDIT_RE = /main_large_terrain|b2_neoparadise_terrain|terrain/i;

function isEffectivelyVisible(obj: THREE.Object3D | null): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    if (
      cur.userData?.editorDeleted ||
      cur.userData?.editorHelper ||
      cur.userData?.editorGhost ||
      cur.userData?.isOceanSkirt
    ) {
      return false;
    }
    cur = cur.parent;
  }
  return true;
}

/**
 * Baked GLB meshes (e.g. from bermuda.glb / hangar.glb) store vertices at island world coords
 * with object.position = (0,0,0), causing TransformControls gizmos to spawn at (0,0,0).
 * Re-pivoting geometry to local bottom-center preserves exact world appearance while moving
 * the gizmo and rotation/scale pivot directly onto the selected structure.
 */
function ensureLocalBottomCenterPivot(obj: THREE.Object3D): void {
  if (!(obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) return;
  const mesh = obj as THREE.Mesh;
  if (mesh.userData?.editorRepivoted || mesh.userData?.editorPlaced || mesh.userData?.editorPromoted) {
    return;
  }
  if (TERRAIN_EDIT_RE.test(mesh.name)) return;
  if (!mesh.geometry?.attributes?.position) return;

  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const bb = mesh.geometry.boundingBox;
  if (!bb || bb.isEmpty()) return;

  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cy = bb.min.y;
  const cz = (bb.min.z + bb.max.z) * 0.5;

  // Only re-pivot if geometry center is significantly offset from local origin
  if (mesh.position.lengthSq() < 0.01 && cx * cx + cy * cy + cz * cz > 1.5) {
    mesh.geometry = mesh.geometry.clone();
    mesh.geometry.translate(-cx, -cy, -cz);
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();

    const offset = new THREE.Vector3(cx, cy, cz);
    offset.multiply(mesh.scale).applyQuaternion(mesh.quaternion);
    mesh.position.add(offset);
    mesh.updateMatrixWorld(true);
    mesh.userData.editorRepivoted = true;
  }
}

function captureTransform(obj: THREE.Object3D): TransformSnapshot {
  return {
    pos: [obj.position.x, obj.position.y, obj.position.z],
    rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z],
    scale: [obj.scale.x, obj.scale.y, obj.scale.z],
  };
}

function applyTransform(obj: THREE.Object3D, snap: TransformSnapshot): void {
  obj.position.set(snap.pos[0], snap.pos[1], snap.pos[2]);
  obj.rotation.set(snap.rot[0], snap.rot[1], snap.rot[2]);
  obj.scale.set(snap.scale[0], snap.scale[1], snap.scale[2]);
  obj.updateMatrixWorld(true);
}

function transformsEqual(a: TransformSnapshot, b: TransformSnapshot): boolean {
  const eps = 1e-4;
  return (
    Math.abs(a.pos[0] - b.pos[0]) < eps &&
    Math.abs(a.pos[1] - b.pos[1]) < eps &&
    Math.abs(a.pos[2] - b.pos[2]) < eps &&
    Math.abs(a.rot[0] - b.rot[0]) < eps &&
    Math.abs(a.rot[1] - b.rot[1]) < eps &&
    Math.abs(a.rot[2] - b.rot[2]) < eps &&
    Math.abs(a.scale[0] - b.scale[0]) < eps &&
    Math.abs(a.scale[1] - b.scale[1]) < eps &&
    Math.abs(a.scale[2] - b.scale[2]) < eps
  );
}

export class MapEditorController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world: WorldHandle;
  private readonly glooAssets: GlooVariantAssets | null;
  private readonly onUpdate: () => void;

  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly gizmoHelper: THREE.Object3D;
  private readonly selectionBoxHelper: THREE.Box3Helper;
  private readonly brushRing: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly thumbRenderer = new AssetThumbnailRenderer();

  private catalog: EditorAssetDef[] = [];
  private catalogById = new Map<string, EditorAssetDef>();
  private catalogBuilt = false;
  private thumbQueue: EditorAssetDef[] = [];

  private enabled = false;
  private gizmoMode: GizmoMode = 'translate';
  private gizmoSpace: GizmoSpace = 'world';
  private snapEnabled = false;
  private snapStep = 0.5;
  private snapAngleDeg = 15;

  private brushMode: TerrainBrushMode = 'none';
  private brushRadius = 14;
  private brushStrength = 0.55;
  private isSculpting = false;
  private activeStrokePatchMap = new Map<THREE.Mesh, Map<number, { beforeY: number; afterY: number }>>();
  private terrainCache: TerrainEditableEntry[] | null = null;
  private modifiedBuiltinSet = new Set<THREE.Object3D>();
  private modifiedTerrainMeshes = new Set<THREE.Mesh>();
  private originalTerrainY = new WeakMap<THREE.Mesh, Float32Array>();
  private terrainAutoFixed = false;
  private promotedRecords: Array<{
    instName: string;
    instanceId: number;
    mesh: THREE.Mesh;
  }> = [];

  private selectedObj: THREE.Object3D | null = null;
  private dragStartTransform: TransformSnapshot | null = null;

  private placingAssetId: string | null = null;
  private placingYawDeg = 0;
  private ghostRoot: THREE.Group | null = null;

  private undoStack: UndoAction[] = [];
  private redoStack: UndoAction[] = [];

  private statusMessage: string | null = null;
  private statusTimeout: number | null = null;
  private isExporting = false;
  private lastSavedAt: string | null = null;
  private autosaveDebounceTimer: number | null = null;
  private storageRestoreStarted = false;
  private storageRestorePromise: Promise<void> | null = null;
  private persistentKeyAssigned = false;

  // Camera WASD / QE fly keys
  private readonly heldKeys = new Set<string>();
  private downPos = { x: 0, y: 0, button: -1 };
  private isGizmoDragging = false;
  private lastBrushHit: THREE.Vector3 | null = null;
  private autosaveTimer = 0;
  private placedUidSeq = 1;
  private promotedUidSeq = 1;
  private collisionDirty = false;
  private collisionRebuildTimer: number | null = null;

  constructor(
    renderer: THREE.WebGLRenderer,
    world: WorldHandle,
    glooAssets: GlooVariantAssets | null,
    onUpdate: () => void,
  ) {
    this.renderer = renderer;
    this.world = world;
    this.glooAssets = glooAssets;
    this.onUpdate = onUpdate;

    // 1. OrbitControls for unrestricted full-map camera travel
    this.orbit = new OrbitControls(world.camera, renderer.domElement);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxDistance = 2600;
    this.orbit.minDistance = 1.5;
    this.orbit.maxPolarAngle = Math.PI * 0.92;
    this.orbit.screenSpacePanning = true;

    // 2. TransformControls with colored X/Y/Z axis lines
    this.gizmo = new TransformControls(world.camera, renderer.domElement);
    this.gizmo.setSize(1.0);
    this.gizmoHelper = this.gizmo.getHelper();
    this.gizmoHelper.visible = false;
    this.gizmoHelper.userData.editorHelper = true;
    this.gizmoHelper.userData.editorIgnoreCollision = true;
    this.gizmoHelper.traverse((c) => {
      c.userData.editorHelper = true;
      c.userData.editorIgnoreCollision = true;
    });
    world.scene.add(this.gizmoHelper);

    this.gizmo.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.isGizmoDragging = dragging;
      this.orbit.enabled = this.enabled && !dragging;

      if (dragging && this.selectedObj) {
        this.dragStartTransform = captureTransform(this.selectedObj);
      } else if (!dragging && this.selectedObj && this.dragStartTransform) {
        const after = captureTransform(this.selectedObj);
        if (!transformsEqual(this.dragStartTransform, after)) {
          this.pushUndo({
            type: 'transform',
            target: this.selectedObj,
            before: this.dragStartTransform,
            after,
          });
          this.markModifiedIfBuiltin(this.selectedObj);
          this.world.rebuildBermudaCollisionAndMinimap();
          this.collisionDirty = false;
        }
        this.dragStartTransform = null;
        this.refreshSelectionBox();
        this.onUpdate();
      }
    });

    this.gizmo.addEventListener('objectChange', () => {
      if (this.selectedObj) {
        this.selectedObj.updateMatrixWorld(true);
        this.refreshSelectionBox();
        this.onUpdate();
      }
    });

    // 3. Bounding Box wireframe around selected object
    this.selectionBoxHelper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xfacc15));
    this.selectionBoxHelper.visible = false;
    this.selectionBoxHelper.userData.editorHelper = true;
    this.selectionBoxHelper.userData.editorIgnoreCollision = true;
    world.scene.add(this.selectionBoxHelper);

    // 4. Terrain Sculpt Brush Ring
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      depthTest: false,
    });
    this.brushRing = new THREE.Mesh(ringGeo, ringMat);
    this.brushRing.visible = false;
    this.brushRing.renderOrder = 999;
    this.brushRing.userData.editorHelper = true;
    this.brushRing.userData.editorIgnoreCollision = true;
    world.scene.add(this.brushRing);

    this.bindDomEvents();
  }

  private bindDomEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown, true);
    dom.addEventListener('pointermove', this.onPointerMove, true);
    dom.addEventListener('pointerup', this.onPointerUp, true);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  private readonly onBeforeUnload = (): void => {
    this.saveAutosaveQuiet();
  };

  public dispose(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown, true);
    dom.removeEventListener('pointermove', this.onPointerMove, true);
    dom.removeEventListener('pointerup', this.onPointerUp, true);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    if (this.autosaveDebounceTimer !== null) {
      window.clearTimeout(this.autosaveDebounceTimer);
      this.autosaveDebounceTimer = null;
    }
    if (this.collisionRebuildTimer !== null) {
      window.clearTimeout(this.collisionRebuildTimer);
      this.collisionRebuildTimer = null;
    }
    this.orbit.dispose();
    this.gizmo.dispose();
    this.thumbRenderer.dispose();
    if (this.statusTimeout !== null) {
      window.clearTimeout(this.statusTimeout);
    }
  }

  private scheduleCollisionRebuild(): void {
    this.collisionDirty = true;
    if (this.collisionRebuildTimer !== null) {
      window.clearTimeout(this.collisionRebuildTimer);
    }
    this.collisionRebuildTimer = window.setTimeout(() => {
      this.collisionRebuildTimer = null;
      if (this.collisionDirty) {
        this.collisionDirty = false;
        this.world.rebuildBermudaCollisionAndMinimap();
      }
    }, 240);
  }

  public ensureCatalog(): EditorAssetDef[] {
    if (!this.catalogBuilt) {
      const ext = this.world.getExternalAssets();
      if (ext) {
        this.catalog = buildMapEditorCatalog(ext, this.glooAssets);
        this.catalogById.clear();
        this.catalog.forEach((item) => this.catalogById.set(item.id, item));
        this.thumbQueue = [...this.catalog];
        this.catalogBuilt = true;
      }
    }
    return this.catalog;
  }

  public getCatalog(): EditorAssetDef[] {
    return this.ensureCatalog();
  }

  private assignPersistentKeys(): void {
    if (this.persistentKeyAssigned) return;
    const seenCounts = new Map<string, number>();
    const tagNode = (node: THREE.Object3D) => {
      if (node.userData?.persistentKey) return;
      const base = node.name || 'Node';
      const idx = seenCounts.get(base) ?? 0;
      seenCounts.set(base, idx + 1);
      node.userData.persistentKey = idx === 0 ? base : `${base}__${idx}`;
    };
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (bermudaRoot) {
      bermudaRoot.traverse((n) => tagNode(n));
    }
    this.world.bermudaGroup.children.forEach((ch) => {
      if (ch !== bermudaRoot && ch !== this.world.editorPlacedGroup) {
        tagNode(ch);
      }
    });
    this.persistentKeyAssigned = true;
  }

  public getSnapshot(): EditorUiSnapshot {
    const selected = this.buildSelectedInfo();
    return {
      enabled: this.enabled,
      gizmoMode: this.gizmoMode,
      gizmoSpace: this.gizmoSpace,
      snapEnabled: this.snapEnabled,
      snapStep: this.snapStep,
      snapAngleDeg: this.snapAngleDeg,
      brushMode: this.brushMode,
      brushRadius: this.brushRadius,
      brushStrength: this.brushStrength,
      placingAssetId: this.placingAssetId,
      placingYawDeg: this.placingYawDeg,
      selected,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      placedCount: this.world.editorPlacedGroup.children.filter((c) => c.visible).length,
      hollowShellCount: this.countHollowShells(),
      catalogCount: this.catalog.length,
      customAssetCount: this.catalog.filter((a) => a.isCustom).length,
      cameraTarget: {
        x: Number(this.orbit.target.x.toFixed(1)),
        z: Number(this.orbit.target.z.toFixed(1)),
      },
      lastSavedAt: this.lastSavedAt,
      statusMessage: this.statusMessage,
      isExporting: this.isExporting,
    };
  }

  public setEnabled(next: boolean, focusTarget?: { x: number; y: number; z: number }): void {
    this.enabled = next;
    this.orbit.enabled = next;
    if (next) {
      this.ensureCatalog();
      this.assignPersistentKeys();
      this.world.bermudaGroup.visible = true;
      this.world.safeZoneMesh.visible = false;
      this.world.waitLobbyGroup.visible = false;
      this.world.gladiadoresGroup.visible = false;

      // Wide camera clip and subtle far fog so entire Bermuda island is editable smoothly
      this.world.camera.far = 2600;
      this.world.camera.updateProjectionMatrix();
      if (this.world.scene.fog instanceof THREE.Fog) {
        this.world.scene.fog.near = 900;
        this.world.scene.fog.far = 2400;
      }

      if (focusTarget) {
        this.teleportCameraTo(focusTarget.x, focusTarget.y, focusTarget.z, 26);
      } else if (this.orbit.target.lengthSq() < 1) {
        // Default scenic Peak/Bimasakti view
        const gy = this.world.groundHeightAt(-135, -165);
        this.teleportCameraTo(-135, gy, -165, 58);
      }

      if (!this.storageRestoreStarted) {
        void this.restoreFromBrowserStorage();
      }

      if (this.selectedObj && this.selectedObj.visible) {
        this.gizmo.attach(this.selectedObj);
        this.gizmoHelper.visible = true;
        this.selectionBoxHelper.visible = true;
        this.refreshSelectionBox();
      }
    } else {
      if (this.collisionDirty) {
        this.collisionDirty = false;
        this.world.rebuildBermudaCollisionAndMinimap();
      }
      this.cancelPlacement();
      this.gizmo.detach();
      this.gizmoHelper.visible = false;
      this.selectionBoxHelper.visible = false;
      this.brushRing.visible = false;
      this.heldKeys.clear();
      this.isSculpting = false;
    }
    this.onUpdate();
  }

  public getCameraTarget(): { x: number; y: number; z: number } {
    const t = this.orbit.target;
    const gy = this.world.groundHeightAt(t.x, t.z);
    return { x: t.x, y: Math.max(gy, t.y), z: t.z };
  }

  public teleportCameraTo(x: number, y: number, z: number, distance = 48): void {
    const gy = Number.isFinite(y) ? y : this.world.groundHeightAt(x, z);
    const ty = Math.max(gy, BERMUDA_GLB_WATER_Y + 0.5);
    this.orbit.target.set(x, ty + 2.0, z);
    this.world.camera.position.set(x + distance * 0.68, ty + distance * 0.58, z + distance * 0.68);
    this.orbit.update();
    this.onUpdate();
  }

  public focusSelected(): void {
    if (!this.selectedObj) return;
    const box = new THREE.Box3().setFromObject(this.selectedObj);
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const dist = Math.max(10, size.length() * 1.35);
    this.orbit.target.copy(center);
    this.world.camera.position.set(center.x + dist * 0.7, center.y + dist * 0.55, center.z + dist * 0.7);
    this.orbit.update();
  }

  private setStatus(msg: string, durationMs = 3400): void {
    this.statusMessage = msg;
    if (this.statusTimeout !== null) window.clearTimeout(this.statusTimeout);
    this.statusTimeout = window.setTimeout(() => {
      this.statusMessage = null;
      this.onUpdate();
    }, durationMs);
    this.onUpdate();
  }

  public update(dt: number): void {
    if (!this.enabled) return;

    // 1. Render up to 3 asset thumbnails per frame in background so UI stays silky smooth
    if (this.thumbQueue.length > 0) {
      let rendered = 0;
      while (this.thumbQueue.length > 0 && rendered < 3) {
        const asset = this.thumbQueue.shift()!;
        if (!asset.thumbnailUrl) {
          this.thumbRenderer.renderAssetThumbnail(this.renderer, asset);
          rendered++;
        }
      }
      if (rendered > 0 && this.thumbQueue.length % 9 === 0) {
        this.onUpdate();
      } else if (this.thumbQueue.length === 0) {
        this.onUpdate();
      }
    }

    // 2. Smooth OrbitControls + WASD / QE Free-Fly camera pan
    if (!this.isGizmoDragging) {
      const hasMove =
        this.heldKeys.has('KeyW') ||
        this.heldKeys.has('KeyS') ||
        this.heldKeys.has('KeyA') ||
        this.heldKeys.has('KeyD') ||
        this.heldKeys.has('KeyQ') ||
        this.heldKeys.has('KeyE');
      if (hasMove && this.brushMode === 'none') {
        const fast = this.heldKeys.has('ShiftLeft') || this.heldKeys.has('ShiftRight');
        const speed = (fast ? 135 : 42) * Math.min(dt, 0.05);
        const fwd = new THREE.Vector3();
        this.world.camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() > 1e-4) fwd.normalize();
        const right = new THREE.Vector3().crossVectors(fwd, THREE.Object3D.DEFAULT_UP).normalize();
        const delta = new THREE.Vector3();
        if (this.heldKeys.has('KeyW')) delta.addScaledVector(fwd, speed);
        if (this.heldKeys.has('KeyS')) delta.addScaledVector(fwd, -speed);
        if (this.heldKeys.has('KeyD')) delta.addScaledVector(right, speed);
        if (this.heldKeys.has('KeyA')) delta.addScaledVector(right, -speed);
        if (this.heldKeys.has('KeyE')) delta.y += speed * 0.8;
        if (this.heldKeys.has('KeyQ')) delta.y -= speed * 0.8;
        this.world.camera.position.add(delta);
        this.orbit.target.add(delta);
      }
      this.orbit.update();
    }

    // 3. Periodic autosave safety net
    this.autosaveTimer += dt;
    if (this.autosaveTimer > 15) {
      this.autosaveTimer = 0;
      this.saveAutosaveQuiet();
    }
  }

  public setGizmoMode(mode: GizmoMode): void {
    this.gizmoMode = mode;
    this.gizmo.setMode(mode);
    this.setBrushMode('none');
    this.onUpdate();
  }

  public setGizmoSpace(space: GizmoSpace): void {
    this.gizmoSpace = space;
    this.gizmo.setSpace(space);
    this.onUpdate();
  }

  public setSnap(enabled: boolean, step?: number, angleDeg?: number): void {
    this.snapEnabled = enabled;
    if (step !== undefined) this.snapStep = step;
    if (angleDeg !== undefined) this.snapAngleDeg = angleDeg;
    if (this.snapEnabled) {
      this.gizmo.setTranslationSnap(this.snapStep);
      this.gizmo.setRotationSnap(THREE.MathUtils.degToRad(this.snapAngleDeg));
      this.gizmo.setScaleSnap(0.1);
    } else {
      this.gizmo.setTranslationSnap(null);
      this.gizmo.setRotationSnap(null);
      this.gizmo.setScaleSnap(null);
    }
    this.onUpdate();
  }

  public setBrushMode(mode: TerrainBrushMode): void {
    this.brushMode = mode;
    if (mode !== 'none') {
      this.cancelPlacement();
      this.selectObject(null);
      this.orbit.enableRotate = true;
      this.setStatus(
        mode === 'smooth'
          ? 'Pincel Suavizar: clique e arraste no terreno para remover ondulações.'
          : mode === 'flatten'
            ? 'Pincel Nivelar: clique no ponto base e arraste para aplanar o chão.'
            : mode === 'raise'
              ? 'Pincel Elevar: clique e arraste no terreno para subir o solo.'
              : 'Pincel Rebaixar: clique e arraste no terreno para baixar o solo.',
      );
    } else {
      this.brushRing.visible = false;
    }
    this.onUpdate();
  }

  public setBrushConfig(radius: number, strength: number): void {
    this.brushRadius = THREE.MathUtils.clamp(radius, 3, 60);
    this.brushStrength = THREE.MathUtils.clamp(strength, 0.1, 2.0);
    this.brushRing.scale.setScalar(this.brushRadius);
    this.onUpdate();
  }

  public startPlaceAsset(assetId: string): void {
    const def = this.catalogById.get(assetId);
    if (!def) return;
    this.setBrushMode('none');
    this.cancelPlacement();
    this.placingAssetId = assetId;
    this.placingYawDeg = 0;

    const ghost = def.createInstance();
    ghost.userData.editorGhost = true;
    ghost.userData.editorIgnoreCollision = true;
    ghost.traverse((node) => {
      node.userData.editorGhost = true;
      node.userData.editorIgnoreCollision = true;
      if ((node as THREE.Mesh).isMesh) {
        const m = node as THREE.Mesh;
        const cloneMat = (mat: THREE.Material) => {
          const gm = mat.clone();
          gm.transparent = true;
          gm.opacity = 0.58;
          return gm;
        };
        m.material = Array.isArray(m.material) ? m.material.map(cloneMat) : cloneMat(m.material);
      }
    });
    ghost.position.copy(this.orbit.target);
    ghost.position.y = this.world.groundHeightAt(ghost.position.x, ghost.position.z);
    this.world.scene.add(ghost);
    this.ghostRoot = ghost;
    this.setStatus(`Posicionar "${def.label}": clique no mapa (Roda do mouse gira, ESC cancela).`);
    this.onUpdate();
  }

  public cancelPlacement(): void {
    if (this.ghostRoot) {
      this.world.scene.remove(this.ghostRoot);
      this.ghostRoot = null;
    }
    this.placingAssetId = null;
    this.onUpdate();
  }

  public async handleUploadGlb(file: File): Promise<EditorAssetDef | null> {
    try {
      this.setStatus(`Importando modelo 3D "${file.name}"...`);
      const def = await importCustomGlbFile(file);
      this.catalog.unshift(def);
      this.catalogById.set(def.id, def);
      this.thumbRenderer.renderAssetThumbnail(this.renderer, def);
      await this.persistCustomAssetsNow();
      this.startPlaceAsset(def.id);
      this.setStatus(`Modelo "${def.label}" salvo no navegador! Clique no mapa para posicionar.`);
      return def;
    } catch (err) {
      console.error('[MapEditor] Falha ao importar GLB:', err);
      this.setStatus('Erro ao ler arquivo GLB/GLTF. Verifique se o modelo é válido.');
      return null;
    }
  }

  public async handleUploadImage(
    file: File,
    shape: CustomImageShape = 'panel',
  ): Promise<EditorAssetDef | null> {
    try {
      this.setStatus(`Carregando imagem "${file.name}"...`);
      const def = await importCustomImageFile(file, shape);
      this.catalog.unshift(def);
      this.catalogById.set(def.id, def);
      await this.persistCustomAssetsNow();
      this.startPlaceAsset(def.id);
      this.setStatus(`Imagem "${def.label}" salva no navegador! Clique no mapa.`);
      return def;
    } catch (err) {
      console.error('[MapEditor] Falha ao importar imagem:', err);
      this.setStatus('Erro ao importar imagem.');
      return null;
    }
  }

  public async deleteCustomAsset(assetId: string): Promise<void> {
    const idx = this.catalog.findIndex((a) => a.id === assetId && a.isCustom);
    if (idx === -1) return;
    const removed = this.catalog[idx];
    this.catalog.splice(idx, 1);
    this.catalogById.delete(assetId);
    if (this.placingAssetId === assetId) this.cancelPlacement();
    await this.persistCustomAssetsNow();
    this.setStatus(`Asset "${removed.label}" removido da lista salva.`);
  }

  private placeAssetAt(assetId: string, x: number, y: number, z: number, yawRad: number): THREE.Object3D | null {
    const def = this.catalogById.get(assetId);
    if (!def) return null;
    const obj = def.createInstance();
    obj.name = `EditorPlaced_${this.placedUidSeq++}_${def.label.replace(/\s+/g, '_')}`;
    obj.position.set(x, y, z);
    obj.rotation.set(0, yawRad, 0);
    obj.scale.set(1, 1, 1);
    obj.visible = true;
    obj.userData = {
      ...obj.userData,
      editorSelectable: true,
      editorPlaced: true,
      editorDeleted: false,
      assetId: def.id,
      editorLabel: def.label,
      editorCategory: def.category,
      isEnterableBuilding: Boolean(def.isEnterable),
      isHollowShell: false,
      noInstanceBatch: true,
    };
    this.world.editorPlacedGroup.add(obj);
    obj.updateMatrixWorld(true);
    this.pushUndo({ type: 'add', object: obj, parent: this.world.editorPlacedGroup });
    this.selectObject(obj);
    this.world.rebuildBermudaCollisionAndMinimap();
    this.setStatus(`"${def.label}" adicionado ao mapa.`);
    return obj;
  }

  public replaceSelectedWithAsset(assetId: string, matchOriginalSize = true): void {
    const oldObj = this.selectedObj;
    const def = this.catalogById.get(assetId);
    if (!oldObj || !def) return;

    oldObj.updateMatrixWorld(true);
    const oldBox = new THREE.Box3().setFromObject(oldObj);
    const oldCenter = new THREE.Vector3();
    const oldSize = new THREE.Vector3();
    oldBox.getCenter(oldCenter);
    oldBox.getSize(oldSize);

    const terrainY = this.world.bermudaCollisionGrid.sampleTerrainHeight(
      oldCenter.x,
      oldCenter.z,
      oldBox.min.y,
    );
    const isElevatedOnPlatform =
      Number.isFinite(terrainY) && oldBox.min.y > terrainY + 1.5;
    const placeY = isElevatedOnPlatform
      ? oldBox.min.y
      : Number.isFinite(terrainY) && terrainY > BERMUDA_GLB_WATER_Y - 2
        ? Math.min(oldBox.min.y, terrainY) - 0.05
        : oldBox.min.y;
    const yaw = typeof oldObj.userData?.footprintYaw === 'number'
      ? oldObj.userData.footprintYaw
      : oldObj.rotation.y;

    const newObj = def.createInstance();
    newObj.name = `EditorPlaced_${this.placedUidSeq++}_${def.label.replace(/\s+/g, '_')}`;
    newObj.position.set(oldCenter.x, placeY, oldCenter.z);
    newObj.rotation.set(0, yaw, 0);

    if (matchOriginalSize && def.size.w > 0.2 && def.size.d > 0.2) {
      const targetW = typeof oldObj.userData?.footprintW === 'number' ? oldObj.userData.footprintW : oldSize.x;
      const targetD = typeof oldObj.userData?.footprintD === 'number' ? oldObj.userData.footprintD : oldSize.z;
      const ratioA = Math.abs(targetW / def.size.w - targetD / def.size.d);
      const ratioB = Math.abs(targetW / def.size.d - targetD / def.size.w);
      let sx = 1;
      let sz = 1;
      if (ratioB < ratioA) {
        newObj.rotation.y += Math.PI * 0.5;
        sx = THREE.MathUtils.clamp(targetD / def.size.w, 0.35, 3.0);
        sz = THREE.MathUtils.clamp(targetW / def.size.d, 0.35, 3.0);
      } else {
        sx = THREE.MathUtils.clamp(targetW / def.size.w, 0.35, 3.0);
        sz = THREE.MathUtils.clamp(targetD / def.size.d, 0.35, 3.0);
      }
      const sy = THREE.MathUtils.clamp((sx + sz) * 0.5, 0.5, 2.5);
      newObj.scale.set(sx, sy, sz);
    }

    newObj.visible = true;
    newObj.userData = {
      ...newObj.userData,
      editorSelectable: true,
      editorPlaced: true,
      editorDeleted: false,
      assetId: def.id,
      editorLabel: def.label,
      editorCategory: def.category,
      isEnterableBuilding: Boolean(def.isEnterable),
      isHollowShell: false,
      noInstanceBatch: true,
    };

    oldObj.visible = false;
    oldObj.userData.editorDeleted = true;
    this.markModifiedIfBuiltin(oldObj);
    this.world.editorPlacedGroup.add(newObj);
    newObj.updateMatrixWorld(true);

    this.pushUndo({
      type: 'replace',
      oldObj,
      newObj,
      parent: this.world.editorPlacedGroup,
    });

    this.selectObject(newObj);
    this.world.rebuildBermudaCollisionAndMinimap();
    this.setStatus(`Substituído por "${def.label}" com sucesso!`);
  }

  public selectObject(obj: THREE.Object3D | null): void {
    if (obj && isEffectivelyVisible(obj)) {
      ensureLocalBottomCenterPivot(obj);
      if (!obj.userData.editorLabel && obj.name) {
        obj.userData.editorLabel = formatCleanAssetLabel(obj.name, obj.name);
      }
      this.selectedObj = obj;
      this.gizmo.attach(obj);
      this.gizmoHelper.visible = true;
      this.selectionBoxHelper.visible = true;
      this.refreshSelectionBox();
    } else {
      this.selectedObj = null;
      this.gizmo.detach();
      this.gizmoHelper.visible = false;
      this.selectionBoxHelper.visible = false;
    }
    this.onUpdate();
  }

  public selectByUuid(uuid: string): void {
    const roots: THREE.Object3D[] = [
      this.world.editorPlacedGroup,
      this.world.getBermudaModelRoot() ?? this.world.bermudaGroup,
      this.world.bermudaGroup,
    ];
    let found: THREE.Object3D | null = null;
    for (let i = 0; i < roots.length && !found; i++) {
      roots[i].traverse((n) => {
        if (!found && n.uuid === uuid) found = n;
      });
    }
    if (found) {
      this.selectObject(found);
      this.focusSelected();
    }
  }

  private refreshSelectionBox(): void {
    if (!this.selectedObj || !this.selectedObj.visible) {
      this.selectionBoxHelper.visible = false;
      return;
    }
    this.selectedObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.selectedObj);
    if (!box.isEmpty()) {
      this.selectionBoxHelper.box.copy(box);
      this.selectionBoxHelper.visible = true;
    } else {
      this.selectionBoxHelper.visible = false;
    }
  }

  public setSelectedPosition(x: number, y: number, z: number): void {
    if (!this.selectedObj) return;
    const before = captureTransform(this.selectedObj);
    this.selectedObj.position.set(x, y, z);
    this.selectedObj.updateMatrixWorld(true);
    const after = captureTransform(this.selectedObj);
    if (!transformsEqual(before, after)) {
      this.pushUndo({ type: 'transform', target: this.selectedObj, before, after });
      this.markModifiedIfBuiltin(this.selectedObj);
      this.scheduleCollisionRebuild();
    }
    this.refreshSelectionBox();
    this.onUpdate();
  }

  public setSelectedRotationDeg(rx: number, ry: number, rz: number): void {
    if (!this.selectedObj) return;
    const before = captureTransform(this.selectedObj);
    this.selectedObj.rotation.set(
      THREE.MathUtils.degToRad(rx),
      THREE.MathUtils.degToRad(ry),
      THREE.MathUtils.degToRad(rz),
    );
    this.selectedObj.updateMatrixWorld(true);
    const after = captureTransform(this.selectedObj);
    if (!transformsEqual(before, after)) {
      this.pushUndo({ type: 'transform', target: this.selectedObj, before, after });
      this.markModifiedIfBuiltin(this.selectedObj);
      this.scheduleCollisionRebuild();
    }
    this.refreshSelectionBox();
    this.onUpdate();
  }

  public setSelectedScale(sx: number, sy: number, sz: number): void {
    if (!this.selectedObj) return;
    const before = captureTransform(this.selectedObj);
    this.selectedObj.scale.set(
      THREE.MathUtils.clamp(sx, 0.05, 40),
      THREE.MathUtils.clamp(sy, 0.05, 40),
      THREE.MathUtils.clamp(sz, 0.05, 40),
    );
    this.selectedObj.updateMatrixWorld(true);
    const after = captureTransform(this.selectedObj);
    if (!transformsEqual(before, after)) {
      this.pushUndo({ type: 'transform', target: this.selectedObj, before, after });
      this.markModifiedIfBuiltin(this.selectedObj);
      this.scheduleCollisionRebuild();
    }
    this.refreshSelectionBox();
    this.onUpdate();
  }

  public snapSelectedToGround(): void {
    if (!this.selectedObj) return;
    const before = captureTransform(this.selectedObj);
    this.selectedObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.selectedObj);
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    box.getCenter(center);

    let supportY = this.world.groundHeightAt(center.x, center.z);
    // Also detect any placed platform / surface directly beneath the object
    const downRay = new THREE.Raycaster(
      new THREE.Vector3(center.x, box.min.y + 0.85, center.z),
      new THREE.Vector3(0, -1, 0),
      0.01,
      400,
    );
    const roots: THREE.Object3D[] = [this.world.editorPlacedGroup];
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (bermudaRoot) roots.push(bermudaRoot);
    const hits = downRay.intersectObjects(roots, true);
    for (let i = 0; i < hits.length; i++) {
      const hObj = hits[i].object;
      if (!isEffectivelyVisible(hObj)) continue;
      let isSelf = false;
      let p: THREE.Object3D | null = hObj;
      while (p) {
        if (p === this.selectedObj) {
          isSelf = true;
          break;
        }
        p = p.parent;
      }
      if (isSelf) continue;
      if (hits[i].point.y > supportY) {
        supportY = hits[i].point.y;
      }
      break;
    }

    const deltaY = supportY - box.min.y;
    this.selectedObj.position.y += deltaY;
    this.selectedObj.updateMatrixWorld(true);
    const after = captureTransform(this.selectedObj);
    if (!transformsEqual(before, after)) {
      this.pushUndo({ type: 'transform', target: this.selectedObj, before, after });
      this.markModifiedIfBuiltin(this.selectedObj);
      this.world.rebuildBermudaCollisionAndMinimap();
      this.collisionDirty = false;
    }
    this.refreshSelectionBox();
    this.setStatus('Objeto apoiado na superfície / terreno.');
  }

  public duplicateSelected(): void {
    if (!this.selectedObj) return;
    const src = this.selectedObj;
    ensureLocalBottomCenterPivot(src);
    src.updateMatrixWorld(true);
    const wPos = new THREE.Vector3();
    const wQuat = new THREE.Quaternion();
    const wScale = new THREE.Vector3();
    src.matrixWorld.decompose(wPos, wQuat, wScale);

    const clone = src.clone(true);
    clone.name = `EditorPlaced_${this.placedUidSeq++}_${(src.userData?.editorLabel || src.name || 'Copia').replace(/\s+/g, '_')}`;
    clone.position.set(wPos.x + 2.0, wPos.y, wPos.z + 2.0);
    clone.quaternion.copy(wQuat);
    clone.scale.copy(wScale);
    clone.visible = true;
    clone.userData = {
      ...src.userData,
      editorSelectable: true,
      editorPlaced: true,
      editorDeleted: false,
      noInstanceBatch: true,
    };
    this.world.editorPlacedGroup.add(clone);
    clone.updateMatrixWorld(true);
    this.pushUndo({ type: 'add', object: clone, parent: this.world.editorPlacedGroup });
    this.selectObject(clone);
    this.world.rebuildBermudaCollisionAndMinimap();
    this.setStatus('Objeto duplicado!');
  }

  public deleteSelected(): void {
    if (!this.selectedObj) return;
    const target = this.selectedObj;
    const prevVisible = target.visible;
    target.visible = false;
    target.userData.editorDeleted = true;
    this.markModifiedIfBuiltin(target);
    this.pushUndo({ type: 'delete', object: target, prevVisible });
    this.selectObject(null);
    this.world.rebuildBermudaCollisionAndMinimap();
    this.setStatus('Objeto removido (Ctrl+Z para desfazer).');
  }

  private markModifiedIfBuiltin(obj: THREE.Object3D): void {
    if (!obj.userData?.editorPlaced) {
      this.modifiedBuiltinSet.add(obj);
    }
  }

  private scheduleAutosave(): void {
    if (this.autosaveDebounceTimer !== null) {
      window.clearTimeout(this.autosaveDebounceTimer);
    }
    this.autosaveDebounceTimer = window.setTimeout(() => {
      this.autosaveDebounceTimer = null;
      this.saveAutosaveQuiet();
    }, 350);
  }

  private pushUndo(action: UndoAction): void {
    this.undoStack.push(action);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack.length = 0;
    this.scheduleAutosave();
    this.onUpdate();
  }

  public undo(): void {
    const action = this.undoStack.pop();
    if (!action) return;
    let needsCollisionRebuild = false;
    if (action.type === 'transform') {
      applyTransform(action.target, action.before);
      this.selectObject(action.target);
    } else if (action.type === 'add') {
      action.object.visible = false;
      action.object.userData.editorDeleted = true;
      if (this.selectedObj === action.object) this.selectObject(null);
      needsCollisionRebuild = true;
    } else if (action.type === 'delete') {
      action.object.visible = action.prevVisible;
      action.object.userData.editorDeleted = !action.prevVisible;
      this.selectObject(action.object);
      needsCollisionRebuild = true;
    } else if (action.type === 'replace') {
      action.newObj.visible = false;
      action.newObj.userData.editorDeleted = true;
      action.oldObj.visible = true;
      action.oldObj.userData.editorDeleted = false;
      this.selectObject(action.oldObj);
      needsCollisionRebuild = true;
    } else if (action.type === 'terrain') {
      this.applyTerrainPatches(action.patches, true);
      needsCollisionRebuild = true;
    }
    this.redoStack.push(action);
    if (needsCollisionRebuild) this.world.rebuildBermudaCollisionAndMinimap();
    this.refreshSelectionBox();
    this.scheduleAutosave();
    this.onUpdate();
  }

  public redo(): void {
    const action = this.redoStack.pop();
    if (!action) return;
    let needsCollisionRebuild = false;
    if (action.type === 'transform') {
      applyTransform(action.target, action.after);
      this.selectObject(action.target);
    } else if (action.type === 'add') {
      if (!action.object.parent) action.parent.add(action.object);
      action.object.visible = true;
      action.object.userData.editorDeleted = false;
      this.selectObject(action.object);
      needsCollisionRebuild = true;
    } else if (action.type === 'delete') {
      action.object.visible = false;
      action.object.userData.editorDeleted = true;
      if (this.selectedObj === action.object) this.selectObject(null);
      needsCollisionRebuild = true;
    } else if (action.type === 'replace') {
      action.oldObj.visible = false;
      action.oldObj.userData.editorDeleted = true;
      action.newObj.visible = true;
      action.newObj.userData.editorDeleted = false;
      this.selectObject(action.newObj);
      needsCollisionRebuild = true;
    } else if (action.type === 'terrain') {
      this.applyTerrainPatches(action.patches, false);
      needsCollisionRebuild = true;
    }
    this.undoStack.push(action);
    if (needsCollisionRebuild) this.world.rebuildBermudaCollisionAndMinimap();
    this.refreshSelectionBox();
    this.scheduleAutosave();
    this.onUpdate();
  }

  private applyTerrainPatches(patches: TerrainVertexPatch[], reverse: boolean): void {
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i];
      const pos = p.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const vals = reverse ? p.beforeY : p.afterY;
      for (let k = 0; k < p.indices.length; k++) {
        pos.setY(p.indices[k], vals[k]);
      }
      pos.needsUpdate = true;
      p.mesh.geometry.computeVertexNormals();
      p.mesh.geometry.computeBoundingBox();
      p.mesh.geometry.computeBoundingSphere();
      this.modifiedTerrainMeshes.add(p.mesh);
    }
  }

  private ensureTerrainCache(): TerrainEditableEntry[] {
    if (this.terrainCache) return this.terrainCache;
    const entries: TerrainEditableEntry[] = [];
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (!bermudaRoot) return entries;
    bermudaRoot.updateMatrixWorld(true);

    bermudaRoot.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh || (node as THREE.InstancedMesh).isInstancedMesh) return;
      const mesh = node as THREE.Mesh;
      if (!mesh.visible || !TERRAIN_EDIT_RE.test(mesh.name)) return;
      if (/water|road/i.test(mesh.name)) return;
      const pos = mesh.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
      if (!pos || pos.count < 16) return;

      const worldMat = mesh.matrixWorld.clone();
      const invMat = worldMat.clone().invert();
      const map = new Map<string, TerrainSpatialVertexGroup>();
      const v = new THREE.Vector3();

      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(worldMat);
        const key = `${Math.round(v.x * 20)},${Math.round(v.z * 20)}`;
        let grp = map.get(key);
        if (!grp) {
          grp = { indices: [], wx: v.x, wz: v.z };
          map.set(key, grp);
        }
        grp.indices.push(i);
      }
      entries.push({ mesh, groups: Array.from(map.values()), invMat, worldMat });
    });

    this.terrainCache = entries;
    return entries;
  }

  private snapshotOriginalTerrain(mesh: THREE.Mesh): void {
    if (this.originalTerrainY.has(mesh)) return;
    const pos = mesh.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const arr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      arr[i] = pos.getY(i);
    }
    this.originalTerrainY.set(mesh, arr);
  }

  public autoFixTerrainUndulations(silent = false): void {
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (!bermudaRoot) return;
    bermudaRoot.updateMatrixWorld(true);
    let fixedCount = 0;
    bermudaRoot.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh || (node as THREE.InstancedMesh).isInstancedMesh) return;
      const mesh = node as THREE.Mesh;
      if (!mesh.visible || !TERRAIN_EDIT_RE.test(mesh.name)) return;
      if (/water|road/i.test(mesh.name)) return;
      this.snapshotOriginalTerrain(mesh);
      smoothTerrainMeshVertices(mesh, {
        iterations: 3,
        spikeThreshold: 1.2,
        relaxFactor: 0.56,
        minSlopeDiff: 0.2,
      });
      this.modifiedTerrainMeshes.add(mesh);
      fixedCount++;
    });
    this.terrainAutoFixed = true;
    this.terrainCache = null;
    this.world.rebuildBermudaCollisionAndMinimap();
    if (!silent) {
      this.saveAutosaveQuiet();
      this.setStatus(
        fixedCount > 0
          ? `Ondulações suavizadas em ${fixedCount} malhas de terreno e colisões atualizadas!`
          : 'Nenhuma malha de terreno pendente encontrada.',
      );
    }
  }

  private sculptTerrainAt(hitPoint: THREE.Vector3, isFirstSample: boolean): void {
    const entries = this.ensureTerrainCache();
    const r = this.brushRadius;
    const rSq = r * r;
    const strength = this.brushStrength;
    const tempV = new THREE.Vector3();

    // Compute average or reference height in brush radius for smooth / flatten
    let avgY = hitPoint.y;
    if (this.brushMode === 'smooth') {
      let sum = 0;
      let count = 0;
      for (let ei = 0; ei < entries.length; ei++) {
        const entry = entries[ei];
        const pos = entry.mesh.geometry.attributes.position as THREE.BufferAttribute;
        for (let gi = 0; gi < entry.groups.length; gi++) {
          const g = entry.groups[gi];
          const dx = g.wx - hitPoint.x;
          const dz = g.wz - hitPoint.z;
          if (dx * dx + dz * dz <= rSq) {
            tempV.fromBufferAttribute(pos, g.indices[0]).applyMatrix4(entry.worldMat);
            sum += tempV.y;
            count++;
          }
        }
      }
      if (count > 0) avgY = sum / count;
    } else if (this.brushMode === 'flatten' && !isFirstSample && this.lastBrushHit) {
      avgY = this.lastBrushHit.y;
    }

    for (let ei = 0; ei < entries.length; ei++) {
      const entry = entries[ei];
      this.snapshotOriginalTerrain(entry.mesh);
      const pos = entry.mesh.geometry.attributes.position as THREE.BufferAttribute;
      let patchMap = this.activeStrokePatchMap.get(entry.mesh);
      if (!patchMap) {
        patchMap = new Map();
        this.activeStrokePatchMap.set(entry.mesh, patchMap);
      }
      let touched = false;

      for (let gi = 0; gi < entry.groups.length; gi++) {
        const g = entry.groups[gi];
        const dx = g.wx - hitPoint.x;
        const dz = g.wz - hitPoint.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > rSq) continue;

        const falloff = Math.cos((Math.sqrt(dSq) / r) * (Math.PI * 0.5));
        const w = Math.max(0, falloff * falloff);
        if (w < 0.005) continue;

        const firstIdx = g.indices[0];
        tempV.fromBufferAttribute(pos, firstIdx).applyMatrix4(entry.worldMat);
        let newWorldY = tempV.y;

        if (this.brushMode === 'raise') {
          newWorldY += 0.35 * strength * w;
        } else if (this.brushMode === 'lower') {
          newWorldY -= 0.35 * strength * w;
        } else if (this.brushMode === 'flatten') {
          newWorldY = THREE.MathUtils.lerp(tempV.y, avgY, THREE.MathUtils.clamp(0.45 * strength * w, 0, 1));
        } else if (this.brushMode === 'smooth') {
          newWorldY = THREE.MathUtils.lerp(tempV.y, avgY, THREE.MathUtils.clamp(0.42 * strength * w, 0, 1));
        }

        tempV.y = newWorldY;
        tempV.applyMatrix4(entry.invMat);

        for (let k = 0; k < g.indices.length; k++) {
          const vi = g.indices[k];
          const curLocalY = pos.getY(vi);
          let rec = patchMap.get(vi);
          if (!rec) {
            rec = { beforeY: curLocalY, afterY: tempV.y };
            patchMap.set(vi, rec);
          } else {
            rec.afterY = tempV.y;
          }
          pos.setY(vi, tempV.y);
        }
        touched = true;
      }

      if (touched) {
        pos.needsUpdate = true;
        entry.mesh.geometry.computeVertexNormals();
        entry.mesh.geometry.computeBoundingBox();
        entry.mesh.geometry.computeBoundingSphere();
        this.modifiedTerrainMeshes.add(entry.mesh);
      }
    }
  }

  private raycastTerrainOrFloor(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.world.camera);

    const targets: THREE.Object3D[] = [];
    if (this.brushMode === 'none') {
      targets.push(this.world.editorPlacedGroup);
    }
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (bermudaRoot) targets.push(bermudaRoot);

    if (targets.length > 0) {
      const hits = this.raycaster.intersectObjects(targets, true);
      for (let i = 0; i < hits.length; i++) {
        const obj = hits[i].object;
        if (!isEffectivelyVisible(obj)) continue;
        if (this.brushMode !== 'none' && !TERRAIN_EDIT_RE.test(obj.name)) continue;
        return hits[i].point.clone();
      }
    }

    // Fallback horizontal plane at Y=0
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out);
  }

  private findSelectableParent(obj: THREE.Object3D): THREE.Object3D | null {
    const bermudaRoot = this.world.getBermudaModelRoot();
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === this.world.editorPlacedGroup || cur === bermudaRoot || cur === this.world.bermudaGroup || cur === this.world.scene) {
        break;
      }
      if (cur.userData?.editorSelectable) return cur;
      cur = cur.parent;
    }
    if (NON_SELECTABLE_RE.test(obj.name) || obj.userData?.isOceanSkirt) {
      return null;
    }
    return obj;
  }

  private promoteInstancedHitToEditableMesh(
    inst: THREE.InstancedMesh,
    instanceId: number,
    forcedName?: string,
  ): THREE.Mesh {
    const matLocal = new THREE.Matrix4();
    const hiddenMat = new THREE.Matrix4().compose(
      new THREE.Vector3(0, -99999, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(0.0001, 0.0001, 0.0001),
    );
    inst.getMatrixAt(instanceId, matLocal);

    const worldMat = new THREE.Matrix4().multiplyMatrices(inst.matrixWorld, matLocal);
    const parentTarget = this.world.getBermudaModelRoot() ?? this.world.bermudaGroup;
    parentTarget.updateMatrixWorld(true);
    const invParent = new THREE.Matrix4().copy(parentTarget.matrixWorld).invert();
    const localToParent = new THREE.Matrix4().multiplyMatrices(invParent, worldMat);

    const mesh = new THREE.Mesh(inst.geometry, inst.material);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    localToParent.decompose(pos, quat, scl);
    mesh.position.copy(pos);
    mesh.quaternion.copy(quat);
    mesh.scale.copy(scl);
    mesh.name = forcedName || `Promoted_${this.promotedUidSeq++}_${inst.name || 'Prop'}`;
    mesh.userData = {
      ...mesh.userData,
      editorSelectable: true,
      noInstanceBatch: true,
      editorPromoted: true,
      editorDeleted: false,
      persistentKey: mesh.name,
      editorLabel: inst.userData?.editorLabel
        ? `${inst.userData.editorLabel} #${instanceId}`
        : inst.name
          ? `${inst.name} #${instanceId}`
          : `Objeto #${this.promotedUidSeq}`,
      editorCategory: 'props',
    };

    // Hide original instance slot reliably for both Raycaster & CollisionGrid
    if (!inst.userData.editorHiddenInstances) {
      inst.userData.editorHiddenInstances = new Set<number>();
    }
    (inst.userData.editorHiddenInstances as Set<number>).add(instanceId);
    inst.setMatrixAt(instanceId, hiddenMat);
    inst.instanceMatrix.needsUpdate = true;

    parentTarget.add(mesh);
    mesh.updateMatrixWorld(true);
    ensureLocalBottomCenterPivot(mesh);
    this.promotedRecords.push({
      instName: inst.name || '',
      instanceId,
      mesh,
    });
    return mesh;
  }

  private pickSceneObject(clientX: number, clientY: number): THREE.Object3D | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.world.camera);

    const targets: THREE.Object3D[] = [this.world.editorPlacedGroup];
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (bermudaRoot) targets.push(bermudaRoot);
    for (let i = 0; i < this.world.bermudaGroup.children.length; i++) {
      const ch = this.world.bermudaGroup.children[i];
      if (ch.userData?.editorSelectable && isEffectivelyVisible(ch)) {
        targets.push(ch);
      }
    }

    const hits = this.raycaster.intersectObjects(targets, true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const o = h.object;
      if (!isEffectivelyVisible(o)) {
        continue;
      }
      if ((o as THREE.InstancedMesh).isInstancedMesh && h.instanceId !== undefined) {
        if (o.userData?.editorHiddenInstances?.has(h.instanceId)) continue;
        if (NON_SELECTABLE_RE.test(o.name)) continue;
        return this.promoteInstancedHitToEditableMesh(o as THREE.InstancedMesh, h.instanceId);
      }
      const selectable = this.findSelectableParent(o);
      if (selectable && isEffectivelyVisible(selectable)) return selectable;
    }
    return null;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.target !== this.renderer.domElement) return;
    this.downPos = { x: e.clientX, y: e.clientY, button: e.button };

    if (e.button === 2 && this.placingAssetId) {
      this.cancelPlacement();
      return;
    }

    if (e.button === 0 && this.brushMode !== 'none' && !this.isGizmoDragging) {
      const pt = this.raycastTerrainOrFloor(e.clientX, e.clientY);
      if (pt) {
        this.isSculpting = true;
        this.orbit.enabled = false;
        this.lastBrushHit = pt.clone();
        this.activeStrokePatchMap.clear();
        this.sculptTerrainAt(pt, true);
      }
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;

    if (this.placingAssetId && this.ghostRoot) {
      const pt = this.raycastTerrainOrFloor(e.clientX, e.clientY);
      if (pt) {
        this.ghostRoot.position.copy(pt);
        this.ghostRoot.rotation.y = THREE.MathUtils.degToRad(this.placingYawDeg);
      }
      return;
    }

    if (this.brushMode !== 'none') {
      const pt = this.raycastTerrainOrFloor(e.clientX, e.clientY);
      if (pt) {
        this.brushRing.visible = true;
        this.brushRing.position.set(pt.x, pt.y + 0.16, pt.z);
        this.brushRing.scale.setScalar(this.brushRadius);
        if (this.isSculpting) {
          this.sculptTerrainAt(pt, false);
        }
      } else {
        this.brushRing.visible = false;
      }
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.enabled) return;

    if (this.isSculpting) {
      this.isSculpting = false;
      this.orbit.enabled = true;
      const patches: TerrainVertexPatch[] = [];
      this.activeStrokePatchMap.forEach((vMap, mesh) => {
        if (vMap.size === 0) return;
        const indices: number[] = [];
        const beforeY: number[] = [];
        const afterY: number[] = [];
        vMap.forEach((rec, vi) => {
          indices.push(vi);
          beforeY.push(rec.beforeY);
          afterY.push(rec.afterY);
        });
        patches.push({ mesh, indices, beforeY, afterY });
      });
      this.activeStrokePatchMap.clear();
      if (patches.length > 0) {
        this.pushUndo({ type: 'terrain', patches });
        this.world.rebuildBermudaCollisionAndMinimap();
      }
      return;
    }

    if (e.target !== this.renderer.domElement) return;
    if (e.button !== 0 || this.isGizmoDragging) return;
    const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (moved > 5) return;

    if (this.placingAssetId) {
      const pt = this.raycastTerrainOrFloor(e.clientX, e.clientY);
      if (pt) {
        const assetId = this.placingAssetId;
        this.cancelPlacement();
        this.placeAssetAt(assetId, pt.x, pt.y, pt.z, THREE.MathUtils.degToRad(this.placingYawDeg));
      }
      return;
    }

    if (this.brushMode === 'none') {
      const picked = this.pickSceneObject(e.clientX, e.clientY);
      this.selectObject(picked);
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.enabled || !this.placingAssetId) return;
    e.preventDefault();
    e.stopPropagation();
    this.placingYawDeg = (this.placingYawDeg + (e.deltaY > 0 ? 15 : -15) + 360) % 360;
    if (this.ghostRoot) {
      this.ghostRoot.rotation.y = THREE.MathUtils.degToRad(this.placingYawDeg);
    }
    this.onUpdate();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    this.heldKeys.add(e.code);

    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
      e.preventDefault();
      this.redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') {
      e.preventDefault();
      this.duplicateSelected();
      return;
    }

    if (e.code === 'Escape') {
      if (this.placingAssetId) this.cancelPlacement();
      else if (this.brushMode !== 'none') this.setBrushMode('none');
      else this.selectObject(null);
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      this.deleteSelected();
      return;
    }
    if (e.code === 'KeyF' && this.selectedObj) {
      this.focusSelected();
      return;
    }
    if (e.code === 'Digit1') this.setGizmoMode('translate');
    else if (e.code === 'Digit2') this.setGizmoMode('rotate');
    else if (e.code === 'Digit3') this.setGizmoMode('scale');
    else if (e.code === 'KeyX') this.setGizmoSpace(this.gizmoSpace === 'world' ? 'local' : 'world');
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.heldKeys.delete(e.code);
  };

  private countHollowShells(): number {
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (!bermudaRoot) return 0;
    let count = 0;
    bermudaRoot.traverse((n) => {
      if (n.userData?.isHollowShell && isEffectivelyVisible(n)) count++;
    });
    return count;
  }

  public getOutlinerItems(filter = '', onlyHollowShells = false): EditorSceneNodeSummary[] {
    const q = filter.trim().toLowerCase();
    const out: EditorSceneNodeSummary[] = [];
    const box = new THREE.Box3();
    const sz = new THREE.Vector3();
    const ctr = new THREE.Vector3();

    const inspectRoot = (root: THREE.Object3D | null, isPlacedGroup: boolean) => {
      if (!root) return;
      root.traverse((node) => {
        if (!isEffectivelyVisible(node)) return;
        if ((node as THREE.InstancedMesh).isInstancedMesh) return;

        const explicitSel =
          Boolean(node.userData?.editorSelectable) ||
          (isPlacedGroup && node.parent === root);
        const isStandaloneGlbStructure =
          !isPlacedGroup &&
          (node as THREE.Mesh).isMesh &&
          !NON_SELECTABLE_RE.test(node.name) &&
          !TERRAIN_EDIT_RE.test(node.name) &&
          !this.findSelectableParent(node)?.userData?.editorSelectable;

        if (!explicitSel && !isStandaloneGlbStructure) return;

        const isHollow = Boolean(node.userData?.isHollowShell);
        if (onlyHollowShells && !isHollow) return;

        box.setFromObject(node);
        if (box.isEmpty()) return;
        box.getSize(sz);
        if (isStandaloneGlbStructure && Math.max(sz.x, sz.y, sz.z) < 2.2) return;

        const label = String(
          node.userData?.editorLabel ||
            (node.name ? formatCleanAssetLabel(node.name, node.name) : 'Objeto'),
        );
        if (q && !label.toLowerCase().includes(q) && !node.name.toLowerCase().includes(q)) {
          return;
        }
        box.getCenter(ctr);
        out.push({
          uuid: node.uuid,
          name: node.name,
          label,
          category: String(node.userData?.editorCategory || 'estrutura'),
          isHollowShell: isHollow,
          isEnterableBuilding: Boolean(node.userData?.isEnterableBuilding),
          isPlaced: Boolean(node.userData?.editorPlaced),
          position: {
            x: Number(ctr.x.toFixed(1)),
            y: Number(box.min.y.toFixed(1)),
            z: Number(ctr.z.toFixed(1)),
          },
          dimensions: {
            w: Number(sz.x.toFixed(1)),
            h: Number(sz.y.toFixed(1)),
            d: Number(sz.z.toFixed(1)),
          },
        });
      });
    };

    inspectRoot(this.world.editorPlacedGroup, true);
    inspectRoot(this.world.getBermudaModelRoot(), false);
    for (let i = 0; i < this.world.bermudaGroup.children.length; i++) {
      const ch = this.world.bermudaGroup.children[i];
      if (ch.userData?.editorSelectable && isEffectivelyVisible(ch)) {
        box.setFromObject(ch);
        box.getSize(sz);
        const label = String(ch.userData?.editorLabel || ch.name);
        if (!onlyHollowShells && (!q || label.toLowerCase().includes(q))) {
          out.push({
            uuid: ch.uuid,
            name: ch.name,
            label,
            category: String(ch.userData?.editorCategory || 'interactive'),
            isHollowShell: false,
            isEnterableBuilding: false,
            isPlaced: false,
            position: {
              x: Number(ch.position.x.toFixed(1)),
              y: Number(ch.position.y.toFixed(1)),
              z: Number(ch.position.z.toFixed(1)),
            },
            dimensions: {
              w: Number(sz.x.toFixed(1)),
              h: Number(sz.y.toFixed(1)),
              d: Number(sz.z.toFixed(1)),
            },
          });
        }
      }
    }

    return out.slice(0, 320);
  }

  private buildSelectedInfo(): EditorSelectedInfo | null {
    if (!this.selectedObj || !isEffectivelyVisible(this.selectedObj)) return null;
    const o = this.selectedObj;
    o.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(o);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      uuid: o.uuid,
      name: o.name,
      label: String(
        o.userData?.editorLabel ||
          (o.name ? formatCleanAssetLabel(o.name, 'Objeto Selecionado') : 'Objeto Selecionado'),
      ),
      category: String(o.userData?.editorCategory || 'objeto'),
      isHollowShell: Boolean(o.userData?.isHollowShell),
      isEnterableBuilding: Boolean(o.userData?.isEnterableBuilding),
      protoId: o.userData?.protoId,
      assetId: o.userData?.assetId,
      position: {
        x: Number(o.position.x.toFixed(2)),
        y: Number(o.position.y.toFixed(2)),
        z: Number(o.position.z.toFixed(2)),
      },
      rotationDeg: {
        x: Number(THREE.MathUtils.radToDeg(o.rotation.x).toFixed(1)),
        y: Number(THREE.MathUtils.radToDeg(o.rotation.y).toFixed(1)),
        z: Number(THREE.MathUtils.radToDeg(o.rotation.z).toFixed(1)),
      },
      scale: {
        x: Number(o.scale.x.toFixed(2)),
        y: Number(o.scale.y.toFixed(2)),
        z: Number(o.scale.z.toFixed(2)),
      },
      dimensions: {
        w: Number(size.x.toFixed(2)),
        h: Number(size.y.toFixed(2)),
        d: Number(size.z.toFixed(2)),
      },
      visible: o.visible,
    };
  }

  public async exportCompleteMapGlb(filename = 'bermuda-editada.glb'): Promise<void> {
    if (this.isExporting) return;
    this.isExporting = true;
    this.setStatus('Exportando mapa completo em .GLB... aguarde alguns segundos.');

    try {
      const exportGroup = new THREE.Group();
      exportGroup.name = 'BermudaMapExport';

      const appendCleanClone = (source: THREE.Object3D | null) => {
        if (!source) return;
        const clone = source.clone(true);
        const toRemove: THREE.Object3D[] = [];
        clone.traverse((node) => {
          if (
            !node.visible ||
            node.userData?.editorHelper ||
            node.userData?.editorGhost ||
            node.userData?.isOceanSkirt
          ) {
            toRemove.push(node);
          }
        });
        toRemove.forEach((n) => n.parent?.remove(n));
        exportGroup.add(clone);
      };

      appendCleanClone(this.world.getBermudaModelRoot());
      appendCleanClone(this.world.editorPlacedGroup);
      for (let i = 0; i < this.world.bermudaGroup.children.length; i++) {
        const ch = this.world.bermudaGroup.children[i];
        if (ch.userData?.editorSelectable && ch.visible) {
          appendCleanClone(ch);
        }
      }

      const exporter = new GLTFExporter();
      const buffer = (await exporter.parseAsync(exportGroup, {
        binary: true,
        onlyVisible: true,
        embedImages: true,
      })) as ArrayBuffer;

      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      this.setStatus(`Download iniciado: ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`);
    } catch (err) {
      console.error('[MapEditor] Erro ao exportar GLB:', err);
      this.setStatus('Falha ao gerar arquivo .GLB do mapa.');
    } finally {
      this.isExporting = false;
      this.onUpdate();
    }
  }

  private collectCustomAssetRecords(): SavedCustomAssetRecord[] {
    const customAssets: SavedCustomAssetRecord[] = [];
    this.catalog.forEach((def) => {
      if (def.isCustom && def.sourceBase64 && def.customKind) {
        customAssets.push({
          id: def.id,
          label: def.label,
          customKind: def.customKind,
          customImageShape: def.customImageShape,
          sourceBase64: def.sourceBase64,
        });
      }
    });
    return customAssets;
  }

  private async persistCustomAssetsNow(): Promise<void> {
    const records = this.collectCustomAssetRecords();
    await saveCustomAssetsToStorage(records);
    this.saveAutosaveQuiet();
  }

  public buildProjectData(includeCustomBase64 = true): MapEditorProjectData {
    this.assignPersistentKeys();
    const customAssets = includeCustomBase64 ? this.collectCustomAssetRecords() : [];

    const placedItems: SavedPlacedRecord[] = [];
    this.world.editorPlacedGroup.children.forEach((child) => {
      if (!child.visible || !child.userData?.assetId) return;
      placedItems.push({
        assetId: String(child.userData.assetId),
        label: String(child.userData.editorLabel || child.name),
        pos: [child.position.x, child.position.y, child.position.z],
        rot: [child.rotation.x, child.rotation.y, child.rotation.z],
        scale: [child.scale.x, child.scale.y, child.scale.z],
      });
    });

    const modifiedBuiltins: SavedBuiltinMod[] = [];
    this.modifiedBuiltinSet.forEach((obj) => {
      if (obj.userData?.editorPromoted) return;
      const key = String(obj.userData?.persistentKey || obj.name || '');
      if (!key) return;
      modifiedBuiltins.push({
        key,
        name: obj.name || key,
        visible: obj.visible,
        pos: [obj.position.x, obj.position.y, obj.position.z],
        rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z],
        scale: [obj.scale.x, obj.scale.y, obj.scale.z],
      });
    });

    const promotedInstanced: SavedPromotedInstancedRecord[] = this.promotedRecords.map((rec) => ({
      instName: rec.instName,
      instanceId: rec.instanceId,
      newName: rec.mesh.name,
      visible: rec.mesh.visible,
      pos: [rec.mesh.position.x, rec.mesh.position.y, rec.mesh.position.z],
      rot: [rec.mesh.rotation.x, rec.mesh.rotation.y, rec.mesh.rotation.z],
      scale: [rec.mesh.scale.x, rec.mesh.scale.y, rec.mesh.scale.z],
    }));

    const terrainDeltas: SavedTerrainMeshDelta[] = [];
    this.modifiedTerrainMeshes.forEach((mesh) => {
      const pos = mesh.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
      if (!pos || !mesh.name) return;
      const orig = this.originalTerrainY.get(mesh);
      const indices: number[] = [];
      const yValues: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const curY = pos.getY(i);
        if (!orig || Math.abs(curY - orig[i]) > 0.004) {
          indices.push(i);
          yValues.push(Number(curY.toFixed(3)));
        }
      }
      if (indices.length > 0) {
        terrainDeltas.push({ meshName: mesh.name, indices, yValues });
      }
    });

    return {
      version: 2,
      savedAt: new Date().toISOString(),
      customAssets,
      placedItems,
      modifiedBuiltins,
      promotedInstanced,
      terrainAutoFixed: this.terrainAutoFixed,
      terrainDeltas,
    };
  }

  public downloadProjectJson(filename = 'projeto-bermuda-editor.json'): void {
    const data = this.buildProjectData(true);
    const json = JSON.stringify(data);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.setStatus(`Projeto salvo como ${filename}!`);
  }

  public saveNow(): void {
    void this.persistCustomAssetsNow().then(() => {
      this.setStatus('Assets e progresso salvos no navegador (localStorage)!');
    });
  }

  public saveAutosaveQuiet(): void {
    try {
      const data = this.buildProjectData(false);
      const ok = saveProjectToLocalStorage(data);
      if (ok) {
        this.lastSavedAt = new Date().toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        this.onUpdate();
      }
    } catch {
      // Ignore storage quota overflow
    }
  }

  public async waitForRestore(): Promise<void> {
    if (this.storageRestorePromise) {
      await this.storageRestorePromise;
    }
  }

  public async restoreFromBrowserStorage(): Promise<void> {
    if (this.storageRestoreStarted) {
      return this.waitForRestore();
    }
    this.storageRestoreStarted = true;
    const work = (async () => {
      try {
        this.ensureCatalog();
        this.assignPersistentKeys();
        const savedCustom = await loadCustomAssetsFromStorage();
        const savedProj = loadProjectFromLocalStorage();

        // Merge any legacy customAssets inside AUTOSAVE_KEY if present
        const allCustom: SavedCustomAssetRecord[] = [...savedCustom];
        const seenCustomIds = new Set(allCustom.map((c) => c.id));
        if (savedProj?.customAssets) {
          for (const legacy of savedProj.customAssets) {
            if (legacy?.id && !seenCustomIds.has(legacy.id) && legacy.sourceBase64) {
              allCustom.push(legacy);
              seenCustomIds.add(legacy.id);
            }
          }
        }

        let restoredCustomCount = 0;
        for (const rec of allCustom) {
          if (this.catalogById.has(rec.id)) continue;
          let def: EditorAssetDef | null = null;
          if (rec.customKind === 'glb') {
            def = await createCustomGlbAssetFromBuffer(
              base64ToArrayBuffer(rec.sourceBase64),
              rec.label,
              rec.id,
              true,
            );
            this.thumbRenderer.renderAssetThumbnail(this.renderer, def);
          } else if (rec.customKind === 'image') {
            def = await createCustomImageAssetFromDataUrl(
              rec.sourceBase64,
              rec.label,
              rec.customImageShape ?? 'panel',
              rec.id,
            );
          }
          if (def) {
            this.catalog.unshift(def);
            this.catalogById.set(def.id, def);
            restoredCustomCount++;
          }
        }

        if (savedProj) {
          await this.applyProjectData(savedProj, true);
          this.lastSavedAt = new Date(savedProj.savedAt).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          const totalItems =
            (savedProj.placedItems?.length || 0) +
            (savedProj.modifiedBuiltins?.length || 0) +
            (savedProj.promotedInstanced?.length || 0) +
            restoredCustomCount;
          if (totalItems > 0 || savedProj.terrainAutoFixed || (savedProj.terrainDeltas?.length || 0) > 0) {
            this.setStatus(
              `Progresso restaurado do navegador (${restoredCustomCount} uploads, ${savedProj.placedItems?.length || 0} itens)!`,
              4200,
            );
          }
        } else if (restoredCustomCount > 0) {
          this.setStatus(`${restoredCustomCount} assets salvos restaurados!`, 3400);
        }
        this.onUpdate();
      } catch (err) {
        console.warn('[MapEditor] Falha ao restaurar autosave:', err);
      }
    })();
    this.storageRestorePromise = work;
    return work;
  }

  public async resetAllSavedProgress(): Promise<void> {
    await clearAllEditorStorage();
    this.lastSavedAt = null;
    this.selectObject(null);
    this.world.editorPlacedGroup.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    // Remove custom assets from catalog
    this.catalog = this.catalog.filter((c) => !c.isCustom);
    this.catalogById.clear();
    this.catalog.forEach((c) => this.catalogById.set(c.id, c));
    this.world.rebuildBermudaCollisionAndMinimap();
    this.setStatus('Dados salvos limpos! Recarregue a página se quiser restaurar o mapa base original.');
    this.onUpdate();
  }

  public async loadProjectJson(rawJson: string): Promise<void> {
    try {
      this.ensureCatalog();
      this.assignPersistentKeys();
      const data = JSON.parse(rawJson) as MapEditorProjectData;
      if (!data || (data.version !== 1 && data.version !== 2)) {
        this.setStatus('Arquivo de projeto inválido.');
        return;
      }
      await this.applyProjectData(data, false);
      await this.persistCustomAssetsNow();
      this.setStatus('Projeto carregado, salvo no navegador e colisões reconstruídas!');
    } catch (err) {
      console.error('[MapEditor] Falha ao carregar projeto:', err);
      this.setStatus('Erro ao abrir projeto JSON.');
    }
  }

  private async applyProjectData(data: MapEditorProjectData, skipCustomLoad: boolean): Promise<void> {
    if (!skipCustomLoad) {
      for (const rec of data.customAssets || []) {
        if (this.catalogById.has(rec.id)) continue;
        let def: EditorAssetDef | null = null;
        if (rec.customKind === 'glb') {
          def = await createCustomGlbAssetFromBuffer(
            base64ToArrayBuffer(rec.sourceBase64),
            rec.label,
            rec.id,
            true,
          );
          this.thumbRenderer.renderAssetThumbnail(this.renderer, def);
        } else if (rec.customKind === 'image') {
          def = await createCustomImageAssetFromDataUrl(
            rec.sourceBase64,
            rec.label,
            rec.customImageShape ?? 'panel',
            rec.id,
          );
        }
        if (def) {
          this.catalog.unshift(def);
          this.catalogById.set(def.id, def);
        }
      }
    }

    // 2. Restore placed items
    this.selectObject(null);
    this.world.editorPlacedGroup.clear();
    for (const p of data.placedItems || []) {
      const def = this.catalogById.get(p.assetId);
      if (!def) continue;
      const obj = def.createInstance();
      obj.name = `EditorPlaced_${this.placedUidSeq++}_${def.label.replace(/\s+/g, '_')}`;
      obj.position.set(p.pos[0], p.pos[1], p.pos[2]);
      obj.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
      obj.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      obj.userData = {
        ...obj.userData,
        editorSelectable: true,
        editorPlaced: true,
        assetId: def.id,
        editorLabel: def.label,
        editorCategory: def.category,
        isEnterableBuilding: Boolean(def.isEnterable),
        isHollowShell: false,
        noInstanceBatch: true,
      };
      this.world.editorPlacedGroup.add(obj);
      obj.updateMatrixWorld(true);
    }

    // 3. Apply promoted instanced items
    const bermudaRoot = this.world.getBermudaModelRoot();
    if (bermudaRoot && Array.isArray(data.promotedInstanced) && data.promotedInstanced.length > 0) {
      const instByName = new Map<string, THREE.InstancedMesh>();
      bermudaRoot.traverse((n) => {
        if ((n as THREE.InstancedMesh).isInstancedMesh && n.name) {
          instByName.set(n.name, n as THREE.InstancedMesh);
        }
      });
      for (const pr of data.promotedInstanced) {
        const inst = instByName.get(pr.instName);
        if (!inst) continue;
        const promoted = this.promoteInstancedHitToEditableMesh(inst, pr.instanceId, pr.newName);
        promoted.visible = pr.visible;
        promoted.userData.editorDeleted = !pr.visible;
        promoted.position.set(pr.pos[0], pr.pos[1], pr.pos[2]);
        promoted.rotation.set(pr.rot[0], pr.rot[1], pr.rot[2]);
        promoted.scale.set(pr.scale[0], pr.scale[1], pr.scale[2]);
        promoted.updateMatrixWorld(true);
      }
    }

    // 4. Apply modified builtins
    if (bermudaRoot && Array.isArray(data.modifiedBuiltins)) {
      const byKey = new Map<string, THREE.Object3D>();
      const byName = new Map<string, THREE.Object3D>();
      bermudaRoot.traverse((n) => {
        if (n.userData?.persistentKey) byKey.set(String(n.userData.persistentKey), n);
        if (n.name) byName.set(n.name, n);
      });
      this.world.bermudaGroup.children.forEach((n) => {
        if (n.userData?.persistentKey) byKey.set(String(n.userData.persistentKey), n);
        if (n.name) byName.set(n.name, n);
      });
      data.modifiedBuiltins.forEach((mod) => {
        const key = (mod as SavedBuiltinMod).key || mod.name;
        const target = byKey.get(key) || byName.get(mod.name);
        if (target) {
          ensureLocalBottomCenterPivot(target);
          target.visible = mod.visible;
          target.userData.editorDeleted = !mod.visible;
          target.position.set(mod.pos[0], mod.pos[1], mod.pos[2]);
          target.rotation.set(mod.rot[0], mod.rot[1], mod.rot[2]);
          target.scale.set(mod.scale[0], mod.scale[1], mod.scale[2]);
          target.updateMatrixWorld(true);
          this.modifiedBuiltinSet.add(target);
        }
      });
    }

    // 5. Re-run global terrain fix if enabled previously, then apply manual terrain vertex deltas
    if (data.terrainAutoFixed) {
      this.autoFixTerrainUndulations(true);
    }
    if (bermudaRoot && Array.isArray(data.terrainDeltas)) {
      const meshByName = new Map<string, THREE.Mesh>();
      bermudaRoot.traverse((n) => {
        if ((n as THREE.Mesh).isMesh && n.name) meshByName.set(n.name, n as THREE.Mesh);
      });
      data.terrainDeltas.forEach((td) => {
        const m = meshByName.get(td.meshName);
        const pos = m?.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
        if (!m || !pos) return;
        this.snapshotOriginalTerrain(m);
        for (let i = 0; i < td.indices.length; i++) {
          const idx = td.indices[i];
          if (idx < pos.count) pos.setY(idx, td.yValues[i]);
        }
        pos.needsUpdate = true;
        m.geometry.computeVertexNormals();
        m.geometry.computeBoundingBox();
        m.geometry.computeBoundingSphere();
        this.modifiedTerrainMeshes.add(m);
      });
    }

    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.terrainCache = null;
    this.world.rebuildBermudaCollisionAndMinimap();
    this.selectObject(null);
  }
}
