/**
 * Real-time Canvas Waveform Renderer for Explainable Live Bio-HUD.
 *
 * Performance architecture:
 *   - Uses ResizeObserver to cache logical canvas dimensions (ZERO getBoundingClientRect()
 *     forced reflows during live 20-30 Hz telemetry updates).
 *   - Coalesces redraws inside requestAnimationFrame throttled to ~18 fps (55ms)
 *     so IPC callbacks never block frame paint or cause UI stutter.
 *
 * Renders:
 *   1. Eye Openness (EAR) waveform with closeThreshold & openThreshold guide lines.
 *   2. Breathing upperTrace waveform (only when READY; displays honest waiting/face-only note otherwise).
 */

function getHudPalette() {
  const hc = typeof document !== 'undefined' && document.body?.classList.contains('theme-high-contrast');
  if (hc) {
    return {
      bg: '#000000',
      grid: 'rgba(255, 255, 255, 0.22)',
      closeLine: '#ff4d4f',
      openLine: '#ffbe0b',
      label: '#ffffff',
      muted: '#e5e5e5',
      earTrace: '#ffff00',
      earClosed: '#00ff7f',
      earFill: 'rgba(255, 255, 0, 0.08)',
      breathTrace: '#00ff7f',
      breathRate: '#00ff7f',
      pillBg: '#000000',
      pillBorder: '#ffffff',
    };
  }
  return {
    bg: '#0c0c0b',
    grid: 'rgba(240, 236, 228, 0.06)',
    closeLine: 'rgba(229, 72, 77, 0.78)',
    openLine: 'rgba(224, 162, 59, 0.68)',
    label: 'rgba(240, 236, 228, 0.68)',
    muted: '#9c968c',
    earTrace: '#34c6b8',
    earClosed: '#4cc38a',
    earFill: 'rgba(52, 198, 184, 0.08)',
    breathTrace: '#4cc38a',
    breathRate: '#beb8ae',
    pillBg: 'rgba(18, 18, 17, 0.88)',
    pillBorder: 'rgba(240, 236, 228, 0.16)',
  };
}

export class BioHudRenderer {
  constructor(earCanvas, breathingCanvas) {
    this.earCanvas = earCanvas;
    this.breathingCanvas = breathingCanvas;
    this.earBuffer = [];
    this.breathBuffer = [];
    this.maxEarPoints = 150;
    this.maxBreathPoints = 200;
    this.lastEarOpts = { closeThreshold: 0.110, openThreshold: 0.140, closed: false };
    this.lastBreathOpts = { status: 'FACE_ONLY_MODE', rate: null };

    this._visible = false;
    this._dirty = false;
    this._rafId = null;
    this._lastPaintMs = 0;
    this._minFrameIntervalMs = 55; // ~18 fps smooth waveform without saturating main thread
    this._lastAriaEar = '';
    this._lastAriaBreath = '';

    this._sizes = new WeakMap();
    this._initSizeTracking();
  }

  _initSizeTracking() {
    const seed = (canvas, fallbackW, fallbackH) => {
      if (!canvas) return;
      this._sizes.set(canvas, {
        w: Math.max(160, Number(canvas.getAttribute('width')) || fallbackW),
        h: Math.max(54, Number(canvas.getAttribute('height')) || fallbackH),
      });
    };
    seed(this.earCanvas, 286, 72);
    seed(this.breathingCanvas, 286, 68);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver((entries) => {
        let changed = false;
        for (const entry of entries) {
          const cv = entry.target;
          const w = Math.round(entry.contentRect.width);
          const h = Math.round(entry.contentRect.height);
          if (w >= 120 && h >= 44) {
            const prev = this._sizes.get(cv);
            if (!prev || prev.w !== w || prev.h !== h) {
              this._sizes.set(cv, { w, h });
              changed = true;
            }
          }
        }
        if (changed && this._visible) {
          this.scheduleRender(true);
        }
      });
      if (this.earCanvas) this._resizeObserver.observe(this.earCanvas);
      if (this.breathingCanvas) this._resizeObserver.observe(this.breathingCanvas);
    }
  }

  setVisible(visible) {
    this._visible = Boolean(visible);
    if (!this._visible && this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    } else if (this._visible) {
      this.refreshCachedSizes();
      this.scheduleRender(true);
    }
  }

  refreshCachedSizes() {
    for (const cv of [this.earCanvas, this.breathingCanvas]) {
      if (!cv) continue;
      const w = Math.round(cv.clientWidth);
      const h = Math.round(cv.clientHeight);
      if (w >= 120 && h >= 44) {
        this._sizes.set(cv, { w, h });
      }
    }
  }

  reset() {
    this.earBuffer = [];
    this.breathBuffer = [];
    this.lastEarOpts = { closeThreshold: 0.110, openThreshold: 0.140, closed: false };
    this.lastBreathOpts = { status: 'FACE_ONLY_MODE', rate: null };
    this.scheduleRender(true);
  }

  redraw() {
    this.scheduleRender(true);
  }

  scheduleRender(immediate = false) {
    this._dirty = true;
    if (!this._visible) return;
    if (immediate) this._lastPaintMs = 0;
    if (this._rafId !== null) return;

    if (typeof requestAnimationFrame !== 'function') {
      this._dirty = false;
      this.drawEar(this.lastEarOpts);
      this.drawBreathing(this.lastBreathOpts);
      return;
    }

    const tick = (now) => {
      this._rafId = null;
      if (!this._visible || !this._dirty) return;
      if (now - this._lastPaintMs < this._minFrameIntervalMs) {
        this._rafId = requestAnimationFrame(tick);
        return;
      }
      this._lastPaintMs = now;
      this._dirty = false;
      this.drawEar(this.lastEarOpts);
      this.drawBreathing(this.lastBreathOpts);
    };
    this._rafId = requestAnimationFrame(tick);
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

    this.lastEarOpts = {
      closeThreshold: sig.closeThreshold ?? 0.110,
      openThreshold: sig.openThreshold ?? 0.140,
      closed: Boolean(sig.closed),
    };
    this.lastBreathOpts = {
      status: brStatus,
      rate: sig.readiness?.breathing?.rate ?? null,
    };

    this.scheduleRender(false);
  }

  _prepCanvas(canvas, palette) {
    if (!canvas || !this._visible) return null;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cached = this._sizes.get(canvas) || { w: 286, h: 68 };
    const w = Math.max(160, cached.w);
    const h = Math.max(54, cached.h);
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

    // Subtle horizontal instrument hairlines
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(h * 0.25) + 0.5);
    ctx.lineTo(w, Math.round(h * 0.25) + 0.5);
    ctx.moveTo(0, Math.round(h * 0.5) + 0.5);
    ctx.lineTo(w, Math.round(h * 0.5) + 0.5);
    ctx.moveTo(0, Math.round(h * 0.75) + 0.5);
    ctx.lineTo(w, Math.round(h * 0.75) + 0.5);
    ctx.stroke();

    return { ctx, w, h };
  }

  drawEar({ closeThreshold = 0.110, openThreshold = 0.140, closed = false } = {}) {
    const palette = getHudPalette();
    const prep = this._prepCanvas(this.earCanvas, palette);
    if (!prep) return;
    const { ctx, w, h } = prep;

    const minY = 0.0;
    const maxY = 0.34;
    const toY = (val) => h - ((Math.max(minY, Math.min(maxY, val)) - minY) / (maxY - minY)) * (h - 10) - 5;

    // Close threshold guide line: short tight dash
    const yClose = Math.round(toY(closeThreshold)) + 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = palette.closeLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yClose);
    ctx.lineTo(w, yClose);
    ctx.stroke();

    // Open threshold guide line: longer dash pattern
    const yOpen = Math.round(toY(openThreshold)) + 0.5;
    ctx.setLineDash([8, 4]);
    ctx.strokeStyle = palette.openLine;
    ctx.beginPath();
    ctx.moveTo(0, yOpen);
    ctx.lineTo(w, yOpen);
    ctx.stroke();
    ctx.restore();

    // Threshold mono labels
    ctx.fillStyle = palette.label;
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`open ${openThreshold.toFixed(2)}`, 5, Math.max(11, yOpen - 3));
    ctx.fillText(`close ${closeThreshold.toFixed(2)}`, 5, Math.min(h - 3, yClose + 10));

    if (this.earBuffer.length < 2) {
      ctx.fillStyle = palette.muted;
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Waiting for live EAR signal...', w / 2, h / 2 + 4);
      ctx.textAlign = 'left';
      const aria = 'Live Eye Aspect Ratio waveform waiting for signal';
      if (this._lastAriaEar !== aria) {
        this._lastAriaEar = aria;
        this.earCanvas?.setAttribute('aria-label', aria);
      }
      return;
    }

    const dx = w / (this.maxEarPoints - 1);
    const startX = w - (this.earBuffer.length - 1) * dx;

    // Subtle trace area fill
    ctx.beginPath();
    this.earBuffer.forEach((v, idx) => {
      const x = startX + idx * dx;
      const y = toY(v);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(w, h);
    ctx.lineTo(startX, h);
    ctx.closePath();
    ctx.fillStyle = palette.earFill;
    ctx.fill();

    // Crisp EAR waveform stroke
    const activeColor = closed ? palette.earClosed : palette.earTrace;
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    this.earBuffer.forEach((v, idx) => {
      const x = startX + idx * dx;
      const y = toY(v);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Live endpoint marker + explicit state/value pill
    const latestEar = this.earBuffer[this.earBuffer.length - 1];
    const lastY = toY(latestEar);
    ctx.fillStyle = activeColor;
    ctx.beginPath();
    ctx.arc(w - 3, lastY, 3, 0, Math.PI * 2);
    ctx.fill();

    const stateTag = closed ? 'Closed' : 'Open';
    const readout = `${latestEar.toFixed(3)} · ${stateTag}`;
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    const pillW = Math.ceil(ctx.measureText(readout).width) + 10;
    const pillX = Math.max(4, w - pillW - 4);
    ctx.fillStyle = palette.pillBg;
    ctx.fillRect(pillX, 3, pillW, 15);
    ctx.strokeStyle = palette.pillBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(pillX + 0.5, 3.5, pillW - 1, 14);
    ctx.fillStyle = activeColor;
    ctx.textAlign = 'right';
    ctx.fillText(readout, w - 9, 13);
    ctx.textAlign = 'left';

    const aria = `Live Eye Aspect Ratio ${latestEar.toFixed(2)}, eyes ${stateTag.toLowerCase()}, close threshold ${closeThreshold.toFixed(2)}`;
    if (this._lastAriaEar !== aria) {
      this._lastAriaEar = aria;
      this.earCanvas?.setAttribute('aria-label', aria);
    }
  }

  drawBreathing({ status = 'FACE_ONLY_MODE', rate = null } = {}) {
    const palette = getHudPalette();
    const prep = this._prepCanvas(this.breathingCanvas, palette);
    if (!prep) return;
    const { ctx, w, h } = prep;

    if (status !== 'READY' || this.breathBuffer.length < 2) {
      ctx.fillStyle = palette.muted;
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      const msg =
        status === 'FACE_ONLY_MODE'
          ? 'Face-only mode — excluded from Comfort Pace'
          : status === 'NO_FACE'
            ? 'No face or chest signal detected'
            : status === 'STALE'
              ? 'Breathing signal stale — waiting for fresh sample...'
              : 'Warming up breathing wave (~60s)...';
      ctx.fillText(msg, w / 2, h / 2 + 4);
      ctx.textAlign = 'left';
      const aria = `Breathing waveform: ${msg}`;
      if (this._lastAriaBreath !== aria) {
        this._lastAriaBreath = aria;
        this.breathingCanvas?.setAttribute('aria-label', aria);
      }
      return;
    }

    let lo = Infinity;
    let hi = -Infinity;
    for (const v of this.breathBuffer) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = Math.max(0.4, hi - lo);
    const pad = span * 0.15;
    const toY = (v) => h - ((v - (lo - pad)) / (span + pad * 2)) * (h - 10) - 5;

    ctx.strokeStyle = palette.breathTrace;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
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

    const latestBreath = this.breathBuffer[this.breathBuffer.length - 1];
    ctx.fillStyle = palette.breathTrace;
    ctx.beginPath();
    ctx.arc(w - 3, toY(latestBreath), 2.5, 0, Math.PI * 2);
    ctx.fill();

    if (typeof rate === 'number') {
      ctx.fillStyle = palette.breathRate;
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${rate.toFixed(1)} br/min`, 6, 13);
      const aria = `Breathing waveform ready at ${rate.toFixed(1)} breaths per minute`;
      if (this._lastAriaBreath !== aria) {
        this._lastAriaBreath = aria;
        this.breathingCanvas?.setAttribute('aria-label', aria);
      }
    } else {
      const aria = 'Breathing waveform active';
      if (this._lastAriaBreath !== aria) {
        this._lastAriaBreath = aria;
        this.breathingCanvas?.setAttribute('aria-label', aria);
      }
    }
  }
}
