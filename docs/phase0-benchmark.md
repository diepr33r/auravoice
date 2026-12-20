# Phase 0 Benchmark & SDK Verification Report

Date: 2026-12-12  
Platform: Windows 11 (x64), Integrated Camera (`1280x720 @ 30fps`)  
SDK: `@smartspectra/node-sdk` v3.5.0 · Electron v45.7.0

## 1. Verified SDK Runtime Behavior
- **Telemetry opt-out:** `enableTelemetry: false` explicitly set on every `SmartSpectraSDK` instance.
- **Camera discovery (Windows):** `SmartSpectraSDK.availableCameras()` reliably discovers `Integrated Camera`; capture uses `CameraSelection.default` or `CameraSelection.byId(id)` (never `.front` / `.back`).
- **Decoded metrics (`@smartspectra/node-sdk/messages`):**
  - `face.landmarks`: **478 points** (MediaPipe Face Mesh with iris) at **~30 Hz**, 100% `stable=true`, pixel coordinates (`1280x720`).
  - `face.blinking` & `face.talking`: ~30 Hz (`detected`, `stable`).
  - `face.expression`: ~30 Hz (`scores` 0–100%, `stable`).
  - `breathing.upperTrace` (~30 Hz) & `breathing.rate` (`stable=true` once `confidence >= 45`, first stable lock at **`~39–44s`** — `44.4s` in `baseline`, `38.7s` in `long-blink-20`; may temporarily return to `stable=false` during strong facial motion).
  - `cardio.pulseRate` (`stable=true` at **`~19.7s`**, reaching `conf=100` at **`~21.8s`**) & `cardio.hrv` (`rmssd`, `sdnn`, `conf=100, stable=true` after **`~74s`** — `74.2s` in `long-blink-20`).
- **Relaxed Posture discovery (Accessibility insight):**
  - Requesting `breathingMetrics` or `cardioMetrics` requires upper-chest visibility (`kChestNotVisible`) for reliable respiration/cardio sensing (verified across both `all` and `face-cardio` presets).
  - Selecting the SDK's `faceMetrics` (`[11, 12, 13, 14]`) preset enables a dedicated **Relaxed Posture (Face-Only)** mode that streams 478 landmarks + expressions at ~30 Hz even when the face sits low in the frame (`y` up to `709/720 px`), alongside **Full Vitals Mode**, so seated or reclining users never lose hands-free communication.

## 2. Phase 0 Gate Results (4/4 Passed)

| Test | Measured Result | Gate Criterion | Status |
| :--- | :--- | :--- | :--- |
| **Test A1 — Deliberate Long Blinks (20x)** | **18 / 20** detected (`close <= 0.110`, `open >= 0.140`, `minMs = 600ms`); computing 6-point EAR directly from `@smartspectra/node-sdk`'s 478-point `face.landmarks` (~30 Hz, 100% stable) extends blink detection to deliberate `0.6–3.0s` AAC holds, capturing **5 / 18 (27.8%)** extended closures beyond `blinking.detected` (which is tuned for brief natural blinks). | >= 18 / 20 | **PASS** |
| **Test A2 — 5-Minute Natural Use (300s session / 288.5s active stream)** | **0 false positives** across 8,212 frames (288.5s @ 28.5 Hz); 23 / 23 natural blinks filtered out as short blinks. | <= 1 / 5 min | **PASS** |
| **Test B — Windows TTS (`speechSynthesis`)** | 3 English voices (`Microsoft David`, `Microsoft Mark`, `Microsoft Zira`), 0 Vietnamese voices. Rate & pitch changes verified; default Zira chosen with wider pitch/rate separation planned for expressive tones. | Pitch or rate adjustable | **PASS** |
| **Test C — Facial Expressions (45s session / 37.9s active stream)** | 1,151 samples @ 30.4 Hz (100% `stable`): `HAPPY` peak **100.0%** (Warm), `SURPRISE` peak **98.2%** (Curious), resting/neutral states cleanly mapped to **Calm**. | Distinguishes 3 tones | **PASS** |

- **Test A2 reproduction note:** Re-run with the A1-calibrated thresholds explicitly (`node spike/analyze-ear.mjs <natural-5m.jsonl> --close-threshold 0.110 --open-threshold 0.140 --min-ms 600`). Because natural-use recordings contain no deliberate long blinks, auto-thresholding on Test A2 alone is invalid and would over-lift the closed-eye threshold.
- **Test C expression mapping note:** On resting faces, the SDK can score `SAD` as the highest raw label (`Top-1: 40.0%`, `NEUTRAL Top-1: 5.4%`). Because AuraVoice's 3-tone mapper only triggers `Warm` (`HAPPY >= 35`) and `Curious` (`SURPRISE >= 35`), all resting/neutral states fall cleanly into `Calm`.

## 3. Calibrated Default Detector Thresholds
- Open-eye median EAR: `0.200 – 0.237` (`0.200` in `natural-5m`, `0.236` in `long-blink-20`, `0.237` in `baseline`; varies mildly with downward gaze)
- Deliberate long-blink min EAR: `0.035 – 0.052`
- Default thresholds for Phase 1:
  - `closeThreshold = 0.110`
  - `openThreshold = 0.140` (`+0.030` hysteresis)
  - `minSelectMs = 600` (configurable `400 – 1200ms`)
  - `pauseHoldMs = 3000` (note: `spike/analyze-ear.mjs` defaults to `--pause-ms 2500` for spike inspection)
  - `cooldownMs = 500`

### Post-Phase 4 Default Evolution
`minSelectMs = 600` was the Phase 1 baseline used across Phase 0 and the 200-trial Phase 4 benchmark (`docs/experiment-results.md`). Following evening low-light findings in Phase 4, the application's runtime defaults were upgraded to:
- `minSelectMs = 700` (Comfort Pace `700 ms → 850 ms`)
- `minCloseConfirmFrames = 2`
- `minFirmClosedRatio = 0.70`
- `maxHysteresisHoverMs = 220 ms`

These guards prevent accidental selections from brief blinks or downward glances while preserving a comfortable margin below `pauseHoldMs = 3000`.

## 4. Scope, Privacy & Limitations (N = 1)
- **Single-subject, single-environment benchmark:** All Phase 0 measurements were collected on **N = 1** (solo author), one integrated webcam (`1280x720 @ 30fps`), and one indoor lighting condition.
- **Not an absolute accuracy guarantee:** `0 FP / 5 min` is an initial feasibility benchmark under nominal indoor lighting — not a guarantee across all users, eyewear, postures, or low-light rooms.
- **Privacy by design:** `enableTelemetry: false` is enforced on every `SmartSpectraSDK` instance. Recordings store numeric landmark coordinates and decoded metric values only — zero video frames or photos are written to disk (`spike/recordings/` is excluded via `.gitignore`).
- **Non-medical scope:** AuraVoice is an **everyday communication aid — not a medical or diagnostic device**.
