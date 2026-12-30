import { useEffect, useState } from 'react';
import {
  Home,
  Loader2,
  MapPin,
  Mountain,
  Search,
  Waves,
  WifiOff,
  X,
} from 'lucide-react';
import type { OfflinePackMeta } from '../services/offlinePackStore';
import { searchPlaces, type SearchResult } from '../services/searchService';

export interface SearchPanelProps {
  activeOfflinePacks: OfflinePackMeta[];
  isOnline: boolean;
  onSelectResult: (result: SearchResult) => void;
  autoFocus?: boolean;
}

function ResultIcon({ kind }: { kind: string }) {
  switch (kind) {
    case 'peak':
    case 'pass':
    case 'glacier':
      return <Mountain className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'hut':
      return <Home className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    case 'water':
      return <Waves className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
    default:
      return <MapPin className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />;
  }
}

export function SearchPanel({
  activeOfflinePacks,
  isOnline,
  onSelectResult,
  autoFocus = false,
}: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsSearching(false);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    setIsSearching(true);

    const timer = window.setTimeout(() => {
      searchPlaces(trimmed, activeOfflinePacks, isOnline, controller.signal)
        .then((items) => {
          setResults(items);
          setHasSearched(true);
        })
        .catch((err: unknown) => {
          if (err instanceof Error && err.name === 'AbortError') return;
          setResults([]);
          setHasSearched(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, activeOfflinePacks, isOnline]);

  return (
    <div className="p-4 space-y-3">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus={autoFocus}
          placeholder="Szukaj szczytu, schroniska, miejscowości..."
          className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
        />
        {isSearching ? (
          <Loader2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
        ) : query.length > 0 ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Wyczyść wyszukiwanie"
            className="p-0.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-2.5 top-1/2 -translate-y-1/2 transition"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      {!isOnline && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200">
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>Szukam tylko w pobranych paczkach offline.</span>
        </div>
      )}

      {results.length > 0 ? (
        <div className="space-y-1.5">
          {results.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectResult(item)}
              className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 dark:bg-slate-950/70 dark:hover:bg-slate-800/80 border border-slate-200 dark:border-slate-800 text-left transition"
            >
              <div className="mt-0.5">
                <ResultIcon kind={item.kind} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {item.name}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {typeof item.ele === 'number' && (
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                        {item.ele} m n.p.m.
                      </span>
                    )}
                    {item.source === 'offline' && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] font-semibold uppercase">
                        Offline
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {item.subtitle}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : hasSearched && !isSearching ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 p-6 text-center space-y-1">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Brak wyników dla „{query.trim()}”
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isOnline
              ? 'Spróbuj wpisać inną nazwę lub krótszy fragment.'
              : 'Włącz więcej paczek offline albo połącz się z internetem.'}
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 p-6 text-center space-y-1">
          <Search className="w-5 h-5 text-slate-400 dark:text-slate-500 mx-auto" />
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Wpisz co najmniej 2 znaki
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isOnline
              ? 'Przeszukuje aktywne paczki offline oraz bazę OpenStreetMap.'
              : 'Przeszukuje szczyty, schroniska i przełęcze z aktywnych paczek.'}
          </p>
        </div>
      )}
    </div>
  );
}
