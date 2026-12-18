import maplibregl from 'maplibre-gl';
import { Protocol, PMTiles } from 'pmtiles';

let initialized = false;
let sharedProtocol: Protocol | null = null;

/**
 * Rejestruje protokół pmtiles:// w MapLibre GL JS.
 * Współdzielona instancja Protocol posłuży w Etapie 7 również do wstrzykiwania
 * lokalnych plików PMTiles odczytywanych z pamięci telefonu (OPFS).
 */
export function initMapProtocols(): void {
  if (initialized) return;

  sharedProtocol = new Protocol();
  maplibregl.addProtocol('pmtiles', sharedProtocol.tile);
  initialized = true;
}

/**
 * Pozwala zarejestrować pre-otwarty obiekt PMTiles (np. z lokalnego pliku OPFS w Etapie 7).
 */
export function registerPMTilesArchive(archive: PMTiles): void {
  if (!sharedProtocol) {
    initMapProtocols();
  }
  sharedProtocol?.add(archive);
}
