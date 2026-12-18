import { useState } from 'react';
import { ChevronDown, ChevronUp, Palette } from 'lucide-react';
import { SLOPE_BUCKET_DEFS } from '../services/routeAnalysis';
import type { RouteColorMode } from '../types/analysis';

interface SlopeLegendProps {
  colorMode: RouteColorMode;
  onColorModeChange: (mode: RouteColorMode) => void;
}

export function SlopeLegend({ colorMode, onColorModeChange }: SlopeLegendProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 rounded-2xl bg-slate-900/90 backdrop-blur-md border border-slate-700/80 shadow-2xl text-slate-100 px-3 py-2 max-w-[calc(100vw-2rem)]">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
          <Palette className="w-3.5 h-3.5 text-emerald-400" />
          <span>Kolor trasy:</span>
        </div>

        <div className="flex items-center gap-1 bg-slate-950/90 p-0.5 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => onColorModeChange('slope')}
            className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
              colorMode === 'slope'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Nachylenie %
          </button>
          <button
            type="button"
            onClick={() => onColorModeChange('solid')}
            className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
              colorMode === 'solid'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Jednolity
          </button>
        </div>

        {colorMode === 'slope' && (
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition"
            title={collapsed ? 'Rozwiń legendę nachylenia' : 'Zwiń legendę nachylenia'}
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {colorMode === 'slope' && !collapsed && (
        <div className="mt-2 pt-2 border-t border-slate-800/90 space-y-1.5 text-[10px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-16 font-semibold text-amber-300 shrink-0">Podejście +</span>
            <div className="flex items-center gap-2 flex-wrap">
              {SLOPE_BUCKET_DEFS.map((b) => (
                <span key={`up-${b.id}`} className="inline-flex items-center gap-1 text-slate-200">
                  <span
                    className="w-3 h-2 rounded-sm border border-white/25"
                    style={{ backgroundColor: b.uphillColor }}
                  />
                  {b.label}
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-16 font-semibold text-sky-300 shrink-0">Zejście −</span>
            <div className="flex items-center gap-2 flex-wrap">
              {SLOPE_BUCKET_DEFS.map((b) => (
                <span key={`dn-${b.id}`} className="inline-flex items-center gap-1 text-slate-200">
                  <span
                    className="w-3 h-2 rounded-sm border border-white/25"
                    style={{ backgroundColor: b.downhillColor }}
                  />
                  {b.label}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
