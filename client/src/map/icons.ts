import type maplibregl from 'maplibre-gl';

export const TOPO_ICON_IDS = {
  peak: 'topo-icon-peak',
  pass: 'topo-icon-pass',
  hut: 'topo-icon-hut',
  viewpoint: 'topo-icon-viewpoint',
  cliffTick: 'topo-icon-cliff-tick',
  ladder: 'topo-icon-ladder',
} as const;

export const TOPO_PATTERN_IDS = {
  scree: 'topo-pattern-scree',
  rock: 'topo-pattern-rock',
  scrub: 'topo-pattern-scrub',
  glacier: 'topo-pattern-glacier',
} as const;

const VF_GRADE_BADGES = [
  { id: 'topo-vf-A', label: 'A', extreme: false, unknown: false },
  { id: 'topo-vf-AB', label: 'A/B', extreme: false, unknown: false },
  { id: 'topo-vf-B', label: 'B', extreme: false, unknown: false },
  { id: 'topo-vf-BC', label: 'B/C', extreme: false, unknown: false },
  { id: 'topo-vf-C', label: 'C', extreme: false, unknown: false },
  { id: 'topo-vf-CD', label: 'C/D', extreme: true, unknown: false },
  { id: 'topo-vf-D', label: 'D', extreme: true, unknown: false },
  { id: 'topo-vf-DE', label: 'D/E', extreme: true, unknown: false },
  { id: 'topo-vf-E', label: 'E', extreme: true, unknown: false },
  { id: 'topo-vf-EF', label: 'E/F', extreme: true, unknown: false },
  { id: 'topo-vf-F', label: 'F', extreme: true, unknown: false },
  { id: 'topo-vf-FP', label: 'F+', extreme: true, unknown: false },
  { id: 'topo-vf-VF', label: 'VF', extreme: false, unknown: true },
] as const;

function renderCanvasRect(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, width, height);
  return ctx.getImageData(0, 0, width, height);
}

function renderCanvasIcon(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void
): ImageData {
  return renderCanvasRect(size, size, (ctx, w) => draw(ctx, w));
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Deterministyczny generator losowy, żeby faktury były zawsze identyczne i bezszwowe */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Rysuje element z zawijaniem wyłącznie przy krawędziach kafelka */
function drawWrapped(
  size: number,
  x: number,
  y: number,
  margin: number,
  drawAt: (px: number, py: number) => void
) {
  const ox = x < margin ? [0, size] : x > size - margin ? [0, -size] : [0];
  const oy = y < margin ? [0, size] : y > size - margin ? [0, -size] : [0];
  for (const dx of ox) {
    for (const dy of oy) {
      drawAt(x + dx, y + dy);
    }
  }
}

/**
 * Rejestruje ostre ikony górskie HiDPI (@2x), plakietki via ferrat, ikonę „drabinki”
 * oraz duże bezszwowe faktury terenu (256×256 @2x).
 */
export function registerTopoIcons(map: maplibregl.Map): void {
  // 1. Szczyt: czysty, ostry ciemny trójkąt z białą obwódką
  if (!map.hasImage(TOPO_ICON_IDS.peak)) {
    const img = renderCanvasIcon(32, (ctx, s) => {
      const cx = s / 2;

      ctx.beginPath();
      ctx.moveTo(cx, 6.5);
      ctx.lineTo(cx + 8.5, 22.5);
      ctx.lineTo(cx - 8.5, 22.5);
      ctx.closePath();

      ctx.lineJoin = 'round';
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.stroke();

      ctx.fillStyle = '#262422';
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
      ctx.lineWidth = 4.8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.arc(cx - 6.8, cy, 5.8, -Math.PI / 3, Math.PI / 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 6.8, cy, 5.8, (2 * Math.PI) / 3, (4 * Math.PI) / 3);
      ctx.stroke();

      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#57534e';
      ctx.beginPath();
      ctx.arc(cx - 6.8, cy, 5.8, -Math.PI / 3, Math.PI / 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 6.8, cy, 5.8, (2 * Math.PI) / 3, (4 * Math.PI) / 3);
      ctx.stroke();
    });
    map.addImage(TOPO_ICON_IDS.pass, img, { pixelRatio: 2 });
  }

  // 3. Schronisko górskie: czerwona plakietka z domkiem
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

  // 5. Ząbek urwiska skalnego
  if (!map.hasImage(TOPO_ICON_IDS.cliffTick)) {
    const img = renderCanvasIcon(18, (ctx, s) => {
      const cx = s / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 3.4, 7.5);
      ctx.lineTo(cx + 3.4, 7.5);
      ctx.lineTo(cx, 16);
      ctx.closePath();
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.stroke();
      ctx.fillStyle = '#292524';
      ctx.fill();
    });
    map.addImage(TOPO_ICON_IDS.cliffTick, img, { pixelRatio: 2 });
  }

  // 6. „Drabinka” — ułatwienia na szlaku (łańcuchy, drabinki, klamry – jak w Mapy.com)
  if (!map.hasImage(TOPO_ICON_IDS.ladder)) {
    const img = renderCanvasIcon(30, (ctx) => {
      roundedRectPath(ctx, 2.5, 2.5, 25, 25, 4.5);
      ctx.fillStyle = '#3f3f46';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.2;
      // Dwie szyny boczne (lekko pochylone dla czytelności)
      ctx.beginPath();
      ctx.moveTo(11, 7.5);
      ctx.lineTo(11, 22.5);
      ctx.moveTo(19, 7.5);
      ctx.lineTo(19, 22.5);
      ctx.stroke();

      // 4 szczeble
      ctx.lineWidth = 1.75;
      for (const y of [10, 13.5, 17, 20.5]) {
        ctx.beginPath();
        ctx.moveTo(11, y);
        ctx.lineTo(19, y);
        ctx.stroke();
      }
    });
    map.addImage(TOPO_ICON_IDS.ladder, img, { pixelRatio: 2 });
  }

  // 7. Plakietki trudności via ferrat (A–F+ oraz VF dla nieocenionych w OSM)
  for (const badge of VF_GRADE_BADGES) {
    if (map.hasImage(badge.id)) continue;
    const width = badge.label.length === 1 ? 46 : badge.label.length === 2 ? 56 : 64;
    const height = 30;
    const bg = badge.unknown ? '#64748b' : badge.extreme ? '#7f1d1d' : '#c81e1e';

    const img = renderCanvasRect(width, height, (ctx, w, h) => {
      roundedRectPath(ctx, 2, 2, w - 4, h - 4, 6);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.stroke();

      // Mini-drabinka po lewej stronie
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(9, 7.5);
      ctx.lineTo(9, 22.5);
      ctx.moveTo(15.5, 7.5);
      ctx.lineTo(15.5, 22.5);
      ctx.stroke();

      ctx.lineWidth = 1.4;
      for (const y of [10.8, 15, 19.2]) {
        ctx.beginPath();
        ctx.moveTo(9, y);
        ctx.lineTo(15.5, y);
        ctx.stroke();
      }

      // Litera / zakres trudności po prawej
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${badge.label.length >= 3 ? 14 : 16}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge.label, 18.5 + (w - 22) / 2, h / 2 + 0.8);
    });
    map.addImage(badge.id, img, { pixelRatio: 2 });
  }

  // --- DUŻE BEZSZWOWE FAKTURY ALPEJSKIE HiDPI (256×256 @2x -> 128×128 CSS px) ---

  // 8. Piargi / usypiska kamienne
  if (!map.hasImage(TOPO_PATTERN_IDS.scree)) {
    const img = renderCanvasIcon(256, (ctx, s) => {
      ctx.fillStyle = 'rgba(232, 229, 221, 0.88)';
      ctx.fillRect(0, 0, s, s);

      const rand = createSeededRandom(104729);

      for (let i = 0; i < 28; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = 10 + rand() * 22;
        const shade = rand() > 0.5 ? 'rgba(250, 248, 242, 0.42)' : 'rgba(190, 185, 175, 0.24)';
        drawWrapped(s, x, y, r + 2, (px, py) => {
          ctx.fillStyle = shade;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      const stoneColors = ['#4f4b46', '#6b6660', '#847e76', '#9c968d', '#3f3b37'];

      for (let c = 0; c < 36; c++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const count = 4 + Math.floor(rand() * 8);
        for (let k = 0; k < count; k++) {
          const angle = rand() * Math.PI * 2;
          const dist = Math.sqrt(rand()) * 16;
          const x = (cx + Math.cos(angle) * dist + s) % s;
          const y = (cy + Math.sin(angle) * dist + s) % s;
          const r = 0.85 + rand() * 1.9;
          const color = stoneColors[Math.floor(rand() * stoneColors.length)];
          const isChip = rand() > 0.42;

          drawWrapped(s, x, y, 6, (px, py) => {
            ctx.fillStyle = color;
            if (isChip) {
              ctx.beginPath();
              ctx.moveTo(px - r * 0.2, py - r);
              ctx.lineTo(px + r * 1.2, py + r * 0.7);
              ctx.lineTo(px - r * 1.0, py + r * 0.85);
              ctx.closePath();
              ctx.fill();
            } else {
              ctx.beginPath();
              ctx.arc(px, py, r * 0.85, 0, Math.PI * 2);
              ctx.fill();
            }
          });
        }
      }

      for (let i = 0; i < 240; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = 0.65 + rand() * 1.1;
        const color = stoneColors[Math.floor(rand() * stoneColors.length)];
        drawWrapped(s, x, y, 4, (px, py) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    });
    map.addImage(TOPO_PATTERN_IDS.scree, img, { pixelRatio: 2 });
  }

  // 9. Gołe skały / ściany granitowe
  if (!map.hasImage(TOPO_PATTERN_IDS.rock)) {
    const img = renderCanvasIcon(256, (ctx, s) => {
      ctx.fillStyle = 'rgba(176, 174, 169, 0.9)';
      ctx.fillRect(0, 0, s, s);

      const rand = createSeededRandom(20831);

      for (let i = 0; i < 42; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const rx = 8 + rand() * 20;
        const ry = 5 + rand() * 14;
        const rot = -0.65 + (rand() - 0.5) * 0.9;
        const shade =
          rand() > 0.48 ? 'rgba(222, 220, 214, 0.42)' : 'rgba(118, 115, 110, 0.28)';

        drawWrapped(s, x, y, 30, (px, py) => {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(rot);
          ctx.fillStyle = shade;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }

      for (let g = 0; g < 34; g++) {
        const gx = rand() * s;
        const gy = rand() * s;
        const baseAngle = -0.78 + (rand() - 0.5) * 0.55;
        const strokes = 3 + Math.floor(rand() * 5);

        for (let k = 0; k < strokes; k++) {
          const offsetAngle = baseAngle + Math.PI / 2;
          const step = (k - strokes / 2) * (3.2 + rand() * 2.2);
          const x = (gx + Math.cos(offsetAngle) * step + (rand() - 0.5) * 8 + s) % s;
          const y = (gy + Math.sin(offsetAngle) * step + (rand() - 0.5) * 8 + s) % s;
          const len = 10 + rand() * 18;
          const angle = baseAngle + (rand() - 0.5) * 0.22;
          const bend = (rand() - 0.5) * 5.5;
          const isHeavy = k === 0 || rand() > 0.68;

          drawWrapped(s, x, y, 32, (px, py) => {
            const mx = px + Math.cos(angle) * (len * 0.5) + bend * 0.45;
            const my = py + Math.sin(angle) * (len * 0.5) + bend;
            const ex = px + Math.cos(angle) * len;
            const ey = py + Math.sin(angle) * len;

            if (isHeavy) {
              ctx.strokeStyle = 'rgba(248, 247, 242, 0.48)';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(px - 1.1, py - 1.1);
              ctx.lineTo(mx - 1.1, my - 1.1);
              ctx.lineTo(ex - 1.1, ey - 1.1);
              ctx.stroke();
            }

            ctx.strokeStyle = isHeavy
              ? 'rgba(54, 51, 48, 0.62)'
              : 'rgba(84, 80, 75, 0.44)';
            ctx.lineWidth = isHeavy ? 1.45 : 0.95;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(mx, my);
            ctx.lineTo(ex, ey);
            ctx.stroke();
          });
        }
      }

      for (let i = 0; i < 48; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const w = 3 + rand() * 5;
        const h = 2 + rand() * 4;
        const rot = rand() * Math.PI;
        drawWrapped(s, x, y, 10, (px, py) => {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(rot);
          ctx.fillStyle = 'rgba(58, 55, 51, 0.34)';
          ctx.beginPath();
          ctx.moveTo(0, -h);
          ctx.lineTo(w, h * 0.7);
          ctx.lineTo(-w * 0.8, h * 0.4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        });
      }
    });
    map.addImage(TOPO_PATTERN_IDS.rock, img, { pixelRatio: 2 });
  }

  // 10. Kosodrzewina
  if (!map.hasImage(TOPO_PATTERN_IDS.scrub)) {
    const img = renderCanvasIcon(256, (ctx, s) => {
      ctx.fillStyle = 'rgba(170, 208, 128, 0.8)';
      ctx.fillRect(0, 0, s, s);

      const rand = createSeededRandom(7391);
      const tuftColors = [
        'rgba(74, 128, 48, 0.62)',
        'rgba(92, 148, 60, 0.56)',
        'rgba(58, 108, 38, 0.58)',
      ];

      for (let i = 0; i < 150; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const scale = 0.85 + rand() * 0.75;
        const color = tuftColors[Math.floor(rand() * tuftColors.length)];

        drawWrapped(s, x, y, 10, (px, py) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, py, 1.9 * scale, 0, Math.PI * 2);
          ctx.arc(px + 2.8 * scale, py + 1.0 * scale, 1.45 * scale, 0, Math.PI * 2);
          ctx.arc(px - 2.3 * scale, py + 1.3 * scale, 1.4 * scale, 0, Math.PI * 2);
          ctx.arc(px + 0.5 * scale, py - 2.0 * scale, 1.25 * scale, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = 'rgba(222, 242, 188, 0.42)';
          ctx.beginPath();
          ctx.arc(px - 0.8 * scale, py - 0.8 * scale, 0.95 * scale, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    });
    map.addImage(TOPO_PATTERN_IDS.scrub, img, { pixelRatio: 2 });
  }

  // 11. Lodowce i wieczne płaty śniegu (jasny lodowy błękit + delikatne, miękkie rysy firnowe)
  if (!map.hasImage(TOPO_PATTERN_IDS.glacier)) {
    const img = renderCanvasIcon(256, (ctx, s) => {
      ctx.fillStyle = 'rgba(222, 239, 253, 0.96)';
      ctx.fillRect(0, 0, s, s);

      const rand = createSeededRandom(55109);

      // Miękkie plamy bieli śniegu i chłodnego cienia lodu
      for (let i = 0; i < 24; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const rx = 18 + rand() * 34;
        const ry = 10 + rand() * 20;
        const rot = -0.35 + (rand() - 0.5) * 0.5;
        const shade =
          rand() > 0.45 ? 'rgba(255, 255, 255, 0.48)' : 'rgba(170, 212, 245, 0.28)';

        drawWrapped(s, x, y, 56, (px, py) => {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(rot);
          ctx.fillStyle = shade;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }

      // Delikatne, lekko falujące kreski firnu/szczelin lodowcowych (bez ostrej siatki)
      ctx.lineCap = 'round';
      for (let i = 0; i < 40; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 16 + rand() * 28;
        const angle = -0.32 + (rand() - 0.5) * 0.4;
        const curve = (rand() - 0.5) * 8;

        drawWrapped(s, x, y, 48, (px, py) => {
          const cx = px + Math.cos(angle) * (len * 0.5) - Math.sin(angle) * curve;
          const cy = py + Math.sin(angle) * (len * 0.5) + Math.cos(angle) * curve;
          const ex = px + Math.cos(angle) * len;
          const ey = py + Math.sin(angle) * len;

          ctx.strokeStyle =
            i % 3 === 0 ? 'rgba(92, 162, 222, 0.28)' : 'rgba(128, 186, 234, 0.2)';
          ctx.lineWidth = i % 3 === 0 ? 1.2 : 0.85;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.quadraticCurveTo(cx, cy, ex, ey);
          ctx.stroke();
        });
      }
    });
    map.addImage(TOPO_PATTERN_IDS.glacier, img, { pixelRatio: 2 });
  }
}
