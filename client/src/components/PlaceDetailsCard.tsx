import {
  ArrowLeft,
  Bookmark,
  Building2,
  Eye,
  Flag,
  Home,
  MapPin,
  Mountain,
  Navigation,
  Signpost,
  Snowflake,
  Waves,
  X,
} from 'lucide-react';
import type { SelectedPlace } from '../types/map';

export interface PlaceDetailsCardProps {
  place: SelectedPlace;
  waypointsCount: number;
  onAddToRoute: (place: SelectedPlace) => void;
  onSetAsStart: (place: SelectedPlace) => void;
  onClose: () => void;
  variant?: 'desktop' | 'mobile';
}

function getCategoryIcon(kind: string) {
  switch (kind) {
    case 'peak':
    case 'volcano':
      return Mountain;
    case 'hut':
    case 'alpine_hut':
      return Home;
    case 'pass':
    case 'saddle':
      return Signpost;
    case 'viewpoint':
      return Eye;
    case 'water':
    case 'lake':
    case 'pond':
      return Waves;
    case 'glacier':
      return Snowflake;
    case 'city':
    case 'town':
    case 'village':
    case 'hamlet':
    case 'suburb':
    case 'locality':
    case 'place':
      return Building2;
    default:
      return MapPin;
  }
}

function formatCoords(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}°${latDir}, ${Math.abs(lng).toFixed(5)}°${lngDir}`;
}

export function PlaceDetailsCard({
  place,
  waypointsCount,
  onAddToRoute,
  onSetAsStart,
  onClose,
  variant = 'desktop',
}: PlaceDetailsCardProps) {
  const Icon = getCategoryIcon(place.kind);
  const hasElevation = typeof place.ele === 'number' && Number.isFinite(place.ele);
  const hasWaypoints = waypointsCount >= 1;
  const isDesktop = variant === 'desktop';

  return (
    <div className={isDesktop ? 'p-4 space-y-4' : 'space-y-3'}>
      {/* Pasek powrotu i zamknięcia (tylko desktop; mobile korzysta z X w MobileBottomSheet) */}
      {isDesktop && (
        <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Wróć
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij kartę miejsca"
            title="Zamknij i usuń pinezkę"
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Ikona kategorii, nazwa, wysokość i podtytuł */}
      <div className={`flex items-start gap-3 ${isDesktop ? '' : 'pr-10'}`}>
        <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
          <Icon className="w-5 h-5" />
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug break-words">
            {place.name}
          </h3>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-medium">{place.kindLabel}</span>
            {hasElevation && (
              <>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {Math.round(place.ele!)} m n.p.m.
                </span>
              </>
            )}
          </div>

          {place.subtitle && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {place.subtitle}
            </p>
          )}
        </div>
      </div>

      {/* Współrzędne */}
      <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300">
        <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
        <span className="truncate">{formatCoords(place.lat, place.lng)}</span>
      </div>

      {/* Przyciski akcji w stylu Mapy.com */}
      <div
        className={`grid gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 ${
          hasWaypoints ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        <button
          type="button"
          onClick={() => onAddToRoute(place)}
          className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 active:scale-[0.98] border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:border-emerald-500/40 dark:text-emerald-300 transition"
        >
          <Navigation className="w-5 h-5" />
          <span className="text-[11px] font-semibold text-center leading-tight">
            {hasWaypoints ? 'Dodaj do trasy' : 'Wyznacz trasę'}
          </span>
        </button>

        {hasWaypoints && (
          <button
            type="button"
            onClick={() => onSetAsStart(place)}
            className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-slate-50 hover:bg-emerald-50 active:scale-[0.98] border border-slate-200 hover:border-emerald-200 text-emerald-700 dark:bg-slate-950/70 dark:hover:bg-emerald-500/15 dark:border-slate-800 dark:hover:border-emerald-500/40 dark:text-emerald-300 transition"
          >
            <Flag className="w-5 h-5" />
            <span className="text-[11px] font-semibold text-center leading-tight">
              Ustaw jako start
            </span>
          </button>
        )}

        <button
          type="button"
          disabled
          title="Zapisywanie miejsc pojawi się wkrótce"
          className="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-400 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-500 cursor-not-allowed opacity-70"
        >
          <Bookmark className="w-5 h-5" />
          <span className="text-[11px] font-semibold text-center leading-tight">Zapisz</span>
          <span className="text-[9px] uppercase tracking-wide leading-none">Wkrótce</span>
        </button>
      </div>
    </div>
  );
}
