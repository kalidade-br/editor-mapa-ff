import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, MapPin, Navigation, X } from 'lucide-react';
import type { PoiMarker } from '../game/types';

interface BermudaFullMapModalProps {
  open: boolean;
  onClose: () => void;
  onTeleport: (x: number, z: number) => void;
  bermudaMinimapCanvas: HTMLCanvasElement | null;
  mapRange: number;
  pois: PoiMarker[];
  currentPos: { x: number; z: number };
  title?: string;
}

export const BermudaFullMapModal: React.FC<BermudaFullMapModalProps> = ({
  open,
  onClose,
  onTeleport,
  bermudaMinimapCanvas,
  mapRange,
  pois,
  currentPos,
  title = 'IR PARA QUALQUER LUGAR DO MAPA',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; z: number } | null>(null);
  const [inputX, setInputX] = useState(String(Math.round(currentPos.x)));
  const [inputZ, setInputZ] = useState(String(Math.round(currentPos.z)));

  useEffect(() => {
    if (open) {
      setInputX(String(Math.round(currentPos.x)));
      setInputZ(String(Math.round(currentPos.z)));
    }
  }, [open, currentPos.x, currentPos.z]);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const span = mapRange * 2;
    const toPx = (wx: number, wz: number) => ({
      x: ((wx + mapRange) / span) * size,
      y: ((wz + mapRange) / span) * size,
    });

    ctx.fillStyle = '#0d3650';
    ctx.fillRect(0, 0, size, size);

    if (bermudaMinimapCanvas) {
      ctx.drawImage(bermudaMinimapCanvas, 0, 0, size, size);
    }

    // Subtle tactical grid
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    const step = 200;
    for (let w = -800; w <= 800; w += step) {
      const p = toPx(w, w);
      ctx.beginPath();
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p.y);
      ctx.lineTo(size, p.y);
      ctx.stroke();
    }

    // POI names
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    pois.forEach((poi) => {
      const p = toPx(poi.x, poi.z);
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      const w = ctx.measureText(poi.name).width + 8;
      ctx.fillRect(p.x - w * 0.5, p.y - 8, w, 16);
      ctx.fillStyle = '#fde68a';
      ctx.fillText(poi.name, p.x, p.y);
    });

    // Current position marker
    const curP = toPx(currentPos.x, currentPos.z);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(curP.x, curP.y, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(curP.x, curP.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // Hover target crosshair
    if (hoverPos) {
      const hp = toPx(hoverPos.x, hoverPos.z);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(hp.x - 12, hp.y);
      ctx.lineTo(hp.x + 12, hp.y);
      ctx.moveTo(hp.x, hp.y - 12);
      ctx.lineTo(hp.x, hp.y + 12);
      ctx.stroke();
    }
  }, [open, bermudaMinimapCanvas, mapRange, pois, currentPos.x, currentPos.z, hoverPos]);

  if (!open) return null;

  const clientToWorld = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return {
      x: Number(((u * 2 - 1) * mapRange).toFixed(1)),
      z: Number(((v * 2 - 1) * mapRange).toFixed(1)),
    };
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center p-3 pointer-events-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[640px] bg-[#0b111a] border-2 border-cyan-400/75 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-3 py-2 bg-[#0f1826] border-b border-slate-700">
          <div className="flex items-center gap-2">
            <Navigation className="w-4 h-4 text-cyan-300" />
            <span className="text-xs font-black uppercase tracking-wider text-white">
              {title}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-mono text-amber-300">
              {hoverPos
                ? `Cursor: X ${hoverPos.x}m · Z ${hoverPos.z}m`
                : `Atual: X ${Math.round(currentPos.x)}m · Z ${Math.round(currentPos.z)}m`}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="px-3 py-1 bg-cyan-950/60 border-b border-cyan-500/30 text-[10px] font-bold text-cyan-200 text-center">
          CLIQUE EM QUALQUER LUGAR DO MAPA ABAIXO PARA TELEPORTAR IMEDIATAMENTE
        </div>

        <div className="p-2.5 flex justify-center bg-[#06131f]">
          <div className="relative w-[min(62vh,88vw)] h-[min(62vh,88vw)] border border-white/40 bg-[#0d3650] overflow-hidden cursor-crosshair">
            <canvas
              ref={canvasRef}
              width={640}
              height={640}
              onMouseMove={(e) => setHoverPos(clientToWorld(e))}
              onMouseLeave={() => setHoverPos(null)}
              onClick={(e) => {
                const pt = clientToWorld(e);
                onTeleport(pt.x, pt.z);
                onClose();
              }}
              className="w-full h-full block"
            />
          </div>
        </div>

        <div className="px-3 py-2 bg-[#0f1826] border-t border-slate-700 flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-slate-400 font-bold flex items-center gap-1">
              <MapPin className="w-3 h-3 text-amber-300" />
              <span>Coordenadas:</span>
            </span>
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-400">X</span>
              <input
                type="number"
                value={inputX}
                onChange={(e) => setInputX(e.target.value)}
                className="w-16 bg-slate-950 border border-slate-700 px-1.5 py-0.5 font-mono text-white"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="font-mono text-slate-400">Z</span>
              <input
                type="number"
                value={inputZ}
                onChange={(e) => setInputZ(e.target.value)}
                className="w-16 bg-slate-950 border border-slate-700 px-1.5 py-0.5 font-mono text-white"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const x = Number(inputX);
                const z = Number(inputZ);
                if (Number.isFinite(x) && Number.isFinite(z)) {
                  onTeleport(x, z);
                  onClose();
                }
              }}
              className="px-2.5 py-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black uppercase cursor-pointer flex items-center gap-1"
            >
              <Crosshair className="w-3 h-3" />
              <span>Ir</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold uppercase cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
