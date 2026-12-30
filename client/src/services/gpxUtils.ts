import type { RouteData, RoutePoint3D, Waypoint } from '../types/route';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6_371_000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function exportRouteToGpx(name: string, route: RouteData, waypoints: Waypoint[] = []): string {
  const safeName = escapeXml(name.trim() || 'Trasa EuroMap');
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="EuroMap Topo" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    `    <time>${new Date().toISOString()}</time>`,
    '  </metadata>',
  ];

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    const wpName = escapeXml(wp.name?.trim() || `Punkt ${i + 1}`);
    lines.push(`  <wpt lat="${wp.lat.toFixed(6)}" lon="${wp.lng.toFixed(6)}">`);
    lines.push(`    <name>${wpName}</name>`);
    lines.push('  </wpt>');
  }

  lines.push('  <trk>');
  lines.push(`    <name>${safeName}</name>`);
  lines.push('    <trkseg>');

  for (const pt of route.points) {
    lines.push(`      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}">`);
    if (Number.isFinite(pt.ele)) {
      lines.push(`        <ele>${pt.ele.toFixed(1)}</ele>`);
    }
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');

  return lines.join('\n');
}

export function downloadGpxFile(name: string, gpxXml: string): void {
  const slug =
    name
      .trim()
      .replace(/ł/g, 'l')
      .replace(/Ł/g, 'L')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'trasa';

  const blob = new Blob([gpxXml], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}.gpx`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface ParsedGpxResult {
  name: string;
  route: RouteData;
  waypoints: Waypoint[];
}

export function parseGpxFile(xmlText: string, fallbackName = 'Zaimportowana trasa'): ParsedGpxResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Plik GPX ma nieprawidłową strukturę XML.');
  }

  const rawName =
    doc.querySelector('trk > name')?.textContent?.trim() ||
    doc.querySelector('rte > name')?.textContent?.trim() ||
    doc.querySelector('metadata > name')?.textContent?.trim() ||
    fallbackName.replace(/\.gpx$/i, '');

  let ptNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (ptNodes.length < 2) {
    ptNodes = Array.from(doc.querySelectorAll('rtept'));
  }
  if (ptNodes.length < 2) {
    throw new Error('Plik GPX nie zawiera śladu (wymagane minimum 2 punkty).');
  }

  const points: RoutePoint3D[] = [];
  let totalDist = 0;
  let ascendM = 0;
  let descendM = 0;
  let minEleM = Number.POSITIVE_INFINITY;
  let maxEleM = Number.NEGATIVE_INFINITY;
  let lastEle = 0;

  for (const node of ptNodes) {
    const lat = Number(node.getAttribute('lat'));
    const lng = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const eleText = node.querySelector('ele')?.textContent?.trim();
    const parsedEle = eleText ? Number(eleText.replace(',', '.')) : NaN;
    const ele = Number.isFinite(parsedEle) ? parsedEle : lastEle;
    lastEle = ele;

    if (ele < minEleM) minEleM = ele;
    if (ele > maxEleM) maxEleM = ele;

    if (points.length > 0) {
      const prev = points[points.length - 1];
      totalDist += haversineMeters(prev.lng, prev.lat, lng, lat);
      const diff = ele - prev.ele;
      if (diff > 0) ascendM += diff;
      else descendM += Math.abs(diff);
    }

    points.push({
      lng,
      lat,
      ele,
      distanceM: totalDist,
      segmentIndex: -1,
      surface: 'unknown',
      surfaceLabel: 'Import GPX',
      highway: 'unknown',
      highwayLabel: 'Ślad GPX',
      sacScale: null,
    });
  }

  if (points.length < 2) {
    throw new Error('Plik GPX zawiera mniej niż 2 poprawne punkty współrzędnych.');
  }

  const first = points[0];
  const last = points[points.length - 1];
  const waypoints: Waypoint[] = [
    { id: `gpx-start-${Date.now()}`, lng: first.lng, lat: first.lat, name: 'Start (GPX)' },
    { id: `gpx-end-${Date.now()}`, lng: last.lng, lat: last.lat, name: 'Koniec (GPX)' },
  ];

  const durationSec = Math.round(((totalDist / 1000) / 4.0) * 3600);

  const route: RouteData = {
    profile: 'hiking',
    isFallback: false,
    routingEngine: 'gpx-import',
    points,
    segments: [],
    geojson: {
      type: 'Feature',
      properties: {
        profile: 'hiking',
        distanceM: Math.round(totalDist),
        'total-time': durationSec,
        'routing-engine': 'gpx-import',
      },
      geometry: {
        type: 'LineString',
        coordinates: points.map((p) => [p.lng, p.lat, p.ele]),
      },
    },
    summary: {
      distanceM: Math.round(totalDist),
      ascendM: Math.round(ascendM),
      descendM: Math.round(descendM),
      brouterTimeSec: durationSec,
      minEleM: Number.isFinite(minEleM) ? Math.round(minEleM) : 0,
      maxEleM: Number.isFinite(maxEleM) ? Math.round(maxEleM) : 0,
    },
    surfaceBreakdown: [],
    wayTypeBreakdown: [],
  };

  return { name: rawName, route, waypoints };
}
