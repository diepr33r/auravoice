/**
 * Canvas Comparison Chart Renderer for F9 Self-Scoring Test Mode.
 * Combines ui-ux-pro-max bar-chart accessibility (non-color distinction via
 * diagonal hatch pattern + crisp outline on Fixed baseline vs solid Instrument Teal
 * on Comfort Pace, direct value labels, dynamic aria-label summary) with unslop aesthetics.
 */

function getChartPalette() {
  const hc = typeof document !== 'undefined' && document.body?.classList.contains('theme-high-contrast');
  if (hc) {
    return {
      bg: '#000000',
      grid: 'rgba(255, 255, 255, 0.25)',
      axis: '#ffffff',
      title: '#ffffff',
      value: '#ffffff',
      label: '#f4f4f4',
      muted: '#e5e5e5',
      fixedBar: '#2a2a2a',
      fixedHatch: '#ffffff',
      fixedBorder: '#ffffff',
      comfortBar: '#ffff00',
      comfortBorder: '#ffff00',
      deltaGood: '#00ff7f',
      deltaNeutral: '#e5e5e5',
    };
  }
  return {
    bg: '#0c0c0b',
    grid: 'rgba(240, 236, 228, 0.07)',
    axis: 'rgba(240, 236, 228, 0.2)',
    title: '#f0ece4',
    value: '#f0ece4',
    label: '#beb8ae',
    muted: '#9c968c',
    fixedBar: '#34322e',
    fixedHatch: 'rgba(240, 236, 228, 0.26)',
    fixedBorder: '#8d887f',
    comfortBar: '#34c6b8',
    comfortBorder: '#34c6b8',
    deltaGood: '#4cc38a',
    deltaNeutral: '#9c968c',
  };
}

function traceRoundedTopRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

function drawHatchedBar(ctx, x, y, w, h, palette) {
  ctx.save();
  traceRoundedTopRect(ctx, x, y, w, h, 4);
  ctx.fillStyle = palette.fixedBar;
  ctx.fill();
  ctx.clip();

  // Subtle diagonal hatch so Fixed vs Comfort never relies on color alone
  ctx.strokeStyle = palette.fixedHatch;
  ctx.lineWidth = 1;
  const step = 7;
  for (let d = -h; d < w + h; d += step) {
    ctx.beginPath();
    ctx.moveTo(x + d, y + h);
    ctx.lineTo(x + d + h, y);
    ctx.stroke();
  }
  ctx.restore();

  traceRoundedTopRect(ctx, x + 0.5, y + 0.5, w - 1, Math.max(1, h - 1), 4);
  ctx.strokeStyle = palette.fixedBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawSingleMetricChart(canvas, { title, unit, fixedVal, comfortVal, hasFixed, hasComfort }) {
  if (!canvas) return;
  const palette = getChartPalette();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(180, Math.round(rect.width || 260));
  const h = Math.max(140, Math.round(rect.height || 168));
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, w, h);

  // Sentence-case title
  ctx.fillStyle = palette.title;
  ctx.font = '500 12.5px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, w / 2, 20);

  if (!hasFixed && !hasComfort) {
    ctx.fillStyle = palette.muted;
    ctx.font = '11.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Run a test session to populate', w / 2, h / 2 + 6);
    canvas.setAttribute('aria-label', `${title}: no test sessions recorded yet`);
    return;
  }

  // Concise delta subtitle when both Fixed and Comfort have data
  if (hasFixed && hasComfort) {
    const diff = Number((comfortVal - fixedVal).toFixed(1));
    const sign = diff > 0 ? '+' : '';
    const deltaText = `Comfort vs Fixed: ${sign}${diff}${unit}`;
    ctx.fillStyle = diff < 0 ? palette.deltaGood : palette.deltaNeutral;
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(deltaText, w / 2, 34);
  }

  const maxVal = Math.max(1, hasFixed ? fixedVal : 0, hasComfort ? comfortVal : 0);
  const topY = 52;
  const baseY = h - 30;
  const usableH = baseY - topY;
  const barW = Math.min(54, Math.round(w * 0.22));

  // Subtle horizontal reference grid
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach((ratio) => {
    const gy = Math.round(baseY - usableH * ratio) + 0.5;
    ctx.beginPath();
    ctx.moveTo(20, gy);
    ctx.lineTo(w - 20, gy);
    ctx.stroke();
  });

  // Baseline axis
  ctx.strokeStyle = palette.axis;
  ctx.beginPath();
  ctx.moveTo(20, baseY + 0.5);
  ctx.lineTo(w - 20, baseY + 0.5);
  ctx.stroke();

  const drawBar = (xCenter, value, hasData, isFixed, label) => {
    const x = Math.round(xCenter - barW / 2);
    if (hasData) {
      const barH = Math.max(4, Math.round((value / maxVal) * usableH));
      const y = baseY - barH;
      if (isFixed) {
        drawHatchedBar(ctx, x, y, barW, barH, palette);
      } else {
        traceRoundedTopRect(ctx, x, y, barW, barH, 4);
        ctx.fillStyle = palette.comfortBar;
        ctx.fill();
      }

      ctx.fillStyle = palette.value;
      ctx.font = '500 11.5px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${value}${unit}`, xCenter, y - 6);
    } else {
      ctx.fillStyle = palette.muted;
      ctx.font = '11px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('n/a', xCenter, baseY - 12);
    }

    ctx.fillStyle = palette.label;
    ctx.font = '500 11px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, xCenter, baseY + 18);
  };

  drawBar(w * 0.32, fixedVal, hasFixed, true, 'Fixed');
  drawBar(w * 0.68, comfortVal, hasComfort, false, 'Comfort');

  const fixedDesc = hasFixed ? `Fixed ${fixedVal}${unit}` : 'Fixed not recorded';
  const comfortDesc = hasComfort ? `Comfort ${comfortVal}${unit}` : 'Comfort not recorded';
  canvas.setAttribute('aria-label', `${title}: ${fixedDesc}, ${comfortDesc}`);
}

export function renderComparisonCharts({ errorCanvas, timeCanvas, undoCanvas }, comparison) {
  const hasFixed = (comparison.fixed?.totalTrials || 0) > 0;
  const hasComfort = (comparison.comfort?.totalTrials || 0) > 0;

  drawSingleMetricChart(errorCanvas, {
    title: 'Error rate (lower is better)',
    unit: '%',
    fixedVal: comparison.fixed.errorRatePct,
    comfortVal: comparison.comfort.errorRatePct,
    hasFixed,
    hasComfort,
  });

  drawSingleMetricChart(timeCanvas, {
    title: 'Average selection time',
    unit: 'ms',
    fixedVal: comparison.fixed.avgSelectionTimeMs,
    comfortVal: comparison.comfort.avgSelectionTimeMs,
    hasFixed,
    hasComfort,
  });

  drawSingleMetricChart(undoCanvas, {
    title: 'Total undos (lower is better)',
    unit: '',
    fixedVal: comparison.fixed.totalUndos,
    comfortVal: comparison.comfort.totalUndos,
    hasFixed,
    hasComfort,
  });
}
