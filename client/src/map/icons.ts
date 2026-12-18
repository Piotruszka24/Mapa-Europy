import type maplibregl from 'maplibre-gl';

export const TOPO_ICON_IDS = {
  peak: 'topo-icon-peak',
  pass: 'topo-icon-pass',
  hut: 'topo-icon-hut',
  viewpoint: 'topo-icon-viewpoint',
} as const;

function renderCanvasIcon(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  return ctx.getImageData(0, 0, size, size);
}

/**
 * Rejestruje ostre ikony górskie HiDPI (@2x) w stylu Mapy.com.
 */
export function registerTopoIcons(map: maplibregl.Map): void {
  // 1. Szczyt: wyraźny ciemny trójkąt w białym kółku (jak w Mapy.com)
  if (!map.hasImage(TOPO_ICON_IDS.peak)) {
    const img = renderCanvasIcon(32, (ctx, s) => {
      const cx = s / 2;
      const cy = s / 2;

      ctx.beginPath();
      ctx.arc(cx, cy, 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx, 7.5);
      ctx.lineTo(cx + 7.5, 21.5);
      ctx.lineTo(cx - 7.5, 21.5);
      ctx.closePath();
      ctx.fillStyle = '#292524';
      ctx.fill();
    });
    map.addImage(TOPO_ICON_IDS.peak, img, { pixelRatio: 2 });
  }

  // 2. Przełęcz: klasyczny znak kartograficzny )(
  if (!map.hasImage(TOPO_ICON_IDS.pass)) {
    const img = renderCanvasIcon(32, (ctx, s) => {
      const cx = s / 2;
      const cy = s / 2;

      ctx.lineCap = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.beginPath();
      ctx.arc(cx - 7, cy, 6, -Math.PI / 3, Math.PI / 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 7, cy, 6, (2 * Math.PI) / 3, (4 * Math.PI) / 3);
      ctx.stroke();

      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#57534e';
      ctx.beginPath();
      ctx.arc(cx - 7, cy, 6, -Math.PI / 3, Math.PI / 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 7, cy, 6, (2 * Math.PI) / 3, (4 * Math.PI) / 3);
      ctx.stroke();
    });
    map.addImage(TOPO_ICON_IDS.pass, img, { pixelRatio: 2 });
  }

  // 3. Schronisko górskie: czerwona plakietka z białym domkiem (jak w Mapy.com)
  if (!map.hasImage(TOPO_ICON_IDS.hut)) {
    const img = renderCanvasIcon(36, (ctx, s) => {
      const cx = s / 2;
      const cy = s / 2;

      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#b91c1c';
      ctx.stroke();

      // Dach i ściany schroniska
      ctx.fillStyle = '#b91c1c';
      ctx.beginPath();
      ctx.moveTo(cx, 8.5);
      ctx.lineTo(cx + 9, 17);
      ctx.lineTo(cx + 6.5, 17);
      ctx.lineTo(cx + 6.5, 25);
      ctx.lineTo(cx - 6.5, 25);
      ctx.lineTo(cx - 6.5, 17);
      ctx.lineTo(cx - 9, 17);
      ctx.closePath();
      ctx.fill();

      // Białe drzwi
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 2.2, 19.5, 4.4, 5.5);
    });
    map.addImage(TOPO_ICON_IDS.hut, img, { pixelRatio: 2 });
  }

  // 4. Punkt widokowy
  if (!map.hasImage(TOPO_ICON_IDS.viewpoint)) {
    const img = renderCanvasIcon(32, (ctx, s) => {
      const cx = s / 2;
      const cy = s / 2;

      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();

      ctx.fillStyle = '#0369a1';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#0369a1';
      ctx.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5);
        ctx.lineTo(cx + Math.cos(a) * 9, cy + Math.sin(a) * 9);
        ctx.stroke();
      }
    });
    map.addImage(TOPO_ICON_IDS.viewpoint, img, { pixelRatio: 2 });
  }
}
