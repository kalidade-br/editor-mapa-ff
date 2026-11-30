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
  | 'parts'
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
  structures: 'Galpões & Complexos',
  platforms: 'Plataformas Prontas',
  props: 'Objetos & Props',
  nature: 'Natureza',
  interactive: 'Interativos FF',
  primitives: 'Blocos & Rampas',
  parts: 'Peças Avulsas',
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

const SPLIT_PART_RE =
  /^(roof|wall|ground|floor)\b|^house(\.\d+|\s|_concrete|_wood)|^building(_LOD0|_b_lod0|_damage_02|_office_lod0|\.\d+)|^commonbuilding_|^common_house|^hangar(01|\.)|^logcabin_lod0|^military outpost|^enterance_house|^warehouse_lod0|^garage\.|^tent1_|^tower_lod0|^ind3_building|^l_inside_metal_|^tankplatform|^mesh object|^petrol_station|^petrol_props|^gas_station|^pool_lod1|^pfb_cabin_winterlands|^airport buliding_b|^object_\d+$|^material_\d+|cargo_container_v1_ld\d*door/i;

function classifyExtractedMesh(name: string, w: number, h: number, d: number): EditorAssetCategory {
  if (/tree|palm|pine|bush|shrub|hedge|rock|stone|cliff|grass|plant|fern|flower|cactus|log|trunk|foliage|snakeweed|leave/i.test(name)) {
    return 'nature';
  }
  if (SPLIT_PART_RE.test(name.trim())) {
    return 'parts';
  }
  if (/cementfactory_ground|stone bridge|wooden_pier|bridge|ramp|pier|dock|platform|longplat|stair/i.test(name)) {
    return 'platforms';
  }
  if (/house|shed|tower|hangar|warehouse|garage|factory|building|bridge|gate|bunker|shack|tent|shelter|cabin|barrack|container|silo|tank|office|mill|observatory|church|clock|power_plant|crane|airport|pool|plane|petrol|outpost|fence|barrier/i.test(name)) {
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
  if (/building_lod0_metal_04/i.test(rawName)) return 'Peça: Teto Claraboias Factory';
  if (/building_lod0\.001_concrete_wall_01_d\.040/i.test(rawName)) return 'Peça: Base Concreto Factory';
  if (/l_inside_metal_longplat_a/i.test(lower)) return 'Peça: Passarela Metal';
  if (/l_inside_metal_longplat_b/i.test(lower)) return 'Peça: Deque Metal';
  if (/l_inside_metal_stairs_a/i.test(lower)) return 'Peça: Escada Metal';
  if (/l_inside_metal_pillar_a/i.test(lower)) return 'Peça: Pilar Metal';
  if (/l_dts_cementfactory_ground/i.test(lower)) return 'Plataforma Concreto Factory';
  if (/tankplatform/i.test(lower)) return 'Peça: Plataforma Tanques';
  if (/pfb_cabin_winterlands_ceiling/i.test(lower)) return 'Peça: Teto Cabana Lobby';
  if (/pfb_cabin_winterlands_ground/i.test(lower)) return 'Peça: Piso Cabana Lobby';
  if (/pfb_cabin_winterlands_glass/i.test(lower)) return 'Peça: Vidraça Cabana Lobby';
  if (/pfb_cabin_winterlands_door/i.test(lower)) return 'Peça: Porta Cabana Lobby';
  if (/power_plant_a/i.test(lower)) return 'Usina / Chaminé Gigante Factory';
  if (/airport buliding_a/i.test(lower)) return 'Torre de Controle Aeroporto';
  if (/airport buliding_b/i.test(lower)) return 'Peça: Prédio Aeroporto';
  if (/l_crane01/i.test(lower)) return 'Guindaste Portuário Completo';
  if (/crane_lod/i.test(lower)) return 'Guindaste Gigante Completo';
  if (/storagetower/i.test(lower)) return 'Silo / Torre Armazenamento';
  if (/l_oil_tank/i.test(lower)) return 'Tanque de Óleo Cilíndrico';
  if (/fuel_container/i.test(lower)) return 'Tanque de Combustível';
  if (/cargo_container_v1_ld\d*door/i.test(lower)) return 'Peça: Porta de Container';
  if (/cargo_container|container_big/i.test(lower)) return 'Container de Carga Completo';
  if (/l_concrete_fence_v2_gate/i.test(lower)) return 'Portão Industrial Concreto';
  if (/l_concrete_fence|l_uniconcrete_wall/i.test(lower)) return 'Muro / Cerca de Concreto';
  if (/road_block/i.test(lower)) return 'Barreira / Bloqueio de Estrada';
  if (/barrierconcrete/i.test(lower)) return 'Barreira de Concreto';
  if (/wooden_pier|stone bridge/i.test(lower)) return 'Ponte / Píer Completo';
  if (/^floor\./i.test(lower)) return 'Peça: Laje / Piso GLB';
  if (/^ground\./i.test(lower)) return 'Peça: Base Estrutural';
  if (/^wall\./i.test(lower)) return 'Peça: Parede Estrutural';
  if (/^roof\./i.test(lower)) return 'Peça: Telhado Estrutural';
  if (/^pool/i.test(lower)) return 'Peça: Piscina';
  if (/^plane_a/i.test(lower)) return 'Avião Caído A Completo';
  if (/^plane_b/i.test(lower)) return 'Avião Caído B Completo';
  if (/electric_tower/i.test(lower)) return 'Torre de Energia Completa';
  if (/pipe_gas|l_concretetube/i.test(lower)) return 'Tubulação Industrial';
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

  const rampGeo = makeWedgeRampGeometry(4, 2.5, 6);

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

function makeWedgeRampGeometry(w = 4, h = 2.5, d = 6): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const positions = new Float32Array([
    -hw, 0, -hd, hw, 0, -hd, hw, 0, hd,
    -hw, 0, -hd, hw, 0, hd, -hw, 0, hd,
    -hw, 0, -hd, -hw, h, -hd, hw, h, -hd,
    -hw, 0, -hd, hw, h, -hd, hw, 0, -hd,
    -hw, h, -hd, -hw, 0, hd, hw, 0, hd,
    -hw, h, -hd, hw, 0, hd, hw, h, -hd,
    -hw, 0, -hd, -hw, 0, hd, -hw, h, -hd,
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
}

function createReadyPlatformDefs(): EditorAssetDef[] {
  const concreteTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 650; i++) {
      const x = (i * 73) % w;
      const y = (i * 139) % h;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.1)';
      ctx.fillRect(x, y, 4, 4);
    }
    ctx.strokeStyle = 'rgba(30,41,59,0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
  });

  const hazardTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eab308';
    for (let x = -w; x < w * 2; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 16, 0);
      ctx.lineTo(x - 16, h);
      ctx.lineTo(x - 32, h);
      ctx.closePath();
      ctx.fill();
    }
  });

  const helipadTex = makeCanvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w * 0.36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(w * 0.34, h * 0.28, w * 0.08, h * 0.44);
    ctx.fillRect(w * 0.58, h * 0.28, w * 0.08, h * 0.44);
    ctx.fillRect(w * 0.34, h * 0.46, w * 0.32, h * 0.08);
  });

  const matDeck = new THREE.MeshLambertMaterial({ map: concreteTex, color: 0xcbd5e1 });
  const matDarkWall = new THREE.MeshLambertMaterial({ color: 0x334155 });
  const matSteel = new THREE.MeshLambertMaterial({ color: 0x1e293b });
  const matHazard = new THREE.MeshLambertMaterial({ map: hazardTex });
  const matHelipad = new THREE.MeshLambertMaterial({ map: helipadTex });
  const matCrate = new THREE.MeshLambertMaterial({ color: 0x4d6b3c });
  const matRoof = new THREE.MeshLambertMaterial({ color: 0x64748b });

  const addRailingStrip = (g: THREE.Group, x: number, y: number, z: number, lenX: number, lenZ: number) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(lenX, 0.12, lenZ), matSteel);
    rail.position.set(x, y + 0.95, z);
    const mid = new THREE.Mesh(new THREE.BoxGeometry(lenX, 0.08, lenZ), matSteel);
    mid.position.set(x, y + 0.5, z);
    g.add(rail, mid);
  };

  return [
    {
      id: 'plat:tactical_ramp_deck',
      label: 'Plataforma Tática 12×12m c/ Rampa e Muretas',
      category: 'platforms',
      size: { w: 12, h: 3.7, d: 17 },
      createInstance: () => {
        const g = new THREE.Group();
        const deckH = 2.4;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(12, deckH, 12), matDeck);
        deck.position.set(0, deckH * 0.5, -2.5);
        g.add(deck);

        // Ramp on +Z front center
        const ramp = new THREE.Mesh(makeWedgeRampGeometry(4.4, deckH, 5.2), matHazard);
        ramp.position.set(0, 0, 6.1);
        g.add(ramp);

        // Front partial cover left & right of ramp + back cover wall
        const frontL = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.15, 0.45), matDarkWall);
        frontL.position.set(-4.1, deckH + 0.575, 3.25);
        const frontR = frontL.clone();
        frontR.position.x = 4.1;
        const backWall = new THREE.Mesh(new THREE.BoxGeometry(11.6, 1.2, 0.45), matDarkWall);
        backWall.position.set(0, deckH + 0.6, -8.25);
        const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.1, 11.4), matDarkWall);
        sideL.position.set(-5.75, deckH + 0.55, -2.5);
        const sideR = sideL.clone();
        sideR.position.x = 5.75;
        const crate = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 1.7), matCrate);
        crate.position.set(-2.6, deckH + 0.7, -4.6);
        g.add(frontL, frontR, backWall, sideL, sideR, crate);
        return g;
      },
    },
    {
      id: 'plat:elevated_shed_stairs',
      label: 'Plataforma Coberta c/ Escada e Guardas (10×10m)',
      category: 'platforms',
      size: { w: 10.2, h: 6.4, d: 14.5 },
      createInstance: () => {
        const g = new THREE.Group();
        const deckY = 3.0;
        const slab = new THREE.Mesh(new THREE.BoxGeometry(10, 0.4, 10), matDeck);
        slab.position.set(0, deckY - 0.2, -2);
        g.add(slab);

        // 4 sturdy columns
        [
          [-4.5, -6.5],
          [4.5, -6.5],
          [-4.5, 2.5],
          [4.5, 2.5],
        ].forEach(([px, pz]) => {
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, deckY - 0.2, 0.55), matSteel);
          col.position.set(px, (deckY - 0.2) * 0.5, pz);
          const roofPillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.2, 0.38), matSteel);
          roofPillar.position.set(px, deckY + 1.6, pz);
          g.add(col, roofPillar);
        });

        // Canopy Roof
        const roof = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.3, 10.6), matRoof);
        roof.position.set(0, deckY + 3.25, -2);
        g.add(roof);

        // Guard rails leaving stair entry open
        addRailingStrip(g, 0, deckY, -6.85, 9.6, 0.14);
        addRailingStrip(g, -4.85, deckY, -2, 0.14, 9.6);
        addRailingStrip(g, 4.85, deckY, -2, 0.14, 9.6);
        addRailingStrip(g, -3.2, deckY, 2.85, 3.2, 0.14);
        addRailingStrip(g, 3.2, deckY, 2.85, 3.2, 0.14);

        // Modular stairs leading up from +Z
        const steps = 10;
        const stepH = deckY / steps;
        const stepD = 4.6 / steps;
        for (let i = 0; i < steps; i++) {
          const st = new THREE.Mesh(
            new THREE.BoxGeometry(3.2, stepH * (i + 1), stepD),
            matDeck,
          );
          st.position.set(0, (stepH * (i + 1)) * 0.5, 7.2 - stepD * (i + 0.5));
          g.add(st);
        }
        return g;
      },
    },
    {
      id: 'plat:bridge_complete',
      label: 'Ponte / Passarela Armada 20m c/ Rampas',
      category: 'platforms',
      size: { w: 4.8, h: 3.4, d: 21.6 },
      createInstance: () => {
        const g = new THREE.Group();
        const deckY = 2.4;
        const span = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.42, 11.6), matDeck);
        span.position.set(0, deckY - 0.21, 0);
        g.add(span);

        const rampFront = new THREE.Mesh(makeWedgeRampGeometry(4.4, deckY, 5.0), matHazard);
        rampFront.position.set(0, 0, 8.3);
        const rampBack = new THREE.Mesh(makeWedgeRampGeometry(4.4, deckY, 5.0), matHazard);
        rampBack.rotation.y = Math.PI;
        rampBack.position.set(0, 0, -8.3);
        g.add(rampFront, rampBack);

        // Pillars
        [-4.8, 4.8].forEach((pz) => {
          [-1.9, 1.9].forEach((px) => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.45, deckY - 0.2, 0.45), matSteel);
            p.position.set(px, (deckY - 0.2) * 0.5, pz);
            g.add(p);
          });
        });

        addRailingStrip(g, -2.2, deckY, 0, 0.14, 11.4);
        addRailingStrip(g, 2.2, deckY, 0, 0.14, 11.4);
        return g;
      },
    },
    {
      id: 'plat:mega_compound_base',
      label: 'Base / Plataforma Gigante 24×24m c/ 2 Rampas',
      category: 'platforms',
      size: { w: 24, h: 4.2, d: 30 },
      createInstance: () => {
        const g = new THREE.Group();
        const deckH = 2.2;
        const base = new THREE.Mesh(new THREE.BoxGeometry(24, deckH, 24), matDeck);
        base.position.set(0, deckH * 0.5, 0);
        g.add(base);

        // Front & Back wide ramps
        const rampF = new THREE.Mesh(makeWedgeRampGeometry(5.5, deckH, 5.5), matHazard);
        rampF.position.set(0, 0, 14.7);
        const rampB = new THREE.Mesh(makeWedgeRampGeometry(5.5, deckH, 5.5), matHazard);
        rampB.rotation.y = Math.PI;
        rampB.position.set(0, 0, -14.7);
        g.add(rampF, rampB);

        // Corner L-shaped tactical parapets
        [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ].forEach(([sx, sz]) => {
          const w1 = new THREE.Mesh(new THREE.BoxGeometry(7.5, 1.25, 0.5), matDarkWall);
          w1.position.set(sx * 8.0, deckH + 0.625, sz * 11.75);
          const w2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.25, 8.5), matDarkWall);
          w2.position.set(sx * 11.75, deckH + 0.625, sz * 7.5);
          g.add(w1, w2);
        });

        // Inner tactical cover crates
        [
          [-5.2, -4.5],
          [5.2, 4.5],
        ].forEach(([cx, cz]) => {
          const c = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 2.2), matCrate);
          c.position.set(cx, deckH + 0.8, cz);
          g.add(c);
        });
        return g;
      },
    },
    {
      id: 'plat:sniper_watch_deck',
      label: 'Torre / Plataforma Observatório 2 Andares',
      category: 'platforms',
      size: { w: 7.6, h: 7.4, d: 11.2 },
      createInstance: () => {
        const g = new THREE.Group();
        const y1 = 2.8;
        const y2 = 5.6;

        const floor1 = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.35, 7.2), matDeck);
        floor1.position.set(0, y1 - 0.175, -1.5);
        const floor2 = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.35, 5.4), matDeck);
        floor2.position.set(0, y2 - 0.175, -2.0);
        g.add(floor1, floor2);

        // Main steel pillars
        [
          [-3.2, -4.7],
          [3.2, -4.7],
          [-3.2, 1.7],
          [3.2, 1.7],
        ].forEach(([px, pz]) => {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.4, y1, 0.4), matSteel);
          p.position.set(px, y1 * 0.5, pz);
          g.add(p);
        });
        [
          [-2.4, -4.4],
          [2.4, -4.4],
          [-2.4, 0.4],
          [2.4, 0.4],
        ].forEach(([px, pz]) => {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, y2 - y1, 0.35), matSteel);
          p.position.set(px, y1 + (y2 - y1) * 0.5, pz);
          g.add(p);
        });

        // Parapets on 2nd deck
        const pBack = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.05, 0.3), matDarkWall);
        pBack.position.set(0, y2 + 0.525, -4.55);
        const pL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, 5.2), matDarkWall);
        pL.position.set(-2.55, y2 + 0.525, -2.0);
        const pR = pL.clone();
        pR.position.x = 2.55;
        g.add(pBack, pL, pR);

        // Ramp to 1st deck + ramp to 2nd deck
        const ramp1 = new THREE.Mesh(makeWedgeRampGeometry(2.8, y1, 4.2), matHazard);
        ramp1.position.set(0, 0, 4.1);
        const ramp2 = new THREE.Mesh(makeWedgeRampGeometry(2.0, y2 - y1, 3.4), matHazard);
        ramp2.position.set(0, y1, 0.9);
        g.add(ramp1, ramp2);
        return g;
      },
    },
    {
      id: 'plat:dock_helipad',
      label: 'Heliponto / Plataforma Industrial 16×16m',
      category: 'platforms',
      size: { w: 16, h: 2.2, d: 20 },
      createInstance: () => {
        const g = new THREE.Group();
        const deckH = 1.6;
        const pad = new THREE.Mesh(new THREE.BoxGeometry(16, deckH, 16), matHelipad);
        pad.position.set(0, deckH * 0.5, -1);
        const ramp = new THREE.Mesh(makeWedgeRampGeometry(5.2, deckH, 4.2), matHazard);
        ramp.position.set(0, 0, 9.1);
        g.add(pad, ramp);
        [
          [-7.6, -8.6],
          [7.6, -8.6],
          [-7.6, 6.6],
          [7.6, 6.6],
        ].forEach(([bx, bz]) => {
          const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.85, 10), matHazard);
          bollard.position.set(bx, deckH + 0.425, bz);
          g.add(bollard);
        });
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

  // 1. Mega Galpão Factory com Claraboias Quadradas no Teto + Base + Plataformas & Escadas Internas
  const factoryRoof = entries.find((e) => /Building_LOD0_metal_04_D\.027/i.test(e.mesh.name));
  if (factoryRoof) {
    const padBox = factoryRoof.box.clone().expandByVector(new THREE.Vector3(4.0, 6.0, 4.0));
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

  // 2. Sistema Completo de Plataforma Industrial Metálica (Passarela + Deque + Escadas + Pilares)
  const metalPlatAnchor = entries.find((e) => /L_Inside_Metal_LongPlat_B\.001/i.test(e.mesh.name));
  if (metalPlatAnchor) {
    const sysBox = metalPlatAnchor.box.clone().expandByVector(new THREE.Vector3(24.0, 10.0, 45.0));
    const sysParts = entries
      .filter(
        (e) =>
          e.source === metalPlatAnchor.source &&
          /L_Inside_Metal_(LongPlat|Stairs|Pillar)/i.test(e.mesh.name) &&
          sysBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const sysDef = makeCompositeFromMeshes(
      'comp:metal_platform_system',
      'Plataforma Industrial Completa (Passarela + Deque + Escada)',
      'platforms',
      sysParts,
      false,
    );
    if (sysDef) composites.push(sysDef);

    // 2b. Plataforma Quadrada 9x9m Completa (Piso + Grade + Pilares)
    const sqBox = metalPlatAnchor.box.clone().expandByVector(new THREE.Vector3(1.5, 5.0, 1.5));
    const sqParts = entries
      .filter(
        (e) =>
          e.source === metalPlatAnchor.source &&
          /L_Inside_Metal_(LongPlat_B|Pillar)/i.test(e.mesh.name) &&
          sqBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const sqDef = makeCompositeFromMeshes(
      'comp:plat_quadrada_metal_completa',
      'Plataforma Metal 9×9m Completa c/ Pilares',
      'platforms',
      sqParts,
      false,
    );
    if (sqDef) composites.push(sqDef);
  }

  // 2c. Passarela Metálica Completa c/ Corrimão (LongPlat_A metal_02 + metal_03)
  const walkwayAnchor = entries.find((e) => /L_Inside_Metal_LongPlat_A\.001/i.test(e.mesh.name));
  if (walkwayAnchor) {
    const wBox = walkwayAnchor.box.clone().expandByVector(new THREE.Vector3(0.8, 1.5, 0.8));
    const wParts = entries
      .filter(
        (e) =>
          e.source === walkwayAnchor.source &&
          /L_Inside_Metal_LongPlat_A/i.test(e.mesh.name) &&
          wBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const wDef = makeCompositeFromMeshes(
      'comp:passarela_metal_completa',
      'Passarela Metal 13m Completa c/ Corrimão',
      'platforms',
      wParts,
      false,
    );
    if (wDef) composites.push(wDef);
  }

  // 2d. Escada Metálica Industrial Completa (Stairs_A metal_02 + metal_03)
  const stairsAnchor = entries.find((e) => /L_Inside_Metal_Stairs_A\.001/i.test(e.mesh.name));
  if (stairsAnchor) {
    const stBox = stairsAnchor.box.clone().expandByVector(new THREE.Vector3(0.8, 1.5, 0.8));
    const stParts = entries
      .filter(
        (e) =>
          e.source === stairsAnchor.source &&
          /L_Inside_Metal_Stairs_A/i.test(e.mesh.name) &&
          stBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const stDef = makeCompositeFromMeshes(
      'comp:escada_metal_completa',
      'Escada Metal Industrial Completa c/ Corrimão',
      'platforms',
      stParts,
      false,
    );
    if (stDef) composites.push(stDef);
  }

  // 3. Plataforma de Tanques Completa (3 partes combinadas)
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

  // 4. Plataforma Dupla Concreto Factory (Gigante)
  const cementGround = entries.find((e) => /L_DTS_CementFactory_ground_01\.002/i.test(e.mesh.name));
  if (cementGround) {
    const padBox = cementGround.box.clone().expandByVector(new THREE.Vector3(18.0, 6.0, 18.0));
    const parts = entries
      .filter(
        (e) =>
          /L_DTS_CementFactory_ground/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:cement_plat_factory',
      'Plataforma Dupla Concreto Factory (Gigante)',
      'platforms',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  // 5. Galpão / Plataforma Shipyard Completo (Mesh Object + 1 + 2)
  const meshShedAnchor = entries.find((e) => /^Mesh Object_con03_d_0/i.test(e.mesh.name));
  if (meshShedAnchor) {
    const padBox = meshShedAnchor.box.clone().expandByVector(new THREE.Vector3(2.5, 4.5, 2.5));
    const parts = entries
      .filter((e) => /^Mesh Object/i.test(e.mesh.name) && padBox.intersectsBox(e.box))
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:shipyard_open_shed',
      'Galpão / Plataforma Shipyard Completo',
      'enterable',
      parts,
      true,
    );
    if (def) composites.push(def);
  }

  // 6. Posto de Gasolina Completo (Cobertura + Loja + Bombas)
  const petrolAnchor = entries.find((e) => /Petrol_Station_LOD0\.005/i.test(e.mesh.name));
  if (petrolAnchor) {
    const padBox = petrolAnchor.box.clone().expandByVector(new THREE.Vector3(9.0, 5.0, 9.0));
    const parts = entries
      .filter(
        (e) =>
          /Petrol_Station|Petrol_Props|Gas_Station/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:petrol_station_completa',
      'Posto de Gasolina Completo (Cobertura + Loja + Bombas)',
      'enterable',
      parts,
      true,
    );
    if (def) composites.push(def);
  }

  // 7. Piscina Completa (estrutura + piso)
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

  // 8. Torre de Controle + Plataforma Aeroporto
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

  // 9. Usina / Chaminé Gigante + Plataforma Industrial
  const powerPlant = entries.find((e) => /Power_Plant_A_LOD0/i.test(e.mesh.name));
  if (powerPlant) {
    const padBox = powerPlant.box.clone().expandByVector(new THREE.Vector3(12.0, 6.0, 12.0));
    const parts = entries
      .filter(
        (e) =>
          /Power_Plant_A|L_ConcreteTube|tankplatform/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:power_plant_completa',
      'Usina / Chaminé Gigante + Plataforma',
      'structures',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  // 10. Containers Abertos Completos c/ Portas
  const openCont1 = entries.find((e) => /L_Cargo_container_v1_LD1open/i.test(e.mesh.name));
  if (openCont1) {
    const padBox = openCont1.box.clone().expandByVector(new THREE.Vector3(2.2, 2.0, 2.2));
    const parts = entries
      .filter(
        (e) =>
          /L_Cargo_container_v1_LD1(open|door)/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:container_aberto_1',
      'Container Aberto Completo c/ Portas (Verde)',
      'enterable',
      parts,
      true,
    );
    if (def) composites.push(def);
  }

  const openCont2 = entries.find((e) => /Cargo_container_v1_LD2open/i.test(e.mesh.name));
  if (openCont2) {
    const padBox = openCont2.box.clone().expandByVector(new THREE.Vector3(2.2, 2.0, 2.2));
    const parts = entries
      .filter(
        (e) =>
          /Cargo_container_v1_LD2(open|door)/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:container_aberto_2',
      'Container Aberto Completo c/ Portas (Azul)',
      'enterable',
      parts,
      true,
    );
    if (def) composites.push(def);
  }

  // 11. Portão Industrial c/ Colunas e Muros
  const gateAnchor = entries.find((e) => /L_Concrete_fence_v2_Gate/i.test(e.mesh.name));
  if (gateAnchor) {
    const padBox = gateAnchor.box.clone().expandByVector(new THREE.Vector3(8.0, 3.0, 8.0));
    const parts = entries
      .filter(
        (e) =>
          /L_Concrete_fence_(v2_Gate|v2_S|v1_column)/i.test(e.mesh.name) &&
          padBox.intersectsBox(e.box),
      )
      .map((e) => e.mesh);
    const def = makeCompositeFromMeshes(
      'comp:fence_gate_completa',
      'Portão Industrial Concreto c/ Muros',
      'structures',
      parts,
      false,
    );
    if (def) composites.push(def);
  }

  // 12. Cabana Winterlands Completa (Lobby)
  if (extAssets.lobbyTemplate) {
    extAssets.lobbyTemplate.updateMatrixWorld(true);
    const cabinMeshes: THREE.Mesh[] = [];
    extAssets.lobbyTemplate.traverse((n) => {
      if ((n as THREE.Mesh).isMesh && n.visible && !(n as THREE.InstancedMesh).isInstancedMesh) {
        cabinMeshes.push(n as THREE.Mesh);
      }
    });
    const def = makeCompositeFromMeshes(
      'comp:lobby_cabin_completa',
      'Cabana Winterlands Completa (Lobby)',
      'enterable',
      cabinMeshes,
      true,
    );
    if (def) composites.push(def);
  }

  // 13. Galpões Arena Gladiadores (Centro Jogável — sem concha externa de 1600m)
  if (extAssets.gladiadoresTemplate) {
    extAssets.gladiadoresTemplate.updateMatrixWorld(true);
    const centerBounds = new THREE.Box3(
      new THREE.Vector3(-48, -5, -48),
      new THREE.Vector3(48, 32, 48),
    );
    const gladMeshes: THREE.Mesh[] = [];
    const tmpBox = new THREE.Box3();
    const tmpSz = new THREE.Vector3();
    let singleBayMesh: THREE.Mesh | null = null;
    extAssets.gladiadoresTemplate.traverse((n) => {
      if (!(n as THREE.Mesh).isMesh || !n.visible || (n as THREE.InstancedMesh).isInstancedMesh) return;
      const m = n as THREE.Mesh;
      if (!m.geometry) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      if (!m.geometry.boundingBox) return;
      tmpBox.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
      tmpBox.getSize(tmpSz);
      // Skip oversized outer border/sky strips (540m - 1600m)
      if (Math.max(tmpSz.x, tmpSz.z) > 95) return;
      if (!singleBayMesh && tmpSz.x > 20 && tmpSz.z > 20 && tmpSz.y > 8) {
        singleBayMesh = m;
      }
      if (centerBounds.intersectsBox(tmpBox)) {
        gladMeshes.push(m);
      }
    });
    const arenaDef = makeCompositeFromMeshes(
      'comp:gladiadores_arena_bay',
      'Arena Gladiadores Completa (Ilha Central)',
      'structures',
      gladMeshes,
      true,
    );
    if (arenaDef) composites.push(arenaDef);
    if (singleBayMesh) {
      const bayDef = makeCompositeFromMeshes(
        'comp:gladiadores_nave',
        'Galpão Nave Gladiadores',
        'enterable',
        [singleBayMesh],
        true,
      );
      if (bayDef) composites.push(bayDef);
    }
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

  // 1. Complete Composite Landmarks & Pre-Assembled Modular Platforms (no piece-by-piece assembly needed)
  catalog.push(...buildCompositeLandmarksFromRaw(extAssets));
  catalog.push(...createReadyPlatformDefs());

  // 2. All 31 real Complete Enterable Buildings (Prototypes)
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

  // 3. Interactive Props
  catalog.push(...createInteractiveDefs(glooAssets));

  // 4. Modular Construction Primitives
  catalog.push(...createPrimitiveDefs());

  // 5. Standalone Structures, Platforms, Props, Nature & Individual Parts extracted from GLBs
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
