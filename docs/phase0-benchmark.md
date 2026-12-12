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
  - `breathing.upperTrace` (~30 Hz) & `breathing.rate` (`stable=true` once confidence >= 45, ~60–75s warmup).
  - `cardio.pulseRate` (`conf=100, stable=true`) & `cardio.hrv` (`rmssd`, `sdnn`, `conf=100, stable=true` after ~74s).
- **Relaxed Posture discovery (Accessibility insight):**
  - Requesting `breathingMetrics` or `cardioMetrics` enforces chest framing (`kChestNotVisible`), blocking landmark emission when a user sits casually or has a blanket/tray over their chest.
  - Requesting `faceMetrics` (`[11, 12, 13, 14]`) bypasses the chest check and streams 478 landmarks + expressions at 30 Hz even when the face sits low in the frame.
  - AuraVoice therefore supports **Relaxed Posture / Face-Only Mode** alongside **Full Vitals Mode** so users never lose hands-free communication.

## 2. Phase 0 Gate Results (4/4 Passed)

| Test | Measured Result | Gate Criterion | Status |
| :--- | :--- | :--- | :--- |
| **Test A1 — Deliberate Long Blinks (20x)** | **18 / 20** detected (`close <= 0.110`, `open >= 0.140`, `minMs = 600ms`); EAR rescued **5 / 18 (27.8%)** long blinks where SDK `blinking.detected` never fired. | >= 18 / 20 | **PASS** |
| **Test A2 — 5-Minute Natural Use** | **0 false positives** across 8,212 frames (288.5s @ 28.5 Hz); 23 / 23 natural blinks filtered out as short blinks. | <= 1 / 5 min | **PASS** |
| **Test B — Windows TTS (`speechSynthesis`)** | 3 English voices (`Microsoft David`, `Microsoft Mark`, `Microsoft Zira`), 0 Vietnamese voices. Rate & pitch changes verified; default Zira chosen with wider pitch/rate separation planned for expressive tones. | Pitch or rate adjustable | **PASS** |
| **Test C — Facial Expressions (45s)** | 1,151 samples @ 30.4 Hz (100% `stable`): `HAPPY` peak **100.0%** (Warm), `SURPRISE` peak **98.2%** (Curious), resting/neutral cleanly mapped to **Calm**. | Distinguishes 3 tones | **PASS** |

## 3. Calibrated Default Detector Thresholds
- Open-eye median EAR: `0.200 – 0.237` (varies mildly with downward gaze)
- Deliberate long-blink min EAR: `0.035 – 0.052`
- Default thresholds for Phase 1:
  - `closeThreshold = 0.110`
  - `openThreshold = 0.140` (`+0.030` hysteresis)
  - `minSelectMs = 600` (configurable `400 – 1200ms`)
  - `pauseHoldMs = 3000`
  - `cooldownMs = 500`
