import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './index.css';
import App from './App';
import { initMapProtocols } from './map/protocols';

// Rejestracja protokołu pmtiles:// zanim zamontuje się komponent mapy
initMapProtocols();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
