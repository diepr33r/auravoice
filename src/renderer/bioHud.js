/**
 * Real-time Canvas Waveform Renderer for Explainable Live Bio-HUD.
 * Renders:
 *   1. Eye Openness (EAR) waveform with closeThreshold & openThreshold guide lines.
 *   2. Breathing upperTrace waveform (only when READY; displays honest waiting/face-only note otherwise).
 */

export class BioHudRenderer {
  constructor(earCanvas, breathingCanvas) {
    this.earCanvas = earCanvas;
    this.breathingCanvas = breathingCanvas;
    this.earBuffer = [];
    this.breathBuffer = [];
    this.maxEarPoints = 150;
    this.maxBreathPoints = 200;
  }

  reset() {
    this.earBuffer = [];
    this.breathBuffer = [];
    this.drawEar({ closeThreshold: 0.110, openThreshold: 0.140 });
    this.drawBreathing({ status: 'FACE_ONLY_MODE' });
  }

  pushSample(sig) {
    if (typeof sig.ear === 'number' && Number.isFinite(sig.ear)) {
      this.earBuffer.push(sig.ear);
      if (this.earBuffer.length > this.maxEarPoints) this.earBuffer.shift();
    }

    const brStatus = sig.readiness?.breathing?.status || 'FACE_ONLY_MODE';
    if (brStatus === 'READY' && typeof sig.breathingTraceValue === 'number') {
      this.breathBuffer.push(sig.breathingTraceValue);
      if (this.breathBuffer.length > this.maxBreathPoints) this.breathBuffer.shift();
    } else if (brStatus !== 'READY') {
      this.breathBuffer = [];
    }

    this.drawEar({
      closeThreshold: sig.closeThreshold ?? 0.110,
      openThreshold: sig.openThreshold ?? 0.140,
      closed: Boolean(sig.closed),
    });

    this.drawBreathing({
      status: brStatus,
      rate: sig.readiness?.breathing?.rate ?? null,
    });
  }

  _prepCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(160, Math.round(rect.width || canvas.width));
    const h = Math.max(54, Math.round(rect.height || canvas.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#09111f';
    ctx.fillRect(0, 0, w, h);
    return { ctx, w, h };
  }

  drawEar({ closeThreshold = 0.110, openThreshold = 0.140, closed = false } = {}) {
    const prep = this._prepCanvas(this.earCanvas);
    if (!prep) return;
    const { ctx, w, h } = prep;

    const minY = 0.0;
    const maxY = 0.34;
    const toY = (val) => h - ((Math.max(minY, Math.min(maxY, val)) - minY) / (maxY - minY)) * (h - 10) - 5;

    // Close threshold guide line (red dashed)
    const yClose = toY(closeThreshold);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, yClose);
    ctx.lineTo(w, yClose);
    ctx.stroke();

    // Open threshold guide line (amber dashed)
    const yOpen = toY(openThreshold);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.7)';
    ctx.beginPath();
    ctx.moveTo(0, yOpen);
    ctx.lineTo(w, yOpen);
    ctx.stroke();
    ctx.restore();

    // Labels for thresholds
    ctx.fillStyle = 'rgba(248, 250, 252, 0.65)';
    ctx.font = '10px Consolas, monospace';
    ctx.fillText(`open ${openThreshold.toFixed(2)}`, 4, Math.max(11, yOpen - 3));
    ctx.fillText(`close ${closeThreshold.toFixed(2)}`, 4, Math.min(h - 3, yClose + 11));

    if (this.earBuffer.length < 2) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText('Waiting for live EAR signal...', w / 2 - 70, h / 2 + 4);
      return;
    }

    // EAR trace
    ctx.strokeStyle = closed ? '#22c55e' : '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const dx = w / (this.maxEarPoints - 1);
    const startX = w - (this.earBuffer.length - 1) * dx;
    this.earBuffer.forEach((v, idx) => {
      const x = startX + idx * dx;
      const y = toY(v);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  drawBreathing({ status = 'FACE_ONLY_MODE', rate = null } = {}) {
    const prep = this._prepCanvas(this.breathingCanvas);
    if (!prep) return;
    const { ctx, w, h } = prep;

    if (status !== 'READY' || this.breathBuffer.length < 2) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
      ctx.font = '11px system-ui, sans-serif';
      const msg =
        status === 'FACE_ONLY_MODE'
          ? 'Face-Only Mode (Relaxed Posture — excluded from Comfort Pace)'
          : status === 'NO_FACE'
            ? 'No face / chest signal detected'
            : 'Warming up chest breathing wave (~60s)... excluded until READY';
      ctx.fillText(msg, 10, h / 2 + 4);
      return;
    }

    // Dynamic vertical scaling around buffer min/max
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of this.breathBuffer) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = Math.max(0.4, hi - lo);
    const pad = span * 0.15;
    const toY = (v) => h - ((v - (lo - pad)) / (span + pad * 2)) * (h - 10) - 5;

    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const dx = w / (this.maxBreathPoints - 1);
    const startX = w - (this.breathBuffer.length - 1) * dx;
    this.breathBuffer.forEach((v, idx) => {
      const x = startX + idx * dx;
      const y = toY(v);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (typeof rate === 'number') {
      ctx.fillStyle = '#a7f3d0';
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(`${rate.toFixed(1)} br/min`, 6, 13);
    }
  }
}
