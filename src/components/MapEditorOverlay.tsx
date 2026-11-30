import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Grid,
  Home,
  ImagePlus,
  Layers,
  Lock,
  Map as MapIcon,
  MapPin,
  Mountain,
  Move,
  Play,
  Redo2,
  Replace,
  RotateCw,
  Save,
  Maximize2,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  CustomImageShape,
  EDITOR_CATEGORY_LABELS,
  EditorAssetCategory,
  EditorAssetDef,
  GizmoMode,
  TerrainBrushMode,
} from '../game/mapEditorAssets';
import type { EditorUiSnapshot, MapEditorController } from '../game/mapEditorController';
import type { PoiMarker } from '../game/types';
import { BermudaFullMapModal } from './BermudaFullMapModal';

interface MapEditorOverlayProps {
  controller: MapEditorController;
  snapshot: EditorUiSnapshot;
  pois: PoiMarker[];
  mapRange: number;
  bermudaMinimapCanvas: HTMLCanvasElement | null;
  onExploreWithCharacter: () => void;
  onExitToLobby: () => void;
}

const ALL_CATEGORIES: Array<'all' | EditorAssetCategory> = [
  'all',
  'enterable',
  'structures',
  'platforms',
  'props',
  'nature',
  'interactive',
  'primitives',
  'parts',
  'custom',
];

function normSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export const MapEditorOverlay: React.FC<MapEditorOverlayProps> = ({
  controller,
  snapshot,
  pois,
  mapRange,
  bermudaMinimapCanvas,
  onExploreWithCharacter,
  onExitToLobby,
}) => {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<'inspector' | 'outliner'>('inspector');
  const [activeCategory, setActiveCategory] = useState<'all' | EditorAssetCategory>('all');
  const [assetSearch, setAssetSearch] = useState('');
  const [outlinerSearch, setOutlinerSearch] = useState('');
  const [onlyHollowFilter, setOnlyHollowFilter] = useState(false);
  const [uniformScaleLock, setUniformScaleLock] = useState(true);
  const [imageShape, setImageShape] = useState<CustomImageShape>('panel');
  const [matchReplaceSize, setMatchReplaceSize] = useState(true);
  const [includePartsInAll, setIncludePartsInAll] = useState(false);
  const [replaceQuickGroup, setReplaceQuickGroup] = useState<'enterable' | 'platforms'>('enterable');
  const [fullMapOpen, setFullMapOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const glbInputRef = useRef<HTMLInputElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const projInputRef = useRef<HTMLInputElement | null>(null);

  const catalog = controller.getCatalog();
  const sel = snapshot.selected;

  const filteredAssets = useMemo(() => {
    const q = normSearch(assetSearch.trim());
    return catalog.filter((a) => {
      if (activeCategory === 'all') {
        if (!includePartsInAll && !q && a.category === 'parts') return false;
      } else if (a.category !== activeCategory) {
        return false;
      }
      if (q && !normSearch(a.label).includes(q) && !normSearch(a.id).includes(q)) return false;
      return true;
    });
  }, [catalog, activeCategory, assetSearch, includePartsInAll, snapshot.catalogCount]);

  const enterableQuickPicks = useMemo(
    () => catalog.filter((a) => a.category === 'enterable').slice(0, 6),
    [catalog, snapshot.catalogCount],
  );

  const platformQuickPicks = useMemo(
    () =>
      catalog
        .filter((a) => a.category === 'platforms' || a.id.startsWith('comp:'))
        .slice(0, 6),
    [catalog, snapshot.catalogCount],
  );

  const outlinerItems = useMemo(() => {
    if (!rightOpen || rightTab !== 'outliner') return [];
    return controller.getOutlinerItems(outlinerSearch, onlyHollowFilter);
  }, [
    controller,
    rightOpen,
    rightTab,
    outlinerSearch,
    onlyHollowFilter,
    snapshot.placedCount,
    snapshot.hollowShellCount,
    sel?.uuid,
  ]);

  const handleGlbUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await controller.handleUploadGlb(file);
    setActiveCategory('custom');
  };

  const handleImageUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await controller.handleUploadImage(file, imageShape);
    setActiveCategory('custom');
  };

  const handleLoadProjectChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await controller.loadProjectJson(text);
  };

  const handleNumberPos = (axis: 'x' | 'y' | 'z', raw: string) => {
    if (!sel) return;
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    controller.setSelectedPosition(
      axis === 'x' ? v : sel.position.x,
      axis === 'y' ? v : sel.position.y,
      axis === 'z' ? v : sel.position.z,
    );
  };

  const handleNumberRot = (axis: 'x' | 'y' | 'z', raw: string) => {
    if (!sel) return;
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    controller.setSelectedRotationDeg(
      axis === 'x' ? v : sel.rotationDeg.x,
      axis === 'y' ? v : sel.rotationDeg.y,
      axis === 'z' ? v : sel.rotationDeg.z,
    );
  };

  const handleNumberScale = (axis: 'x' | 'y' | 'z', raw: string) => {
    if (!sel) return;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0.01) return;
    if (uniformScaleLock) {
      const prev = sel.scale[axis] || 1;
      const factor = v / prev;
      controller.setSelectedScale(
        sel.scale.x * factor,
        sel.scale.y * factor,
        sel.scale.z * factor,
      );
    } else {
      controller.setSelectedScale(
        axis === 'x' ? v : sel.scale.x,
        axis === 'y' ? v : sel.scale.y,
        axis === 'z' ? v : sel.scale.z,
      );
    }
  };

  const renderAssetCard = (asset: EditorAssetDef) => {
    const isPlacing = snapshot.placingAssetId === asset.id;
    return (
      <div
        key={asset.id}
        className={`flex flex-col border transition-colors bg-[#0d141e]/95 ${
          isPlacing
            ? 'border-amber-400 ring-1 ring-amber-400'
            : 'border-slate-700/80 hover:border-slate-500'
        }`}
      >
        <button
          type="button"
          onClick={() => controller.startPlaceAsset(asset.id)}
          className="relative aspect-square w-full bg-[#090e16] overflow-hidden cursor-pointer group"
          title={`Clique para colocar "${asset.label}" no mapa`}
        >
          {asset.thumbnailUrl ? (
            <img
              src={asset.thumbnailUrl}
              alt={asset.label}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-slate-500">
              <Box className="w-6 h-6" />
            </div>
          )}
          {asset.isEnterable && (
            <span className="absolute top-1 left-1 px-1 py-0.5 bg-emerald-600/95 text-white text-[8px] font-black uppercase tracking-wide">
              INTERIOR
            </span>
          )}
          {!asset.isEnterable && (asset.id.startsWith('plat:') || asset.id.startsWith('comp:')) && (
            <span className="absolute top-1 left-1 px-1 py-0.5 bg-amber-600/95 text-slate-950 text-[8px] font-black uppercase tracking-wide">
              PRONTO
            </span>
          )}
          {!asset.isEnterable && asset.category === 'parts' && (
            <span className="absolute top-1 left-1 px-1 py-0.5 bg-slate-700/95 text-slate-200 text-[8px] font-black uppercase tracking-wide">
              PEÇA
            </span>
          )}
          {asset.isCustom && (
            <>
              <span className="absolute top-1 left-1 px-1 py-0.5 bg-cyan-600/95 text-white text-[8px] font-black uppercase tracking-wide">
                UPLOAD
              </span>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation();
                  void controller.deleteCustomAsset(asset.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    void controller.deleteCustomAsset(asset.id);
                  }
                }}
                title="Excluir este upload salvo do navegador"
                className="absolute top-1 right-1 p-0.5 bg-red-800/90 hover:bg-red-600 text-white cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </span>
            </>
          )}
          <span className="absolute bottom-1 right-1 px-1 bg-black/80 text-[8px] font-mono text-slate-300">
            {asset.size.w}×{asset.size.d}m
          </span>
        </button>

        <div className="p-1.5 flex flex-col gap-1">
          <div className="text-[10px] font-bold text-slate-100 leading-tight line-clamp-2 min-h-[26px]">
            {asset.label}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => controller.startPlaceAsset(asset.id)}
              className="flex-1 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[9px] uppercase tracking-wider cursor-pointer"
            >
              Colocar
            </button>
            {sel && (
              <button
                type="button"
                onClick={() => controller.replaceSelectedWithAsset(asset.id, matchReplaceSize)}
                title={`Substituir "${sel.label}" por "${asset.label}"`}
                className="px-1.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[9px] uppercase cursor-pointer"
              >
                Trocar
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-30 pointer-events-none select-none text-slate-100 flex flex-col justify-between">
      {/* Hidden File Inputs */}
      <input
        ref={glbInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={handleGlbUploadChange}
      />
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={handleImageUploadChange}
      />
      <input
        ref={projInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleLoadProjectChange}
      />

      {/* TOP STUDIO TOOLBAR */}
      <header className="pointer-events-auto bg-[#0a1019]/95 border-b border-slate-700/90 px-2.5 py-1.5 flex flex-col gap-1.5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {/* Left: Exit + Mode/Space/Snap + Undo/Redo */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={onExitToLobby}
              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-black uppercase tracking-wider cursor-pointer"
            >
              ← Lobby
            </button>

            <div className="h-5 w-px bg-slate-700 mx-0.5" />

            {(
              [
                { id: 'translate', label: 'Mover', key: '1', Icon: Move },
                { id: 'rotate', label: 'Girar', key: '2', Icon: RotateCw },
                { id: 'scale', label: 'Tamanho', key: '3', Icon: Maximize2 },
              ] as Array<{ id: GizmoMode; label: string; key: string; Icon: React.FC<{ className?: string }> }>
            ).map(({ id, label, key, Icon }) => {
              const active = snapshot.brushMode === 'none' && snapshot.gizmoMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => controller.setGizmoMode(id)}
                  title={`${label} (Tecla ${key})`}
                  className={`px-2 py-1.5 border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-slate-950 border-amber-300'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() =>
                controller.setGizmoSpace(snapshot.gizmoSpace === 'world' ? 'local' : 'world')
              }
              title="Alternar eixos Global / Local (Tecla X)"
              className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-mono text-cyan-300 cursor-pointer"
            >
              {snapshot.gizmoSpace === 'world' ? 'GLOBAL' : 'LOCAL'}
            </button>

            <button
              type="button"
              onClick={() => controller.setSnap(!snapshot.snapEnabled)}
              title="Grudar na grade ao mover/girar"
              className={`px-2 py-1.5 border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                snapshot.snapEnabled
                  ? 'bg-cyan-600 text-white border-cyan-400'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Grade</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-0.5" />

            <button
              type="button"
              disabled={!snapshot.canUndo}
              onClick={() => controller.undo()}
              title="Desfazer (Ctrl+Z)"
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-35 border border-slate-700 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!snapshot.canRedo}
              onClick={() => controller.redo()}
              title="Refazer (Ctrl+Y)"
              className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-35 border border-slate-700 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Center: Terrain Sculpt Brushes + Global Auto-Fix */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 mr-0.5 hidden xl:inline">
              Terreno:
            </span>
            {(
              [
                { id: 'smooth', label: 'Suavizar' },
                { id: 'flatten', label: 'Nivelar' },
                { id: 'raise', label: 'Elevar' },
                { id: 'lower', label: 'Rebaixar' },
              ] as Array<{ id: TerrainBrushMode; label: string }>
            ).map((b) => {
              const active = snapshot.brushMode === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => controller.setBrushMode(active ? 'none' : b.id)}
                  className={`px-2 py-1.5 border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950 border-sky-300'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700'
                  }`}
                >
                  <Mountain className="w-3 h-3" />
                  <span>{b.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => controller.autoFixTerrainUndulations()}
              title="Suaviza automaticamente degraus e ondulações no terreno do mapa inteiro"
              className="px-2 py-1.5 bg-emerald-700/90 hover:bg-emerald-600 border border-emerald-400/70 text-[10px] font-black uppercase text-white flex items-center gap-1 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Corrigir Ondulações</span>
            </button>
          </div>

          {/* Right: Playtest Character Explore + Save/Load + Export .GLB */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={onExploreWithCharacter}
              className="px-3 py-1.5 bg-gradient-to-b from-emerald-500 to-emerald-600 hover:brightness-110 border border-emerald-300 text-slate-950 font-black text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Explorar c/ Personagem</span>
            </button>

            <button
              type="button"
              onClick={() => controller.saveNow()}
              title="Salvar assets e progresso agora no navegador (localStorage)"
              className="px-2 py-1.5 bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-500/70 text-[10px] font-bold text-emerald-200 flex items-center gap-1 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-emerald-300" />
              <span className="hidden xl:inline">
                {snapshot.lastSavedAt ? `Salvo ${snapshot.lastSavedAt}` : 'Salvar Agora'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => controller.downloadProjectJson()}
              title="Baixar Projeto (.JSON)"
              className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden md:inline">Exportar JSON</span>
            </button>

            <button
              type="button"
              onClick={() => projInputRef.current?.click()}
              title="Abrir Projeto (.JSON)"
              className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-300" />
              <span className="hidden md:inline">Abrir JSON</span>
            </button>

            <button
              type="button"
              disabled={snapshot.isExporting}
              onClick={() => void controller.exportCompleteMapGlb()}
              className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 border border-amber-300 text-slate-950 font-black text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{snapshot.isExporting ? 'Exportando...' : 'Baixar Mapa .GLB'}</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              title="Limpar progresso e uploads salvos no navegador"
              className="p-1.5 bg-red-950/75 hover:bg-red-900 border border-red-700/70 text-red-200 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Active Brush or Placement Secondary Strip */}
        {(snapshot.brushMode !== 'none' || snapshot.placingAssetId) && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/90 border border-slate-700 px-2.5 py-1 text-[10px]">
            {snapshot.brushMode !== 'none' && (
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-black text-sky-300 uppercase">
                  Pincel Terreno: {snapshot.brushMode}
                </span>
                <label className="flex items-center gap-2">
                  <span>Raio ({snapshot.brushRadius}m)</span>
                  <input
                    type="range"
                    min={4}
                    max={55}
                    value={snapshot.brushRadius}
                    onChange={(e) =>
                      controller.setBrushConfig(Number(e.target.value), snapshot.brushStrength)
                    }
                    className="w-24 accent-sky-400"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <span>Força ({snapshot.brushStrength.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0.15}
                    max={1.8}
                    step={0.05}
                    value={snapshot.brushStrength}
                    onChange={(e) =>
                      controller.setBrushConfig(snapshot.brushRadius, Number(e.target.value))
                    }
                    className="w-24 accent-sky-400"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => controller.setBrushMode('none')}
                  className="px-2 py-0.5 bg-slate-700 hover:bg-slate-600 text-white font-bold cursor-pointer"
                >
                  Concluir Pincel
                </button>
              </div>
            )}

            {snapshot.placingAssetId && (
              <div className="flex items-center gap-3">
                <span className="font-black text-amber-300">
                  MODO POSICIONAR — Clique no mapa para colocar (Roda do mouse gira · Rotação:{' '}
                  {snapshot.placingYawDeg}°)
                </span>
                <button
                  type="button"
                  onClick={() => controller.cancelPlacement()}
                  className="px-2 py-0.5 bg-red-700 hover:bg-red-600 text-white font-bold cursor-pointer"
                >
                  Cancelar (ESC)
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* MIDDLE WORKSPACE: LEFT ASSET DRAWER + TRANSPARENT 3D VIEWPORT + RIGHT INSPECTOR */}
      <div className="flex-1 min-h-0 flex justify-between relative">
        {/* LEFT DRAWER: ASSET LIBRARY & CUSTOM UPLOADS */}
        <div className="flex items-start h-full">
          {leftOpen && (
            <aside className="pointer-events-auto w-[275px] sm:w-[300px] h-full bg-[#0a1019]/94 border-r border-slate-700/90 flex flex-col shadow-2xl">
              {/* Upload Controls */}
              <div className="p-2 border-b border-slate-700/80 space-y-1.5 bg-[#0f1724]">
                <div className="text-[10px] font-black uppercase tracking-wider text-amber-300 flex items-center justify-between">
                  <span>Biblioteca do Mapa ({filteredAssets.length})</span>
                  <span className="text-[9px] font-mono text-slate-400">
                    Colocados: {snapshot.placedCount}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => glbInputRef.current?.click()}
                    className="py-1.5 px-2 bg-cyan-700 hover:bg-cyan-600 border border-cyan-400/70 text-white font-black text-[9px] uppercase flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Upload className="w-3 h-3 shrink-0" />
                    <span>Upload .GLB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => imgInputRef.current?.click()}
                    className="py-1.5 px-2 bg-indigo-700 hover:bg-indigo-600 border border-indigo-400/70 text-white font-black text-[9px] uppercase flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ImagePlus className="w-3 h-3 shrink-0" />
                    <span>Upload Imagem</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-1 text-[9px] text-slate-300">
                  <span>Forma da imagem:</span>
                  <select
                    value={imageShape}
                    onChange={(e) => setImageShape(e.target.value as CustomImageShape)}
                    className="bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-[9px] text-white"
                  >
                    <option value="panel">Placa / Painel 3D</option>
                    <option value="box">Bloco / Caixa</option>
                    <option value="floor">Piso / Adesivo Chão</option>
                  </select>
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder="Buscar galpão, plataforma, casa..."
                    className="w-full bg-slate-950 border border-slate-700 pl-7 pr-2 py-1 text-[10px] text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* Category Tabs */}
              <div className="p-1.5 border-b border-slate-800 space-y-1 bg-[#0b121c]">
                <div className="flex flex-wrap gap-1">
                  {ALL_CATEGORIES.map((cat) => {
                    const active = activeCategory === cat;
                    const label = cat === 'all' ? 'Prontos (Todos)' : EDITOR_CATEGORY_LABELS[cat];
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={`px-1.5 py-1 text-[9px] font-bold uppercase border cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-amber-300'
                            : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {activeCategory === 'all' && !assetSearch.trim() && (
                  <label className="flex items-center gap-1.5 text-[9px] text-slate-400 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={includePartsInAll}
                      onChange={(e) => setIncludePartsInAll(e.target.checked)}
                      className="accent-amber-400"
                    />
                    <span>Incluir peças avulsas (telhados/paredes/subpartes)</span>
                  </label>
                )}
              </div>

              {/* Visual Asset Thumbnail Grid */}
              <div className="flex-1 min-h-0 overflow-y-auto p-2 grid grid-cols-2 gap-1.5 content-start">
                {filteredAssets.map(renderAssetCard)}
                {filteredAssets.length === 0 && (
                  <div className="col-span-2 text-center py-8 text-[11px] text-slate-400">
                    Nenhum asset encontrado nesta categoria.
                  </div>
                )}
              </div>
            </aside>
          )}

          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            className="pointer-events-auto mt-3 bg-[#0a1019]/95 hover:bg-slate-800 border border-l-0 border-slate-700 p-1.5 text-amber-300 cursor-pointer shadow-lg"
            title={leftOpen ? 'Recolher Biblioteca' : 'Abrir Biblioteca'}
          >
            {leftOpen ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>

        {/* RIGHT DRAWER: OBJECT INSPECTOR & OUTLINER (WITH HOLLOW SHELL FINDER) */}
        <div className="flex items-start h-full">
          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className="pointer-events-auto mt-3 bg-[#0a1019]/95 hover:bg-slate-800 border border-r-0 border-slate-700 p-1.5 text-amber-300 cursor-pointer shadow-lg"
            title={rightOpen ? 'Recolher Inspetor' : 'Abrir Inspetor'}
          >
            {rightOpen ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>

          {rightOpen && (
            <aside className="pointer-events-auto w-[268px] sm:w-[290px] h-full bg-[#0a1019]/94 border-l border-slate-700/90 flex flex-col shadow-2xl">
              {/* Tabs */}
              <div className="grid grid-cols-2 border-b border-slate-700 bg-[#0f1724]">
                <button
                  type="button"
                  onClick={() => setRightTab('inspector')}
                  className={`py-2 text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer ${
                    rightTab === 'inspector'
                      ? 'bg-slate-800 text-amber-300 border-b-2 border-amber-400'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Inspetor</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('outliner')}
                  className={`py-2 text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer ${
                    rightTab === 'outliner'
                      ? 'bg-slate-800 text-amber-300 border-b-2 border-amber-400'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Cena ({snapshot.hollowShellCount} cascas)</span>
                </button>
              </div>

              {rightTab === 'inspector' ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3">
                  {!sel ? (
                    <div className="bg-slate-900/80 border border-slate-700/80 p-3 text-[11px] text-slate-300 space-y-2">
                      <div className="font-black text-amber-300 uppercase">
                        Nenhum objeto selecionado
                      </div>
                      <p className="leading-relaxed text-slate-400">
                        Clique em qualquer casa, galpão, árvore, carro, container ou bloco fechado do mapa 3D para ajustar posição, rotação, tamanho (escala X/Y/Z) ou substituir por uma casa com interior.
                      </p>
                      {snapshot.hollowShellCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setRightTab('outliner');
                            setOnlyHollowFilter(true);
                          }}
                          className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-slate-950 font-black text-[10px] uppercase cursor-pointer"
                        >
                          Ver {snapshot.hollowShellCount} Estruturas Sem Interior
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Selected Object Header */}
                      <div className="bg-slate-900 border border-slate-700 p-2 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-black text-xs text-white leading-tight">
                            {sel.label}
                          </div>
                          {sel.isHollowShell ? (
                            <span className="px-1.5 py-0.5 bg-red-600/90 text-white text-[8px] font-black uppercase shrink-0">
                              CASCA S/ INTERIOR
                            </span>
                          ) : sel.isEnterableBuilding ? (
                            <span className="px-1.5 py-0.5 bg-emerald-600/90 text-white text-[8px] font-black uppercase shrink-0">
                              COM INTERIOR
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 bg-slate-700 text-slate-200 text-[8px] font-bold uppercase shrink-0">
                              EDITÁVEL
                            </span>
                          )}
                        </div>
                        <div className="text-[9px] font-mono text-slate-400 truncate">
                          Tam: {sel.dimensions.w}m × {sel.dimensions.h}m × {sel.dimensions.d}m
                        </div>
                      </div>

                      {/* Quick Replace Section */}
                      <div
                        className={`p-2 border space-y-1.5 ${
                          sel.isHollowShell
                            ? 'bg-red-950/40 border-red-500/70'
                            : 'bg-slate-900/70 border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[9px] font-black uppercase text-amber-300 flex items-center gap-1">
                            <Replace className="w-3 h-3" />
                            <span>Trocar por Completo</span>
                          </span>
                          <label className="flex items-center gap-1 text-[9px] text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={matchReplaceSize}
                              onChange={(e) => setMatchReplaceSize(e.target.checked)}
                              className="accent-amber-400"
                            />
                            <span>Ajustar Tam.</span>
                          </label>
                        </div>

                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setReplaceQuickGroup('enterable')}
                            className={`py-1 text-[8px] font-black uppercase border cursor-pointer ${
                              replaceQuickGroup === 'enterable'
                                ? 'bg-emerald-600 text-white border-emerald-400'
                                : 'bg-slate-950 text-slate-300 border-slate-700 hover:bg-slate-800'
                            }`}
                          >
                            Casas c/ Interior
                          </button>
                          <button
                            type="button"
                            onClick={() => setReplaceQuickGroup('platforms')}
                            className={`py-1 text-[8px] font-black uppercase border cursor-pointer ${
                              replaceQuickGroup === 'platforms'
                                ? 'bg-amber-500 text-slate-950 border-amber-300'
                                : 'bg-slate-950 text-slate-300 border-slate-700 hover:bg-slate-800'
                            }`}
                          >
                            Galpões & Plataformas
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1">
                          {(replaceQuickGroup === 'enterable'
                            ? enterableQuickPicks
                            : platformQuickPicks
                          ).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                controller.replaceSelectedWithAsset(p.id, matchReplaceSize)
                              }
                              title={`Trocar por ${p.label}`}
                              className="bg-slate-950 hover:border-emerald-400 border border-slate-700 p-1 flex flex-col items-center gap-0.5 cursor-pointer"
                            >
                              {p.thumbnailUrl ? (
                                <img
                                  src={p.thumbnailUrl}
                                  alt={p.label}
                                  className="w-full h-10 object-cover"
                                />
                              ) : (
                                <Home className="w-4 h-4 text-emerald-400 my-2" />
                              )}
                              <span className="text-[8px] text-slate-200 truncate w-full text-center">
                                {p.label}
                              </span>
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setLeftOpen(true);
                            setActiveCategory(replaceQuickGroup === 'enterable' ? 'enterable' : 'platforms');
                          }}
                          className="w-full py-1 bg-slate-800 hover:bg-slate-700 text-[9px] font-bold text-emerald-300 uppercase cursor-pointer"
                        >
                          {replaceQuickGroup === 'enterable'
                            ? 'Ver Todas as Casas c/ Interior →'
                            : 'Ver Todas as Plataformas Prontas →'}
                        </button>
                      </div>

                      {/* Numeric Transform Controls */}
                      <div className="space-y-2 bg-slate-900/80 border border-slate-700/80 p-2">
                        {/* Position */}
                        <div>
                          <div className="text-[9px] font-black uppercase text-slate-400 mb-1">
                            Posição (metros)
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['x', 'y', 'z'] as const).map((ax) => (
                              <label key={ax} className="flex flex-col gap-0.5">
                                <span className="text-[8px] font-mono uppercase text-slate-400">
                                  {ax.toUpperCase()}
                                </span>
                                <input
                                  type="number"
                                  step={0.5}
                                  value={sel.position[ax]}
                                  onChange={(e) => handleNumberPos(ax, e.target.value)}
                                  className="w-full bg-slate-950 border border-slate-700 px-1.5 py-1 text-[10px] font-mono text-white"
                                />
                              </label>
                            ))}
                          </div>
                        </div>

                        {/* Rotation */}
                        <div>
                          <div className="text-[9px] font-black uppercase text-slate-400 mb-1">
                            Rotação (graus)
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['x', 'y', 'z'] as const).map((ax) => (
                              <label key={ax} className="flex flex-col gap-0.5">
                                <span className="text-[8px] font-mono uppercase text-slate-400">
                                  {ax.toUpperCase()}°
                                </span>
                                <input
                                  type="number"
                                  step={5}
                                  value={sel.rotationDeg[ax]}
                                  onChange={(e) => handleNumberRot(ax, e.target.value)}
                                  className="w-full bg-slate-950 border border-slate-700 px-1.5 py-1 text-[10px] font-mono text-white"
                                />
                              </label>
                            ))}
                          </div>
                          <div className="grid grid-cols-5 gap-1 mt-1">
                            {[-90, -45, 0, 45, 90].map((deg) => (
                              <button
                                key={deg}
                                type="button"
                                onClick={() =>
                                  controller.setSelectedRotationDeg(
                                    sel.rotationDeg.x,
                                    deg === 0 ? 0 : sel.rotationDeg.y + deg,
                                    sel.rotationDeg.z,
                                  )
                                }
                                className="py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[8px] font-mono text-slate-200 cursor-pointer"
                                title={deg === 0 ? 'Zerar rotação Y' : `Girar Y ${deg > 0 ? '+' : ''}${deg}°`}
                              >
                                {deg === 0 ? '0°' : `${deg > 0 ? '+' : ''}${deg}°`}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Scale / Size */}
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[9px] font-black uppercase text-slate-400">
                              Tamanho / Escala
                            </span>
                            <button
                              type="button"
                              onClick={() => setUniformScaleLock((v) => !v)}
                              className={`px-1.5 py-0.5 text-[8px] font-bold flex items-center gap-1 border cursor-pointer ${
                                uniformScaleLock
                                  ? 'bg-cyan-700/80 border-cyan-400 text-white'
                                  : 'bg-slate-800 border-slate-600 text-slate-300'
                              }`}
                            >
                              {uniformScaleLock ? (
                                <Lock className="w-2.5 h-2.5" />
                              ) : (
                                <Unlock className="w-2.5 h-2.5" />
                              )}
                              <span>Proporcional</span>
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['x', 'y', 'z'] as const).map((ax) => (
                              <label key={ax} className="flex flex-col gap-0.5">
                                <span className="text-[8px] font-mono uppercase text-slate-400">
                                  {ax === 'x' ? 'Larg' : ax === 'y' ? 'Alt' : 'Prof'}
                                </span>
                                <input
                                  type="number"
                                  step={0.1}
                                  min={0.05}
                                  max={40}
                                  value={sel.scale[ax]}
                                  onChange={(e) => handleNumberScale(ax, e.target.value)}
                                  className="w-full bg-slate-950 border border-slate-700 px-1.5 py-1 text-[10px] font-mono text-white"
                                />
                              </label>
                            ))}
                          </div>
                          <div className="grid grid-cols-4 gap-1 mt-1">
                            {[0.5, 1, 1.5, 2].map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => controller.setSelectedScale(s, s, s)}
                                className="py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[8px] font-mono text-cyan-200 cursor-pointer"
                                title={`Definir escala ${s}x`}
                              >
                                {s}×
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Quick Object Actions */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => controller.snapSelectedToGround()}
                          className="py-1.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Grudar Chão</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => controller.focusSelected()}
                          className="py-1.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5 text-sky-400" />
                          <span>Focar (F)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => controller.duplicateSelected()}
                          className="py-1.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-amber-300" />
                          <span>Duplicar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => controller.deleteSelected()}
                          className="py-1.5 px-2 bg-red-900/80 hover:bg-red-800 border border-red-600 text-[10px] font-bold text-red-100 flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Excluir</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="p-2 border-b border-slate-800 space-y-1.5">
                    <input
                      type="text"
                      value={outlinerSearch}
                      onChange={(e) => setOutlinerSearch(e.target.value)}
                      placeholder="Filtrar objetos do mapa..."
                      className="w-full bg-slate-950 border border-slate-700 px-2 py-1 text-[10px] text-white"
                    />
                    <label className="flex items-center gap-1.5 text-[10px] font-bold text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyHollowFilter}
                        onChange={(e) => setOnlyHollowFilter(e.target.checked)}
                        className="accent-amber-400"
                      />
                      <span>Só Cascas Sem Interior ({snapshot.hollowShellCount})</span>
                    </label>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1">
                    {outlinerItems.map((item) => {
                      const isSel = sel?.uuid === item.uuid;
                      return (
                        <button
                          key={item.uuid}
                          type="button"
                          onClick={() => controller.selectByUuid(item.uuid)}
                          className={`w-full text-left px-2 py-1.5 border text-[10px] flex items-center justify-between gap-2 cursor-pointer ${
                            isSel
                              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                              : 'bg-slate-900/80 hover:bg-slate-800 border-slate-800 text-slate-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold truncate">{item.label}</div>
                            <div className="text-[8px] font-mono text-slate-400">
                              {item.dimensions.w}×{item.dimensions.d}m · X:{item.position.x} Z:
                              {item.position.z}
                            </div>
                          </div>
                          {item.isHollowShell && (
                            <span className="px-1 py-0.5 bg-red-700 text-white text-[8px] font-black shrink-0">
                              CASCA
                            </span>
                          )}
                          {item.isEnterableBuilding && (
                            <span className="px-1 py-0.5 bg-emerald-700 text-white text-[8px] font-black shrink-0">
                              CASA
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {outlinerItems.length === 0 && (
                      <div className="text-center py-6 text-[10px] text-slate-400">
                        Nenhum item encontrado.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      </div>

      {/* BOTTOM BAR: FULL MAP PICKER + POI TELEPORT + STATUS MESSAGE + CAMERA SHORTCUTS */}
      <footer className="pointer-events-auto bg-[#0a1019]/95 border-t border-slate-700/90 px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setFullMapOpen(true)}
            className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 border border-cyan-300 text-slate-950 font-black uppercase flex items-center gap-1.5 cursor-pointer"
            title="Abrir mapa completo e clicar em qualquer lugar para ir até lá"
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>Mapa (Ir p/ Qualquer Lugar)</span>
          </button>

          <span className="text-amber-300 font-black uppercase flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">POI:</span>
          </span>
          <select
            defaultValue=""
            onChange={(e) => {
              const idx = Number(e.target.value);
              const poi = pois[idx];
              if (poi) controller.teleportCameraTo(poi.x, 12, poi.z, 55);
              e.target.value = '';
            }}
            className="bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-white cursor-pointer"
          >
            <option value="" disabled>
              Selecionar cidade / POI...
            </option>
            {pois.map((p, idx) => (
              <option key={p.name} value={idx}>
                {p.name}
              </option>
            ))}
          </select>

          <span className="text-[9px] font-mono text-slate-400 hidden md:inline">
            Câmera X:{snapshot.cameraTarget.x} Z:{snapshot.cameraTarget.z}
          </span>
        </div>

        {snapshot.statusMessage ? (
          <div className="px-3 py-0.5 bg-amber-500/20 border border-amber-400/60 text-amber-200 font-bold">
            {snapshot.statusMessage}
          </div>
        ) : (
          <div className="hidden lg:block text-[9px] font-mono text-slate-400">
            Clique Esq: Selecionar/Mover Linhas · Arrastar: Orbitar · Botão Dir: Arrastar Câmera ·
            WASD+QE+Shift: Voar · Del: Excluir · Auto-save ativo
          </div>
        )}
      </footer>

      {/* Interactive Full Map Click-Anywhere Teleport Modal */}
      <BermudaFullMapModal
        open={fullMapOpen}
        onClose={() => setFullMapOpen(false)}
        onTeleport={(x, z) => controller.teleportCameraTo(x, Number.NaN, z, 55)}
        bermudaMinimapCanvas={bermudaMinimapCanvas}
        mapRange={mapRange}
        pois={pois}
        currentPos={snapshot.cameraTarget}
        title="MAPA DE BERMUDA — CLIQUE EM QUALQUER LUGAR PARA IR"
      />

      {/* In-UI Confirm Reset Modal (never window.confirm) */}
      {confirmClearOpen && (
        <div
          onClick={() => setConfirmClearOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 pointer-events-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#0f1724] border-2 border-red-500 p-4 space-y-3 shadow-2xl"
          >
            <div className="text-xs font-black uppercase text-red-300">
              Limpar Uploads e Progresso Salvo?
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Isso apagará os assets enviados por upload e as edições salvas no navegador
              (localStorage). Objetos já colocados na sessão atual também serão limpos.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-bold uppercase cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmClearOpen(false);
                  void controller.resetAllSavedProgress();
                }}
                className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white text-[10px] font-black uppercase cursor-pointer"
              >
                Limpar Tudo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
