# AuraVoice — Signal-to-Parameter Mapping

All optical and physiological signals in AuraVoice originate from a **single local `@smartspectra/node-sdk` callback** (`metrics` decoded via `@smartspectra/node-sdk/messages` with `enableTelemetry: false`). AuraVoice uses **zero secondary computer-vision libraries** (no MediaPipe JS/Python, no OpenCV face mesh) and **zero cloud AI APIs**.

## End-to-End Signal Mapping Table

| SmartSpectra SDK Signal | Cadence / Warmup | `READY` Gate | AuraVoice Parameter Controlled | Fallback When Not `READY` |
| :--- | :--- | :--- | :--- | :--- |
| `face.landmarks` (478 points → 6-pt EAR per eye) | ~30 Hz · Immediate (~1–2 s) | `landmarks.stable === true` & `validationStatus === kOk` | **Input channel:** deliberate long-blink selection (default `0.70 s → 0.85 s`, configurable `0.40 s – 1.20 s`), `3.0 s` pause hold, and rolling natural blink-timing/rate proxies (`BlinkStatsTracker`) | Input paused safely (`NO_FACE` badge); no false triggers |
| `face.expression` (`HAPPY`, `SURPRISE`, `NEUTRAL`) | ~30 Hz · Immediate (~1–2 s) | `expression.stable === true` | **Optional tone cue (F4):** aggregates the 1 s window *before* eye closure (`Warm / Curious / Calm` local TTS prosody) | Falls back cleanly to `Calm`; 1-click **Tone cue** override locks `Calm / Warm / Curious` anytime |
| `breathing.upperTrace` | ~20–30 Hz · ~60–75 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `upperTrace.stable === true` | **Fast pacing proxy (F5):** `breathing steadiness` contributes up to 20% weight to easing `scanIntervalMs` (`1.2 s → 3.0 s`) | Strictly excluded (`FACE_ONLY_MODE` or `WARMING_UP`); never fabricated |
| `breathing.rate` | ~0.2–1 Hz · ~60–75 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `rate.stable === true` | **Slow pacing proxy (F5):** `breathing session drift` vs user's own session start (part of bounded 22% Session Drift term on `scanIntervalMs`) | Strictly excluded until `READY` |
| `cardio.pulseRate` | ~0.2–1 Hz · ~60–75 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `pulseRate.stable === true` | **Slow pacing proxy (F5):** `pulse session drift` vs user's own session start (bounded Session Drift term on `scanIntervalMs`) | Strictly excluded until `READY` |
| `cardio.hrv` (`rmssd`) | ~0.2–1 Hz · ~60–75 s warmup (Full Vitals Mode) | `metricsMode === 'all'` & `hrv.stable === true` | **Slow pacing proxy (F5):** `HRV session drift` vs user's own session start (bounded Session Drift term on `scanIntervalMs`) | Strictly excluded until `READY` |
| Interaction events (`Back / Undo`) | Event-driven (120 s window) | Always available locally | **Fast pacing proxy (F5):** `Undo cluster` slows `scanIntervalMs` and adds a bounded safety margin to `minSelectMs` (`<= 850 ms` for `700 ms` default; `<= 800 ms` for `<= 600 ms` base) | Zero contribution when no recent undos |

## All-Lighting Resilience (3-Tier Fallback Architecture)

Real-world AAC users are not always in evenly lit offices. AuraVoice degrades gracefully across three lighting tiers without ever fabricating sensor values:

| Tier | Room Lighting | Active Mechanisms | Input Trigger Logged |
| :--- | :--- | :--- | :--- |
| **Tier 1 — Normal Light** | Well-lit indoor room (`kOk`) | Standard or F2-calibrated EAR (`0.110 / 0.140`) + `Auto-Adaptive` tracking; full Comfort Pace | `trigger: 'long_blink'` |
| **Tier 2 — Dim Room / Dusk** | Low ambient light (`kTooDark` or compressed open EAR `< 0.200`) | 1-click **Screen Fill Light** (warm-white `#f4efe6` ambient rim illuminates face without glare) + **Auto-Adaptive** / **Low-Light (`0.125 / 0.150`)** EAR sensitivity + smart suggestion after `> 3s` continuous `kTooDark` | `trigger: 'long_blink'` |
| **Tier 3 — Zero Light (0 lux)** | Pitch dark or camera unavailable (`kTooDark` / `kNoFaceFound`) | **Single-Switch Fallback (`Enter`)** — works with keyboard or USB 1-button AAC switches on both 3×3 Grid and F8 Spelling Board while preserving scan pace | `trigger: 'single_switch'` (strictly isolated from `long_blink` logs) |

## Ergonomic Bounds & Non-Medical Scope

- **`scanIntervalMs` (`1200 ms → 3000 ms`):** Primary Comfort Pace lever, smoothed via EMA (`alpha = 0.25`) with an `80 ms` hysteresis deadband so scan speed eases calmly without jitter.
- **`minSelectMs` (default `700 ms → 850 ms`; `600 ms → 800 ms` when base `<= 600 ms`):** Raised post-benchmark from `600 ms` to `700 ms` with a tight ergonomic ceiling (`850 ms`, `25 ms` hysteresis) to eliminate accidental short-blink triggers while preserving a `>= 2150 ms` safety margin below the `3000 ms` pause-hold gesture.
- **Manual Override:** Users or caregivers can lock **Fixed Pace** at any moment from the top bar or Settings.
- **Non-Medical Disclaimer:** AuraVoice uses these signals strictly as **selection-difficulty pacing proxies** for hands-free communication comfort. It does not infer health status, stress, or clinical conditions, and is not a medical, diagnostic, or emergency device.
