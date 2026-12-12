/**
 * Breathing Wave Irregularity Detector (driven by breathing.upperTrace).
 *
 * Only emits a valid irregularity score when Full Vitals Mode is active AND
 * the SDK marks breathing as stable (ready). Otherwise returns ready: false
 * so Comfort Pace strictly excludes it.
 */

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

export class BreathingIrregularityDetector {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 20_000;
    this.minSamples = options.minSamples || 90; // ~3 seconds at 30 Hz
    this.baselineAmplitude = options.baselineAmplitude || null;
    this.reset();
  }

  setBaselineAmplitude(amplitude) {
    if (typeof amplitude === 'number' && Number.isFinite(amplitude) && amplitude > 0.05) {
      this.baselineAmplitude = amplitude;
    } else {
      this.baselineAmplitude = null;
    }
  }

  reset() {
    this._samples = [];
  }

  /**
   * Push one breathing.upperTrace sample. Unstable samples are ignored.
   */
  update(traceSample, timestampMs) {
    if (
      !traceSample ||
      !traceSample.stable ||
      typeof traceSample.value !== 'number' ||
      !Number.isFinite(traceSample.value)
    ) {
      return this.getMetrics(timestampMs);
    }

    this._samples.push({ timestampMs, value: traceSample.value });
    const cutoff = timestampMs - this.windowMs;
    while (this._samples.length > 0 && this._samples[0].timestampMs < cutoff) {
      this._samples.shift();
    }
    return this.getMetrics(timestampMs);
  }

  getMetrics(nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    while (this._samples.length > 0 && this._samples[0].timestampMs < cutoff) {
      this._samples.shift();
    }

    if (this._samples.length < this.minSamples) {
      return {
        ready: false,
        amplitude: null,
        cycleCv: null,
        irregularityScore: null,
        sampleCount: this._samples.length,
      };
    }

    const values = this._samples.map((s) => s.value);
    const sorted = [...values].sort((a, b) => a - b);
    const amplitude = Math.max(0, percentile(sorted, 95) - percentile(sorted, 5));

    // Estimate upward zero-crossing intervals around rolling median for rhythm variability.
    const med = percentile(sorted, 50);
    const crossings = [];
    for (let i = 1; i < this._samples.length; i += 1) {
      const prev = this._samples[i - 1].value - med;
      const curr = this._samples[i].value - med;
      if (prev <= 0 && curr > 0) {
        const ts = this._samples[i].timestampMs;
        if (crossings.length === 0 || ts - crossings[crossings.length - 1] >= 1200) {
          crossings.push(ts);
        }
      }
    }

    let cycleCv = 0;
    if (crossings.length >= 3) {
      const intervals = [];
      for (let i = 1; i < crossings.length; i += 1) {
        intervals.push(crossings[i] - crossings[i - 1]);
      }
      const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const variance = intervals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / intervals.length;
      cycleCv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    }

    // Combine rhythm variability (cycleCv) and amplitude deviation vs F2 baseline into 0..1 score.
    let ampDeviation = 0;
    if (this.baselineAmplitude && this.baselineAmplitude > 0.05) {
      ampDeviation = Math.abs(amplitude - this.baselineAmplitude) / this.baselineAmplitude;
    }

    const rhythmPart = Math.min(1, Math.max(0, (cycleCv - 0.12) / 0.45));
    const ampPart = Math.min(1, Math.max(0, (ampDeviation - 0.25) / 0.75));
    const irregularityScore = this.baselineAmplitude
      ? Math.min(1, rhythmPart * 0.65 + ampPart * 0.35)
      : rhythmPart;

    return {
      ready: true,
      amplitude,
      cycleCv,
      irregularityScore,
      sampleCount: this._samples.length,
    };
  }
}
