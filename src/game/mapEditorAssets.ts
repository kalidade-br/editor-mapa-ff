import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import {
  BuildingPrototype,
  ExternalWorldAssets,
  getBuildingDisplayName,
  registerSpecGlossPlugin,
} from './externalAssets';
import type { GlooVariantAssets } from './glooBuilder';

export type EditorAssetCategory =
  | 'enterable'
  | 'structures'
  | 'platforms'
  | 'props'
  | 'nature'
  | 'interactive'
  | 'primitives'
  | 'custom';

export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type GizmoSpace = 'world' | 'local';
export type TerrainBrushMode = 'none' | 'smooth' | 'flatten' | 'raise' | 'lower';
export type CustomImageShape = 'panel' | 'box' | 'floor';

export interface EditorAssetDef {
  id: string;
  label: string;
  category: EditorAssetCategory;
  isEnterable?: boolean;
  isCustom?: boolean;
  customKind?: 'glb' | 'image';
  customImageShape?: CustomImageShape;
  sourceBase64?: string;
  size: { w: number; h: number; d: number };
  thumbnailUrl?: string;
  createInstance: () => THREE.Group;
}

export interface EditorSelectedInfo {
  uuid: string;
  name: string;
  label: string;
  category: string;
  isHollowShell: boolean;
  isEnterableBuilding: boolean;
  protoId?: string;
  assetId?: string;
  position: { x: number; y: number; z: number };
  rotationDeg: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
  dimensions: { w: number; h: number; d: number };
  visible: boolean;
}

export interface EditorSceneNodeSummary {
  uuid: string;
  name: string;
  label: string;
  category: string;
  isHollowShell: boolean;
  isEnterableBuilding: boolean;
  isPlaced: boolean;
  position: { x: number; y: number; z: number };
  dimensions: { w: number; h: number; d: number };
}

export const EDITOR_CATEGORY_LABELS: Record<EditorAssetCategory, string> = {
  enterable: 'Casas c/ Interior',
  structures: 'Galpões & Estruturas',
  platforms: 'Plataformas & Pisos',
  props: 'Objetos & Props',
  nature: 'Natureza',
  interactive: 'Interativos FF',
  primitives: 'Blocos & Rampas',
  custom: 'Meus Uploads',
};

const _normBox = new THREE.Box3();
const _normCenter = new THREE.Vector3();
const _normSize = new THREE.Vector3();

/**
 * Normalizes any cloned 3D mesh/group so its horizontal center sits at X=0, Z=0
 * and its bottom rests cleanly at Y=0.
 */
export function normalizeAssetPivotBottomCenter(
  obj: THREE.Object3D,
): { group: THREE.Group; w: number; h: number; d: number } {
  const wrapper = new THREE.Group();
  wrapper.add(obj);
  wrapper.updateMatrixWorld(true);
  _normBox.setFromObject(obj);

  if (_normBox.isEmpty()) {
    return { group: wrapper, w: 1, h: 1, d: 1 };
  }

  _normBox.getCenter(_normCenter);
  _normBox.getSize(_normSize);
  obj.position.x -= _normCenter.x;
  obj.position.z -= _normCenter.z;
  obj.position.y -= _normBox.min.y;
  wrapper.updateMatrixWorld(true);

  return {
    group: wrapper,
    w: Math.max(0.2, Number(_normSize.x.toFixed(2))),
    h: Math.max(0.2, Number(_normSize.y.toFixed(2))),
    d: Math.max(0.2, Number(_normSize.z.toFixed(2))),
  };
}

function classifyExtractedMesh(name: string, w: number, h: number, d: number): EditorAssetCategory {
  if (/tree|palm|pine|bush|shrub|hedge|rock|stone|cliff|grass|plant|fern|flower|cactus|log|trunk|foliage|snakeweed|leave/i.test(name)) {
    return 'nature';
  }
  if (/plat|floor|ground|stair|ramp|deck|pavement|cementfactory_ground|longplat|tankplatform/i.test(name)) {
    return 'platforms';
  }
  if (/house|shed|tower|hangar|warehouse|garage|factory|building|wall|bridge|gate|roof|bunker|shack|tent|shelter|cabin|barrack|container|silo|tank|office|mill|observatory|church|clock|power_plant|crane|airport|pool|plane|petrol|outpost/i.test(name)) {
    return 'structures';
  }
  if (Math.max(w, d) >= 6.5 || h >= 3.2) {
    return 'structures';
  }
  return 'props';
}

export function formatCleanAssetLabel(rawName: string, fallbackPrefix = 'Objeto'): string {
  const friendly = getBuildingDisplayName(rawName);
  if (friendly && friendly !== rawName) return friendly;

  const lower = rawName.toLowerCase();
  if (/building_lod0_metal_04/i.test(rawName)) return 'Cobertura Galpão Claraboias (Factory)';
  if (/building_lod0\.001_concrete_wall_01_d\.040/i.test(rawName)) return 'Base Concreto Galpão Mega (Factory)';
  if (/l_inside_metal_longplat_a/i.test(lower)) return 'Plataforma Passarela Metal Longa';
  if (/l_inside_metal_longplat_b/i.test(lower)) return 'Plataforma Metal Quadrada (9x9m)';
  if (/l_inside_metal_stairs_a/i.test(lower)) return 'Escada Metal Industrial';
  if (/l_inside_metal_pillar_a/i.test(lower)) return 'Pilar Metal Industrial';
  if (/l_dts_cementfactory_ground/i.test(lower)) return 'Plataforma Concreto Factory';
  if (/tankplatform/i.test(lower)) return 'Plataforma Metálica Tanques';
  if (/power_plant_a/i.test(lower)) return 'Usina / Chaminé Gigante Factory';
  if (/airport buliding/i.test(lower)) return 'Torre de Controle Aeroporto';
  if (/l_crane01/i.test(lower)) return 'Guindaste Portuário';
  if (/crane_lod/i.test(lower)) return 'Guindaste Gigante';
  if (/storagetower/i.test(lower)) return 'Silo / Torre Armazenamento';
  if (/l_oil_tank/i.test(lower)) return 'Tanque de Óleo Cilíndrico';
  if (/fuel_container/i.test(lower)) return 'Tanque de Combustível';
  if (/cargo_container|container_big/i.test(lower)) return 'Container de Carga';
  if (/road_block/i.test(lower)) return 'Barreira / Bloqueio de Estrada';
  if (/barrierconcrete/i.test(lower)) return 'Barreira de Concreto';
  if (/^floor\./i.test(lower)) return 'Piso / Laje Concreto GLB';
  if (/^ground\./i.test(lower)) return 'Base / Piso Estrutural';
  if (/^pool/i.test(lower)) return 'Piscina';
  if (/^plane_a/i.test(lower)) return 'Avião Caído A';
  if (/^plane_b/i.test(lower)) return 'Avião Caído B';
  if (/electric_tower/i.test(lower)) return 'Torre de Energia';
  if (/pipe_gas/i.test(lower)) return 'Tubulação Industrial';
  if (/rock_big/i.test(lower)) return 'Rocha Grande';

  const cleaned = rawName
    .replace(/_LOD\d+/gi, '')
    .replace(/\.mesh(\.\d+)?$/gi, '')
    .replace(/\s*\(\d+\)/g, '')
    .replace(/_\d+$/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 38) : fallbackPrefix;
}

function makeCanvasTexture(
  drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 256,
  h = 256,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function createInteractiveDefs(glooAssets: GlooVariantAssets | null): EditorAssetDef[] {
  const defs: EditorAssetDef[] = [];

  // 1. Lojinha FF
  defs.push({
    id: 'interactive:lojinha',
    label: 'Lojinha Free Fire',
    category: 'interactive',
    size: { w: 1.4, h: 2.35, d: 1.05 },
    createInstance: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.35, 2.3, 0.95),
        new THREE.MeshLambertMaterial({ color: 0x162231 }),
      );
      body.position.y = 1.15;
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(1.42, 0.24, 1.02),
        new THREE.MeshLambertMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.25 }),
      );
      trim.position.y = 2.22;
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 1.02, 0.08),
        new THREE.MeshLambertMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.65 }),
      );
      screen.position.set(0, 1.38, 0.48);
      g.add(body, trim, screen);
      return g;
    },
  });

  // 2. Lançador Tático
  defs.push({
    id: 'interactive:lancador',
    label: 'Lançador Tático',
    category: 'interactive',
    size: { w: 2.6, h: 1.3, d: 2.6 },
    createInstance: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(1.15, 1.35, 0.25, 14),
        new THREE.MeshLambertMaterial({ color: 0x1e293b }),
      );
      base.position.y = 0.125;
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(1.3, 0.14, 1.6),
        new THREE.MeshLambertMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 0.35 }),
      );
      plate.position.set(0, 0.42, 0.15);
      plate.rotation.x = -0.48;
      g.add(base, plate);
      return g;
    },
  });

  // 3. Barril Explosivo
  defs.push({
    id: 'interactive:barril',
    label: 'Barril Explosivo',
    category: 'interactive',
    size: { w: 0.92, h: 1.28, d: 0.92 },
    createInstance: () => {
      const g = new THREE.Group();
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.45, 1.25, 14),
        new THREE.MeshLambertMaterial({ color: 0xdc2626, emissive: 0x7f1d1d, emissiveIntensity: 0.3 }),
      );
      barrel.position.y = 0.625;
      const bandTop = new THREE.Mesh(
        new THREE.CylinderGeometry(0.47, 0.47, 0.08, 14),
        new THREE.MeshLambertMaterial({ color: 0xfacc15 }),
      );
      bandTop.position.y = 0.96;
      const bandBot = bandTop.clone();
      bandBot.position.y = 0.28;
      g.add(barrel, bandTop, bandBot);
      return g;
    },
  });

  // 4. Paredes de Gelo
  if (glooAssets) {
    defs.push({
      id: 'interactive:gloo_classic',
      label: 'Parede de Gelo Clássica',
      category: 'interactive',
      size: { w: 3.4, h: 2.35, d: 0.65 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(glooAssets.classicGeo, glooAssets.classicMat);
        g.add(m);
        return normalizeAssetPivotBottomCenter(g).group;
      },
    });
    defs.push({
      id: 'interactive:gloo_ffwc',
      label: 'Parede de Gelo FFWC',
      category: 'interactive',
      size: { w: 3.4, h: 2.35, d: 0.65 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(glooAssets.ffwcGeo, glooAssets.ffwcMat);
        g.add(m);
        return normalizeAssetPivotBottomCenter(g).group;
      },
    });
  }

  // 5. Caixa AirDrop
  defs.push({
    id: 'interactive:airdrop',
    label: 'Caixa AirDrop',
    category: 'interactive',
    size: { w: 1.5, h: 1.5, d: 1.5 },
    createInstance: () => {
      const g = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(1.45, 1.45, 1.45),
        new THREE.MeshLambertMaterial({ color: 0x1e3a8a }),
      );
      box.position.y = 0.725;
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(1.48, 0.28, 1.48),
        new THREE.MeshLambertMaterial({ color: 0xfacc15 }),
      );
      stripe.position.y = 1.1;
      const lid = new THREE.Mesh(
        new THREE.BoxGeometry(1.52, 0.14, 1.52),
        new THREE.MeshLambertMaterial({ color: 0xdc2626 }),
      );
      lid.position.y = 1.48;
      g.add(box, stripe, lid);
      return g;
    },
  });

  // 6. Jeep Militar (decorativo/estrutural editável)
  defs.push({
    id: 'interactive:jeep',
    label: 'Jeep Militar',
    category: 'interactive',
    size: { w: 2.2, h: 1.85, d: 4.2 },
    createInstance: () => {
      const g = new THREE.Group();
      const olive = new THREE.MeshLambertMaterial({ color: 0x4b5320 });
      const dark = new THREE.MeshLambertMaterial({ color: 0x1f2421 });
      const glass = new THREE.MeshLambertMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.65 });
      const hull = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.75, 4.1), olive);
      hull.position.y = 0.72;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.85, 2.05), olive);
      cab.position.set(0, 1.42, -0.35);
      const wind = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.55, 0.1), glass);
      wind.position.set(0, 1.45, 0.68);
      wind.rotation.x = -0.2;
      const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12);
      wheelGeo.rotateZ(Math.PI / 2);
      g.add(hull, cab, wind);
      const wheelOffsets: Array<[number, number]> = [
        [-1.02, 1.32],
        [1.02, 1.32],
        [-1.02, -1.32],
        [1.02, -1.32],
      ];
      wheelOffsets.forEach(([wx, wz]) => {
        const w = new THREE.Mesh(wheelGeo, dark);
        w.position.set(wx, 0.42, wz);
        g.add(w);
      });
      return g;
    },
  });

  // 7. Carro Esportivo
  defs.push({
    id: 'interactive:sportscar',
    label: 'Carro Esportivo',
    category: 'interactive',
    size: { w: 2.1, h: 1.42, d: 4.35 },
    createInstance: () => {
      const g = new THREE.Group();
      const paint = new THREE.MeshLambertMaterial({ color: 0x0284c7 });
      const dark = new THREE.MeshLambertMaterial({ color: 0x111827 });
      const glass = new THREE.MeshLambertMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.68 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.62, 4.3), paint);
      body.position.y = 0.6;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.55, 2.1), glass);
      roof.position.set(0, 1.12, -0.18);
      const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.1, 0.32), dark);
      spoiler.position.set(0, 1.05, -2.02);
      const wheelGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.3, 12);
      wheelGeo.rotateZ(Math.PI / 2);
      g.add(body, roof, spoiler);
      [
        [-1.0, 1.38],
        [1.0, 1.38],
        [-1.0, -1.38],
        [1.0, -1.38],
      ].forEach(([wx, wz]) => {
        const w = new THREE.Mesh(wheelGeo, dark);
        w.position.set(wx, 0.37, wz);
        g.add(w);
      });
      return g;
    },
  });

  return defs;
}

function createPrimitiveDefs(): EditorAssetDef[] {
  const concreteTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 600; i++) {
      const x = ((i * 73) % w);
      const y = ((i * 139) % h);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.09)';
      ctx.fillRect(x, y, 4, 4);
    }
    ctx.strokeStyle = 'rgba(51,65,85,0.3)';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  });

  const woodTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#8b5a2b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#5c3a1a';
    ctx.lineWidth = 3;
    for (let y = 16; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  });

  const crateTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#4d6b3c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#2d4022';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.beginPath();
    ctx.moveTo(14, 14);
    ctx.lineTo(w - 14, h - 14);
    ctx.moveTo(w - 14, 14);
    ctx.lineTo(14, h - 14);
    ctx.stroke();
  });

  const matConcrete = new THREE.MeshLambertMaterial({ map: concreteTex, color: 0xd1d5db });
  const matWood = new THREE.MeshLambertMaterial({ map: woodTex, color: 0xc28f5c });
  const matCrate = new THREE.MeshLambertMaterial({ map: crateTex, color: 0x9bb580 });
  const matSteel = new THREE.MeshLambertMaterial({ color: 0x475569 });

  // Custom Wedge Ramp geometry
  const makeRampGeometry = (w = 4, h = 2.5, d = 6): THREE.BufferGeometry => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const positions = new Float32Array([
      // Bottom quad
      -hw, 0, -hd, hw, 0, -hd, hw, 0, hd,
      -hw, 0, -hd, hw, 0, hd, -hw, 0, hd,
      // Back wall (-Z)
      -hw, 0, -hd, -hw, h, -hd, hw, h, -hd,
      -hw, 0, -hd, hw, h, -hd, hw, 0, -hd,
      // Sloped top
      -hw, h, -hd, -hw, 0, hd, hw, 0, hd,
      -hw, h, -hd, hw, 0, hd, hw, h, -hd,
      // Left tri
      -hw, 0, -hd, -hw, 0, hd, -hw, h, -hd,
      // Right tri
      hw, 0, -hd, hw, h, -hd, hw, 0, hd,
    ]);
    const uvs = new Float32Array((positions.length / 3) * 2);
    for (let i = 0; i < positions.length / 3; i++) {
      uvs[i * 2] = (positions[i * 3] + hw) / w;
      uvs[i * 2 + 1] = (positions[i * 3 + 2] + hd) / d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };
  const rampGeo = makeRampGeometry(4, 2.5, 6);

  return [
    {
      id: 'prim:floor_slab',
      label: 'Piso / Laje Concreto',
      category: 'primitives',
      size: { w: 6, h: 0.4, d: 6 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 6), matConcrete);
        m.position.y = 0.2;
        g.add(m);
        return g;
      },
    },
    {
      id: 'prim:concrete_wall',
      label: 'Parede / Muro Concreto',
      category: 'primitives',
      size: { w: 6, h: 3.2, d: 0.45 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.BoxGeometry(6, 3.2, 0.45), matConcrete);
        m.position.y = 1.6;
        g.add(m);
        return g;
      },
    },
    {
      id: 'prim:ramp',
      label: 'Rampa Ajustável',
      category: 'primitives',
      size: { w: 4, h: 2.5, d: 6 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(rampGeo, matConcrete);
        g.add(m);
        return g;
      },
    },
    {
      id: 'prim:stairs',
      label: 'Escada Modular',
      category: 'primitives',
      size: { w: 3, h: 3.2, d: 4.5 },
      createInstance: () => {
        const g = new THREE.Group();
        const steps = 10;
        const stepH = 3.2 / steps;
        const stepD = 4.5 / steps;
        for (let i = 0; i < steps; i++) {
          const s = new THREE.Mesh(
            new THREE.BoxGeometry(3, stepH * (i + 1), stepD),
            matConcrete,
          );
          s.position.set(0, (stepH * (i + 1)) * 0.5, 4.5 * 0.5 - stepD * (i + 0.5));
          g.add(s);
        }
        return g;
      },
    },
    {
      id: 'prim:wood_bridge',
      label: 'Passarela / Ponte Madeira',
      category: 'primitives',
      size: { w: 4, h: 1.2, d: 10 },
      createInstance: () => {
        const g = new THREE.Group();
        const deck = new THREE.Mesh(new THREE.BoxGeometry(4, 0.35, 10), matWood);
        deck.position.y = 0.175;
        const railL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 10), matSteel);
        railL.position.set(-1.9, 0.7, 0);
        const railR = railL.clone();
        railR.position.x = 1.9;
        g.add(deck, railL, railR);
        return g;
      },
    },
    {
      id: 'prim:military_crate',
      label: 'Caixote Militar / Cover',
      category: 'primitives',
      size: { w: 1.6, h: 1.6, d: 1.6 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), matCrate);
        m.position.y = 0.8;
        g.add(m);
        return g;
      },
    },
    {
      id: 'prim:universal_block',
      label: 'Bloco Ajustável',
      category: 'primitives',
      size: { w: 2, h: 2, d: 2 },
      createInstance: () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(2, 2, 2),
          new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }),
        );
        m.position.y = 1;
        g.add(m);
        return g;
      },
    },
  ];
}

function buildCompositeLandmarksFromRaw(
  extAssets: ExternalWorldAssets | null,
): EditorAssetDef[] {
  if (!extAssets) return [];
  const sources = [extAssets.rawBermuda, extAssets.rawHangar].filter(
    (g): g is THREE.Group => Boolean(g),
  );
  if (sources.length === 0) return [];

  interface MeshEntry {
    source: THREE.Group;
    mesh: THREE.Mesh;
    box: THREE.Box3;
    center: THREE.Vector3;
    size: THREE.Vector3;
  }

  const entries: MeshEntry[] = [];
  for (const src of sources) {
    src.updateMatrixWorld(true);
    src.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh || (node as THREE.InstancedMesh).isInstancedMesh) return;
      const mesh = node as THREE.Mesh;
      if (!mesh.visible || !mesh.geometry) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      entries.push({ source: src, mesh, box, center, size });
    });
  }

  const makeCompositeFromMeshes = (
    id: string,
    label: string,
    category: EditorAssetCategory,
    meshes: THREE.Mesh[],
    isEnterable = false,
  ): EditorAssetDef | null => {
    if (meshes.length === 0) return null;
    const container = new THREE.Group();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const seenMeshSet = new Set<THREE.Mesh>();
    for (const srcMesh of meshes) {
      if (seenMeshSet.has(srcMesh)) continue;
      seenMeshSet.add(srcMesh);
      srcMesh.matrixWorld.decompose(pos, quat, scl);
      const clone = new THREE.Mesh(srcMesh.geometry, srcMesh.material);
      clone.name = srcMesh.name;
      clone.position.copy(pos);
      clone.quaternion.copy(quat);
      clone.scale.copy(scl);
      clone.castShadow = false;
      clone.receiveShadow = false;
      clone.frustumCulled = true;
      container.add(clone);
    }
    const norm = normalizeAssetPivotBottomCenter(container);
    return {
      id,
      label,
      category,
      isEnterable,
      size: { w: norm.w, h: norm.h, d: norm.d },
      createInstance: () => {
        const inst = norm.group.clone(true);
        inst.userData.editorLabel = label;
        inst.userData.isEnterableBuilding = isEnterable;
        return inst;
      },
    };
  };

  const composites: EditorAssetDef[] = [];

  // 1. Mega Galpão Factory com Claraboias Quadradas no Teto + Plataformas & Escadas Internas
  const factoryRoof = entries.find((e) => /Building_LOD0_metal_04_D\.027/i.test(e.mesh.name));
  if (factoryRoof) {
    const padBox = factoryRoof.box.clone().expandByVector(new THREE.Vector3(3.5, 6.0, 3.5));
    const parts = entries
      .filter((e) => {
        if (e.source !== factoryRoof.source) return false;
        const n = e.mesh.name;
        if (/terrain|highway|road|sky|water|ocean|cloud/i.test(n)) return false;
        if (
          /Building_LOD0(\.001)?_(metal_04_D\.027|concrete_wall_01_D\.040)|L_Inside_Metal_(LongPlat|Stairs|Pillar)/i.test(
            n,
          )
        ) {
          return padBox.intersectsBox(e.box);
        }
        return false;
      })
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:galpao_factory_mega',
      'Galpão Factory Mega (Claraboias & Plataformas)',
      'enterable',
      parts,
      true,
    );
    if (def) composites.push(def);
  }

  // 2. Plataforma de Tanques Completa (3 partes combinadas)
  const tankPlatMain = entries.find((e) => /tankplatform_lod0\.001/i.test(e.mesh.name));
  if (tankPlatMain) {
    const padBox = tankPlatMain.box.clone().expandByVector(new THREE.Vector3(4.0, 4.0, 4.0));
    const parts = entries
      .filter((e) => /tankplatform/i.test(e.mesh.name) && padBox.intersectsBox(e.box))
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:tankplatform_completa',
      'Plataforma de Tanques Completa',
      'platforms',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  // 3. Piscina Completa (estrutura + piso)
  const poolWall = entries.find((e) => /^pool_lod1_con03/i.test(e.mesh.name));
  if (poolWall) {
    const padBox = poolWall.box.clone().expandByVector(new THREE.Vector3(2.0, 2.0, 2.0));
    const parts = entries
      .filter((e) => /^pool_lod1/i.test(e.mesh.name) && padBox.intersectsBox(e.box))
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:pool_completa',
      'Piscina Completa',
      'structures',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  // 4. Torre de Controle + Plataforma Aeroporto
  const airportTower = entries.find((e) => /Airport Buliding_a_LOD0/i.test(e.mesh.name));
  if (airportTower) {
    const padBox = airportTower.box.clone().expandByVector(new THREE.Vector3(12.0, 8.0, 12.0));
    const parts = entries
      .filter(
        (e) =>
          (/Airport Buliding/i.test(e.mesh.name) ||
            /L_DTS_CementFactory_ground/i.test(e.mesh.name)) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:airport_tower_pad',
      'Torre Aeroporto + Plataforma Concreto',
      'structures',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  return composites;
}

function extractTemplatesFromRawGroup(
  sourceGroup: THREE.Group | null,
  sourcePrefix: string,
  seenNames: Set<string>,
  out: EditorAssetDef[],
  maxItems: number,
): void {
  if (!sourceGroup) return;
  const SKIP_RE =
    /main_large_terrain|b2_neoparadise|terrain|water|ocean|sea|sky|cloud|mainhighway|airport_road|p_road|unsurfacedroad|runway|text_material|lod[34]|collision|collider/i;

  const tempBox = new THREE.Box3();
  const tempSize = new THREE.Vector3();
  const candidates: Array<{
    mesh: THREE.Mesh;
    rawName: string;
    cleanKey: string;
    maxDim: number;
  }> = [];

  sourceGroup.updateMatrixWorld(true);
  sourceGroup.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh || (node as THREE.InstancedMesh).isInstancedMesh) return;
    const mesh = node as THREE.Mesh;
    if (!mesh.visible || !mesh.geometry) return;
    const rawName = mesh.name || mesh.parent?.name || '';
    if (!rawName || SKIP_RE.test(rawName)) return;

    const cleanKey = rawName
      .replace(/\s*\(\d+\)/g, '')
      .replace(/\.0*\d+(?=_|$)/g, '')
      .replace(/_LOD\d+/gi, '')
      .replace(/_\d+$/g, '')
      .toLowerCase();
    if (seenNames.has(cleanKey)) return;

    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (!mesh.geometry.boundingBox) return;

    tempBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    tempBox.getSize(tempSize);
    const maxDim = Math.max(tempSize.x, tempSize.y, tempSize.z);
    const minDim = Math.min(tempSize.x, tempSize.y, tempSize.z);
    if (maxDim < 0.45 || maxDim > 185) return;
    if (tempSize.x > 110 && tempSize.z > 110 && tempSize.y < 1.5) return;
    if (minDim <= 0.001 && tempSize.y < 0.08) return;

    seenNames.add(cleanKey);
    candidates.push({ mesh, rawName, cleanKey, maxDim });
  });

  // Prioritize large structures & platforms first so key landmarks always lead the catalog
  candidates.sort((a, b) => b.maxDim - a.maxDim);

  const worldPos = new THREE.Vector3();
  const worldQuat = new THREE.Quaternion();
  const worldScale = new THREE.Vector3();
  let added = 0;

  for (let i = 0; i < candidates.length && added < maxItems; i++) {
    const { mesh, rawName, cleanKey } = candidates[i];
    mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

    const sampleClone = new THREE.Mesh(mesh.geometry, mesh.material);
    sampleClone.name = rawName;
    sampleClone.position.set(0, 0, 0);
    sampleClone.quaternion.copy(worldQuat);
    sampleClone.scale.set(
      Math.abs(worldScale.x) > 0.001 ? worldScale.x : 1,
      Math.abs(worldScale.y) > 0.001 ? worldScale.y : 1,
      Math.abs(worldScale.z) > 0.001 ? worldScale.z : 1,
    );
    sampleClone.castShadow = false;
    sampleClone.receiveShadow = false;
    sampleClone.frustumCulled = true;

    const norm = normalizeAssetPivotBottomCenter(sampleClone);
    const category = classifyExtractedMesh(rawName, norm.w, norm.h, norm.d);
    const label = formatCleanAssetLabel(rawName, `${sourcePrefix} #${added + 1}`);

    out.push({
      id: `ext:${sourcePrefix}:${cleanKey}`,
      label,
      category,
      size: { w: norm.w, h: norm.h, d: norm.d },
      createInstance: () => norm.group.clone(true),
    });
    added++;
  }
}

export function buildMapEditorCatalog(
  extAssets: ExternalWorldAssets | null,
  glooAssets: GlooVariantAssets | null,
): EditorAssetDef[] {
  const catalog: EditorAssetDef[] = [];

  // 1. All 31 real Enterable Buildings (Prototypes) + Composite Mega Landmarks (Factory Skylight Warehouse, etc.)
  catalog.push(...buildCompositeLandmarksFromRaw(extAssets));

  if (extAssets?.buildingPrototypes) {
    extAssets.buildingPrototypes.forEach((proto: BuildingPrototype) => {
      catalog.push({
        id: `proto:${proto.id}`,
        label: proto.label,
        category: 'enterable',
        isEnterable: true,
        size: {
          w: Number(proto.shortW.toFixed(1)),
          h: Number(proto.h.toFixed(1)),
          d: Number(proto.longD.toFixed(1)),
        },
        createInstance: () => {
          const clone = proto.group.clone(true);
          clone.userData.protoId = proto.id;
          clone.userData.isEnterableBuilding = true;
          clone.userData.editorLabel = proto.label;
          return clone;
        },
      });
    });
  }

  // 2. Interactive Props
  catalog.push(...createInteractiveDefs(glooAssets));

  // 3. Modular Construction Primitives
  catalog.push(...createPrimitiveDefs());

  // 4. ALL Unique Structures, Platforms, Props & Nature extracted directly from loaded GLBs
  const seenNames = new Set<string>();
  if (extAssets) {
    extractTemplatesFromRawGroup(extAssets.rawBermuda, 'bermuda', seenNames, catalog, 450);
    extractTemplatesFromRawGroup(extAssets.rawHangar, 'hangar', seenNames, catalog, 160);
    extractTemplatesFromRawGroup(extAssets.lobbyTemplate, 'lobby', seenNames, catalog, 80);
    extractTemplatesFromRawGroup(extAssets.gladiadoresTemplate, 'arena', seenNames, catalog, 80);
  }

  return catalog;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function prepareImportedScene(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const m = node as THREE.Mesh;
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach((mat) => {
      if (!mat) return;
      mat.needsUpdate = true;
    });
  });
}

export async function createCustomGlbAssetFromBuffer(
  buffer: ArrayBuffer,
  label: string,
  assetId?: string,
  persistBase64 = true,
): Promise<EditorAssetDef> {
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('/draco/');
  loader.setDRACOLoader(draco);
  registerSpecGlossPlugin(loader);

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buffer, '', (res) => resolve(res), (err) => reject(err));
  });

  draco.dispose();
  prepareImportedScene(gltf.scene);
  const norm = normalizeAssetPivotBottomCenter(gltf.scene);

  // Guard tiny or huge uploaded models so user always sees them easily
  const maxDim = Math.max(norm.w, norm.h, norm.d);
  let autoScale = 1;
  if (maxDim < 0.35 && maxDim > 0) autoScale = 2.0 / maxDim;
  else if (maxDim > 85) autoScale = 24.0 / maxDim;
  if (autoScale !== 1) {
    norm.group.scale.multiplyScalar(autoScale);
    norm.group.updateMatrixWorld(true);
  }

  const finalTemplate = new THREE.Group();
  finalTemplate.add(norm.group);
  const b = new THREE.Box3().setFromObject(finalTemplate);
  const sz = new THREE.Vector3();
  b.getSize(sz);

  const id = assetId || `custom:glb:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    label: label.replace(/\.(glb|gltf)$/i, '').slice(0, 36) || 'Modelo GLB',
    category: 'custom',
    isCustom: true,
    customKind: 'glb',
    sourceBase64: persistBase64 ? arrayBufferToBase64(buffer) : undefined,
    size: {
      w: Number(Math.max(0.2, sz.x).toFixed(2)),
      h: Number(Math.max(0.2, sz.y).toFixed(2)),
      d: Number(Math.max(0.2, sz.z).toFixed(2)),
    },
    createInstance: () => finalTemplate.clone(true),
  };
}

export async function importCustomGlbFile(file: File): Promise<EditorAssetDef> {
  const buffer = await file.arrayBuffer();
  const keepBase64 = file.size <= 32 * 1024 * 1024;
  return createCustomGlbAssetFromBuffer(buffer, file.name, undefined, keepBase64);
}

export async function createCustomImageAssetFromDataUrl(
  dataUrl: string,
  label: string,
  shape: CustomImageShape = 'panel',
  assetId?: string,
): Promise<EditorAssetDef> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Falha ao carregar imagem.'));
    image.src = dataUrl;
  });

  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const aspect = THREE.MathUtils.clamp((img.naturalWidth || 512) / Math.max(1, img.naturalHeight || 512), 0.35, 3.0);

  const template = new THREE.Group();
  let w = 4;
  let h = 4;
  let d = 0.3;

  if (shape === 'panel') {
    h = 3.2;
    w = Number((h * aspect).toFixed(2));
    d = 0.24;
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    const faceMat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide });
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14), [
      frameMat,
      frameMat,
      frameMat,
      frameMat,
      faceMat,
      faceMat,
    ]);
    panel.position.y = h * 0.5 + 0.15;
    const standL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, 0.26), frameMat);
    standL.position.set(-w * 0.36, 0.15, 0);
    const standR = standL.clone();
    standR.position.x = w * 0.36;
    template.add(panel, standL, standR);
  } else if (shape === 'box') {
    w = 2.4;
    h = 2.4;
    d = 2.4;
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    cube.position.y = h * 0.5;
    template.add(cube);
  } else {
    h = 0.08;
    w = Number((4.0 * aspect).toFixed(2));
    d = 4.0;
    const mat = new THREE.MeshLambertMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    pad.position.y = h * 0.5;
    template.add(pad);
  }

  const id = assetId || `custom:img:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    label: label.replace(/\.(png|jpe?g|webp|gif|svg)$/i, '').slice(0, 36) || 'Imagem 3D',
    category: 'custom',
    isCustom: true,
    customKind: 'image',
    customImageShape: shape,
    sourceBase64: dataUrl,
    size: { w, h, d },
    thumbnailUrl: dataUrl,
    createInstance: () => template.clone(true),
  };
}

export async function importCustomImageFile(
  file: File,
  shape: CustomImageShape = 'panel',
): Promise<EditorAssetDef> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de imagem.'));
    reader.readAsDataURL(file);
  });
  return createCustomImageAssetFromDataUrl(dataUrl, file.name, shape);
}

/**
 * Offscreen 3D Thumbnail Renderer reusing the existing WebGLRenderer + a single WebGLRenderTarget.
 * Avoids extra WebGL contexts and produces clean isometric PNG previews for every catalog asset.
 */
export class AssetThumbnailRenderer {
  private readonly size = 128;
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly cam: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pixels: Uint8Array;

  constructor() {
    this.rt = new THREE.WebGLRenderTarget(this.size, this.size, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });
    this.scene.background = new THREE.Color(0x0f172a);
    this.scene.add(new THREE.HemisphereLight(0xdbeafe, 0x334155, 1.55));
    const dir = new THREE.DirectionalLight(0xfff7ed, 1.9);
    dir.position.set(12, 20, 14);
    this.scene.add(dir);

    this.cam = new THREE.PerspectiveCamera(36, 1, 0.1, 600);
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.size;
    this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d')!;
    this.pixels = new Uint8Array(this.size * this.size * 4);
  }

  public renderAssetThumbnail(
    renderer: THREE.WebGLRenderer,
    asset: EditorAssetDef,
  ): string {
    if (asset.thumbnailUrl) return asset.thumbnailUrl;

    const preview = asset.createInstance();
    this.scene.add(preview);
    preview.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(preview);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const radius = Math.max(0.8, size.length() * 0.55);
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(18)) * 0.92;
    this.cam.position.set(
      center.x + dist * 0.66,
      center.y + dist * 0.44,
      center.z + dist * 0.66,
    );
    this.cam.lookAt(center);
    this.cam.updateProjectionMatrix();

    const prevTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.rt);
    renderer.setClearAlpha(1);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.cam);
    renderer.readRenderTargetPixels(this.rt, 0, 0, this.size, this.size, this.pixels);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearAlpha(prevClearAlpha);

    this.scene.remove(preview);

    const imgData = this.ctx.createImageData(this.size, this.size);
    const rowBytes = this.size * 4;
    for (let y = 0; y < this.size; y++) {
      const srcOffset = (this.size - 1 - y) * rowBytes;
      const dstOffset = y * rowBytes;
      imgData.data.set(this.pixels.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
    }
    this.ctx.putImageData(imgData, 0, 0);
    const url = this.canvas.toDataURL('image/png');
    asset.thumbnailUrl = url;
    return url;
  }

  public dispose(): void {
    this.rt.dispose();
  }
}
