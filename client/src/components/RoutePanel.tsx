import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpDown,
  Bookmark,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Flame,
  Footprints,
  Loader2,
  Maximize2,
  MousePointerClick,
  Mountain,
  Navigation,
  Palette,
  Ruler,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import type { RouteData, RoutingProfile, Waypoint } from '../types/route';
import type { HikingPaceMode, RouteAnalysis, RouteColorMode, SlopeBucketStat } from '../types/analysis';

export interface RoutePanelProps {
  isPlanningMode: boolean;
  onTogglePlanningMode: () => void;
  profile: RoutingProfile;
  onProfileChange: (profile: RoutingProfile) => void;
  waypoints: Waypoint[];
  route: RouteData | null;
  analysis: RouteAnalysis | null;
  routeColorMode: RouteColorMode;
  onRouteColorModeChange: (mode: RouteColorMode) => void;
  isStatsOpen: boolean;
  onToggleStats: () => void;
  isRouting: boolean;
  routingError: string | null;
  onRemoveWaypoint: (id: string) => void;
  onUndoWaypoint: () => void;
  onReverseWaypoints: () => void;
  onClearRoute: () => void;
  onFitRoute: () => void;
  onSaveRoute?: () => void;
  onExportGpx?: () => void;
  hikingPaceMode?: HikingPaceMode;
  onHikingPaceModeChange?: (mode: HikingPaceMode) => void;
  customSpeedKmh?: number;
  onCustomSpeedKmhChange?: (speed: number) => void;
  embedded?: boolean;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatShortDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  const totalMin = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${m.toString().padStart(2, '0')} min`;
}

function formatGrade(grade: number): string {
  const sign = grade > 0 ? '+' : '';
  return `${sign}${grade.toFixed(1)}%`;
}

function SlopeDistributionList({
  title,
  accentClass,
  totalDirDistanceM,
  buckets,
}: {
  title: string;
  accentClass: string;
  totalDirDistanceM: number;
  buckets: SlopeBucketStat[];
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className={`font-semibold ${accentClass}`}>{title}</span>
        <span className="text-slate-500 dark:text-slate-400 font-mono">
          {formatDistance(totalDirDistanceM)}
        </span>
      </div>

      <div className="space-y-1">
        {buckets.map((bucket) => (
          <div key={`${bucket.direction}-${bucket.id}`} className="space-y-0.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/10 dark:border-white/20"
                  style={{ backgroundColor: bucket.color }}
                />
                {bucket.label}
              </span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {formatShortDistance(bucket.distanceM)}{' '}
                <span className="text-slate-500">({bucket.percentOfTotal.toFixed(1)}%)</span>
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, bucket.percentOfTotal)}%`,
                  backgroundColor: bucket.color,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RoutePanel({
  isPlanningMode,
  onTogglePlanningMode,
  profile,
  onProfileChange,
  waypoints,
  route,
  analysis,
  routeColorMode,
  onRouteColorModeChange,
  isStatsOpen,
  onToggleStats,
  isRouting,
  routingError,
  onRemoveWaypoint,
  onUndoWaypoint,
  onReverseWaypoints,
  onClearRoute,
  onFitRoute,
  onSaveRoute,
  onExportGpx,
  hikingPaceMode = 'standard',
  onHikingPaceModeChange,
  customSpeedKmh = 4.0,
  onCustomSpeedKmhChange,
  embedded = false,
}: RoutePanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [showSurfaces, setShowSurfaces] = useState(false);

  const content = (
    <div className={embedded ? 'p-4 space-y-3.5' : 'p-4 space-y-3.5 overflow-y-auto'}>
      {/* Przełącznik 2 profili: Turystyczny / Samochód */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => onProfileChange('hiking')}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition ${
            profile === 'hiking'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Footprints className="w-3.5 h-3.5" />
          Turystyczny
        </button>
        <button
          type="button"
          onClick={() => onProfileChange('car')}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition ${
            profile === 'car'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Car className="w-3.5 h-3.5" />
          Samochód
        </button>
      </div>

      {/* Przełącznik tempa marszu: Standard (DIN) / Własne */}
      {profile === 'hiking' && onHikingPaceModeChange && (
        <div className="space-y-1.5 px-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Tempo marszu
            </span>
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'standard', label: 'Standard' },
                  { id: 'custom', label: 'Własne' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onHikingPaceModeChange(opt.id)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                    hikingPaceMode === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {hikingPaceMode === 'custom' && onCustomSpeedKmhChange && (
            <div className="flex items-center gap-2.5 pt-0.5">
              <input
                type="range"
                min={2.0}
                max={7.0}
                step={0.1}
                value={customSpeedKmh}
                onChange={(e) => onCustomSpeedKmhChange(Number(e.target.value))}
                className="flex-1 h-1.5 accent-emerald-600 cursor-pointer"
                aria-label="Własna prędkość marszu w km/h"
              />
              <span className="text-[11px] font-mono font-semibold text-slate-800 dark:text-slate-200 w-14 text-right">
                {customSpeedKmh.toFixed(1).replace('.', ',')} km/h
              </span>
            </div>
          )}
        </div>
      )}

      {/* Pasek narzędzi */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onTogglePlanningMode}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition ${
            isPlanningMode
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
          title="Włącz lub wstrzymaj dodawanie punktów kliknięciem na mapę"
        >
          <MousePointerClick className="w-3.5 h-3.5" />
          {isPlanningMode ? 'Klikanie: WŁ' : 'Klikanie: WYŁ'}
        </button>

        <button
          type="button"
          onClick={onReverseWaypoints}
          disabled={waypoints.length < 2}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
          title="Odwróć kierunek trasy"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          Odwróć
        </button>

        <button
          type="button"
          onClick={onUndoWaypoint}
          disabled={waypoints.length === 0}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
          title="Cofnij ostatni punkt"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onFitRoute}
          disabled={!route}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-300 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
          title="Dopasuj widok mapy do trasy"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onClearRoute}
          disabled={waypoints.length === 0}
          className="ml-auto flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-600 hover:bg-rose-100 dark:bg-rose-500/10 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition"
          title="Wyczyść całą trasę"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Lista punktów 1, 2, 3... */}
      {waypoints.length === 0 ? (
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 text-center space-y-1">
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Kliknij początek i koniec trasy na mapie
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Przeciągaj markery 1, 2, 3…, aby błyskawicznie przeliczyć przebieg i nachylenie.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
          {waypoints.map((wp, index) => {
            const isStart = index === 0;
            const isEnd = index === waypoints.length - 1 && waypoints.length > 1;
            const badgeBg = isStart ? 'bg-emerald-500' : isEnd ? 'bg-rose-500' : 'bg-amber-500';

            return (
              <div
                key={wp.id}
                className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800"
              >
                <span
                  className={`w-6 h-6 rounded-full ${badgeBg} text-white text-xs font-bold flex items-center justify-center shrink-0`}
                >
                  {index + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {wp.name || `${wp.lat.toFixed(4)}°N, ${wp.lng.toFixed(4)}°E`}
                  </p>
                  {wp.subtitle && (
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {wp.subtitle}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onRemoveWaypoint(wp.id)}
                  className="p-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-300 transition shrink-0"
                  title="Usuń punkt"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Stan wyznaczania / błędy */}
      {isRouting && (
        <div className="flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs text-emerald-700 dark:text-emerald-300">
          <Loader2 className="w-4 h-4 animate-spin" />
          Wyznaczanie trasy i analiza nachylenia…
        </div>
      )}

      {route?.isFallback && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            Brak sieci lub niedostępny serwer tras — wyznaczono linię prostą (bez uwzględnienia
            szlaków).
          </span>
        </div>
      )}

      {routingError && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span>{routingError}</span>
        </div>
      )}

      {/* Podsumowanie trasy + rozwijane statystyki i wykres profilu */}
      {analysis && analysis.totalDistanceM > 0 && (
        <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          {/* Główne 4 metryki */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Ruler className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                Dystans
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {formatDistance(analysis.totalDistanceM)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                  Czas
                </span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {analysis.durationSource === 'valhalla'
                    ? 'Auto'
                    : hikingPaceMode === 'custom'
                      ? 'Własne'
                      : 'DIN'}
                </span>
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {formatDuration(analysis.durationSec)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <TrendingUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                Podejście
              </div>
              <div className="text-base font-bold text-amber-600 dark:text-amber-300 mt-0.5">
                +{analysis.totalAscendM} m
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <TrendingDown className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                Zejście
              </div>
              <div className="text-base font-bold text-sky-600 dark:text-sky-300 mt-0.5">
                −{analysis.totalDescendM} m
              </div>
            </div>
          </div>

          {(onSaveRoute || onExportGpx) && (
            <div className="grid grid-cols-2 gap-2">
              {onSaveRoute && (
                <button
                  type="button"
                  onClick={onSaveRoute}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <Bookmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Zapisz trasę
                </button>
              )}
              {onExportGpx && (
                <button
                  type="button"
                  onClick={onExportGpx}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  Eksportuj GPX
                </button>
              )}
            </div>
          )}

          {/* Przycisk rozwijania szczegółowych statystyk i wykresu profilu */}
          <button
            type="button"
            onClick={onToggleStats}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-semibold transition ${
              isStatsOpen
                ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm hover:bg-emerald-500'
                : 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200 dark:hover:bg-emerald-500/25'
            }`}
          >
            <span className="flex items-center gap-2">
              <Activity className="w-4 h-4" />
              {isStatsOpen ? 'Ukryj statystyki i profil' : 'Pokaż statystyki i profil'}
            </span>
            {isStatsOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {/* Szczegółowe statystyki (widoczne dopiero po rozwinięciu) */}
          {isStatsOpen && (
            <div className="space-y-3">
              {/* Zakres wysokości + przełącznik kolorowania linii */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px]">
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <Mountain className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>
                    {analysis.minEleM}–<strong>{analysis.maxEleM} m</strong> n.p.m.
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() =>
                    onRouteColorModeChange(routeColorMode === 'slope' ? 'solid' : 'slope')
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-semibold transition ${
                    routeColorMode === 'slope'
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-emerald-300 dark:hover:bg-slate-700'
                  }`}
                  title="Przełącz kolor linii trasy na mapie"
                >
                  <Palette className="w-3 h-3" />
                  {routeColorMode === 'slope' ? 'Mapa: Nachylenie %' : 'Mapa: Jednolity'}
                </button>
              </div>

              {/* Najstromszy odcinek i średnie nachylenie */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <Flame className="w-3.5 h-3.5 text-orange-500 dark:text-orange-400" />
                  Ekstrema nachylenia
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800/80 p-2">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      Max podejście
                    </div>
                    {analysis.steepestUphill ? (
                      <>
                        <div className="text-sm font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                          {formatGrade(analysis.steepestUphill.gradePercent)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          na {formatShortDistance(analysis.steepestUphill.distanceM)} • śr.{' '}
                          {formatGrade(analysis.avgUphillGrade)}
                        </div>
                      </>
                    ) : (
                      <div className="text-slate-400 dark:text-slate-500 text-xs mt-0.5">Brak</div>
                    )}
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800/80 p-2">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Max zejście</div>
                    {analysis.steepestDownhill ? (
                      <>
                        <div className="text-sm font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                          {formatGrade(analysis.steepestDownhill.gradePercent)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          na {formatShortDistance(analysis.steepestDownhill.distanceM)} • śr.{' '}
                          {formatGrade(analysis.avgDownhillGrade)}
                        </div>
                      </>
                    ) : (
                      <div className="text-slate-400 dark:text-slate-500 text-xs mt-0.5">Brak</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Rozkład dystansu w przedziałach nachylenia */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 p-3 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Rozkład nachylenia (%)
                </div>

                <SlopeDistributionList
                  title="Podejścia (+)"
                  accentClass="text-amber-700 dark:text-amber-300"
                  totalDirDistanceM={analysis.uphillDistanceM}
                  buckets={analysis.uphillBuckets}
                />

                <div className="border-t border-slate-200 dark:border-slate-800/80 pt-2.5">
                  <SlopeDistributionList
                    title="Zejścia (−)"
                    accentClass="text-sky-700 dark:text-sky-300"
                    totalDirDistanceM={analysis.downhillDistanceM}
                    buckets={analysis.downhillBuckets}
                  />
                </div>
              </div>

              {/* Podział nawierzchni */}
              {analysis.surfaceBreakdown.length > 0 && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowSurfaces((prev) => !prev)}
                    className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900/60 transition"
                  >
                    <span>Nawierzchnie ({analysis.surfaceBreakdown.length})</span>
                    {showSurfaces ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    )}
                  </button>

                  {showSurfaces && (
                    <div className="px-3 pb-2.5 space-y-1 border-t border-slate-200 dark:border-slate-800/80 pt-2">
                      {analysis.surfaceBreakdown.map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between text-[11px]"
                        >
                          <span className="text-slate-700 dark:text-slate-300 truncate">
                            {item.label}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                            {formatShortDistance(item.distanceM)} ({item.percent}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <div className="absolute top-3 right-3 z-10 w-96 max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-1.5rem)] flex flex-col rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2">
          <Navigation className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold leading-tight">Planer trasy</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {waypoints.length === 0
                ? 'Kliknij na mapie, aby wyznaczyć trasę'
                : `Punktów na trasie: ${waypoints.length}`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          aria-label={expanded ? 'Zwiń planer' : 'Rozwiń planer'}
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && content}
    </div>
  );
}
