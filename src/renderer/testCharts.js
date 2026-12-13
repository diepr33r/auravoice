/**
 * Canvas Comparison Chart Renderer for F9 Self-Scoring Test Mode.
 * Styled to match AuraVoice Warm Dark Graphite (+ WCAG AAA High Contrast):
 *   - Neutral baseline bar for Fixed Pace control, single Instrument Teal highlight for Comfort Pace
 *   - Muted horizontal hairlines, tabular mono value labels, crisp DPR scaling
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
      fixedBar: '#b0b0b0',
      comfortBar: '#ffff00',
    };
  }
  return {
    bg: '#0c0c0b',
    grid: 'rgba(240, 236, 228, 0.07)',
    axis: 'rgba(240, 236, 228, 0.2)',
    title: '#f0ece4',
    value: '#f0ece4',
    label: '#b4afa5',
    muted: '#8d887f',
    fixedBar: '#736f67',
    comfortBar: '#34c6b8',
  };
}

function drawRoundedTopRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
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
  ctx.fillText(title, w / 2, 22);

  if (!hasFixed && !hasComfort) {
    ctx.fillStyle = palette.muted;
    ctx.font = '11.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Run a test session to populate', w / 2, h / 2 + 6);
    return;
  }

  const maxVal = Math.max(1, hasFixed ? fixedVal : 0, hasComfort ? comfortVal : 0);
  const topY = 46;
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

  const drawBar = (xCenter, value, hasData, color, label) => {
    const x = Math.round(xCenter - barW / 2);
    if (hasData) {
      const barH = Math.max(4, Math.round((value / maxVal) * usableH));
      const y = baseY - barH;
      ctx.fillStyle = color;
      drawRoundedTopRect(ctx, x, y, barW, barH, 4);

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

  drawBar(w * 0.32, fixedVal, hasFixed, palette.fixedBar, 'Fixed');
  drawBar(w * 0.68, comfortVal, hasComfort, palette.comfortBar, 'Comfort');
}

export function renderComparisonCharts({ errorCanvas, timeCanvas, undoCanvas }, comparison) {
  const hasFixed = comparison.sessionCounts.fixed > 0;
  const hasComfort = comparison.sessionCounts.comfort > 0;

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
