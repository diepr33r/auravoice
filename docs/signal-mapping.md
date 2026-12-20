# AuraVoice — Signal-to-Parameter Mapping

All optical and physiological signals in AuraVoice originate from a **single local `@smartspectra/node-sdk` callback** (`metrics` decoded via `@smartspectra/node-sdk/messages` with `enableTelemetry: false`). AuraVoice uses **zero secondary computer-vision libraries** (no MediaPipe JS/Python, no OpenCV face mesh) and **zero cloud AI APIs**.

## End-to-End Signal Mapping Table

`ReadinessTracker` enforces **5 explicit per-signal states** (`READY`, `WARMING_UP`, `STALE`, `FACE_ONLY_MODE`, `NO_FACE`) with staleness windows of `fastStaleMs = 4000 ms` (landmarks, expressions) and `slowStaleMs = 18000 ms` (breathing, pulse, HRV). Breathing tracks `breathing.rateReady` and `breathing.traceReady` **independently** so a stale breathing rate never masks a live breathing trace (and vice versa). Any signal not currently `READY` is strictly excluded from Comfort Pace.

| SmartSpectra SDK Signal | Cadence / Warmup | `READY` Gate | AuraVoice Parameter Controlled | Fallback When Not `READY` |
| :--- | :--- | :--- | :--- | :--- |
| `face.landmarks` (478 points → 6-pt EAR per eye) | ~30 Hz · Immediate (~1–2 s) | `landmarks.stable === true`, `validationStatus === kOk`, fresh within `fastStaleMs = 4000 ms` | **Input channel (`LongBlinkDetector`):** deliberate long-blink selection (default `0.70 s → 0.85 s`, configurable `0.40 s – 1.20 s`), `3.0 s` pause hold, guarded by `minCloseConfirmFrames = 2` entry debounce, `minFirmClosedRatio = 0.70`, `maxHysteresisHoverMs = 220 ms` hover cancel, and `visualDelayMs = 160 ms` ring delay. **Fast proxies (`BlinkStatsTracker`):** rolling 60 s natural blink filter `40–450 ms` (excludes aborted holds `> 450 ms`), requiring `>= 3` blinks for `durationReady` and `>= 10 s` for `rateReady` | Input paused safely (`STALE` > 4 s → `NO_FACE` badge); no false triggers |
| `face.expression` (`HAPPY`, `SURPRISE`, `NEUTRAL`) | ~30 Hz · Immediate (~1–2 s) | `expression.stable === true`, fresh within `fastStaleMs = 4000 ms` | **Optional tone cue (F4):** aggregates the 1 s window *before* eye closure (`HAPPY`/`SURPRISE` `>= 35%` threshold → `Warm / Curious`, otherwise `Calm` local TTS prosody) | Falls back cleanly to `Calm` when `WARMING_UP`, `STALE` (> 4 s), or `NO_FACE`; 1-click **Tone cue** override locks `Calm / Warm / Curious` anytime |
| `breathing.upperTrace` | ~20–30 Hz · ~39–44 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `breathing.traceReady === true` (independent of `breathing.rateReady`, `upperTrace.stable === true`, fresh within `slowStaleMs = 18000 ms`) | **Fast pacing proxy (F5):** `breathing steadiness` contributes `weight 0.20` in fast pacing proxies (normalized across `READY` fast proxies) to ease `scanIntervalMs` (`1.2 s → 3.0 s`) | Strictly excluded (`FACE_ONLY_MODE`, `WARMING_UP`, or `STALE`); never fabricated |
| `breathing.rate` | ~0.2–1 Hz · ~39–44 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `breathing.rateReady === true` (independent of `breathing.traceReady`, `rate.stable === true`, fresh within `slowStaleMs = 18000 ms`) | **Slow pacing proxy (F5):** `breathing session drift` vs user's own session start (part of bounded 22% Session Drift term on `scanIntervalMs`) | Strictly excluded (`FACE_ONLY_MODE`, `WARMING_UP`, or `STALE`) until `READY` |
| `cardio.pulseRate` | ~0.2–1 Hz · ~20 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `pulseRate.stable === true`, fresh within `slowStaleMs = 18000 ms` | **Slow pacing proxy (F5):** `pulse session drift` vs user's own session start (bounded Session Drift term on `scanIntervalMs`) | Strictly excluded (`FACE_ONLY_MODE`, `WARMING_UP`, or `STALE`) until `READY` |
| `cardio.hrv` (`rmssd`) | ~0.2–1 Hz · ~74 s warmup (recommend ~75 s for full vitals convergence) | `metricsMode === 'all'` & `hrv.stable === true`, fresh within `slowStaleMs = 18000 ms` | **Slow pacing proxy (F5):** `HRV session drift` vs user's own session start (bounded Session Drift term on `scanIntervalMs`) | Strictly excluded (`FACE_ONLY_MODE`, `WARMING_UP`, or `STALE`) until `READY` |
| Interaction events (`Back / Undo`) | Event-driven (120 s window) | Always available locally | **Fast pacing proxy (F5):** `Undo cluster` slows `scanIntervalMs` and adds a bounded safety margin to `minSelectMs` (`<= 850 ms` for `700 ms` default; `<= 800 ms` for `<= 600 ms` base) | Zero contribution when no recent undos |

## All-Lighting Resilience (3-Tier Fallback Architecture)

Real-world AAC users are not always in evenly lit offices. AuraVoice degrades gracefully across three lighting tiers without ever fabricating sensor values:

| Tier | Room Lighting | Active Mechanisms | Input Trigger Logged |
| :--- | :--- | :--- | :--- |
| **Tier 1 — Normal Light** | Well-lit indoor room (`kOk`) | Standard or F2-calibrated EAR (`0.110 / 0.140`) + `Auto-Adaptive` tracking; full Comfort Pace | `trigger: 'long_blink'` |
| **Tier 2 — Dim Room / Dusk** | Low ambient light (`kTooDark` or compressed open EAR `< 0.200`) | 2-level **Screen Fill Light** (`Soft` 32px `#f4efe6` rim / `Bright Ring` 52px `#ffffff` illumination, optional auto-boost after `2.5s` of `kTooDark`) + **Relative-EAR & Presage `sdk.face.blinking` fusion** (`auto_adaptive` rolling `p75` open-eye envelope breaks `< 0.165` EAR deadlock) + **Quick Tune (5s)** 2-closure lighting calibration | `trigger: 'long_blink'` |
| **Tier 3 — Zero Light (0 lux)** | Pitch dark or camera unavailable (`kTooDark` / `kNoFaceFound`) | **Single-Switch Fallback (`Enter`)** — honest 0-lux notice after `4.5s` even with Bright Ring active; works with keyboard or USB 1-button AAC switches on both 3×3 Grid and F8 Spelling Board while preserving scan pace | `trigger: 'single_switch'` (strictly isolated from `long_blink` logs) |

## Ergonomic Bounds & Non-Medical Scope

- **`scanIntervalMs` (`1200 ms → 3000 ms`):** Primary Comfort Pace lever, smoothed via EMA (`alpha = 0.25`) with an `80 ms` hysteresis deadband so scan speed eases calmly without jitter.
- **`minSelectMs` (default `700 ms → 850 ms`; `600 ms → 800 ms` when base `<= 600 ms`):** Raised post-benchmark from `600 ms` to `700 ms` with a tight ergonomic ceiling (`850 ms`, `25 ms` hysteresis) to eliminate accidental short-blink triggers while preserving a `>= 2150 ms` safety margin below the `3000 ms` pause-hold gesture.
- **Manual Override:** Users or caregivers can lock **Fixed Pace** at any moment from the top bar or Settings.
- **Non-Medical Disclaimer:** AuraVoice uses these signals strictly as **selection-difficulty pacing proxies** for hands-free communication comfort. It does not infer health status, stress, or clinical conditions, and is not a medical, diagnostic, or emergency device.
