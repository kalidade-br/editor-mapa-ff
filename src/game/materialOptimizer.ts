import * as THREE from 'three';

const FOLIAGE_NAME_RE =
  /leaf|leaves|leave|foliage|tree|bush|shrub|palm|grass|fern|hedge|vine|ivy|plant|canopy|crown|folha|arvore|arbusto|grama|copa/i;
const SOLID_OVERRIDE_RE =
  /terrain|ground|road|highway|airport_road|p_road|runway|asphalt|wall|house|building|roof|floor|bridge|platform|hangar|rock|cliff|mountain|crate|box|barrel|metal|concrete|brick|wood_plank|plank|trunk|bark/i;

const _invRootMat = new THREE.Matrix4();
const _instLocalMat = new THREE.Matrix4();

export function isFoliageMaterialOrNode(
  nodeName: string,
  matName: string,
  mat?: THREE.Material | null,
): boolean {
  if (SOLID_OVERRIDE_RE.test(nodeName) && !/leave|leaf|leaves|foliage/i.test(nodeName)) {
    return false;
  }
  const combined = `${nodeName} ${matName}`;
  if (FOLIAGE_NAME_RE.test(combined) && !/trunk|bark/i.test(combined)) {
    return true;
  }
  if (
    mat &&
    !SOLID_OVERRIDE_RE.test(combined) &&
    typeof mat.alphaTest === 'number' &&
    mat.alphaTest > 0 &&
    mat.side === THREE.DoubleSide
  ) {
    return true;
  }
  return false;
}

export function enforceMobileTextureFlags(tex: THREE.Texture | null | undefined, isColorMap: boolean): void {
  if (!tex) return;
  let changed = false;
  if (tex.anisotropy !== 1) {
    tex.anisotropy = 1;
    changed = true;
  }
  if (isColorMap && tex.colorSpace !== THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
    changed = true;
  }
  if (changed) {
    tex.needsUpdate = true;
  }
}

export function toFF2017Material(
  srcMat: THREE.Material,
  options?: {
    nodeName?: string;
    forceBasic?: boolean;
    cache?: Map<THREE.Material, THREE.Material>;
  },
): THREE.Material {
  const nodeName = options?.nodeName ?? '';
  const matName = srcMat.name ?? '';
  const useBasic =
    Boolean(options?.forceBasic) ||
    (srcMat as THREE.MeshBasicMaterial).isMeshBasicMaterial ||
    isFoliageMaterialOrNode(nodeName, matName, srcMat);

  const cached = options?.cache?.get(srcMat);
  if (cached) {
    const cachedIsBasic = (cached as THREE.MeshBasicMaterial).isMeshBasicMaterial;
    if (cachedIsBasic === useBasic || (srcMat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
      return cached;
    }
  }

  if ((srcMat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const bm = srcMat as THREE.MeshBasicMaterial;
    enforceMobileTextureFlags(bm.map, true);
    if (bm.envMap) {
      bm.envMap = null;
      bm.needsUpdate = true;
    }
    options?.cache?.set(srcMat, bm);
    return bm;
  }

  if ((srcMat as THREE.MeshLambertMaterial).isMeshLambertMaterial && !useBasic) {
    const lm = srcMat as THREE.MeshLambertMaterial;
    enforceMobileTextureFlags(lm.map, true);
    if (lm.envMap || lm.aoMap || lm.specularMap) {
      lm.envMap = null;
      lm.aoMap = null;
      lm.specularMap = null;
      lm.needsUpdate = true;
    }
    options?.cache?.set(srcMat, lm);
    return lm;
  }

  const anyMat = srcMat as THREE.MeshStandardMaterial;
  const color = anyMat.color ? anyMat.color.clone() : new THREE.Color(0xffffff);
  const map = anyMat.map ?? null;
  enforceMobileTextureFlags(map, true);

  let out: THREE.Material;
  if (useBasic) {
    const basicMat = new THREE.MeshBasicMaterial({
      name: matName,
      color,
      map,
      transparent: Boolean(anyMat.transparent),
      opacity: typeof anyMat.opacity === 'number' ? anyMat.opacity : 1,
      alphaTest: typeof anyMat.alphaTest === 'number' ? anyMat.alphaTest : 0,
      side: anyMat.side ?? THREE.FrontSide,
      vertexColors: Boolean(anyMat.vertexColors),
      depthWrite: typeof anyMat.depthWrite === 'boolean' ? anyMat.depthWrite : true,
      depthTest: typeof anyMat.depthTest === 'boolean' ? anyMat.depthTest : true,
      fog: typeof anyMat.fog === 'boolean' ? anyMat.fog : true,
    });
    basicMat.userData = { ...srcMat.userData };
    out = basicMat;
  } else {
    const hasEmissive =
      anyMat.emissive &&
      (anyMat.emissive.r > 0.01 || anyMat.emissive.g > 0.01 || anyMat.emissive.b > 0.01);
    const lambertMat = new THREE.MeshLambertMaterial({
      name: matName,
      color,
      map,
      emissive: hasEmissive ? anyMat.emissive.clone() : new THREE.Color(0x000000),
      emissiveIntensity: hasEmissive ? Math.min(1, anyMat.emissiveIntensity ?? 1) : 0,
      transparent: Boolean(anyMat.transparent),
      opacity: typeof anyMat.opacity === 'number' ? anyMat.opacity : 1,
      alphaTest: typeof anyMat.alphaTest === 'number' ? anyMat.alphaTest : 0,
      side: anyMat.side ?? THREE.FrontSide,
      vertexColors: Boolean(anyMat.vertexColors),
      depthWrite: typeof anyMat.depthWrite === 'boolean' ? anyMat.depthWrite : true,
      depthTest: typeof anyMat.depthTest === 'boolean' ? anyMat.depthTest : true,
      fog: typeof anyMat.fog === 'boolean' ? anyMat.fog : true,
    });
    lambertMat.userData = { ...srcMat.userData };
    out = lambertMat;
  }

  if (!useBasic || isFoliageMaterialOrNode('', matName, srcMat)) {
    options?.cache?.set(srcMat, out);
  }
  return out;
}

export function ensureSkinnedMeshCullingSphere(
  mesh: THREE.SkinnedMesh,
  minLocalRadius = 2.2,
): void {
  const geo = mesh.geometry;
  if (!geo) return;
  if (!geo.boundingSphere) {
    geo.computeBoundingSphere();
  }
  if (geo.boundingSphere && geo.boundingSphere.radius < minLocalRadius) {
    geo.boundingSphere.radius = minLocalRadius;
  }
}

export function optimizeObjectFF2017(
  root: THREE.Object3D,
  options?: {
    hideWatermark?: boolean;
    minSkinnedCullRadius?: number;
    materialCache?: Map<THREE.Material, THREE.Material>;
  },
): void {
  const cache = options?.materialCache ?? new Map<THREE.Material, THREE.Material>();
  const minSkinRad = options?.minSkinnedCullRadius ?? 2.2;

  root.traverse((node) => {
    if (options?.hideWatermark && /^Text_Material/i.test(node.name)) {
      node.visible = false;
      return;
    }
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.Mesh;

    if (options?.hideWatermark && /^Text_Material/i.test(mesh.name)) {
      mesh.visible = false;
      return;
    }

    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;

    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      ensureSkinnedMeshCullingSphere(mesh as THREE.SkinnedMesh, minSkinRad);
    } else if (mesh.geometry && !mesh.geometry.boundingSphere) {
      mesh.geometry.computeBoundingSphere();
    }

    if (Array.isArray(mesh.material)) {
      const nextMats: THREE.Material[] = new Array(mesh.material.length);
      for (let i = 0; i < mesh.material.length; i++) {
        const m = mesh.material[i];
        if (!m) {
          nextMats[i] = m;
          continue;
        }
        if (options?.hideWatermark && /^Text_Material/i.test(m.name)) {
          mesh.visible = false;
        }
        nextMats[i] = toFF2017Material(m, {
          nodeName: mesh.name,
          cache,
        });
      }
      mesh.material = nextMats;
    } else if (mesh.material) {
      if (options?.hideWatermark && /^Text_Material/i.test(mesh.material.name)) {
        mesh.visible = false;
      }
      mesh.material = toFF2017Material(mesh.material, {
        nodeName: mesh.name,
        cache,
      });
    }
  });
}

function getMaterialKey(mat: THREE.Material | THREE.Material[]): string {
  if (Array.isArray(mat)) {
    return mat.map((m) => (m ? m.uuid : 'null')).join(',');
  }
  return mat ? mat.uuid : 'null';
}

export function batchRepeatedMeshesToInstanced(
  root: THREE.Object3D,
  options?: {
    minGroupSize?: number;
    skipNameRe?: RegExp;
  },
): number {
  const minGroupSize = options?.minGroupSize ?? 2;
  const skipRe = options?.skipNameRe;
  root.updateMatrixWorld(true);
  _invRootMat.copy(root.matrixWorld).invert();

  const buckets = new Map<
    string,
    {
      geometry: THREE.BufferGeometry;
      material: THREE.Material | THREE.Material[];
      meshes: THREE.Mesh[];
      sampleName: string;
    }
  >();

  root.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    if ((node as THREE.SkinnedMesh).isSkinnedMesh) return;
    if ((node as THREE.InstancedMesh).isInstancedMesh) return;

    const mesh = node as THREE.Mesh;
    if (!mesh.visible) return;
    if (skipRe && skipRe.test(mesh.name)) return;
    if (!mesh.geometry || !mesh.material) return;

    const key = `${mesh.geometry.uuid}|${getMaterialKey(mesh.material)}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        geometry: mesh.geometry,
        material: mesh.material,
        meshes: [],
        sampleName: mesh.name || 'prop',
      };
      buckets.set(key, bucket);
    }
    bucket.meshes.push(mesh);
  });

  let instancedCreated = 0;

  for (const bucket of buckets.values()) {
    const list = bucket.meshes;
    if (list.length < minGroupSize) continue;

    const inst = new THREE.InstancedMesh(
      bucket.geometry,
      bucket.material,
      list.length,
    );
    inst.name = `Instanced_${bucket.sampleName}`;
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.frustumCulled = true;

    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      _instLocalMat.multiplyMatrices(_invRootMat, m.matrixWorld);
      inst.setMatrixAt(i, _instLocalMat);
      m.parent?.remove(m);
    }

    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    root.add(inst);
    instancedCreated++;
  }

  return instancedCreated;
}

let sharedBlobGeo: THREE.CircleGeometry | null = null;
const sharedBlobMats = new Map<string, THREE.MeshBasicMaterial>();

export function getSharedBlobShadowGeometry(): THREE.CircleGeometry {
  if (!sharedBlobGeo) {
    sharedBlobGeo = new THREE.CircleGeometry(1, 14);
    sharedBlobGeo.rotateX(-Math.PI / 2);
  }
  return sharedBlobGeo;
}

export function getSharedBlobShadowMaterial(
  contactShadowTex: THREE.Texture,
  opacity = 0.52,
): THREE.MeshBasicMaterial {
  enforceMobileTextureFlags(contactShadowTex, true);
  const key = `${contactShadowTex.uuid}_${opacity.toFixed(2)}`;
  let mat = sharedBlobMats.get(key);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    sharedBlobMats.set(key, mat);
  }
  return mat;
}

export function createBlobShadowMesh(
  contactShadowTex: THREE.Texture,
  radius = 0.56,
  opacity = 0.52,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    getSharedBlobShadowGeometry(),
    getSharedBlobShadowMaterial(contactShadowTex, opacity),
  );
  mesh.scale.setScalar(radius);
  mesh.position.y = 0.02;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = true;
  return mesh;
}

export interface MaterialPair {
  classic: THREE.Material;
  realistic: THREE.Material;
}

const materialPairs = new WeakMap<THREE.Material, MaterialPair>();

export function getMaterialPair(mat: THREE.Material | null | undefined): MaterialPair | undefined {
  return mat ? materialPairs.get(mat) : undefined;
}

const METAL_RE =
  /gun|weapon|rifle|pistol|smg|sniper|awm|ak47|m4a1|scar|xm8|ump|deagle|g18|m1014|barrel|rim|metal|steel|iron|chrome|shed|container|vehicle|car|jeep|sport|plane|airplane|propeller|vending|pad|trim/i;
const GLOSSY_RE = /glass|lens|ice|gloo|ffwc|water|ocean|sea|visor|scope|screen/i;
const MATTE_GROUND_RE =
  /terrain|ground|sand|grass|road|asphalt|highway|concrete|brick|stucco|wood|plank|bark|trunk|rock|cliff|roof|tile|floor|wall/i;
const SKIN_CLOTH_RE =
  /skin|face|head|body|shirt|pants|vest|hair|shoe|pack|backpack|cloth|fabric|bandage|gauze|glove/i;
const NO_CAST_SHADOW_RE =
  /terrain|ground|water|ocean|sea|sky|cloud|highway|airport_road|p_road|road|runway|floor|carpet|rug|sand/i;

function inferPbrParams(nodeName: string, matName: string): {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
} {
  const label = `${nodeName} ${matName}`;
  if (GLOSSY_RE.test(label)) {
    return { roughness: 0.16, metalness: 0.14, envMapIntensity: 1.25 };
  }
  if (METAL_RE.test(label)) {
    return { roughness: 0.34, metalness: 0.62, envMapIntensity: 1.15 };
  }
  if (SKIN_CLOTH_RE.test(label)) {
    return { roughness: 0.72, metalness: 0.04, envMapIntensity: 0.65 };
  }
  if (MATTE_GROUND_RE.test(label)) {
    return { roughness: 0.84, metalness: 0.04, envMapIntensity: 0.52 };
  }
  return { roughness: 0.58, metalness: 0.12, envMapIntensity: 0.82 };
}

export function setTextureAnisotropyOnMaterial(
  mat: THREE.Material,
  aniso: number,
): void {
  const resolved = Math.max(1, aniso);
  const anyMat = mat as unknown as {
    map?: THREE.Texture | null;
    normalMap?: THREE.Texture | null;
    roughnessMap?: THREE.Texture | null;
    metalnessMap?: THREE.Texture | null;
    aoMap?: THREE.Texture | null;
    emissiveMap?: THREE.Texture | null;
  };
  const colorTexes = [anyMat.map, anyMat.emissiveMap];
  for (let i = 0; i < colorTexes.length; i++) {
    const t = colorTexes[i];
    if (!t) continue;
    let changed = false;
    if (t.colorSpace !== THREE.SRGBColorSpace) {
      t.colorSpace = THREE.SRGBColorSpace;
      changed = true;
    }
    if (t.anisotropy !== resolved) {
      t.anisotropy = resolved;
      changed = true;
    }
    if (changed) t.needsUpdate = true;
  }
  const dataTexes = [anyMat.normalMap, anyMat.roughnessMap, anyMat.metalnessMap, anyMat.aoMap];
  for (let i = 0; i < dataTexes.length; i++) {
    const t = dataTexes[i];
    if (!t) continue;
    if (t.anisotropy !== resolved) {
      t.anisotropy = resolved;
      t.needsUpdate = true;
    }
  }
}

export function syncMaterialPairProperties(mat: THREE.Material): void {
  const pair = materialPairs.get(mat);
  if (!pair) return;
  const partner = pair.classic === mat ? pair.realistic : pair.classic;
  if (!partner || partner === mat) return;

  const src = mat as THREE.MeshStandardMaterial;
  const dst = partner as THREE.MeshStandardMaterial;
  if (src.color && dst.color) dst.color.copy(src.color);
  if ('map' in src && 'map' in dst && dst.map !== src.map) {
    dst.map = src.map;
    dst.needsUpdate = true;
  }
  if (src.emissive && dst.emissive) dst.emissive.copy(src.emissive);
  if ('emissiveMap' in src && 'emissiveMap' in dst && dst.emissiveMap !== src.emissiveMap) {
    dst.emissiveMap = src.emissiveMap;
    dst.needsUpdate = true;
  }
  if (typeof src.emissiveIntensity === 'number' && 'emissiveIntensity' in dst) {
    dst.emissiveIntensity = src.emissiveIntensity;
  }
  dst.transparent = src.transparent;
  dst.opacity = src.opacity;
  dst.alphaTest = src.alphaTest;
  dst.side = src.side;
}

export function getOrCreateMaterialPair(
  srcMat: THREE.Material,
  nodeName = '',
): MaterialPair {
  const existing = materialPairs.get(srcMat);
  if (existing) return existing;

  if (
    (srcMat as THREE.MeshBasicMaterial).isMeshBasicMaterial ||
    (srcMat as THREE.ShaderMaterial).isShaderMaterial ||
    (srcMat as THREE.ShadowMaterial).isShadowMaterial ||
    (srcMat as THREE.LineBasicMaterial).isLineBasicMaterial ||
    isFoliageMaterialOrNode(nodeName, srcMat.name ?? '', srcMat)
  ) {
    const pair: MaterialPair = { classic: srcMat, realistic: srcMat };
    materialPairs.set(srcMat, pair);
    return pair;
  }

  if ((srcMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    const pbr = srcMat as THREE.MeshStandardMaterial;
    const hasMaps = Boolean(pbr.roughnessMap || pbr.metalnessMap || pbr.normalMap);
    if (!hasMaps) {
      const inferred = inferPbrParams(nodeName, pbr.name ?? '');
      if (typeof pbr.roughness !== 'number' || pbr.roughness === 1) {
        pbr.roughness = inferred.roughness;
      }
      if (typeof pbr.metalness !== 'number' || pbr.metalness === 0) {
        pbr.metalness = inferred.metalness;
      }
      if (typeof pbr.envMapIntensity !== 'number' || pbr.envMapIntensity === 1) {
        pbr.envMapIntensity = inferred.envMapIntensity;
      }
    } else if (typeof pbr.envMapIntensity !== 'number') {
      pbr.envMapIntensity = 1.05;
    }

    const classic = new THREE.MeshLambertMaterial({
      name: pbr.name,
      color: pbr.color ? pbr.color.clone() : new THREE.Color(0xffffff),
      map: pbr.map ?? null,
      emissive: pbr.emissive ? pbr.emissive.clone() : new THREE.Color(0x000000),
      emissiveMap: pbr.emissiveMap ?? null,
      emissiveIntensity: pbr.emissiveIntensity ?? 1,
      transparent: pbr.transparent,
      opacity: pbr.opacity,
      alphaTest: pbr.alphaTest,
      side: pbr.side,
      vertexColors: pbr.vertexColors,
      depthWrite: pbr.depthWrite,
      depthTest: pbr.depthTest,
      fog: pbr.fog,
      polygonOffset: pbr.polygonOffset,
      polygonOffsetFactor: pbr.polygonOffsetFactor,
      polygonOffsetUnits: pbr.polygonOffsetUnits,
    });
    const pair: MaterialPair = { classic, realistic: pbr };
    classic.userData = { ...pbr.userData, disposeMap: false };
    materialPairs.set(pbr, pair);
    materialPairs.set(classic, pair);
    return pair;
  }

  // Upgrade MeshLambertMaterial (or any other lit material) -> dual Classic + Realistic PBR pair
  const lamb = srcMat as THREE.MeshLambertMaterial;
  const inferred = inferPbrParams(nodeName, lamb.name ?? '');
  const realistic = new THREE.MeshStandardMaterial({
    name: lamb.name,
    color: lamb.color ? lamb.color.clone() : new THREE.Color(0xffffff),
    map: lamb.map ?? null,
    emissive: lamb.emissive ? lamb.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: lamb.emissiveMap ?? null,
    emissiveIntensity: lamb.emissiveIntensity ?? 1,
    roughness: inferred.roughness,
    metalness: inferred.metalness,
    envMapIntensity: inferred.envMapIntensity,
    transparent: lamb.transparent,
    opacity: lamb.opacity,
    alphaTest: lamb.alphaTest,
    side: lamb.side,
    vertexColors: lamb.vertexColors,
    depthWrite: lamb.depthWrite,
    depthTest: lamb.depthTest,
    fog: lamb.fog,
    polygonOffset: lamb.polygonOffset,
    polygonOffsetFactor: lamb.polygonOffsetFactor,
    polygonOffsetUnits: lamb.polygonOffsetUnits,
  });

  const pair: MaterialPair = { classic: lamb, realistic };
  realistic.userData = { ...lamb.userData, disposeMap: false };
  materialPairs.set(lamb, pair);
  materialPairs.set(realistic, pair);
  return pair;
}

export function applyMaterialRealism(
  root: THREE.Object3D,
  options: {
    realistic: boolean;
    castShadow?: boolean;
    receiveShadow?: boolean;
    anisotropy?: number;
    envMapIntensity?: number;
    skipCastShadowRe?: RegExp;
    skipMeshPredicate?: (mesh: THREE.Mesh) => boolean;
  },
): void {
  const aniso = Math.max(1, options.anisotropy ?? 1);
  const castAllowed = Boolean(options.castShadow);
  const recvAllowed = Boolean(options.receiveShadow);
  const noCastRe = options.skipCastShadowRe ?? NO_CAST_SHADOW_RE;

  root.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.Mesh;

    if (
      mesh.userData?.targetId ||
      mesh.userData?.remoteAccountId ||
      options.skipMeshPredicate?.(mesh)
    ) {
      return;
    }

    const nameLabel = `${mesh.name} ${mesh.parent?.name ?? ''}`;
    const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const firstMat = matList[0];
    const isEffectOrOverlay =
      !firstMat ||
      ((firstMat as THREE.MeshBasicMaterial).isMeshBasicMaterial &&
        firstMat.depthWrite === false &&
        firstMat.transparent);

    if (isEffectOrOverlay) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      return;
    }

    mesh.castShadow = castAllowed && !noCastRe.test(nameLabel);
    mesh.receiveShadow = recvAllowed;

    if (Array.isArray(mesh.material)) {
      let changed = false;
      const nextMats = new Array<THREE.Material>(mesh.material.length);
      for (let i = 0; i < mesh.material.length; i++) {
        const cur = mesh.material[i];
        if (!cur) {
          nextMats[i] = cur;
          continue;
        }
        const pair = getOrCreateMaterialPair(cur, mesh.name);
        syncMaterialPairProperties(cur);
        const target = options.realistic ? pair.realistic : pair.classic;
        if (options.realistic && typeof options.envMapIntensity === 'number' && (target as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const sm = target as THREE.MeshStandardMaterial;
          const inferred = inferPbrParams(mesh.name, sm.name ?? '');
          sm.envMapIntensity = inferred.envMapIntensity * options.envMapIntensity;
        }
        setTextureAnisotropyOnMaterial(target, aniso);
        nextMats[i] = target;
        if (target !== cur) changed = true;
      }
      if (changed) mesh.material = nextMats;
    } else if (mesh.material) {
      const cur = mesh.material;
      const pair = getOrCreateMaterialPair(cur, mesh.name);
      syncMaterialPairProperties(cur);
      const target = options.realistic ? pair.realistic : pair.classic;
      if (options.realistic && typeof options.envMapIntensity === 'number' && (target as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const sm = target as THREE.MeshStandardMaterial;
        const inferred = inferPbrParams(mesh.name, sm.name ?? '');
        sm.envMapIntensity = inferred.envMapIntensity * options.envMapIntensity;
      }
      setTextureAnisotropyOnMaterial(target, aniso);
      if (target !== cur) {
        mesh.material = target;
      }
    }
  });
}
