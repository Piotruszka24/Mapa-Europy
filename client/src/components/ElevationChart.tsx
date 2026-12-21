import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Footprints,
  Mountain,
  Palette,
  TrendingUp,
  X,
} from 'lucide-react';
import { SLOPE_BUCKET_DEFS } from '../services/routeAnalysis';
import type { AnalyzedRoutePoint, RouteAnalysis, RouteColorMode } from '../types/analysis';

interface ElevationChartProps {
  analysis: RouteAnalysis;
  colorMode: RouteColorMode;
  onColorModeChange: (mode: RouteColorMode) => void;
  hoveredPointIndex: number | null;
  onHoverPointChange: (index: number | null) => void;
  onSelectPoint?: (point: AnalyzedRoutePoint) => void;
  onClose?: () => void;
  isDark?: boolean;
}

const PAD_LEFT = 46;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function chooseNiceStep(span: number, targetTicks: number): number {
  if (span <= 0) return 10;
  const rawStep = span / Math.max(1, targetTicks);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  if (normalized <= 1.2) return magnitude;
  if (normalized <= 2.5) return 2 * magnitude;
  if (normalized <= 5.5) return 5 * magnitude;
  return 10 * magnitude;
}

function findClosestPointIndexByDistance(
  points: AnalyzedRoutePoint[],
  targetDistM: number
): number {
  const n = points.length;
  if (n <= 1) return 0;
  if (targetDistM <= points[0].distanceM) return 0;
  if (targetDistM >= points[n - 1].distanceM) return n - 1;

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].distanceM <= targetDistM) lo = mid;
    else hi = mid;
  }

  return Math.abs(points[lo].distanceM - targetDistM) <=
    Math.abs(points[hi].distanceM - targetDistM)
    ? lo
    : hi;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatAxisDistance(meters: number): string {
  if (meters === 0) return '0';
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return km >= 10 || Number.isInteger(km) ? `${km.toFixed(0)} km` : `${km.toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds / 60));
  if (clamped === 0) return '< 1 min';
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${m.toString().padStart(2, '0')} min`;
}

function formatGrade(grade: number): string {
  const sign = grade > 0 ? '+' : '';
  return `${sign}${grade.toFixed(1)}%`;
}

export function ElevationChart({
  analysis,
  colorMode,
  onColorModeChange,
  hoveredPointIndex,
  onHoverPointChange,
  onSelectPoint,
  onClose,
  isDark = false,
}: ElevationChartProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [size, setSize] = useState({ width: 640, height: 152 });

  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartXRef = useRef<number | null>(null);

  const { points, totalDistanceM } = analysis;
  const solidColor = analysis.profile === 'car' ? '#2563eb' : '#9333ea';

  // Zakres osi Y z lekkim marginesem górnym i dolnym
  const yBounds = useMemo(() => {
    if (points.length < 2) return { minY: 0, maxY: 100, step: 25 };
    let minE = points[0].smoothedEle;
    let maxE = points[0].smoothedEle;
    for (let i = 1; i < points.length; i++) {
      const e = points[i].smoothedEle;
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }

    const rawSpan = Math.max(25, maxE - minE);
    const pad = rawSpan * 0.1;
    const step = chooseNiceStep(rawSpan, 4);
    const minY = Math.floor((minE - pad) / step) * step;
    const maxY = Math.ceil((maxE + pad) / step) * step;

    return {
      minY,
      maxY: Math.max(minY + step, maxY),
      step,
    };
  }, [points]);

  // Obserwacja szerokości kontenera wykresu
  useEffect(() => {
    if (collapsed) return;
    const host = chartHostRef.current;
    if (!host) return;

    const updateSize = () => {
      const rect = host.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(host);
    return () => observer.disconnect();
  }, [collapsed]);

  // Rysowanie bazowego profilu na Canvasie HiDPI
  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas || points.length < 2 || totalDistanceM <= 0) return;

    const { width, height } = size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const gridHColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.2)';
    const gridVColor = isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(100, 116, 139, 0.14)';
    const axisLineColor = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.45)';
    const labelColor = isDark ? '#94a3b8' : '#64748b';

    const plotW = Math.max(10, width - PAD_LEFT - PAD_RIGHT);
    const plotH = Math.max(10, height - PAD_TOP - PAD_BOTTOM);
    const bottomY = PAD_TOP + plotH;
    const ySpan = yBounds.maxY - yBounds.minY;

    const toX = (distM: number) => PAD_LEFT + (distM / totalDistanceM) * plotW;
    const toY = (ele: number) => PAD_TOP + (1 - (ele - yBounds.minY) / ySpan) * plotH;

    // 1. Siatka pozioma (wysokość n.p.m.)
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let ele = yBounds.minY; ele <= yBounds.maxY + 0.001; ele += yBounds.step) {
      const y = Math.round(toY(ele)) + 0.5;
      if (y < PAD_TOP - 2 || y > bottomY + 2) continue;

      ctx.strokeStyle = gridHColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, y);
      ctx.lineTo(PAD_LEFT + plotW, y);
      ctx.stroke();

      ctx.fillStyle = labelColor;
      ctx.fillText(`${Math.round(ele)} m`, PAD_LEFT - 6, y);
    }

    // 2. Siatka pionowa (dystans)
    const distStep = chooseNiceStep(totalDistanceM, Math.max(3, Math.floor(plotW / 95)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let d = 0; d <= totalDistanceM; d += distStep) {
      const x = Math.round(toX(d)) + 0.5;
      ctx.strokeStyle = gridVColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, bottomY);
      ctx.stroke();

      if (x >= PAD_LEFT && x <= PAD_LEFT + plotW - 14) {
        ctx.fillStyle = labelColor;
        ctx.fillText(formatAxisDistance(d), x, bottomY + 6);
      }
    }

    // Cache pionowych gradientów per kolor
    const gradientCache = new Map<string, CanvasGradient>();
    const getFillGradient = (hex: string): CanvasGradient => {
      let grad = gradientCache.get(hex);
      if (!grad) {
        grad = ctx.createLinearGradient(0, PAD_TOP, 0, bottomY);
        grad.addColorStop(0, hexToRgba(hex, isDark ? 0.72 : 0.45));
        grad.addColorStop(0.75, hexToRgba(hex, isDark ? 0.34 : 0.18));
        grad.addColorStop(1, hexToRgba(hex, isDark ? 0.08 : 0.04));
        gradientCache.set(hex, grad);
      }
      return grad;
    };

    // 3. Wypełnienie pod wykresem
    let runStart = 1;
    while (runStart < points.length) {
      const segColor = colorMode === 'slope' ? points[runStart].color : solidColor;
      let runEnd = runStart;
      while (
        runEnd + 1 < points.length &&
        (colorMode === 'slope' ? points[runEnd + 1].color : solidColor) === segColor
      ) {
        runEnd++;
      }

      const firstPt = points[runStart - 1];
      const lastPt = points[runEnd];

      ctx.beginPath();
      ctx.moveTo(toX(firstPt.distanceM), bottomY);
      for (let i = runStart - 1; i <= runEnd; i++) {
        ctx.lineTo(toX(points[i].distanceM), toY(points[i].smoothedEle));
      }
      ctx.lineTo(toX(lastPt.distanceM), bottomY);
      ctx.closePath();
      ctx.fillStyle = getFillGradient(segColor);
      ctx.fill();

      // Górna krawędź profilu
      ctx.beginPath();
      ctx.moveTo(toX(firstPt.distanceM), toY(firstPt.smoothedEle));
      for (let i = runStart; i <= runEnd; i++) {
        ctx.lineTo(toX(points[i].distanceM), toY(points[i].smoothedEle));
      }
      ctx.strokeStyle = segColor;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      runStart = runEnd + 1;
    }

    // 4. Dolna linia osi X
    ctx.strokeStyle = axisLineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_LEFT, bottomY + 0.5);
    ctx.lineTo(PAD_LEFT + plotW, bottomY + 0.5);
    ctx.stroke();
  }, [analysis, points, totalDistanceM, colorMode, solidColor, size, yBounds, collapsed, isDark]);

  if (points.length < 2 || totalDistanceM <= 0) return null;

  const activePoint =
    hoveredPointIndex !== null && hoveredPointIndex >= 0 && hoveredPointIndex < points.length
      ? points[hoveredPointIndex]
      : null;

  const plotW = Math.max(10, size.width - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(10, size.height - PAD_TOP - PAD_BOTTOM);
  const ySpan = yBounds.maxY - yBounds.minY;

  const activeX = activePoint ? PAD_LEFT + (activePoint.distanceM / totalDistanceM) * plotW : 0;
  const activeY = activePoint
    ? PAD_TOP + (1 - (activePoint.smoothedEle - yBounds.minY) / ySpan) * plotH
    : 0;

  const remainingTimeSec = activePoint
    ? Math.max(0, analysis.durationSec - activePoint.cumulativeTimeSec)
    : 0;

  const tooltipWidth = Math.min(276, Math.max(200, size.width - 16));
  const tooltipLeft = Math.max(
    8,
    Math.min(size.width - tooltipWidth - 8, activeX - tooltipWidth / 2)
  );

  const pickIndexFromClientX = (clientX: number): number => {
    const host = chartHostRef.current;
    if (!host) return 0;
    const rect = host.getBoundingClientRect();
    const relX = clientX - rect.left - PAD_LEFT;
    const ratio = Math.max(0, Math.min(1, relX / Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT)));
    return findClosestPointIndexByDistance(points, ratio * totalDistanceM);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartXRef.current = e.clientX;
    const idx = pickIndexFromClientX(e.clientX);
    onHoverPointChange(idx);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const idx = pickIndexFromClientX(e.clientX);
    if (idx !== hoveredPointIndex) {
      onHoverPointChange(idx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const startX = dragStartXRef.current;
    dragStartXRef.current = null;

    if (startX !== null && Math.abs(e.clientX - startX) < 6) {
      const idx = pickIndexFromClientX(e.clientX);
      onSelectPoint?.(points[idx]);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') {
      onHoverPointChange(null);
    }
  };

  const activeColor = activePoint
    ? colorMode === 'slope'
      ? activePoint.color
      : solidColor
    : solidColor;

  return (
    <div className="pointer-events-auto relative w-[min(740px,100%)] rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 select-none">
      {/* Pływający szczegółowy tooltip nad wykresem */}
      {!collapsed && activePoint && (
        <div
          className="pointer-events-none absolute bottom-full mb-2 z-30 rounded-xl bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/90 shadow-2xl p-2.5 text-xs"
          style={{
            left: `${tooltipLeft}px`,
            width: `${tooltipWidth}px`,
          }}
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <span
                className="px-2 py-0.5 rounded-md font-bold text-white text-xs shadow-sm"
                style={{ backgroundColor: activePoint.color }}
              >
                {formatGrade(activePoint.gradePercent)}
              </span>
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                {activePoint.direction === 'uphill' ? 'Podejście' : 'Zejście'}
              </span>
            </div>

            <div className="flex items-center gap-1 font-bold text-slate-900 dark:text-slate-100">
              <Mountain className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{Math.round(activePoint.smoothedEle)} m n.p.m.</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1.5 text-[11px]">
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Przebyty dystans</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 font-mono">
                {formatDistance(activePoint.distanceM)}{' '}
                <span className="text-slate-400 dark:text-slate-500 font-normal">
                  / {formatDistance(totalDistanceM)}
                </span>
              </div>
            </div>

            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Footprints className="w-3 h-3 text-slate-400" />
                Nawierzchnia
              </div>
              <div
                className="font-semibold text-slate-900 dark:text-slate-100 truncate"
                title={activePoint.surfaceLabel}
              >
                {activePoint.surfaceLabel}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <TrendingUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                Pozostałe podejście
              </div>
              <div className="font-semibold text-amber-600 dark:text-amber-300 font-mono">
                +{activePoint.remainingAscendM} m
              </div>
            </div>

            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                Czas do końca
              </div>
              <div className="font-semibold text-sky-600 dark:text-sky-300 font-mono">
                {formatDuration(remainingTimeSec)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pasek nagłówka dolnego panelu */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2.5 sm:px-3 py-2">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="flex items-center gap-2 text-left min-w-0 hover:text-emerald-700 dark:hover:text-white transition"
        >
          <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        <span className="sm:hidden">Profil</span>
            <span className="hidden sm:inline">Profil wysokości i nachylenia</span>
          </span>

          {collapsed && activePoint ? (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-700 dark:text-slate-200 ml-1 truncate">
              <span
                className="px-1.5 py-0.5 rounded font-bold text-white"
                style={{ backgroundColor: activePoint.color }}
              >
                {formatGrade(activePoint.gradePercent)}
              </span>
              <span>{Math.round(activePoint.smoothedEle)} m</span>
              <span className="text-slate-500 dark:text-slate-400">
                • {formatDistance(activePoint.distanceM)}
              </span>
            </span>
          ) : (
            <span className="hidden lg:inline text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {analysis.minEleM}–{analysis.maxEleM} m • +{analysis.totalAscendM} m / −
              {analysis.totalDescendM} m
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Przełącznik kolorowania Nachylenie % / Jednolity */}
          <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-950/90 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onColorModeChange('slope')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                colorMode === 'slope'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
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
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Jednolity
            </button>
          </div>

          {colorMode === 'slope' && (
            <button
              type="button"
              onClick={() => setShowLegend((prev) => !prev)}
              className={`p-1.5 rounded-lg border text-[11px] transition ${
                showLegend
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
              title="Pokaż / ukryj legendę kolorów nachylenia"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
            aria-label={collapsed ? 'Rozwiń wykres profilu' : 'Zwiń wykres profilu'}
            title={collapsed ? 'Rozwiń' : 'Minimalizuj'}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
              aria-label="Zamknij profil wysokości"
              title="Zamknij wykres i ukryj statystyki"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Zwijana legenda przedziałów nachylenia */}
      {colorMode === 'slope' && showLegend && (
        <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-950/45 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[10px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-amber-700 dark:text-amber-300">Podejście +</span>
            {SLOPE_BUCKET_DEFS.map((b) => (
              <span
                key={`leg-up-${b.id}`}
                className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300"
              >
                <span
                  className="w-2.5 h-2 rounded-sm border border-black/10 dark:border-white/20"
                  style={{ backgroundColor: b.uphillColor }}
                />
                {b.label}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sky-700 dark:text-sky-300">Zejście −</span>
            {SLOPE_BUCKET_DEFS.map((b) => (
              <span
                key={`leg-dn-${b.id}`}
                className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300"
              >
                <span
                  className="w-2.5 h-2 rounded-sm border border-black/10 dark:border-white/20"
                  style={{ backgroundColor: b.downhillColor }}
                />
                {b.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Obszar Canvas + warstwa interaktywnego celownika */}
      {!collapsed && (
        <div
          ref={chartHostRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={() => onHoverPointChange(null)}
          className="relative w-full h-36 sm:h-40 border-t border-slate-200 dark:border-slate-800/80 cursor-crosshair touch-none"
        >
          <canvas ref={canvasRef} className="block w-full h-full" />

          {activePoint && (
            <>
              <div
                className="pointer-events-none absolute w-px bg-slate-900/60 dark:bg-white/75"
                style={{
                  left: `${activeX}px`,
                  top: `${PAD_TOP}px`,
                  height: `${plotH}px`,
                }}
              />
              <div
                className="pointer-events-none absolute w-3.5 h-3.5 rounded-full border-2 border-white shadow-lg"
                style={{
                  left: `${activeX}px`,
                  top: `${activeY}px`,
                  transform: 'translate(-50%, -50%)',
                  backgroundColor: activeColor,
                  boxShadow: `0 0 0 4px ${hexToRgba(activeColor, 0.35)}`,
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
