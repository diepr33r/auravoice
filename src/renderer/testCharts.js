/**
 * Canvas Comparison Chart Renderer for F9 Self-Scoring Test Mode.
 * Draws 3 crisp side-by-side Fixed Pace vs Comfort Pace bar charts:
 *   1. Error Rate (%)
 *   2. Avg Selection Time (ms)
 *   3. Total Undos
 */

function drawSingleMetricChart(canvas, { title, unit, fixedVal, comfortVal, hasFixed, hasComfort }) {
  if (!canvas) return;
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#09111f';
  ctx.fillRect(0, 0, w, h);

  // Title
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, w / 2, 20);

  if (!hasFixed && !hasComfort) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText('Run a test session to populate', w / 2, h / 2 + 6);
    return;
  }

  const maxVal = Math.max(1, hasFixed ? fixedVal : 0, hasComfort ? comfortVal : 0);
  const topY = 44;
  const baseY = h - 32;
  const usableH = baseY - topY;
  const barW = 54;

  // Baseline axis
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(20, baseY);
  ctx.lineTo(w - 20, baseY);
  ctx.stroke();

  const drawBar = (xCenter, value, hasData, color, label) => {
    const x = xCenter - barW / 2;
    if (hasData) {
      const barH = Math.max(4, (value / maxVal) * usableH);
      const y = baseY - barH;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, barW, barH);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 12px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${value}${unit}`, xCenter, y - 6);
    } else {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('n/a', xCenter, baseY - 12);
    }

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, xCenter, baseY + 18);
  };

  drawBar(w * 0.31, fixedVal, hasFixed, '#f59e0b', 'Fixed');
  drawBar(w * 0.69, comfortVal, hasComfort, '#22c55e', 'Comfort');
}

export function renderComparisonCharts({ errorCanvas, timeCanvas, undoCanvas }, comparison) {
  const hasFixed = comparison.sessionCounts.fixed > 0;
  const hasComfort = comparison.sessionCounts.comfort > 0;

  drawSingleMetricChart(errorCanvas, {
    title: 'Error Rate (Lower is Better)',
    unit: '%',
    fixedVal: comparison.fixed.errorRatePct,
    comfortVal: comparison.comfort.errorRatePct,
    hasFixed,
    hasComfort,
  });

  drawSingleMetricChart(timeCanvas, {
    title: 'Avg Selection Time',
    unit: 'ms',
    fixedVal: comparison.fixed.avgSelectionTimeMs,
    comfortVal: comparison.comfort.avgSelectionTimeMs,
    hasFixed,
    hasComfort,
  });

  drawSingleMetricChart(undoCanvas, {
    title: 'Total Undos (Lower is Better)',
    unit: '',
    fixedVal: comparison.fixed.totalUndos,
    comfortVal: comparison.comfort.totalUndos,
    hasFixed,
    hasComfort,
  });
}
