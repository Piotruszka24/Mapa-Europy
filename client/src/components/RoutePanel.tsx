import { useState } from 'react';
import {
  ArrowUpDown,
  Car,
  ChevronDown,
  ChevronUp,
  Footprints,
  GripVertical,
  Loader2,
  MapPin,
  Maximize2,
  MousePointerClick,
  Mountain,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { RouteData, RoutingProfile, Waypoint } from '../types/route';

interface RoutePanelProps {
  isPlanningMode: boolean;
  onTogglePlanningMode: () => void;
  profile: RoutingProfile;
  onProfileChange: (profile: RoutingProfile) => void;
  waypoints: Waypoint[];
  route: RouteData | null;
  isRouting: boolean;
  routingError: string | null;
  onRemoveWaypoint: (id: string) => void;
  onUndoWaypoint: () => void;
  onReverseWaypoints: () => void;
  onClearRoute: () => void;
  onFitRoute: () => void;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${meters} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${m.toString().padStart(2, '0')} min`;
}

export function RoutePanel({
  isPlanningMode,
  onTogglePlanningMode,
  profile,
  onProfileChange,
  waypoints,
  route,
  isRouting,
  routingError,
  onRemoveWaypoint,
  onUndoWaypoint,
  onReverseWaypoints,
  onClearRoute,
  onFitRoute,
}: RoutePanelProps) {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="absolute top-3 right-3 z-10 w-[340px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-1.5rem)] flex flex-col rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700/80 shadow-2xl text-slate-100">
      {/* Nagłówek */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2">
          {profile === 'car' ? (
            <Car className="w-5 h-5 text-sky-400" />
          ) : (
            <Footprints className="w-5 h-5 text-emerald-400" />
          )}
          <div>
            <h2 className="text-sm font-semibold leading-tight">Planer trasy</h2>
            <p className="text-[11px] text-slate-400">
              {waypoints.length === 0
                ? 'Kliknij na mapie, aby wyznaczyć trasę'
                : `${waypoints.length} pkt • przeciągnij marker na mapie`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 transition"
          aria-label={expanded ? 'Zwiń planer' : 'Rozwiń planer'}
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && (
        <div className="p-3.5 space-y-3.5 overflow-y-auto">
          {/* Wybór trybu: Turystyczny / Samochód */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => onProfileChange('hiking')}
              className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition ${
                profile === 'hiking'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Footprints className="w-4 h-4" />
              Turystyczny
            </button>
            <button
              type="button"
              onClick={() => onProfileChange('car')}
              className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition ${
                profile === 'car'
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Car className="w-4 h-4" />
              Samochód
            </button>
          </div>

          {/* Lista punktów 1, 2, 3... w stylu Mapy.com */}
          {waypoints.length > 0 ? (
            <div className="relative space-y-2">
              {waypoints.map((wp, idx) => {
                const isStart = idx === 0;
                const isEnd = idx === waypoints.length - 1 && waypoints.length > 1;
                const num = idx + 1;
                const roleLabel = isStart
                  ? `Punkt ${num} • Początek`
                  : isEnd
                    ? `Punkt ${num} • Koniec`
                    : `Punkt ${num}`;

                return (
                  <div key={wp.id} className="relative">
                    {idx < waypoints.length - 1 && (
                      <div className="absolute left-[31px] top-[46px] bottom-[-14px] w-0.5 bg-slate-700 z-0" />
                    )}

                    <div className="relative z-10 flex items-center gap-2.5 p-2 rounded-xl bg-slate-950/90 border border-slate-700/80 hover:border-slate-600 transition">
                      <GripVertical className="w-3.5 h-3.5 text-slate-600 shrink-0" />

                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-extrabold text-base shadow-inner ${
                          isStart
                            ? 'bg-emerald-500/20 border border-emerald-500/70 text-emerald-300'
                            : isEnd
                              ? 'bg-rose-500/20 border border-rose-500/70 text-rose-300'
                              : 'bg-amber-500/20 border border-amber-500/70 text-amber-300'
                        }`}
                      >
                        {num}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                          {roleLabel}
                        </div>
                        <div className="text-sm font-semibold text-white truncate">
                          {wp.name ?? `${wp.lat.toFixed(4)}°N, ${wp.lng.toFixed(4)}°E`}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {wp.subtitle ?? 'Wczytywanie nazwy...'}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onRemoveWaypoint(wp.id)}
                        className="p-2 rounded-lg hover:bg-rose-500/15 text-slate-400 hover:text-rose-400 transition shrink-0"
                        title="Usuń punkt"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Pasek akcji pod punktami */}
              <div className="flex items-center justify-between pt-1 gap-1.5">
                <button
                  type="button"
                  onClick={onTogglePlanningMode}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border text-xs font-medium transition ${
                    isPlanningMode
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MousePointerClick className="w-3.5 h-3.5" />
                  {isPlanningMode ? 'Klikanie: WŁ' : 'Klikanie: WYŁ'}
                </button>

                <button
                  type="button"
                  onClick={onReverseWaypoints}
                  disabled={waypoints.length < 2}
                  title="Odwróć kierunek trasy"
                  className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 text-emerald-400 hover:bg-slate-800 disabled:opacity-35 transition"
                >
                  <ArrowUpDown className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onUndoWaypoint}
                  title="Cofnij ostatni punkt"
                  className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 text-slate-300 hover:bg-slate-800 transition"
                >
                  <Undo2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onFitRoute}
                  disabled={!route}
                  title="Pokaż całą trasę"
                  className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 text-slate-300 hover:bg-slate-800 disabled:opacity-35 transition"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onClearRoute}
                  title="Wyczyść trasę"
                  className="p-2 rounded-xl bg-rose-950/50 border border-rose-900/60 text-rose-300 hover:bg-rose-900/60 transition"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-slate-950/60 border border-dashed border-slate-700 p-4 text-center text-xs text-slate-300 space-y-1.5">
              <MapPin className="w-5 h-5 mx-auto text-emerald-400" />
              <p className="font-medium">Kliknij początek i koniec trasy na mapie</p>
              <p className="text-[11px] text-slate-400">
                Możesz przeciągać markery, aby natychmiast zmienić przebieg.
              </p>
            </div>
          )}

          {/* Stan ładowania / błąd */}
          {isRouting && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Wyznaczanie trasy...</span>
            </div>
          )}

          {routingError && (
            <div className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 leading-snug">
              {routingError}
            </div>
          )}

          {/* Podsumowanie wyznaczonej trasy */}
          {route && (
            <div className="space-y-2.5 pt-1 border-t border-slate-800">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Dystans</div>
                  <div className="text-base font-bold text-white">
                    {formatDistance(route.summary.distanceM)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Szacowany czas</div>
                  <div className="text-base font-bold text-white">
                    {formatDuration(route.summary.brouterTimeSec)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Podejścia / Zejścia</div>
                  <div className="text-sm font-semibold">
                    <span className="text-emerald-400">+{route.summary.ascendM} m</span>
                    <span className="text-slate-600 mx-1">/</span>
                    <span className="text-rose-400">-{route.summary.descendM} m</span>
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                  <div className="text-[10px] uppercase text-slate-400">Zakres wysokości</div>
                  <div className="text-sm font-semibold text-slate-200 flex items-center gap-1">
                    <Mountain className="w-3.5 h-3.5 text-sky-400" />
                    {route.summary.minEleM}–{route.summary.maxEleM} m
                  </div>
                </div>
              </div>

              {route.surfaceBreakdown.length > 0 && (
                <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
                    <span>Nawierzchnia</span>
                    <span className="text-[10px] text-slate-500">{route.points.length} pkt 3D</span>
                  </div>
                  {route.surfaceBreakdown.slice(0, 4).map((item) => (
                    <div key={item.key} className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 truncate pr-2">{item.label}</span>
                      <span className="font-mono text-slate-400 shrink-0">
                        {item.percent}% ({formatDistance(item.distanceM)})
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
  );
}
