import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MinimapBuilding } from './types';

export const BERMUDA_GLB_SCALE = 5.0;
export const BERMUDA_HANGAR_REL_SCALE = 0.748236;
export const BERMUDA_GLB_OFFSET_X = 500.0;
export const BERMUDA_GLB_OFFSET_Z = 97.1;
export const BERMUDA_2_SCALE = 13.35;
export const BERMUDA_2_OFFSET_X = 29.53;
export const BERMUDA_2_OFFSET_Y = -11.47;
export const BERMUDA_2_OFFSET_Z = 155.25;
export const BERMUDA_GLB_WATER_Y = -2.2;
export const BERMUDA_GLB_MAP_RANGE = 980;
const HANGAR_REMOTE_URL = 'https://kalidade-br.github.io/freefire-2017/bermuda/hangar.glb';
const BERMUDA_2_REMOTE_URL = 'https://kalidade-br.github.io/freefire-2017/bermuda/bermuda_2.glb';

export interface BuildingPrototype {
  id: string;
  label: string;
  shortW: number;
  longD: number;
  h: number;
  group: THREE.Group;
}

export interface ExternalWorldAssets {
  airplaneTemplate: THREE.Group | null;
  lobbyTemplate: THREE.Group | null;
  gladiadoresTemplate: THREE.Group | null;
  bermudaTemplate: THREE.Group | null;
  buildingPrototypes: Map<string, BuildingPrototype>;
  rawBermuda: THREE.Group | null;
  rawHangar: THREE.Group | null;
}

interface SpecGlossExtension {
  diffuseFactor?: [number, number, number, number];
  diffuseTexture?: { index: number; texCoord?: number };
  specularFactor?: [number, number, number];
  glossinessFactor?: number;
}

export function registerSpecGlossPlugin(loader: GLTFLoader): void {
  loader.register((parser: GLTFParser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    getMaterialType: (materialIndex: number) => {
      const matDef = parser.json.materials?.[materialIndex];
      if (matDef?.extensions?.KHR_materials_pbrSpecularGlossiness) {
        return THREE.MeshStandardMaterial;
      }
      return null;
    },
    extendMaterialParams: async (
      materialIndex: number,
      materialParams: Record<string, unknown>,
    ) => {
      const matDef = parser.json.materials?.[materialIndex];
      const ext = matDef?.extensions?.KHR_materials_pbrSpecularGlossiness as
        | SpecGlossExtension
        | undefined;
      if (!ext) return null;

      if (Array.isArray(ext.diffuseFactor)) {
        const [r, g, b, a] = ext.diffuseFactor;
        materialParams.color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
        if (a < 1) {
          materialParams.opacity = a;
          materialParams.transparent = true;
        }
      }

      const gloss = typeof ext.glossinessFactor === 'number' ? ext.glossinessFactor : 0.35;
      materialParams.roughness = THREE.MathUtils.clamp(1 - gloss, 0.15, 0.92);
      const specMax = Array.isArray(ext.specularFactor)
        ? Math.max(ext.specularFactor[0], ext.specularFactor[1], ext.specularFactor[2])
        : 0.25;
      materialParams.metalness = THREE.MathUtils.clamp(specMax * 0.35, 0.02, 0.45);

      if (ext.diffuseTexture) {
        await parser.assignTexture(
          materialParams,
          'map',
          ext.diffuseTexture,
          THREE.SRGBColorSpace,
        );
      }
      return undefined;
    },
  }));
}

let cachedAssets: ExternalWorldAssets | null = null;
let loadPromise: Promise<ExternalWorldAssets> | null = null;

export function getExternalWorldAssets(): ExternalWorldAssets | null {
  return cachedAssets;
}

function loadGlbScene(loader: GLTFLoader, url: string): Promise<THREE.Group | null> {
  return new Promise((resolve) => {
    loader.load(
      url,
      (gltf) => {
        resolve(gltf.scene);
      },
      undefined,
      () => {
        resolve(null);
      },
    );
  });
}

const FOLIAGE_MAT_RE =
  /grass|foliage|leave|leaf|leaves|plant_01|bush|tree|palm|shrub|vine|fern/i;
const SOLID_MESH_RE =
  /terrain|ground|highway|airport_road|p_road|road|runway|trunk|bark|building|house|wall|floor|bridge|platform|hangar|rockwall|neoparadise/i;

function prepareGlbMaterial(
  mat: THREE.Material,
  meshName: string,
  solidCache: Map<THREE.Material, THREE.Material>,
  foliageCache: Map<THREE.Material, THREE.Material>,
): THREE.Material {
  const isFoliage =
    !SOLID_MESH_RE.test(meshName) &&
    (FOLIAGE_MAT_RE.test(meshName) ||
      (!/^others_props_/i.test(mat.name) && FOLIAGE_MAT_RE.test(mat.name)));

  const targetCache = isFoliage ? foliageCache : solidCache;
  const cached = targetCache.get(mat);
  if (cached) return cached;

  const pbr = mat as THREE.MeshStandardMaterial;
  const map = pbr.map ?? null;
  if (map) {
    if (map.colorSpace !== THREE.SRGBColorSpace) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.needsUpdate = true;
    }
  }
  if (pbr.emissiveMap && pbr.emissiveMap.colorSpace !== THREE.SRGBColorSpace) {
    pbr.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    pbr.emissiveMap.needsUpdate = true;
  }

  if (
    !map &&
    !mat.vertexColors &&
    /trunk|bark/i.test(`${mat.name} ${meshName}`) &&
    pbr.color &&
    pbr.color.getHex() === 0xffffff
  ) {
    pbr.color.setHex(0x634832);
  }

  if (isFoliage) {
    const basicMat = new THREE.MeshBasicMaterial({
      name: mat.name,
      color: pbr.color ? pbr.color.clone() : new THREE.Color(0xffffff),
      map,
      transparent: mat.transparent,
      opacity: mat.opacity,
      alphaTest: mat.alphaTest,
      side: mat.side,
      vertexColors: mat.vertexColors,
    });
    foliageCache.set(mat, basicMat);
    return basicMat;
  }

  solidCache.set(mat, mat);
  return mat;
}

function prepareModelMaterials(
  root: THREE.Group,
  _castShadow: boolean,
  _receiveShadow: boolean,
  options?: { hideWatermark?: boolean },
): void {
  const solidCache = new Map<THREE.Material, THREE.Material>();
  const foliageCache = new Map<THREE.Material, THREE.Material>();
  root.traverse((node) => {
    if (options?.hideWatermark && /^Text_Material/i.test(node.name)) {
      node.visible = false;
      return;
    }
    if ((node as THREE.Mesh).isMesh) {
      const mesh = node as THREE.Mesh;
      if (options?.hideWatermark && /^Text_Material/i.test(mesh.name)) {
        mesh.visible = false;
        return;
      }
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      if (Array.isArray(mesh.material)) {
        for (let i = 0; i < mesh.material.length; i++) {
          const mat = mesh.material[i];
          if (!mat) continue;
          if (options?.hideWatermark && /^Text_Material/i.test(mat.name)) {
            mesh.visible = false;
          }
          mesh.material[i] = prepareGlbMaterial(mat, mesh.name, solidCache, foliageCache);
        }
      } else if (mesh.material) {
        if (options?.hideWatermark && /^Text_Material/i.test(mesh.material.name)) {
          mesh.visible = false;
        }
        mesh.material = prepareGlbMaterial(mesh.material, mesh.name, solidCache, foliageCache);
      }
    }
  });
}

interface MeshWorldBounds {
  mesh: THREE.Mesh;
  cx: number;
  cy: number;
  cz: number;
  sx: number;
  sy: number;
  sz: number;
  minY: number;
  maxY: number;
  isLod1: boolean;
}

function collectMeshWorldBounds(root: THREE.Object3D): MeshWorldBounds[] {
  root.updateMatrixWorld(true);
  const out: MeshWorldBounds[] = [];
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();

  root.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.Mesh;
    if (!mesh.visible) return;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) return;

    box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
    box.getCenter(center);
    box.getSize(size);
    out.push({
      mesh,
      cx: center.x,
      cy: center.y,
      cz: center.z,
      sx: size.x,
      sy: size.y,
      sz: size.z,
      minY: box.min.y,
      maxY: box.max.y,
      isLod1: /_LOD1\b|\bLOD1\b/i.test(mesh.name),
    });
  });

  return out;
}

function cleanupAndAlignHangarModel(
  rawBermuda: THREE.Group | null,
  rawHangar: THREE.Group,
): void {
  rawHangar.scale.setScalar(BERMUDA_GLB_SCALE * BERMUDA_HANGAR_REL_SCALE);
  rawHangar.position.set(BERMUDA_GLB_OFFSET_X, 0, BERMUDA_GLB_OFFSET_Z);
  rawHangar.updateMatrixWorld(true);

  const bermudaBounds = rawBermuda ? collectMeshWorldBounds(rawBermuda) : [];
  const hangarBounds = collectMeshWorldBounds(rawHangar);

  // Spatial bucket by 10m XZ cell to deduplicate 182 overlapping meshes in O(N)
  const bGrid = new Map<string, MeshWorldBounds[]>();
  const cellKey = (x: number, z: number) => `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
  for (let i = 0; i < bermudaBounds.length; i++) {
    const b = bermudaBounds[i];
    const k = cellKey(b.cx, b.cz);
    let list = bGrid.get(k);
    if (!list) {
      list = [];
      bGrid.set(k, list);
    }
    list.push(b);
  }

  const removed = new Set<THREE.Mesh>();

  // 1. Remove meshes in hangar.glb that already exist at exact world position/size in bermuda.glb
  for (let i = 0; i < hangarBounds.length; i++) {
    const h = hangarBounds[i];
    const ix = Math.floor(h.cx / 10);
    const iz = Math.floor(h.cz / 10);
    let matched = false;
    for (let ox = -1; ox <= 1 && !matched; ox++) {
      for (let oz = -1; oz <= 1 && !matched; oz++) {
        const list = bGrid.get(`${ix + ox},${iz + oz}`);
        if (!list) continue;
        for (let j = 0; j < list.length; j++) {
          const b = list[j];
          if (
            Math.hypot(h.cx - b.cx, h.cz - b.cz) < 2.2 &&
            Math.abs(h.cy - b.cy) < 1.4 &&
            Math.max(Math.abs(h.sx - b.sx), Math.abs(h.sy - b.sy), Math.abs(h.sz - b.sz)) < 2.4
          ) {
            matched = true;
            break;
          }
        }
      }
    }
    if (matched) {
      removed.add(h.mesh);
    }
  }

  // 2. Remove redundant _LOD1 meshes in hangar.glb when a surviving non-LOD1 sibling sits on the same spot
  const hSolidGrid = new Map<string, MeshWorldBounds[]>();
  for (let i = 0; i < hangarBounds.length; i++) {
    const h = hangarBounds[i];
    if (removed.has(h.mesh) || h.isLod1) continue;
    const k = cellKey(h.cx, h.cz);
    let list = hSolidGrid.get(k);
    if (!list) {
      list = [];
      hSolidGrid.set(k, list);
    }
    list.push(h);
  }

  for (let i = 0; i < hangarBounds.length; i++) {
    const h = hangarBounds[i];
    if (removed.has(h.mesh) || !h.isLod1) continue;
    const ix = Math.floor(h.cx / 10);
    const iz = Math.floor(h.cz / 10);
    let hasSibling = false;
    for (let ox = -1; ox <= 1 && !hasSibling; ox++) {
      for (let oz = -1; oz <= 1 && !hasSibling; oz++) {
        const list = hSolidGrid.get(`${ix + ox},${iz + oz}`);
        if (!list) continue;
        for (let j = 0; j < list.length; j++) {
          const s = list[j];
          if (
            Math.hypot(h.cx - s.cx, h.cz - s.cz) < 1.2 &&
            Math.abs(h.cy - s.cy) < 0.8 &&
            Math.max(Math.abs(h.sx - s.sx), Math.abs(h.sy - s.sy), Math.abs(h.sz - s.sz)) < 1.5
          ) {
            hasSibling = true;
            break;
          }
        }
      }
    }
    if (hasSibling) {
      removed.add(h.mesh);
    }
  }

  // 3. Apply removals & eliminate coplanar/floating tarmac/floor slabs
  const worldScale = new THREE.Vector3();
  const FLAT_TARMAC_RE = /^(L_Floor2|Floor\.|ground\.)/i;
  const bhBaseGrid = new SimpleTriGrid2D(16);
  if (rawBermuda) {
    for (let i = 0; i < bermudaBounds.length; i++) {
      if (/Main_Large_Terrain/i.test(bermudaBounds[i].mesh.name)) {
        bhBaseGrid.addMesh(bermudaBounds[i].mesh);
      }
    }
  }
  for (let i = 0; i < hangarBounds.length; i++) {
    const h = hangarBounds[i];
    if (removed.has(h.mesh)) {
      h.mesh.visible = false;
      h.mesh.parent?.remove(h.mesh);
      continue;
    }
    if (FLAT_TARMAC_RE.test(h.mesh.name) && h.sy < 1.2) {
      // Remove or flush-align flat tarmac pads that float above Main_Large_Terrain
      const terrY = bhBaseGrid.sampleMaxY(h.cx, h.cz);
      if (terrY !== null && h.maxY > terrY + 0.45 && /^ground\./i.test(h.mesh.name)) {
        h.mesh.visible = false;
        h.mesh.parent?.remove(h.mesh);
        continue;
      }
      if (h.maxY >= -0.06 && h.maxY <= 0.12) {
        h.mesh.getWorldScale(worldScale);
        const liftLocal = 0.025 / Math.max(0.0001, worldScale.y);
        h.mesh.position.y += liftLocal;
      }
      const applyPadOffset = (mat: THREE.Material) => {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -1;
      };
      if (Array.isArray(h.mesh.material)) h.mesh.material.forEach(applyPadOffset);
      else if (h.mesh.material) applyPadOffset(h.mesh.material);
    }
  }

  rawHangar.updateMatrixWorld(true);
}

export interface BuildingPrototypeSpec {
  id: string;
  label: string;
  anchorRe: RegExp;
  shortW: number;
  longD: number;
  h: number;
}

export const BUILDING_PROTOTYPE_SPECS: BuildingPrototypeSpec[] = [
  { id: 'casagod_peak', label: 'Casarão Peak (2 Andares)', anchorRe: /^wall\.042_wood_house_01_D\.068/i, shortW: 16.9, longD: 26.6, h: 10.6 },
  { id: 'galpao_mill', label: 'Galpão Mill (Grande)', anchorRe: /^building_LOD0\.000_metal_01_D\.013/i, shortW: 33.5, longD: 36.3, h: 14.5 },
  { id: 'galpao_metal', label: 'Galpão Metálico', anchorRe: /^building_LOD0\.001_metal_01_D\.018/i, shortW: 33.6, longD: 36.4, h: 14.5 },
  { id: 'small_hangar', label: 'Hangar Aeroporto', anchorRe: /^small_hangar_L_small hangar/i, shortW: 27.2, longD: 38.1, h: 11.8 },
  { id: 'building_kota', label: 'Mansão Kota Tua', anchorRe: /^building\.004_wood_house_01_D\.103/i, shortW: 11.1, longD: 28.7, h: 9.1 },
  { id: 'house_school', label: 'Escola / Hall 2 Andares', anchorRe: /^house\.011_wood_house_01_D\.061/i, shortW: 14.5, longD: 19.6, h: 9.2 },
  { id: 'casa_l', label: 'Casa L Clássica', anchorRe: /^CommonBuilding_House_D_LOD0\.001/i, shortW: 14.8, longD: 22.7, h: 5.9 },
  { id: 'sobrado_f', label: 'Sobrado F (2 Andares)', anchorRe: /^CommonBuilding_House_F_B\.005/i, shortW: 15.5, longD: 15.5, h: 8.3 },
  { id: 'house_c', label: 'Casa C Concreto', anchorRe: /^Common_HouseC_LOD0_concrete/i, shortW: 13.7, longD: 13.7, h: 6.2 },
  { id: 'house_b', label: 'Casa B Residencial', anchorRe: /^Common_HouseB_LOD0\.005/i, shortW: 13.7, longD: 14.0, h: 5.2 },
  { id: 'house_single', label: 'Casa Simples', anchorRe: /^house\.005/i, shortW: 6.9, longD: 12.8, h: 5.8 },
  { id: 'house_wood_sq', label: 'Casa Madeira Larga', anchorRe: /^house\.008_wood_house_01_D\.060/i, shortW: 7.0, longD: 12.9, h: 5.8 },
  { id: 'house_wood_narrow', label: 'Casa Madeira Estreita', anchorRe: /^house\.012_wood_house_01_D\.060/i, shortW: 6.8, longD: 12.8, h: 5.8 },
  { id: 'house_rimnam', label: 'Casa Palafita Rim Nam', anchorRe: /^House\.002_wood/i, shortW: 6.5, longD: 7.0, h: 5.8 },
  { id: 'building_b', label: 'Prédio B (2 Andares)', anchorRe: /^Building_B_LOD0\.001_metal/i, shortW: 7.8, longD: 10.8, h: 10.5 },
  { id: 'building_damage', label: 'Casa Danificada', anchorRe: /^Building_Damage_02_LOD0\.000/i, shortW: 11.5, longD: 12.4, h: 5.5 },
  { id: 'hangar_sq', label: 'Hangar Quadrado', anchorRe: /^Hangar\.001_metal_01_D/i, shortW: 6.2, longD: 11.9, h: 6.8 },
  { id: 'warehouse', label: 'Armazém Warehouse', anchorRe: /^Warehouse_LOD0_M/i, shortW: 14.5, longD: 17.0, h: 5.2 },
  { id: 'garage', label: 'Garagem', anchorRe: /^Garage\.024/i, shortW: 10.2, longD: 15.9, h: 3.8 },
  { id: 'mesh_shed', label: 'Galpão Aberto', anchorRe: /^Mesh Object_con03_d_0/i, shortW: 9.4, longD: 14.6, h: 3.1 },
  { id: 'tent_interior', label: 'Tenda Militar', anchorRe: /^Tent1_interior_LOD0\.002/i, shortW: 8.2, longD: 10.8, h: 3.3 },
  { id: 'petrol', label: 'Posto de Gasolina', anchorRe: /^Petrol_Station_LOD0\.000/i, shortW: 7.3, longD: 8.2, h: 3.7 },
  { id: 'watchtower', label: 'Guarita Watchtower', anchorRe: /^Tower_LOD0_concrete_wall_05_D/i, shortW: 4.4, longD: 5.8, h: 13.7 },
  { id: 'logcabin', label: 'Cabana de Madeira', anchorRe: /^Logcabin_LOD0\.002_wood/i, shortW: 5.8, longD: 6.3, h: 3.3 },
  { id: 'outpost', label: 'Posto Avançado', anchorRe: /^Military outpost_LOD0\.001/i, shortW: 5.0, longD: 5.4, h: 6.4 },
  { id: 'enterance', label: 'Portaria Metálica', anchorRe: /^enterance_house_metal/i, shortW: 3.6, longD: 5.4, h: 2.8 },
  { id: 'building_office', label: 'Escritório Compacto', anchorRe: /^Building_office_LOD0\.002_metal/i, shortW: 2.6, longD: 5.0, h: 2.9 },
  { id: 'ind3', label: 'Galpão Industrial 3', anchorRe: /^ind3_building4_concrete_wall_04/i, shortW: 9.4, longD: 23.8, h: 6.6 },
  { id: 'building_ind28', label: 'Fábrica Ind28', anchorRe: /^building\.005_concrete/i, shortW: 18.4, longD: 24.2, h: 5.8 },
  { id: 'building_tower', label: 'Torre Industrial', anchorRe: /^Building_LOD0\.003_metal/i, shortW: 9.0, longD: 10.5, h: 10.4 },
  { id: 'hangar01', label: 'Hangar 01', anchorRe: /^Hangar01\.004/i, shortW: 15.9, longD: 25.5, h: 7.9 },
];

export function getBuildingDisplayName(id: string): string {
  return BUILDING_PROTOTYPE_SPECS.find((s) => s.id === id)?.label ?? id;
}

const PROTO_EXCLUDE_RE =
  /terrain|highway|airport_road|p_road|road|runway|unsurfacedroad|tree|palm|pine|leaf|leave|trunk|grass|bush|shrub|vine|fern|fence|sandbag|lamp|vehicle|stone bridge|bridge|water|sea|ocean|Text_Material|L_DTS_CementFactory_ground|L_Mast1|S_Locker|S_Wooden_box|S_PF_Cargo|WeaponBox|Palette|Box001|Cargo_container|Oil_tank|PvP_Bio|L_ind3_electricbox|TrashBin|L_UNIConcrete_wall_v1|L_UNIConcrete_fence_v1|L_Concrete_fence|L_fence_b|fenceMetalLow/i;

function computeMeshObbXZ(
  meshes: THREE.Mesh[],
): { cx: number; cz: number; shortW: number; longD: number; longYaw: number; minY: number; maxY: number } {
  const pts: number[] = [];
  let minY = Infinity;
  let maxY = -Infinity;
  const v = new THREE.Vector3();

  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    const geo = m.geometry as THREE.BufferGeometry | undefined;
    const pos = geo?.attributes?.position;
    if (!pos) continue;
    const step = pos.count > 1800 ? Math.ceil(pos.count / 900) : 1;
    for (let k = 0; k < pos.count; k += step) {
      v.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld);
      pts.push(v.x, v.z);
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }

  return computePointsObbXZ(pts, minY, maxY);
}

function computePointsObbXZ(
  ptsXZ: number[],
  minY: number,
  maxY: number,
): { cx: number; cz: number; shortW: number; longD: number; longYaw: number; minY: number; maxY: number } {
  let bestArea = Infinity;
  let bestW = 1;
  let bestD = 1;
  let bestAng = 0;
  let bestCx = 0;
  let bestCz = 0;

  for (let deg = 0; deg < 90; deg += 2) {
    const a = (deg * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < ptsXZ.length; i += 2) {
      const px = ptsXZ[i];
      const pz = ptsXZ[i + 1];
      const u = px * ca + pz * sa;
      const v = -px * sa + pz * ca;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const uSpan = maxU - minU;
    const vSpan = maxV - minV;
    const area = uSpan * vSpan;
    if (area < bestArea) {
      bestArea = area;
      bestW = uSpan;
      bestD = vSpan;
      bestAng = a;
      const cu = (minU + maxU) * 0.5;
      const cv = (minV + maxV) * 0.5;
      bestCx = cu * ca - cv * sa;
      bestCz = cu * sa + cv * ca;
    }
  }

  // Canonicalize so local +Z aligns with the longer horizontal axis (longD >= shortW).
  // Under Three.js rotation.y = theta, local (x, z) maps to:
  //   X = x*cos(theta) + z*sin(theta), Z = -x*sin(theta) + z*cos(theta)
  // Notice our U axis above is (cos(a), -sin(a))? Let's match exact Three.js rotation.y:
  // u = x*cos(a) + z*sin(a) corresponds to local X if rotation.y = -a!
  // Let's make longYaw exact for THREE.Object3D.rotation.y so local Z axis points along the long edge.
  let longYaw = -bestAng;
  let shortW = bestW;
  let longD = bestD;
  if (bestW > bestD) {
    shortW = bestD;
    longD = bestW;
    longYaw = -bestAng + Math.PI * 0.5;
  }

  return { cx: bestCx, cz: bestCz, shortW, longD, longYaw, minY, maxY };
}

function extractInteriorBuildingPrototypes(
  sources: Array<THREE.Group | null>,
): Map<string, BuildingPrototype> {
  const protos = new Map<string, BuildingPrototype>();
  const allBounds: Array<{ source: THREE.Group; info: MeshWorldBounds }> = [];

  for (let s = 0; s < sources.length; s++) {
    const src = sources[s];
    if (!src) continue;
    const list = collectMeshWorldBounds(src);
    for (let i = 0; i < list.length; i++) {
      allBounds.push({ source: src, info: list[i] });
    }
  }

  const invMat = new THREE.Matrix4();
  const rotMat = new THREE.Matrix4();
  const transMat = new THREE.Matrix4();

  for (let s = 0; s < BUILDING_PROTOTYPE_SPECS.length; s++) {
    const spec = BUILDING_PROTOTYPE_SPECS[s];
    const anchorEntry = allBounds.find((b) => spec.anchorRe.test(b.info.mesh.name));
    if (!anchorEntry) continue;

    const anchor = anchorEntry.info;
    const obb = computeMeshObbXZ([anchor.mesh]);
    const cosL = Math.cos(obb.longYaw);
    const sinL = Math.sin(obb.longYaw);
    const padXZ = spec.id === 'tent_interior' || spec.id === 'building_office' || spec.id === 'watchtower' ? 0.55 : 2.0;
    const halfShort = obb.shortW * 0.5 + padXZ;
    const halfLong = obb.longD * 0.5 + padXZ;
    const maxDiag = Math.hypot(obb.shortW, obb.longD) + 6.5;
    const baseY = obb.minY;
    let clusterTopY = obb.maxY;

    const clusterMeshes: THREE.Mesh[] = [];
    const seenPositions: Array<{ cx: number; cy: number; cz: number; sx: number; sy: number; sz: number; isLod1: boolean }> = [];

    for (let i = 0; i < allBounds.length; i++) {
      const item = allBounds[i];
      if (item.source !== anchorEntry.source) continue;
      const b = item.info;
      if (b.mesh !== anchor.mesh) {
        if (PROTO_EXCLUDE_RE.test(b.mesh.name)) continue;
        if (spec.id !== 'building_office' && /^Building_office/i.test(b.mesh.name)) continue;
        if (spec.id !== 'logcabin' && /^Logcabin/i.test(b.mesh.name)) continue;
        if (spec.id !== 'watchtower' && /^Tower_LOD0/i.test(b.mesh.name)) continue;
        if (spec.id !== 'tent_interior' && /^(Tent1_interior|Cammo_tent)/i.test(b.mesh.name)) continue;
      }
      if (b.minY < baseY - 1.35 || b.maxY > obb.maxY + 4.5) continue;
      if (b.mesh !== anchor.mesh && Math.max(b.sx, b.sz) > maxDiag) continue;

      const dx = b.cx - obb.cx;
      const dz = b.cz - obb.cz;
      // Project into prototype canonical OBB frame (rotation.y = longYaw)
      const lx = dx * cosL - dz * sinL;
      const lz = dx * sinL + dz * cosL;
      if (Math.abs(lx) > halfShort || Math.abs(lz) > halfLong) continue;

      // Skip _LOD1 duplicates if a sibling is at the same spot
      if (b.isLod1) {
        const dup = seenPositions.some(
          (p) =>
            !p.isLod1 &&
            Math.hypot(p.cx - b.cx, p.cz - b.cz) < 0.8 &&
            Math.abs(p.cy - b.cy) < 0.6,
        );
        if (dup) continue;
      }
      seenPositions.push({ cx: b.cx, cy: b.cy, cz: b.cz, sx: b.sx, sy: b.sy, sz: b.sz, isLod1: b.isLod1 });
      clusterMeshes.push(b.mesh);
      if (b.maxY > clusterTopY) clusterTopY = b.maxY;
    }

    if (clusterMeshes.length === 0) continue;

    // Build normalized group centered at (0, 0, 0), floor base at y=0, rotated by -longYaw so long edge aligns with +Z
    const protoGroup = new THREE.Group();
    protoGroup.name = `Proto_${spec.id}`;
    transMat.makeTranslation(-obb.cx, -baseY, -obb.cz);
    rotMat.makeRotationY(-obb.longYaw);
    invMat.multiplyMatrices(rotMat, transMat);

    for (let i = 0; i < clusterMeshes.length; i++) {
      const srcMesh = clusterMeshes[i];
      const cloneMesh = new THREE.Mesh(srcMesh.geometry, srcMesh.material);
      cloneMesh.name = srcMesh.name;
      cloneMesh.castShadow = false;
      cloneMesh.receiveShadow = false;
      cloneMesh.frustumCulled = true;
      cloneMesh.matrixAutoUpdate = false;
      cloneMesh.matrix.multiplyMatrices(invMat, srcMesh.matrixWorld);
      cloneMesh.matrix.decompose(cloneMesh.position, cloneMesh.quaternion, cloneMesh.scale);
      cloneMesh.matrixAutoUpdate = true;
      protoGroup.add(cloneMesh);
    }

    protoGroup.updateMatrixWorld(true);
    protos.set(spec.id, {
      id: spec.id,
      label: spec.label,
      shortW: obb.shortW,
      longD: obb.longD,
      h: Math.max(spec.h, clusterTopY - baseY),
      group: protoGroup,
    });
  }

  return protos;
}

function matchBuildingPrototype(
  shortW: number,
  longD: number,
  h: number,
  cx: number,
  cz: number,
  compIdx: number,
  protos: Map<string, BuildingPrototype>,
): BuildingPrototype | null {
  const aspect = longD / Math.max(0.5, shortW);
  const spatialSeed = Math.abs(Math.round(cx * 0.17 + cz * 0.11));
  const pick = (ids: string[]): BuildingPrototype | null => {
    const avail = ids.filter((k) => protos.has(k));
    return avail.length > 0 ? protos.get(avail[(compIdx + spatialSeed) % avail.length])! : null;
  };

  // Accurate Bermuda zone classification (keeping Pochinok residential, Factory/Mars/Hangar/Shipyard industrial)
  const isIndustrialZone =
    (cx < -460 && cz < -180) || // Shipyard west docks
    (cx > -45 && cx < 380 && cz > 210 && cz < 520) || // Factory & Mars Electric strip
    (cx > 330 && cz > -60 && cz < 180) || // Hangar / Aeroporto
    (cx > 380 && cx < 565 && cz <= -60 && cz > -290) || // Mill industrial ridge
    (Math.abs(cx) < 160 && cz < -320); // Shipyard / Mill north
  const isTownCoastal = cx > 60 && cz > 520; // Sentosa & South coast
  const isWoodVillage =
    (cx > -320 && cx < -40 && cz > 30 && cz < 380) || // Pochinok & Katulistiwa
    (cx < -310 && cz > -200 && cz < 400) || // Rim Nam / Graveyard / West coast
    (cx >= 565 && cz < -40) || // Keraton East
    isTownCoastal;
  const isGraveyardZone = cx < -480 && cz > 60 && cz < 360;

  // Towering unique landmarks (>=23m above ground: Bimasakti/Radio towers, Power Plant, Dam, Observatorio Dome)
  if (h >= 23.0) return null;
  // Mega compounds (>42 x 48m: Radar Dome, Dam walls, Shipyard main dock) cannot be replaced by single houses
  if (longD > 48.0 || shortW > 42.0) return null;

  // 1. Giant Galpões & Hangars (19.5-42 x 30.5-48)
  if (longD >= 30.5 && shortW >= 19.5) {
    if (h >= 16.5 && shortW >= 26.0 && !isIndustrialZone && protos.has('casagod_peak')) {
      return protos.get('casagod_peak')!;
    }
    if (isIndustrialZone) {
      const m = pick(['small_hangar', 'galpao_mill', 'galpao_metal']);
      if (m) return m;
    }
    return pick(['galpao_mill', 'casagod_peak', 'galpao_metal']);
  }

  // 2. Large 2-Story Mansions, School-Sized Halls, & Hangars (15.5-29 x 22-30.5)
  if (longD >= 22.0 && shortW >= 15.5) {
    if (isIndustrialZone && h <= 5.5) {
      const lowInd = pick(['building_ind28', 'warehouse', 'tent_interior']);
      if (lowInd) return lowInd;
    }
    if (isIndustrialZone) {
      if (shortW >= 22.0 && protos.has('galpao_mill')) return protos.get('galpao_mill')!;
      const m = pick(['hangar01', 'building_ind28', 'building_kota']);
      if (m) return m;
    }
    if (shortW <= 17.5 && protos.has('house_school') && (compIdx + spatialSeed) % 2 === 0) {
      return protos.get('house_school')!;
    }
    return pick(['casagod_peak', 'building_kota', 'house_school', 'casa_l']);
  }

  // 3. Large Hangars, 2-Story School Halls & Kota Mansions (9.0-19.5 x 19.0-30.5)
  if (longD >= 19.0 && shortW >= 9.0) {
    if (isIndustrialZone) {
      const m =
        shortW < 14.0
          ? pick(['ind3', 'building_kota', 'hangar01'])
          : pick(['hangar01', 'building_ind28', 'building_kota', 'warehouse']);
      if (m) return m;
    }
    if (shortW >= 16.2) {
      return pick(['casagod_peak', 'building_kota', 'casa_l']);
    }
    if (h >= 7.5 && shortW <= 15.8) {
      return pick(['house_school', 'house_school', 'casa_l', 'building_kota']);
    }
    return pick(['casa_l', 'house_school', 'sobrado_f']);
  }

  // 4. Long Narrow Concrete Halls (5.2-9.0 x 19.0-30.5)
  if (longD >= 19.0 && shortW >= 5.2 && shortW < 9.0) {
    if (isIndustrialZone) return pick(['ind3', 'building_kota', 'hangar_sq']);
    return pick(['ind3', 'house_school', 'casa_l', 'house_single']);
  }

  // 5. Watchtowers & Tall Compact 2-Story Towers (~3.8-10.5 x 4.5-11.8, h >= 8.4m)
  if (shortW >= 3.8 && shortW <= 10.5 && longD >= 4.5 && longD <= 11.8 && h >= 8.4) {
    if (shortW <= 6.8 && longD <= 8.5 && protos.has('watchtower')) {
      return protos.get('watchtower')!;
    }
    return pick(['building_tower', 'building_b', 'watchtower']);
  }

  // 6. Classic Casa L, School Hall & Low Industrial Docks (~9.0-17.5 x 16.0-19.0)
  if (longD >= 16.0 && longD < 19.0 && shortW >= 9.0 && shortW <= 17.5) {
    if (h <= 5.2) {
      return pick(['warehouse', 'garage', 'mesh_shed', 'house_b']);
    }
    if (isIndustrialZone && h < 7.5) return pick(['warehouse', 'hangar_sq', 'garage']);
    if (h >= 9.0) return pick(['house_school', 'casa_l', 'sobrado_f']);
    return pick(['casa_l', 'sobrado_f', 'house_b']);
  }

  // 7. Square Two-Story Sobrado, Building_B, Ruined & Village Houses (~10.4-16.5 x 10.4-16.0, aspect <= 1.48)
  if (shortW >= 10.4 && longD >= 10.4 && longD < 16.5 && aspect <= 1.48) {
    if (isIndustrialZone) {
      if (shortW >= 15.0 && h >= 8.5 && protos.has('building_ind28')) return protos.get('building_ind28')!;
      return pick(['warehouse', 'hangar_sq', 'building_b']);
    }
    if (isGraveyardZone && h <= 6.8 && protos.has('building_damage') && (compIdx + spatialSeed) % 2 === 0) {
      return protos.get('building_damage')!;
    }
    if (shortW <= 12.8 && longD <= 13.4 && h >= 8.2) {
      return pick(['building_b', 'building_tower', 'sobrado_f']);
    }
    if (h >= 7.8) {
      return pick(['sobrado_f', 'house_c', 'building_b', 'sobrado_f']);
    }
    return pick(['house_b', 'house_c', 'house_wood_sq', 'house_single']);
  }

  // 8. Hangar_sq, Garages, Sheds & Medium-Tall Houses (~6.0-12.2 x 11.8-18.9)
  if (shortW >= 6.0 && shortW <= 12.2 && longD >= 11.8 && longD < 19.0) {
    if (h <= 5.2) {
      return pick(['mesh_shed', 'garage', 'tent_interior', 'house_wood_narrow']);
    }
    if (isIndustrialZone || (shortW <= 7.2 && longD <= 13.0)) {
      return pick(['hangar_sq', 'garage', 'house_wood_narrow']);
    }
    if (h >= 9.2 && shortW >= 8.2) {
      return pick(['building_b', 'sobrado_f', 'house_school']);
    }
    if ((compIdx + spatialSeed) % 5 === 0 && protos.has('garage')) return protos.get('garage')!;
    return pick(['house_single', 'house_wood_sq', 'house_wood_narrow']);
  }

  // 9. Medium Rectangular Wooden & Village Houses (~5.2-10.5 x 9.0-12.0)
  if (shortW >= 5.2 && shortW <= 10.5 && longD >= 9.0 && longD < 12.0) {
    if (isIndustrialZone && h <= 5.5 && protos.has('tent_interior')) {
      return protos.get('tent_interior')!;
    }
    if (h >= 8.5) return pick(['building_b', 'sobrado_f']);
    return pick(['house_single', 'house_wood_narrow', 'house_wood_sq', 'house_rimnam']);
  }

  // 10. Wooden Village Houses, Stilt Houses & Petrol Postos (~4.9-10.5 x 6.5-9.0)
  if (shortW >= 4.9 && shortW <= 10.5 && longD >= 6.5 && longD < 9.0) {
    if (shortW >= 7.0 && (compIdx + spatialSeed) % 7 === 0 && protos.has('petrol')) return protos.get('petrol')!;
    if (isIndustrialZone && protos.has('hangar_sq') && (compIdx + spatialSeed) % 2 === 0) return protos.get('hangar_sq')!;
    if (isWoodVillage || (compIdx + spatialSeed) % 3 !== 2) {
      return pick(['house_rimnam', 'house_wood_narrow', 'house_single']);
    }
    if (shortW <= 6.8 && protos.has('logcabin')) return protos.get('logcabin')!;
    return pick(['house_single', 'house_rimnam']);
  }

  // 11. Small Wooden Cabins / Offices / Outposts (~2.4-6.8 x 3.2-9.0)
  if (shortW >= 2.4 && shortW <= 6.8 && longD >= 3.2 && longD < 9.0) {
    if (h >= 8.2 && protos.has('watchtower')) return protos.get('watchtower')!;
    if (h >= 5.2 && protos.has('outpost')) return protos.get('outpost')!;
    if (isIndustrialZone) return pick(['building_office', 'enterance', 'outpost']);
    return pick(['logcabin', 'house_rimnam', 'enterance', 'building_office']);
  }

  return null;
}

interface Tri2D {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
}

class SimpleTriGrid2D {
  private readonly cellSize: number;
  private readonly cells = new Map<string, Tri2D[]>();

  constructor(cellSize = 14) {
    this.cellSize = cellSize;
  }

  public addMesh(mesh: THREE.Mesh): void {
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    const pos = geo?.attributes?.position;
    if (!pos) return;
    const idx = geo.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const mw = mesh.matrixWorld;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mw);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mw);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mw);

      const tri: Tri2D = {
        ax: a.x, ay: a.y, az: a.z,
        bx: b.x, by: b.y, bz: b.z,
        cx: c.x, cy: c.y, cz: c.z,
      };
      const ix0 = Math.floor(Math.min(a.x, b.x, c.x) / this.cellSize);
      const ix1 = Math.floor(Math.max(a.x, b.x, c.x) / this.cellSize);
      const iz0 = Math.floor(Math.min(a.z, b.z, c.z) / this.cellSize);
      const iz1 = Math.floor(Math.max(a.z, b.z, c.z) / this.cellSize);
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const k = `${ix},${iz}`;
          let list = this.cells.get(k);
          if (!list) {
            list = [];
            this.cells.set(k, list);
          }
          list.push(tri);
        }
      }
    }
  }

  public sampleMaxY(x: number, z: number): number | null {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    const list = this.cells.get(`${ix},${iz}`);
    if (!list) return null;
    let best: number | null = null;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const v0x = t.cx - t.ax;
      const v0z = t.cz - t.az;
      const v1x = t.bx - t.ax;
      const v1z = t.bz - t.az;
      const v2x = x - t.ax;
      const v2z = z - t.az;
      const d00 = v0x * v0x + v0z * v0z;
      const d01 = v0x * v1x + v0z * v1z;
      const d02 = v0x * v2x + v0z * v2z;
      const d11 = v1x * v1x + v1z * v1z;
      const d12 = v1x * v2x + v1z * v2z;
      const den = d00 * d11 - d01 * d01;
      if (Math.abs(den) < 1e-8) continue;
      const inv = 1 / den;
      const u = (d11 * d02 - d01 * d12) * inv;
      const v = (d00 * d12 - d01 * d02) * inv;
      if (u >= -0.015 && v >= -0.015 && u + v <= 1.03) {
        const y = (1 - u - v) * t.ay + v * t.by + u * t.cy;
        if (best === null || y > best) best = y;
      }
    }
    return best;
  }

  public hasNearPoint(x: number, z: number, radius: number): number | null {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    const rSq = radius * radius;
    let bestY: number | null = null;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = this.cells.get(`${ix + ox},${iz + oz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (pointInTriXZ(x, z, t.ax, t.az, t.bx, t.bz, t.cx, t.cz)) {
            const cy = (t.ay + t.by + t.cy) / 3;
            if (bestY === null || cy > bestY) bestY = cy;
            continue;
          }
          const [c1x, c1z] = closestPointOnSegmentXZ(x, z, t.ax, t.az, t.bx, t.bz);
          if ((x - c1x) ** 2 + (z - c1z) ** 2 <= rSq) {
            const cy = (t.ay + t.by + t.cy) / 3;
            if (bestY === null || cy > bestY) bestY = cy;
            continue;
          }
          const [c2x, c2z] = closestPointOnSegmentXZ(x, z, t.bx, t.bz, t.cx, t.cz);
          if ((x - c2x) ** 2 + (z - c2z) ** 2 <= rSq) {
            const cy = (t.ay + t.by + t.cy) / 3;
            if (bestY === null || cy > bestY) bestY = cy;
          }
        }
      }
    }
    return bestY;
  }
}

export interface B2LandmarkSpot {
  x: number;
  z: number;
  w: number;
  d: number;
  groundY: number;
  topY: number;
  name: string;
}

export function smoothTerrainMeshVertices(
  mesh: THREE.Mesh,
  options?: {
    iterations?: number;
    spikeThreshold?: number;
    relaxFactor?: number;
    minSlopeDiff?: number;
  },
): void {
  const geo = mesh.geometry as THREE.BufferGeometry | undefined;
  if (!geo) return;
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos || pos.count < 3) return;
  mesh.updateMatrixWorld(true);

  const iterations = options?.iterations ?? 2;
  const spikeThreshold = options?.spikeThreshold ?? 1.45;
  const relaxFactor = options?.relaxFactor ?? 0.42;
  const minSlopeDiff = options?.minSlopeDiff ?? 0.22;

  const invMat = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  const worldPos = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    worldPos[i * 3] = v.x;
    worldPos[i * 3 + 1] = v.y;
    worldPos[i * 3 + 2] = v.z;
  }

  // Group vertices sharing nearly identical world XZ (welds UV seams + collapses 2-layer glitches)
  const clusterMap = new Map<string, number>();
  const vertCluster = new Int32Array(pos.count);
  const clusterVerts: number[][] = [];
  const clusterY: number[] = [];
  const clusterX: number[] = [];
  const clusterZ: number[] = [];

  for (let i = 0; i < pos.count; i++) {
    const wx = worldPos[i * 3];
    const wy = worldPos[i * 3 + 1];
    const wz = worldPos[i * 3 + 2];
    const key = `${Math.round(wx * 5)},${Math.round(wz * 5)}`;
    let cid = clusterMap.get(key);
    if (cid === undefined) {
      cid = clusterVerts.length;
      clusterMap.set(key, cid);
      clusterVerts.push([i]);
      clusterX.push(wx);
      clusterY.push(wy);
      clusterZ.push(wz);
    } else {
      clusterVerts[cid].push(i);
      // Avoid sudden upward spikes when two vertices share XZ
      if (Math.abs(wy - clusterY[cid]) < 2.2) {
        clusterY[cid] = (clusterY[cid] + wy) * 0.5;
      } else {
        clusterY[cid] = Math.min(clusterY[cid], wy);
      }
    }
    vertCluster[i] = cid;
  }

  const neighbors: Set<number>[] = Array.from({ length: clusterVerts.length }, () => new Set<number>());
  const idx = geo.index;
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const c0 = vertCluster[i0];
    const c1 = vertCluster[i1];
    const c2 = vertCluster[i2];
    if (c0 !== c1) {
      neighbors[c0].add(c1);
      neighbors[c1].add(c0);
    }
    if (c1 !== c2) {
      neighbors[c1].add(c2);
      neighbors[c2].add(c1);
    }
    if (c2 !== c0) {
      neighbors[c2].add(c0);
      neighbors[c0].add(c2);
    }
  }

  const nextY = new Float32Array(clusterVerts.length);
  for (let pass = 0; pass < iterations; pass++) {
    for (let c = 0; c < clusterVerts.length; c++) {
      const nb = neighbors[c];
      const curY = clusterY[c];
      if (nb.size < 2) {
        nextY[c] = curY;
        continue;
      }
      let sum = 0;
      let count = 0;
      let minN = Infinity;
      let maxN = -Infinity;
      nb.forEach((nid) => {
        const ny = clusterY[nid];
        sum += ny;
        count++;
        if (ny < minN) minN = ny;
        if (ny > maxN) maxN = ny;
      });
      const avg = sum / count;
      const diff = curY - avg;
      // Only smooth spikes or choppy triangle undulations, preserving broad hills & sea beds
      if (Math.abs(diff) > spikeThreshold) {
        nextY[c] = avg;
      } else if (Math.abs(diff) > minSlopeDiff && maxN - minN < 14.0) {
        nextY[c] = THREE.MathUtils.lerp(curY, avg, relaxFactor);
      } else {
        nextY[c] = curY;
      }
    }
    for (let c = 0; c < clusterVerts.length; c++) {
      clusterY[c] = nextY[c];
    }
  }

  for (let c = 0; c < clusterVerts.length; c++) {
    const verts = clusterVerts[c];
    const targetY = clusterY[c];
    for (let k = 0; k < verts.length; k++) {
      const vi = verts[k];
      v.set(worldPos[vi * 3], targetY, worldPos[vi * 3 + 2]).applyMatrix4(invMat);
      pos.setXYZ(vi, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

function integrateBermuda2Remastered(
  rawBermuda: THREE.Group | null,
  rawHangar: THREE.Group | null,
  rawBermuda2: THREE.Group,
  prototypes: Map<string, BuildingPrototype>,
): THREE.Group {
  rawBermuda2.scale.setScalar(BERMUDA_2_SCALE);
  rawBermuda2.position.set(BERMUDA_2_OFFSET_X, BERMUDA_2_OFFSET_Y, BERMUDA_2_OFFSET_Z);
  rawBermuda2.updateMatrixWorld(true);

  const bhTerrainGrid = new SimpleTriGrid2D(16);
  const bhRoadGrid = new SimpleTriGrid2D(14);
  const combinedTerrainGrid = new SimpleTriGrid2D(16);
  const existingBuildings: MeshWorldBounds[] = [];
  const bhTerrainMeshes: THREE.Mesh[] = [];

  const EXISTING_NON_BLD_RE =
    /terrain|ground|water|ocean|sea|sky|cloud|road|highway|airport_road|p_road|runway|unsurfacedroad|grass|tree|bush|palm|pine|rock|cliff|mountain|sand|beach|leave|leaf|leaves|pinecone|trunk|bark|plant|foliage|hedge|shrub|vine|fern|fence|barbed|barrier|lamp|stone bridge|bridge|l_floor|floor\.|Text_Material|mast|electric_tower|crane|plane_a|plane_b|harrier|body\.|pipe_gas|oil_tank|fuel_container|container|cargo|wooden_box|weaponbox|palette|locker|table|chair|sofa|bed|cabinet|door0|wall_a|l_wall_e|wall_wood|ruined|tankplatform|concretetube|box001|l_dts_cementfactory_ground/i;

  const indexExistingWorld = (root: THREE.Group | null) => {
    if (!root) return;
    root.updateMatrixWorld(true);
    const bounds = collectMeshWorldBounds(root);
    for (let i = 0; i < bounds.length; i++) {
      const b = bounds[i];
      if (/Main_Large_Terrain/i.test(b.mesh.name)) {
        // First smooth spikes/undulations on the base terrain before indexing
        smoothTerrainMeshVertices(b.mesh, {
          iterations: 2,
          spikeThreshold: 1.5,
          relaxFactor: 0.36,
          minSlopeDiff: 0.25,
        });
        bhTerrainMeshes.push(b.mesh);
        bhTerrainGrid.addMesh(b.mesh);
        combinedTerrainGrid.addMesh(b.mesh);
      } else if (/MainHighway|airport_road/i.test(b.mesh.name)) {
        bhRoadGrid.addMesh(b.mesh);
      } else if (
        !EXISTING_NON_BLD_RE.test(b.mesh.name) &&
        Math.max(b.sx, b.sz) >= 3.0 &&
        b.sy >= 1.8
      ) {
        existingBuildings.push(b);
      }
    }
  };
  indexExistingWorld(rawBermuda);
  indexExistingWorld(rawHangar);

  // Spatial bucket for existing bermuda+hangar buildings (30m cells)
  const bldCells = new Map<string, MeshWorldBounds[]>();
  for (let i = 0; i < existingBuildings.length; i++) {
    const b = existingBuildings[i];
    const k = `${Math.floor(b.cx / 30)},${Math.floor(b.cz / 30)}`;
    let list = bldCells.get(k);
    if (!list) {
      list = [];
      bldCells.set(k, list);
    }
    list.push(b);
  }
  const overlapsExistingBuilding = (cx: number, cz: number, shortW: number, longD: number): boolean => {
    const ix = Math.floor(cx / 30);
    const iz = Math.floor(cz / 30);
    const myR = Math.max(shortW, longD) * 0.5;
    for (let ox = -2; ox <= 2; ox++) {
      for (let oz = -2; oz <= 2; oz++) {
        const list = bldCells.get(`${ix + ox},${iz + oz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const eb = list[i];
          const ebR = Math.max(eb.sx, eb.sz) * 0.5;
          const ebShort = Math.min(eb.sx, eb.sz) * 0.5;
          const closeCenter =
            Math.hypot(eb.cx - cx, eb.cz - cz) <
            Math.min(ebR + myR, ebShort + shortW * 0.5 + 4.5) * 0.78 + 2.2;
          const boxOverlap =
            Math.abs(eb.cx - cx) < eb.sx * 0.42 + longD * 0.30 &&
            Math.abs(eb.cz - cz) < eb.sz * 0.42 + longD * 0.30;
          if (closeCenter || boxOverlap) {
            return true;
          }
        }
      }
    }
    return false;
  };

  let terrainMesh: THREE.Mesh | null = null;
  let roadMesh: THREE.Mesh | null = null;
  let waterMesh: THREE.Mesh | null = null;
  let rockWallMesh: THREE.Mesh | null = null;
  const buildingMeshes: THREE.Mesh[] = [];
  const b2FullTerrainGrid = new SimpleTriGrid2D(18);

  rawBermuda2.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.Mesh;
    const nName = `${mesh.name} ${mesh.parent?.name ?? ''}`;
    if (/Object_0|Object_3/i.test(nName) && !/Material_00/.test(nName)) {
      // Stone_Bridge004 is already represented in higher detail by hangar.glb Stone bridge
      mesh.visible = false;
      mesh.parent?.remove(mesh);
    } else if (/Material_001/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_Terrain';
      terrainMesh = mesh;
      b2FullTerrainGrid.addMesh(mesh);
    } else if (/Object_2|Object_7/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_Road';
      roadMesh = mesh;
    } else if (/Object_1|Object_5/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_RockWall';
      rockWallMesh = mesh;
    } else if (/Material_004/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_Water';
      waterMesh = mesh;
    } else if (/Material_002/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_Building_LOD4_0';
      buildingMeshes.push(mesh);
    } else if (/Material_003/i.test(nName)) {
      mesh.name = 'B2_NeoParadise_Building_LOD4_1';
      buildingMeshes.push(mesh);
    }
  });

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  // 1. Filter B2 terrain triangles to ONLY fill missing NW/outer holes (NEVER float a 2nd layer over BH!)
  //    and weld seam vertices cleanly onto Main_Large_Terrain so there are zero double layers or steps.
  if (terrainMesh) {
    const tm = terrainMesh as THREE.Mesh;
    const geo = tm.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const idx = geo.index;
    if (pos && idx) {
      const keptIdx: number[] = [];
      const keptVerts = new Set<number>();
      const triCount = Math.floor(idx.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx.getX(t * 3);
        const i1 = idx.getX(t * 3 + 1);
        const i2 = idx.getX(t * 3 + 2);
        vA.fromBufferAttribute(pos, i0).applyMatrix4(tm.matrixWorld);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(tm.matrixWorld);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(tm.matrixWorld);

        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;

        const bhMid = bhTerrainGrid.sampleMaxY(cx, cz);
        const bhA = bhTerrainGrid.sampleMaxY(vA.x, vA.z);
        const bhB = bhTerrainGrid.sampleMaxY(vB.x, vB.z);
        const bhC = bhTerrainGrid.sampleMaxY(vC.x, vC.z);

        const missingCount =
          (bhA === null ? 1 : 0) + (bhB === null ? 1 : 0) + (bhC === null ? 1 : 0);
        // Only fill genuinely missing holes outside Main_Large_Terrain, never duplicate dry land above BH!
        if (bhMid === null || (missingCount >= 2 && cy > BERMUDA_GLB_WATER_Y - 1.5)) {
          keptIdx.push(i0, i1, i2);
          keptVerts.add(i0);
          keptVerts.add(i1);
          keptVerts.add(i2);
        }
      }

      // Weld seam vertices onto BH terrain height and gently blend nearby border vertices
      const invTm = new THREE.Matrix4().copy(tm.matrixWorld).invert();
      keptVerts.forEach((vi) => {
        vA.fromBufferAttribute(pos, vi).applyMatrix4(tm.matrixWorld);
        const bhY = bhTerrainGrid.sampleMaxY(vA.x, vA.z);
        if (bhY !== null) {
          vA.y = bhY - 0.02;
          vA.applyMatrix4(invTm);
          pos.setXYZ(vi, vA.x, vA.y, vA.z);
        } else {
          // Check nearby BH edge in a 10m radius to smoothly ramp into seam
          const nearBh = bhTerrainGrid.hasNearPoint(vA.x, vA.z, 10.0);
          if (nearBh !== null && Math.abs(vA.y - nearBh) < 12.0) {
            vA.y = THREE.MathUtils.lerp(vA.y, nearBh, 0.52);
            vA.applyMatrix4(invTm);
            pos.setXYZ(vi, vA.x, vA.y, vA.z);
          }
        }
      });
      pos.needsUpdate = true;

      geo.setIndex(keptIdx);
      smoothTerrainMeshVertices(tm, {
        iterations: 3,
        spikeThreshold: 1.35,
        relaxFactor: 0.45,
        minSlopeDiff: 0.2,
      });
      combinedTerrainGrid.addMesh(tm);
    }
  }

  // 2. Filter B2 roads against existing MainHighway/airport_road and drape remaining roads smoothly onto terrain
  if (roadMesh) {
    const rm = roadMesh as THREE.Mesh;
    const geo = rm.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const idx = geo.index;
    if (pos && idx) {
      const keptIdx: number[] = [];
      const roadVertsToSnap = new Set<number>();
      const triCount = Math.floor(idx.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx.getX(t * 3);
        const i1 = idx.getX(t * 3 + 1);
        const i2 = idx.getX(t * 3 + 2);
        vA.fromBufferAttribute(pos, i0).applyMatrix4(rm.matrixWorld);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(rm.matrixWorld);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(rm.matrixWorld);
        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;
        const nearRoadY = bhRoadGrid.hasNearPoint(cx, cz, 4.5);
        if (nearRoadY !== null && Math.abs(cy - nearRoadY) < 6.5) {
          continue;
        }
        // Skip stray vertical artifact triangles
        if (Math.max(vA.y, vB.y, vC.y) - Math.min(vA.y, vB.y, vC.y) > 7.5) {
          continue;
        }
        keptIdx.push(i0, i1, i2);
        roadVertsToSnap.add(i0);
        roadVertsToSnap.add(i1);
        roadVertsToSnap.add(i2);
      }
      const invRoadMat = new THREE.Matrix4().copy(rm.matrixWorld).invert();
      roadVertsToSnap.forEach((vi) => {
        vA.fromBufferAttribute(pos, vi).applyMatrix4(rm.matrixWorld);
        const tC = combinedTerrainGrid.sampleMaxY(vA.x, vA.z);
        if (tC !== null && tC > BERMUDA_GLB_WATER_Y - 1.2 && Math.abs(vA.y - tC) < 16.0) {
          // 5-tap averaged height smooths road edges over terrain facets
          const tN = combinedTerrainGrid.sampleMaxY(vA.x, vA.z + 1.4) ?? tC;
          const tS = combinedTerrainGrid.sampleMaxY(vA.x, vA.z - 1.4) ?? tC;
          const tE = combinedTerrainGrid.sampleMaxY(vA.x + 1.4, vA.z) ?? tC;
          const tW = combinedTerrainGrid.sampleMaxY(vA.x - 1.4, vA.z) ?? tC;
          const smoothTY = tC * 0.5 + ((tN + tS + tE + tW) * 0.25) * 0.5;
          vA.y = Math.max(tC, smoothTY) + 0.13;
          vA.applyMatrix4(invRoadMat);
          pos.setXYZ(vi, vA.x, vA.y, vA.z);
        }
      });
      pos.needsUpdate = true;
      geo.setIndex(keptIdx);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const applyRoadOffset = (mat: THREE.Material) => {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -1;
      };
      if (Array.isArray(rm.material)) rm.material.forEach(applyRoadOffset);
      else if (rm.material) applyRoadOffset(rm.material);
    }
  }

  // 3. Keep inland river/dam water triangles cleanly above ocean skirt (-2.38m)
  if (waterMesh) {
    const wm = waterMesh as THREE.Mesh;
    const geo = wm.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position;
    const idx = geo.index;
    if (pos && idx) {
      const keptIdx: number[] = [];
      const triCount = Math.floor(idx.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx.getX(t * 3);
        const i1 = idx.getX(t * 3 + 1);
        const i2 = idx.getX(t * 3 + 2);
        vA.fromBufferAttribute(pos, i0).applyMatrix4(wm.matrixWorld);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(wm.matrixWorld);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(wm.matrixWorld);
        if (Math.max(vA.y, vB.y, vC.y) >= BERMUDA_GLB_WATER_Y - 0.1) {
          keptIdx.push(i0, i1, i2);
        }
      }
      geo.setIndex(keptIdx);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
  }

  // Keep rockwall safely initialized
  if (rockWallMesh) {
    const rw = rockWallMesh as THREE.Mesh;
    rw.geometry?.computeBoundingBox();
    rw.geometry?.computeBoundingSphere();
  }

  // 4. Connected-component breakdown on NeoParadise_Building_LOD4_0/1:
  //    - Strip components overlapping existing bermuda+hangar buildings
  //    - Replace matching footprints with real enterable interior prototypes
  //    - Shift surviving unique landmark LOD4 shells vertically to sit flush on combined terrain
  interface B2Component {
    meshIdx: number;
    tris: number[];
    vertIndices: Set<number>;
    cx: number;
    cz: number;
    shortW: number;
    longD: number;
    longYaw: number;
    minY: number;
    maxY: number;
    h: number;
    removed: boolean;
    replaced: boolean;
  }

  const allComps: B2Component[] = [];
  const meshData: Array<{
    mesh: THREE.Mesh;
    pos: THREE.BufferAttribute;
    idx: THREE.BufferAttribute;
    worldVerts: Float32Array;
  }> = [];

  for (let mIdx = 0; mIdx < buildingMeshes.length; mIdx++) {
    const bm = buildingMeshes[mIdx];
    const geo = bm.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const idx = geo.index;
    if (!pos || !idx) continue;

    const worldVerts = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      vA.fromBufferAttribute(pos, i).applyMatrix4(bm.matrixWorld);
      worldVerts[i * 3] = vA.x;
      worldVerts[i * 3 + 1] = vA.y;
      worldVerts[i * 3 + 2] = vA.z;
    }
    meshData.push({ mesh: bm, pos, idx, worldVerts });

    const triCount = Math.floor(idx.count / 3);
    const parent = new Int32Array(triCount);
    for (let i = 0; i < triCount; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const pKeyToTri = new Map<string, number>();
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = idx.getX(t * 3 + k);
        const vx = worldVerts[vi * 3];
        const vy = worldVerts[vi * 3 + 1];
        const vz = worldVerts[vi * 3 + 2];
        const pk = `${Math.round(vx * 20)},${Math.round(vy * 20)},${Math.round(vz * 20)}`;
        const prev = pKeyToTri.get(pk);
        if (prev !== undefined) union(t, prev);
        else pKeyToTri.set(pk, t);
      }
    }

    const groups = new Map<number, number[]>();
    for (let t = 0; t < triCount; t++) {
      const r = find(t);
      let list = groups.get(r);
      if (!list) {
        list = [];
        groups.set(r, list);
      }
      list.push(t);
    }

    groups.forEach((tris) => {
      const vertSet = new Set<number>();
      const ptsXZ: number[] = [];
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        for (let k = 0; k < 3; k++) {
          const vi = idx.getX(t * 3 + k);
          if (!vertSet.has(vi)) {
            vertSet.add(vi);
            const wx = worldVerts[vi * 3];
            const wy = worldVerts[vi * 3 + 1];
            const wz = worldVerts[vi * 3 + 2];
            ptsXZ.push(wx, wz);
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
        }
      }
      const obb = computePointsObbXZ(ptsXZ, minY, maxY);
      const h = obb.maxY - obb.minY;
      const overlaps = overlapsExistingBuilding(obb.cx, obb.cz, obb.shortW, obb.longD);
      allComps.push({
        meshIdx: meshData.length - 1,
        tris,
        vertIndices: vertSet,
        cx: obb.cx,
        cz: obb.cz,
        shortW: obb.shortW,
        longD: obb.longD,
        longYaw: obb.longYaw,
        minY: obb.minY,
        maxY: obb.maxY,
        h,
        removed: overlaps,
        replaced: false,
      });
    });
  }

  // Sort larger primary bases first so stacked concentric roofs get stripped cleanly when their base is replaced
  allComps.sort((a, b) => b.shortW * b.longD - a.shortW * a.longD);

  const replacedBuildingsGroup = new THREE.Group();
  replacedBuildingsGroup.name = 'B2_InteriorReplacements';
  const landmarkSpots: B2LandmarkSpot[] = [];

  for (let i = 0; i < allComps.length; i++) {
    const comp = allComps[i];
    if (comp.removed) continue;
    if (comp.h < 1.2 || Math.max(comp.shortW, comp.longD) < 3.0) {
      // Keep flat compound pads cleanly
      continue;
    }

    const centerTerrY = combinedTerrainGrid.sampleMaxY(comp.cx, comp.cz);
    // Use height above local terrain when hillside foundations skirt deep downward
    const effectiveH =
      centerTerrY !== null
        ? Math.min(comp.h, Math.max(comp.h * 0.45, comp.maxY - centerTerrY))
        : comp.h;

    const proto = matchBuildingPrototype(
      comp.shortW,
      comp.longD,
      effectiveH,
      comp.cx,
      comp.cz,
      i,
      prototypes,
    );

    if (proto) {
      comp.removed = true;
      comp.replaced = true;

      // Strip any smaller concentric/stacked roof shells sitting on top of the replaced footprint
      const roofRadius = Math.max(4.8, Math.min(comp.shortW, comp.longD) * 0.35);
      for (let j = i + 1; j < allComps.length; j++) {
        const sub = allComps[j];
        if (sub.removed) continue;
        if (
          Math.hypot(sub.cx - comp.cx, sub.cz - comp.cz) < roofRadius &&
          sub.longD <= comp.longD + 3.0
        ) {
          sub.removed = true;
        }
      }

      // Compute clean ground Y across footprint center + corners so no door floats on hills
      let placeY = centerTerrY ?? comp.minY;
      if (centerTerrY !== null) {
        let minCorner = centerTerrY;
        const rProbe = Math.min(comp.shortW, comp.longD) * 0.32;
        for (let a = 0; a < 4; a++) {
          const ang = comp.longYaw + (a * Math.PI) * 0.5;
          const cy = combinedTerrainGrid.sampleMaxY(
            comp.cx + Math.cos(ang) * rProbe,
            comp.cz + Math.sin(ang) * rProbe,
          );
          if (cy !== null && cy < minCorner) minCorner = cy;
        }
        placeY = Math.max(minCorner, centerTerrY - 0.55) - 0.16;
      }

      const clone = proto.group.clone(true);
      clone.name = `Casa_B2_${i}_${proto.id}`;
      const sx = THREE.MathUtils.clamp(comp.shortW / proto.shortW, 0.80, 1.28);
      const sz = THREE.MathUtils.clamp(comp.longD / proto.longD, 0.80, 1.28);
      const sy = THREE.MathUtils.clamp((sx + sz) * 0.5, 0.88, 1.16);
      clone.position.set(comp.cx, placeY, comp.cz);
      clone.rotation.y = comp.longYaw + (i % 2 === 1 ? Math.PI : 0);
      clone.scale.set(sx, sy, sz);
      clone.userData = {
        ...clone.userData,
        editorSelectable: true,
        editorCategory: 'enterable_building',
        editorLabel: proto.label,
        protoId: proto.id,
        isEnterableBuilding: true,
        noInstanceBatch: true,
      };
      replacedBuildingsGroup.add(clone);
    } else {
      // Unmatched unique landmark shell: snap vertically if BH terrain differs from B2 terrain
      const b2Y = b2FullTerrainGrid.sampleMaxY(comp.cx, comp.cz);
      let shiftY = 0;
      if (centerTerrY !== null && b2Y !== null) {
        const diff = centerTerrY - b2Y;
        if (Math.abs(diff) > 0.35 && Math.abs(diff) < 25.0) {
          shiftY = diff;
          const md = meshData[comp.meshIdx];
          comp.vertIndices.forEach((vi) => {
            md.worldVerts[vi * 3 + 1] += diff;
          });
        }
      }
      landmarkSpots.push({
        x: comp.cx,
        z: comp.cz,
        w: Math.min(48, Math.max(6, comp.shortW)),
        d: Math.min(48, Math.max(6, comp.longD)),
        groundY: centerTerrY ?? comp.minY + shiftY,
        topY: comp.maxY + shiftY,
        name: 'B2_Landmark',
      });
    }
  }

  // Split surviving unmatched NeoParadise_Building_LOD4_0/1 components into individual
  // bottom-center-pivoted meshes so every non-enterable shell can be clicked, moved, scaled, or replaced!
  const hollowShellsGroup = new THREE.Group();
  hollowShellsGroup.name = 'B2_HollowShells';
  let shellCounter = 0;
  for (let mIdx = 0; mIdx < meshData.length; mIdx++) {
    const md = meshData[mIdx];
    const srcGeo = md.mesh.geometry as THREE.BufferGeometry;
    const normAttr = srcGeo.attributes.normal as THREE.BufferAttribute | undefined;
    const uvAttr = srcGeo.attributes.uv as THREE.BufferAttribute | undefined;

    for (let c = 0; c < allComps.length; c++) {
      const comp = allComps[c];
      if (comp.meshIdx !== mIdx || comp.removed || comp.tris.length === 0) continue;

      let compMinY = Infinity;
      let compMaxY = -Infinity;
      comp.vertIndices.forEach((vi) => {
        const wy = md.worldVerts[vi * 3 + 1];
        if (wy < compMinY) compMinY = wy;
        if (wy > compMaxY) compMaxY = wy;
      });
      const pivotX = comp.cx;
      const pivotY = Number.isFinite(compMinY) ? compMinY : comp.minY;
      const pivotZ = comp.cz;

      const remap = new Map<number, number>();
      const newPos: number[] = [];
      const newNorm: number[] = [];
      const newUv: number[] = [];
      const newIdx: number[] = [];
      const nVec = new THREE.Vector3();
      const normalMat = new THREE.Matrix3().getNormalMatrix(md.mesh.matrixWorld);

      for (let t = 0; t < comp.tris.length; t++) {
        const triIdx = comp.tris[t];
        for (let k = 0; k < 3; k++) {
          const oldVi = md.idx.getX(triIdx * 3 + k);
          let newVi = remap.get(oldVi);
          if (newVi === undefined) {
            newVi = remap.size;
            remap.set(oldVi, newVi);
            newPos.push(
              md.worldVerts[oldVi * 3] - pivotX,
              md.worldVerts[oldVi * 3 + 1] - pivotY,
              md.worldVerts[oldVi * 3 + 2] - pivotZ,
            );
            if (normAttr) {
              nVec.fromBufferAttribute(normAttr, oldVi).applyMatrix3(normalMat).normalize();
              newNorm.push(nVec.x, nVec.y, nVec.z);
            }
            if (uvAttr) {
              newUv.push(uvAttr.getX(oldVi), uvAttr.getY(oldVi));
            }
          }
          newIdx.push(newVi);
        }
      }

      const shellGeo = new THREE.BufferGeometry();
      shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
      if (newNorm.length === newPos.length) {
        shellGeo.setAttribute('normal', new THREE.Float32BufferAttribute(newNorm, 3));
      } else {
        shellGeo.computeVertexNormals();
      }
      if (newUv.length > 0) {
        shellGeo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
      }
      shellGeo.setIndex(newIdx);
      shellGeo.computeBoundingBox();
      shellGeo.computeBoundingSphere();

      const shellMesh = new THREE.Mesh(shellGeo, md.mesh.material);
      shellCounter++;
      const isFlatPad = comp.h < 1.2;
      shellMesh.name = isFlatPad ? `B2_Pad_${shellCounter}` : `Casca_Remaster_${shellCounter}`;
      shellMesh.position.set(pivotX, pivotY, pivotZ);
      shellMesh.castShadow = false;
      shellMesh.receiveShadow = false;
      shellMesh.frustumCulled = true;
      shellMesh.userData = {
        editorSelectable: true,
        editorCategory: isFlatPad ? 'pad' : 'hollow_shell',
        editorLabel: isFlatPad
          ? `Plataforma Remaster #${shellCounter}`
          : `Casca Sem Interior #${shellCounter}`,
        isHollowShell: !isFlatPad,
        noInstanceBatch: true,
        footprintW: comp.shortW,
        footprintD: comp.longD,
        footprintH: comp.h,
        footprintYaw: comp.longYaw,
      };
      hollowShellsGroup.add(shellMesh);
    }

    // Remove the monolithic merged LOD4 mesh now that surviving shells are individual selectable meshes
    md.mesh.visible = false;
    md.mesh.parent?.remove(md.mesh);
  }
  replacedBuildingsGroup.add(hollowShellsGroup);

  rawBermuda2.userData.b2LandmarkSpots = landmarkSpots;
  rawBermuda2.updateMatrixWorld(true);
  return replacedBuildingsGroup;
}

export async function preloadExternalWorldAssets(
  onProgress?: (pct: number, label: string) => void,
): Promise<ExternalWorldAssets> {
  if (cachedAssets) return cachedAssets;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const loader = new GLTFLoader();
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('/draco/');
    loader.setDRACOLoader(dracoLoader);
    registerSpecGlossPlugin(loader);

    onProgress?.(68, 'Carregando avião, lobby, Gladiadores e Bermuda completa...');

    const [rawAirplane, rawLobby, rawGladiadores, rawBermuda, localHangar, localBermuda2] =
      await Promise.all([
        loadGlbScene(loader, encodeURI('/3d/avião.glb')),
        loadGlbScene(loader, '/3d/lobby.glb'),
        loadGlbScene(loader, '/3d/gladiadores.glb'),
        loadGlbScene(loader, '/3d/bermuda.glb'),
        loadGlbScene(loader, '/3d/hangar.glb'),
        loadGlbScene(loader, '/3d/bermuda_2.glb'),
      ]);
    const [rawHangar, rawBermuda2] = await Promise.all([
      localHangar ? Promise.resolve(localHangar) : loadGlbScene(loader, HANGAR_REMOTE_URL),
      localBermuda2 ? Promise.resolve(localBermuda2) : loadGlbScene(loader, BERMUDA_2_REMOTE_URL),
    ]);

    let airplaneTemplate: THREE.Group | null = null;
    if (rawAirplane) {
      rawAirplane.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rawAirplane);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxHoriz = Math.max(size.x, size.z, 1);
      const normScale = 25.0 / maxHoriz;

      const wrapper = new THREE.Group();
      rawAirplane.scale.multiplyScalar(normScale);
      rawAirplane.position.set(
        -center.x * normScale,
        -box.min.y * normScale - (size.y * normScale * 0.45),
        -center.z * normScale,
      );
      prepareModelMaterials(rawAirplane, false, false);
      wrapper.add(rawAirplane);
      airplaneTemplate = wrapper;
    }

    if (rawLobby) {
      prepareModelMaterials(rawLobby, false, false);
    }
    if (rawGladiadores) {
      prepareModelMaterials(rawGladiadores, false, false);
    }

    let bermudaTemplate: THREE.Group | null = null;
    let buildingPrototypes = new Map<string, BuildingPrototype>();
    if (rawBermuda || rawHangar || rawBermuda2) {
      const wrapper = new THREE.Group();
      if (rawBermuda) {
        prepareModelMaterials(rawBermuda, false, false, {
          hideWatermark: true,
        });
        rawBermuda.scale.setScalar(BERMUDA_GLB_SCALE);
        rawBermuda.position.set(BERMUDA_GLB_OFFSET_X, 0, BERMUDA_GLB_OFFSET_Z);
        rawBermuda.updateMatrixWorld(true);
        wrapper.add(rawBermuda);
      }
      if (rawHangar) {
        prepareModelMaterials(rawHangar, false, false, {
          hideWatermark: true,
        });
        cleanupAndAlignHangarModel(rawBermuda, rawHangar);
        wrapper.add(rawHangar);
      }
      buildingPrototypes = extractInteriorBuildingPrototypes([rawBermuda, rawHangar]);
      if (rawBermuda2) {
        prepareModelMaterials(rawBermuda2, false, false, {
          hideWatermark: true,
        });
        const replacedGroup = integrateBermuda2Remastered(
          rawBermuda,
          rawHangar,
          rawBermuda2,
          buildingPrototypes,
        );
        wrapper.add(rawBermuda2);
        wrapper.add(replacedGroup);
      } else if (rawBermuda) {
        rawBermuda.traverse((node) => {
          if ((node as THREE.Mesh).isMesh && /Main_Large_Terrain/i.test(node.name)) {
            smoothTerrainMeshVertices(node as THREE.Mesh, {
              iterations: 2,
              spikeThreshold: 1.5,
              relaxFactor: 0.36,
              minSlopeDiff: 0.25,
            });
          }
        });
      }
      wrapper.updateMatrixWorld(true);
      bermudaTemplate = wrapper;
    }

    cachedAssets = {
      airplaneTemplate,
      lobbyTemplate: rawLobby,
      gladiadoresTemplate: rawGladiadores,
      bermudaTemplate,
      buildingPrototypes,
      rawBermuda,
      rawHangar,
    };
    return cachedAssets;
  })();

  return loadPromise;
}

export function extractAirplanePropellers(root: THREE.Object3D): THREE.Object3D[] {
  const props: THREE.Object3D[] = [];
  root.traverse((node) => {
    if (
      node.name === 'airscrew1' ||
      node.name === 'airscrew2' ||
      node.name === 'airscrew3' ||
      node.name === 'airscrew4'
    ) {
      props.push(node);
    }
  });
  return props;
}

// ---------------------------------------------------------------------------
// Fast Spatial Mesh Triangle Grid for GLB Floor, Horizontal Push & Raycasting
// ---------------------------------------------------------------------------

interface GridTri {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  minY: number;
  maxY: number;
  stamp: number;
}

const _tA = new THREE.Vector3();
const _tB = new THREE.Vector3();
const _tC = new THREE.Vector3();
const _tE1 = new THREE.Vector3();
const _tE2 = new THREE.Vector3();
const _tN = new THREE.Vector3();
const _tP = new THREE.Vector3();
const _tQ = new THREE.Vector3();
const _tTvec = new THREE.Vector3();
const _clipAx = new Float64Array(6);
const _clipAy = new Float64Array(6);
const _clipAz = new Float64Array(6);
const _clipBx = new Float64Array(6);
const _clipBy = new Float64Array(6);
const _clipBz = new Float64Array(6);

function closestPointOnSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): [number, number] {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-8) return [ax, az];
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return [ax + abx * t, az + abz * t];
}

function pointInTriXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
): boolean {
  const v0x = cx - ax;
  const v0z = cz - az;
  const v1x = bx - ax;
  const v1z = bz - az;
  const v2x = px - ax;
  const v2z = pz - az;
  const dot00 = v0x * v0x + v0z * v0z;
  const dot01 = v0x * v1x + v0z * v1z;
  const dot02 = v0x * v2x + v0z * v2z;
  const dot11 = v1x * v1x + v1z * v1z;
  const dot12 = v1x * v2x + v1z * v2z;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-8) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= -0.001 && v >= -0.001 && u + v <= 1.002;
}

const TERRAIN_MESH_RE = /terrain|ground|highway|airport_road|p_road|road|runway|grass|sand|beach/i;
const WATERMARK_RE = /^Text_Material/i;

export class MeshCollisionGrid {
  private readonly cellSize: number;
  private readonly floorCells = new Map<string, GridTri[]>();
  private readonly terrainFloorCells = new Map<string, GridTri[]>();
  private readonly wallCells = new Map<string, GridTri[]>();
  private readonly allCells = new Map<string, GridTri[]>();
  private stampCounter = 1;
  public minX = Infinity;
  public maxX = -Infinity;
  public minZ = Infinity;
  public maxZ = -Infinity;

  constructor(cellSize = 2.5) {
    this.cellSize = cellSize;
  }

  private key(ix: number, iz: number): string {
    return `${ix},${iz}`;
  }

  private insertInto(
    map: Map<string, GridTri[]>,
    tri: GridTri,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): void {
    const ix0 = Math.floor(minX / this.cellSize);
    const ix1 = Math.floor(maxX / this.cellSize);
    const iz0 = Math.floor(minZ / this.cellSize);
    const iz1 = Math.floor(maxZ / this.cellSize);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = this.key(ix, iz);
        let list = map.get(k);
        if (!list) {
          list = [];
          map.set(k, list);
        }
        list.push(tri);
      }
    }
  }

  public buildFromObject(rootOrRoots: THREE.Object3D | THREE.Object3D[]): void {
    this.floorCells.clear();
    this.terrainFloorCells.clear();
    this.wallCells.clear();
    this.allCells.clear();
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minZ = Infinity;
    this.maxZ = -Infinity;

    const roots = Array.isArray(rootOrRoots) ? rootOrRoots : [rootOrRoots];
    const _instWorldMat = new THREE.Matrix4();
    const _instLocalMat = new THREE.Matrix4();
    const _instPos = new THREE.Vector3();
    const _instQuat = new THREE.Quaternion();
    const _instScale = new THREE.Vector3();

    const isEffectivelyVisible = (obj: THREE.Object3D, rootObj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) return false;
        if (
          cur.userData?.editorDeleted ||
          cur.userData?.isOceanSkirt ||
          cur.userData?.editorIgnoreCollision ||
          cur.userData?.editorHelper ||
          cur.userData?.editorGhost
        ) {
          return false;
        }
        if (cur === rootObj) break;
        cur = cur.parent;
      }
      return true;
    };

    const pushTriangles = (
      posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
      idxAttr: THREE.BufferAttribute | null,
      triCount: number,
      matWorld: THREE.Matrix4,
      isTerrainLike: boolean,
    ) => {
      for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        _tA.fromBufferAttribute(posAttr, i0).applyMatrix4(matWorld);
        _tB.fromBufferAttribute(posAttr, i1).applyMatrix4(matWorld);
        _tC.fromBufferAttribute(posAttr, i2).applyMatrix4(matWorld);

        _tE1.subVectors(_tB, _tA);
        _tE2.subVectors(_tC, _tA);
        _tN.crossVectors(_tE1, _tE2);
        const area2 = _tN.length();
        if (area2 < 1e-5) continue;
        _tN.divideScalar(area2);

        const tMinX = Math.min(_tA.x, _tB.x, _tC.x);
        const tMaxX = Math.max(_tA.x, _tB.x, _tC.x);
        const tMinY = Math.min(_tA.y, _tB.y, _tC.y);
        const tMaxY = Math.max(_tA.y, _tB.y, _tC.y);
        const tMinZ = Math.min(_tA.z, _tB.z, _tC.z);
        const tMaxZ = Math.max(_tA.z, _tB.z, _tC.z);

        this.minX = Math.min(this.minX, tMinX);
        this.maxX = Math.max(this.maxX, tMaxX);
        this.minZ = Math.min(this.minZ, tMinZ);
        this.maxZ = Math.max(this.maxZ, tMaxZ);

        const tri: GridTri = {
          ax: _tA.x,
          ay: _tA.y,
          az: _tA.z,
          bx: _tB.x,
          by: _tB.y,
          bz: _tB.z,
          cx: _tC.x,
          cy: _tC.y,
          cz: _tC.z,
          nx: _tN.x,
          ny: _tN.y,
          nz: _tN.z,
          minY: tMinY,
          maxY: tMaxY,
          stamp: 0,
        };

        this.insertInto(this.allCells, tri, tMinX, tMaxX, tMinZ, tMaxZ);
        const absNy = Math.abs(_tN.y);
        if (absNy > 0.45) {
          this.insertInto(this.floorCells, tri, tMinX, tMaxX, tMinZ, tMaxZ);
          if (isTerrainLike) {
            this.insertInto(this.terrainFloorCells, tri, tMinX, tMaxX, tMinZ, tMaxZ);
          }
        }
        if (absNy < 0.72) {
          this.insertInto(this.wallCells, tri, tMinX, tMaxX, tMinZ, tMaxZ);
        }
      }
    };

    for (let ri = 0; ri < roots.length; ri++) {
      const root = roots[ri];
      if (!root) continue;
      root.updateMatrixWorld(true);

      root.traverse((node) => {
        if (!(node as THREE.Mesh).isMesh) return;
        const mesh = node as THREE.Mesh;
        if (!isEffectivelyVisible(mesh, root)) return;
        if (WATERMARK_RE.test(mesh.name) || /B2_NeoParadise_Water/i.test(mesh.name)) return;
        if (mesh.userData?.isExplosiveBarrelInst) return;
        const geo = mesh.geometry as THREE.BufferGeometry | undefined;
        if (!geo) return;
        const posAttr = geo.attributes.position;
        if (!posAttr) return;

        let matName = '';
        const rawMat = mesh.material;
        if (Array.isArray(rawMat)) {
          matName = rawMat.map((m) => m?.name ?? '').join(' ');
        } else if (rawMat) {
          matName = rawMat.name ?? '';
        }
        if (WATERMARK_RE.test(matName)) return;

        const isTerrainLike =
          TERRAIN_MESH_RE.test(mesh.name) ||
          TERRAIN_MESH_RE.test(mesh.parent?.name ?? '') ||
          TERRAIN_MESH_RE.test(matName);

        const idxAttr = geo.index;
        const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);

        if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
          const inst = mesh as THREE.InstancedMesh;
          const hiddenSet = inst.userData?.editorHiddenInstances as Set<number> | undefined;
          for (let ii = 0; ii < inst.count; ii++) {
            if (hiddenSet?.has(ii)) continue;
            inst.getMatrixAt(ii, _instLocalMat);
            _instLocalMat.decompose(_instPos, _instQuat, _instScale);
            if (
              _instPos.y < -50000 ||
              (Math.abs(_instScale.x) < 1e-3 && Math.abs(_instScale.y) < 1e-3 && Math.abs(_instScale.z) < 1e-3)
            ) {
              continue;
            }
            _instWorldMat.multiplyMatrices(inst.matrixWorld, _instLocalMat);
            pushTriangles(posAttr, idxAttr, triCount, _instWorldMat, isTerrainLike);
          }
        } else {
          pushTriangles(posAttr, idxAttr, triCount, mesh.matrixWorld, isTerrainLike);
        }
      });
    }
  }

  private sampleFromCellMap(
    map: Map<string, GridTri[]>,
    x: number,
    z: number,
    maxStepY: number,
    pickLowest: boolean,
  ): number {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    const tris = map.get(this.key(ix, iz));
    if (!tris) return -Infinity;

    let bestY = pickLowest ? Infinity : -Infinity;
    let found = false;

    for (let i = 0; i < tris.length; i++) {
      const tri = tris[i];
      if (!pickLowest && tri.minY > maxStepY) continue;

      const v0x = tri.cx - tri.ax;
      const v0z = tri.cz - tri.az;
      const v1x = tri.bx - tri.ax;
      const v1z = tri.bz - tri.az;
      const v2x = x - tri.ax;
      const v2z = z - tri.az;

      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-8) continue;

      const inv = 1 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * inv;
      const v = (dot00 * dot12 - dot01 * dot02) * inv;
      if (u < -0.002 || v < -0.002 || u + v > 1.004) continue;

      const w = 1 - u - v;
      const hitY = w * tri.ay + v * tri.by + u * tri.cy;
      if (hitY > maxStepY) continue;
      if (!found || (pickLowest ? hitY < bestY : hitY > bestY)) {
        bestY = hitY;
        found = true;
      }
    }

    return found ? bestY : -Infinity;
  }

  public sampleTerrainHeight(x: number, z: number, fallbackY: number): number {
    const tHit = this.sampleFromCellMap(this.terrainFloorCells, x, z, 260, false);
    if (tHit > -Infinity) return tHit;
    const lowest = this.sampleFromCellMap(this.floorCells, x, z, 260, true);
    return lowest > -Infinity ? lowest : fallbackY;
  }

  public sampleFloorHeight(x: number, z: number, maxStepY: number, fallbackY: number): number {
    const hit = this.sampleFromCellMap(this.floorCells, x, z, maxStepY, false);
    return hit > -Infinity ? hit : fallbackY;
  }

  public resolveHorizontal(
    posObj: { x: number; y: number; z: number },
    radius: number,
    bodyMinOffset = 0.34,
    bodyMaxOffset = 1.54,
    stepUp = bodyMinOffset,
  ): number {
    const px = posObj.x;
    const pz = posObj.z;
    const bodyMinY = posObj.y + bodyMinOffset;
    const bodyMaxY = posObj.y + bodyMaxOffset;
    const slopeMinY = posObj.y + Math.max(bodyMinOffset, stepUp);
    const ix0 = Math.floor((px - radius) / this.cellSize);
    const ix1 = Math.floor((px + radius) / this.cellSize);
    const iz0 = Math.floor((pz - radius) / this.cellSize);
    const iz1 = Math.floor((pz + radius) / this.cellSize);

    const stamp = ++this.stampCounter;
    const rSq = radius * radius;
    let totalPush = 0;

    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const tris = this.wallCells.get(this.key(ix, iz));
        if (!tris) continue;
        for (let i = 0; i < tris.length; i++) {
          const tri = tris[i];
          if (tri.stamp === stamp) continue;
          tri.stamp = stamp;

          const absNy = Math.abs(tri.ny);
          const slabMinY = absNy > 0.45 ? slopeMinY : bodyMinY;
          if (tri.maxY < slabMinY || tri.minY > bodyMaxY) continue;

          // Clip 3D triangle against horizontal slab [slabMinY, bodyMaxY] so diagonal beams,
          // arches, roof eaves, and angled pipes only collide where geometry actually enters the stance height.
          let polyCount = 3;
          let polyX = _clipAx;
          let polyZ = _clipAz;

          if (tri.minY >= slabMinY && tri.maxY <= bodyMaxY) {
            _clipAx[0] = tri.ax;
            _clipAz[0] = tri.az;
            _clipAx[1] = tri.bx;
            _clipAz[1] = tri.bz;
            _clipAx[2] = tri.cx;
            _clipAz[2] = tri.cz;
          } else {
            _clipAx[0] = tri.ax;
            _clipAy[0] = tri.ay;
            _clipAz[0] = tri.az;
            _clipAx[1] = tri.bx;
            _clipAy[1] = tri.by;
            _clipAz[1] = tri.bz;
            _clipAx[2] = tri.cx;
            _clipAy[2] = tri.cy;
            _clipAz[2] = tri.cz;

            let curCount = 3;
            let srcX = _clipAx;
            let srcY = _clipAy;
            let srcZ = _clipAz;
            let dstX = _clipBx;
            let dstY = _clipBy;
            let dstZ = _clipBz;

            if (tri.minY < slabMinY) {
              let outCount = 0;
              let pIdx = curCount - 1;
              let pIn = srcY[pIdx] >= slabMinY;
              for (let vi = 0; vi < curCount; vi++) {
                const cIn = srcY[vi] >= slabMinY;
                if (cIn !== pIn) {
                  const dy = srcY[vi] - srcY[pIdx];
                  const t = Math.abs(dy) > 1e-8 ? (slabMinY - srcY[pIdx]) / dy : 0;
                  dstX[outCount] = srcX[pIdx] + (srcX[vi] - srcX[pIdx]) * t;
                  dstY[outCount] = slabMinY;
                  dstZ[outCount] = srcZ[pIdx] + (srcZ[vi] - srcZ[pIdx]) * t;
                  outCount++;
                }
                if (cIn) {
                  dstX[outCount] = srcX[vi];
                  dstY[outCount] = srcY[vi];
                  dstZ[outCount] = srcZ[vi];
                  outCount++;
                }
                pIdx = vi;
                pIn = cIn;
              }
              curCount = outCount;
              const tmpX = srcX; srcX = dstX; dstX = tmpX;
              const tmpY = srcY; srcY = dstY; dstY = tmpY;
              const tmpZ = srcZ; srcZ = dstZ; dstZ = tmpZ;
            }

            if (curCount >= 3 && tri.maxY > bodyMaxY) {
              let outCount = 0;
              let pIdx = curCount - 1;
              let pIn = srcY[pIdx] <= bodyMaxY;
              for (let vi = 0; vi < curCount; vi++) {
                const cIn = srcY[vi] <= bodyMaxY;
                if (cIn !== pIn) {
                  const dy = srcY[vi] - srcY[pIdx];
                  const t = Math.abs(dy) > 1e-8 ? (bodyMaxY - srcY[pIdx]) / dy : 0;
                  dstX[outCount] = srcX[pIdx] + (srcX[vi] - srcX[pIdx]) * t;
                  dstY[outCount] = bodyMaxY;
                  dstZ[outCount] = srcZ[pIdx] + (srcZ[vi] - srcZ[pIdx]) * t;
                  outCount++;
                }
                if (cIn) {
                  dstX[outCount] = srcX[vi];
                  dstY[outCount] = srcY[vi];
                  dstZ[outCount] = srcZ[vi];
                  outCount++;
                }
                pIdx = vi;
                pIn = cIn;
              }
              curCount = outCount;
              srcX = dstX;
              srcZ = dstZ;
            }

            polyCount = curCount;
            polyX = srcX;
            polyZ = srcZ;
          }

          if (polyCount < 3) continue;

          if (absNy > 0.08) {
            let inside = false;
            for (let fi = 1; fi + 1 < polyCount; fi++) {
              if (
                pointInTriXZ(
                  posObj.x,
                  posObj.z,
                  polyX[0],
                  polyZ[0],
                  polyX[fi],
                  polyZ[fi],
                  polyX[fi + 1],
                  polyZ[fi + 1],
                )
              ) {
                inside = true;
                break;
              }
            }
            if (inside) {
              if (absNy <= 0.45) {
                const nh = Math.hypot(tri.nx, tri.nz);
                if (nh > 1e-4) {
                  const p = radius * 0.72;
                  posObj.x += (tri.nx / nh) * p;
                  posObj.z += (tri.nz / nh) * p;
                  totalPush += p;
                }
              }
              continue;
            }
          }

          let bestX = posObj.x;
          let bestZ = posObj.z;
          let bestDistSq = Infinity;

          for (let ei = 0; ei < polyCount; ei++) {
            const nextEi = ei + 1 < polyCount ? ei + 1 : 0;
            const [cx, cz] = closestPointOnSegmentXZ(
              posObj.x,
              posObj.z,
              polyX[ei],
              polyZ[ei],
              polyX[nextEi],
              polyZ[nextEi],
            );
            const d = (posObj.x - cx) * (posObj.x - cx) + (posObj.z - cz) * (posObj.z - cz);
            if (d < bestDistSq) {
              bestDistSq = d;
              bestX = cx;
              bestZ = cz;
            }
          }

          if (bestDistSq < rSq) {
            if (bestDistSq > 1e-8) {
              const dist = Math.sqrt(bestDistSq);
              const push = radius - dist;
              posObj.x += ((posObj.x - bestX) / dist) * push;
              posObj.z += ((posObj.z - bestZ) / dist) * push;
              totalPush += push;
            } else if (absNy <= 0.45) {
              const nh = Math.hypot(tri.nx, tri.nz);
              if (nh > 1e-4) {
                const p = radius * 0.5;
                posObj.x += (tri.nx / nh) * p;
                posObj.z += (tri.nz / nh) * p;
                totalPush += p;
              }
            }
          }
        }
      }
    }
    return totalPush;
  }

  public raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    minHitDist = 0.05,
  ): number | null {
    const endX = origin.x + dir.x * maxDist;
    const endY = origin.y + dir.y * maxDist;
    const endZ = origin.z + dir.z * maxDist;
    const minRx = Math.min(origin.x, endX) - 0.5;
    const maxRx = Math.max(origin.x, endX) + 0.5;
    const minRy = Math.min(origin.y, endY) - 1.0;
    const maxRy = Math.max(origin.y, endY) + 1.0;
    const minRz = Math.min(origin.z, endZ) - 0.5;
    const maxRz = Math.max(origin.z, endZ) + 0.5;

    if (maxRx < this.minX || minRx > this.maxX || maxRz < this.minZ || minRz > this.maxZ) {
      return null;
    }

    const stepSize = Math.min(2.4, Math.max(1.2, this.cellSize * 0.4));
    const numSteps = Math.max(1, Math.ceil(maxDist / stepSize));
    const stamp = ++this.stampCounter;
    let bestT = maxDist + 1;
    let prevIx = Number.NaN;
    let prevIz = Number.NaN;

    for (let s = 0; s <= numSteps; s++) {
      const dist = (s / numSteps) * maxDist;
      if (dist > bestT) break;
      const sx = origin.x + dir.x * dist;
      const sz = origin.z + dir.z * dist;
      const ix = Math.floor(sx / this.cellSize);
      const iz = Math.floor(sz / this.cellSize);
      if (ix === prevIx && iz === prevIz) continue;
      prevIx = ix;
      prevIz = iz;

      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const tris = this.allCells.get(this.key(ix + ox, iz + oz));
          if (!tris) continue;
          for (let i = 0; i < tris.length; i++) {
            const tri = tris[i];
            if (tri.stamp === stamp) continue;
            tri.stamp = stamp;

            if (tri.maxY < minRy || tri.minY > maxRy) continue;

            _tA.set(tri.ax, tri.ay, tri.az);
            _tE1.set(tri.bx - tri.ax, tri.by - tri.ay, tri.bz - tri.az);
            _tE2.set(tri.cx - tri.ax, tri.cy - tri.ay, tri.cz - tri.az);
            _tP.crossVectors(dir, _tE2);
            const det = _tE1.dot(_tP);
            if (Math.abs(det) < 1e-7) continue;
            const invDet = 1 / det;
            _tTvec.subVectors(origin, _tA);
            const u = _tTvec.dot(_tP) * invDet;
            if (u < 0 || u > 1) continue;
            _tQ.crossVectors(_tTvec, _tE1);
            const v = dir.dot(_tQ) * invDet;
            if (v < 0 || u + v > 1) continue;
            const t = _tE2.dot(_tQ) * invDet;
            if (t > minHitDist && t < bestT && t <= maxDist) {
              bestT = t;
            }
          }
        }
      }
    }

    return bestT <= maxDist ? bestT : null;
  }
}

export interface BermudaBuildingSpot {
  x: number;
  z: number;
  w: number;
  d: number;
  groundY: number;
  topY: number;
  secondFloorY: number | null;
  name: string;
}

const SKIP_BUILDING_RE =
  /terrain|water|ocean|sea|sky|cloud|highway|airport_road|p_road|road|runway|grass|tree|bush|palm|rock|cliff|mountain|sand|beach|leave|leaf|leaves|pinecone|trunk|bark|plant|foliage|hedge|shrub|vine|fern|fence|barbed|barrier|lamp|stone bridge|bridge|l_floor|floor\.|ground\.|Text_Material|B2_NeoParadise/i;

export function extractBermudaBuildingSpots(
  root: THREE.Object3D,
  grid: MeshCollisionGrid,
): BermudaBuildingSpot[] {
  root.updateMatrixWorld(true);
  const spots: BermudaBuildingSpot[] = [];
  const meshBox = new THREE.Box3();
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();

  root.traverse((node) => {
    const landmarkSpots = node.userData?.b2LandmarkSpots as B2LandmarkSpot[] | undefined;
    if (Array.isArray(landmarkSpots)) {
      for (let i = 0; i < landmarkSpots.length; i++) {
        const ls = landmarkSpots[i];
        if (ls.groundY < BERMUDA_GLB_WATER_Y + 0.1) continue;
        if (spots.some((sp) => Math.hypot(sp.x - ls.x, sp.z - ls.z) < 7.0)) continue;
        spots.push({
          x: ls.x,
          z: ls.z,
          w: ls.w,
          d: ls.d,
          groundY: ls.groundY,
          topY: ls.topY,
          secondFloorY: null,
          name: ls.name,
        });
      }
    }

    if (!(node as THREE.Mesh).isMesh || (node as THREE.InstancedMesh).isInstancedMesh) return;
    const mesh = node as THREE.Mesh;
    if (!mesh.visible || SKIP_BUILDING_RE.test(mesh.name)) return;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) return;

    meshBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
    meshBox.getSize(size);
    meshBox.getCenter(center);

    // Keep real house/compound/hangar structures inside the island bounds
    if (
      Math.abs(center.x) > 950 ||
      Math.abs(center.z) > 920 ||
      size.x < 4.5 ||
      size.z < 4.5 ||
      size.x > 160 ||
      size.z > 160 ||
      size.y < 2.2
    ) {
      return;
    }

    // Deduplicate overlapping mesh parts in the same building footprint (~7m)
    for (let i = 0; i < spots.length; i++) {
      if (Math.hypot(spots[i].x - center.x, spots[i].z - center.z) < 7.0) {
        if (size.x * size.z > spots[i].w * spots[i].d) {
          spots[i].w = Math.max(spots[i].w, size.x);
          spots[i].d = Math.max(spots[i].d, size.z);
          spots[i].topY = Math.max(spots[i].topY, meshBox.max.y);
        }
        return;
      }
    }

    const groundY = grid.sampleTerrainHeight(center.x, center.z, meshBox.min.y);
    if (groundY < BERMUDA_GLB_WATER_Y + 0.1) return;

    const floorY = grid.sampleFloorHeight(center.x, center.z, groundY + 1.8, groundY);
    const secondCandidate = grid.sampleFloorHeight(
      center.x,
      center.z,
      groundY + 5.2,
      groundY,
    );
    const hasSecond =
      size.y >= 5.2 &&
      secondCandidate > floorY + 2.1 &&
      secondCandidate < floorY + 5.4;

    spots.push({
      x: center.x,
      z: center.z,
      w: Math.min(48, Math.max(6, size.x)),
      d: Math.min(48, Math.max(6, size.z)),
      groundY: floorY,
      topY: meshBox.max.y,
      secondFloorY: hasSecond ? secondCandidate : null,
      name: mesh.name || 'structure',
    });
  });

  return spots;
}

export function generateBermudaMinimapCanvas(
  grid: MeshCollisionGrid,
  buildings: MinimapBuilding[],
  mapRange = BERMUDA_GLB_MAP_RANGE,
): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const span = mapRange * 2;

  for (let py = 0; py < size; py++) {
    const wz = -mapRange + ((py + 0.5) / size) * span;
    for (let px = 0; px < size; px++) {
      const wx = -mapRange + ((px + 0.5) / size) * span;
      const idx = (py * size + px) * 4;

      const tY = grid.sampleTerrainHeight(wx, wz, -999);
      const topY = grid.sampleFloorHeight(wx, wz, 140, -999);

      if (tY <= -900 || tY < BERMUDA_GLB_WATER_Y - 0.15) {
        // Ocean water with subtle shallow turquoise halo near coastline
        const shallow = tY > -4.2 && tY > -900;
        data[idx] = shallow ? 31 : 20;
        data[idx + 1] = shallow ? 136 : 73;
        data[idx + 2] = shallow ? 172 : 110;
        data[idx + 3] = 255;
      } else if (tY < BERMUDA_GLB_WATER_Y + 0.85) {
        // Sandy shoreline
        data[idx] = 216;
        data[idx + 1] = 192;
        data[idx + 2] = 132;
        data[idx + 3] = 255;
      } else if (topY > tY + 2.2) {
        // Roof / compound structure surface
        data[idx] = 185;
        data[idx + 1] = 176;
        data[idx + 2] = 158;
        data[idx + 3] = 255;
      } else {
        // Natural terrain shaded by altitude
        const elev = THREE.MathUtils.clamp((tY + 1) / 38, 0, 1);
        data[idx] = Math.round(86 + elev * 42);
        data[idx + 1] = Math.round(118 + elev * 28);
        data[idx + 2] = Math.round(62 + elev * 20);
        data[idx + 3] = 255;
      }
    }
  }

  ctx.putImageData(img, 0, 0);

  // Subtle contour outlines for detected building footprints
  const worldToPx = size / span;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const px = (b.x + mapRange) * worldToPx;
    const py = (b.z + mapRange) * worldToPx;
    const bw = Math.max(2.6, b.w * worldToPx);
    const bd = Math.max(2.6, b.d * worldToPx);
    ctx.fillStyle = b.kind === 'sobrado' || b.kind === 'tower' ? '#f59e0b' : '#e7dcc2';
    ctx.strokeStyle = '#3b2f20';
    ctx.lineWidth = 0.8;
    ctx.fillRect(px - bw * 0.5, py - bd * 0.5, bw, bd);
    ctx.strokeRect(px - bw * 0.5, py - bd * 0.5, bw, bd);
  }

  return canvas;
}
