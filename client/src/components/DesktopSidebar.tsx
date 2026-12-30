import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Layers,
  Navigation,
  Search,
} from 'lucide-react';
import { ControlPanel, type ControlPanelProps } from './ControlPanel';
import { RoutePanel, type RoutePanelProps } from './RoutePanel';
import { PlaceDetailsCard } from './PlaceDetailsCard';
import { SearchPanel } from './SearchPanel';
import { SavedRoutesPanel } from './SavedRoutesPanel';
import type { SelectedPlace } from '../types/map';
import type { SearchResult } from '../services/searchService';
import type { SavedRoute } from '../services/savedRoutesStore';

export type SidebarTab = 'planner' | 'search' | 'map' | 'saved';

interface DesktopSidebarProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  routePanelProps: Omit<RoutePanelProps, 'embedded'>;
  controlPanelProps: Omit<ControlPanelProps, 'embedded'>;
  selectedPlace: SelectedPlace | null;
  onClosePlace: () => void;
  onAddPlaceToRoute: (place: SelectedPlace) => void;
  onSetPlaceAsStart: (place: SelectedPlace) => void;
  onSelectSearchResult: (result: SearchResult) => void;
  savedRoutesRefreshKey: number;
  onOpenSavedRoute: (saved: SavedRoute) => void;
}

const TABS: Array<{ id: SidebarTab; label: string; icon: typeof Navigation }> = [
  { id: 'planner', label: 'Planer', icon: Navigation },
  { id: 'search', label: 'Szukaj', icon: Search },
  { id: 'map', label: 'Mapa', icon: Layers },
  { id: 'saved', label: 'Zapisane', icon: Bookmark },
];

export function DesktopSidebar({
  isOpen,
  onToggleOpen,
  activeTab,
  onTabChange,
  routePanelProps,
  controlPanelProps,
  selectedPlace,
  onClosePlace,
  onAddPlaceToRoute,
  onSetPlaceAsStart,
  onSelectSearchResult,
  savedRoutesRefreshKey,
  onOpenSavedRoute,
}: DesktopSidebarProps) {
  return (
    <aside
      className={`hidden md:flex absolute top-0 right-0 z-30 h-full w-96 transition-transform duration-200 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}
    >
      {/* Uchwyt do zwijania / rozwijania całego panelu */}
      <button
        type="button"
        onClick={onToggleOpen}
        aria-label={isOpen ? 'Zwiń panel boczny' : 'Rozwiń panel boczny'}
        title={isOpen ? 'Zwiń panel' : 'Rozwiń panel'}
        className="absolute top-1/2 -left-6 -translate-y-1/2 w-6 h-14 flex items-center justify-center rounded-l-xl bg-white dark:bg-slate-900 border border-r-0 border-slate-200 dark:border-slate-700/80 shadow-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
      >
        {isOpen ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>

      {/* Główny kontener panelu */}
      <div className="w-full h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl text-slate-900 dark:text-slate-100">
        {/* 4 zakładki na górze */}
        <nav
          className="shrink-0 grid grid-cols-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60"
          aria-label="Sekcje panelu"
        >
          {TABS.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id && !selectedPlace;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (selectedPlace) onClosePlace();
                  onTabChange(id);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-semibold transition border-b-2 ${
                  isActive
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Karta wybranego miejsca LUB przewijana zawartość aktywnej zakładki */}
        <div className="flex-1 overflow-y-auto">
          {selectedPlace ? (
            <PlaceDetailsCard
              place={selectedPlace}
              waypointsCount={routePanelProps.waypoints.length}
              onAddToRoute={onAddPlaceToRoute}
              onSetAsStart={onSetPlaceAsStart}
              onClose={onClosePlace}
              variant="desktop"
            />
          ) : (
            <>
              {activeTab === 'planner' && <RoutePanel {...routePanelProps} embedded />}

              {activeTab === 'search' && (
                <SearchPanel
                  activeOfflinePacks={controlPanelProps.activeOfflinePacks}
                  isOnline={controlPanelProps.isOnline}
                  onSelectResult={onSelectSearchResult}
                  autoFocus
                />
              )}

              {activeTab === 'map' && <ControlPanel {...controlPanelProps} embedded />}

              {activeTab === 'saved' && (
                <SavedRoutesPanel
                  refreshKey={savedRoutesRefreshKey}
                  onOpenRoute={onOpenSavedRoute}
                />
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
