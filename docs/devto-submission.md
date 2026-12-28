---
title: "AuraVoice: Hands-Free Communication with Closed-Loop Comfort Pace"
published: false
description: "A local-only desktop AAC aid powered by one Presage SmartSpectra SDK pipeline that adapts scanning pace in real time from blink timing, breathing steadiness, and vitals."
tags: devchallenge, presagechallenge, accessibility, electron
cover_image: https://raw.githubusercontent.com/<your-username>/auravoice/master/docs/cover-image.png
---

> **Everyday hands-free communication aid · Not a medical or diagnostic device · Not an emergency alarm.**

## What I Built

People living with severe motor impairments, vocal fatigue, or temporary speech loss often rely on Augmentative and Alternative Communication (AAC) scanning boards. Dedicated infrared eye-trackers cost hundreds to thousands of dollars, while standard webcam switch-scanning tools usually run on a **rigid fixed timer**: scan too fast and late or tired blinks trigger the wrong tile; scan too slow from the start and every sentence feels sluggish.

**AuraVoice** turns a standard laptop webcam into a local-only desktop communication board powered by **one `@smartspectra/node-sdk` (v3.5.0) pipeline** (`enableTelemetry: false`). Instead of treating physiological sensing as a passive BPM dashboard, AuraVoice closes the loop between live human signals and interface timing:

- **Closed-loop *Comfort Pace*:** Dynamically eases tile scan cadence (`1.2 s → 3.0 s`) and adds a bounded deliberate hold margin (`0.70 s → 0.85 s`) *before* selection mistakes cascade—driven by rolling blink-timing shifts, breathing-wave steadiness, session vitals drift relative to the user's own session start, and recent `Back / Undo` clusters. Users can lock **Fixed Pace** (`1.6 s / 0.70 s`) with one click at any time.
- **4 context-aware 3×3 phrase boards:** Hands-free switching across `1. Essentials`, `2. Social & Chat`, `3. Desk & Calls` (including *"I'm on vocal rest — please continue."*), and a caregiver-editable `4. Custom` board, plus a synthesized Web Audio room attention chime (`Call someone`, explicitly scoped to in-room attention rather than emergency dispatch).
- **1,733-word 100% offline Row-Column Spelling Board:** Two-step row-then-column scanning governed by the same *Comfort Pace* timing, with instant offline prefix autocomplete (`src/renderer/assets/common-words-1000.json`) and hands-free `Speak`, `Space`, `Delete`, `Clear`, and `Back to Board` controls.
- **100% Local OS Text-to-Speech with pre-blink tone cues:** Enforces `localService === true` OS voices (`Microsoft Zira`, `David`, `Mark` on Windows 11) so spoken phrases never leave the machine. An optional pre-blink facial expression snapshot (`1.0 s` *before* eye closure) shapes local TTS rate and pitch into `Calm`, `Warm`, or `Curious` prosody, with a 1-click manual tone lock (`Auto / Warm / Curious / Calm`) for users with limited facial mobility.
- **Relaxed Posture vs. Full Vitals modes:** Defaults to **Relaxed Posture (Face-Only)** so slouched, reclined, or close-up laptop users never stall on `kChestNotVisible`, with optional **Full Vitals Mode** unlocking breathing waveform, respiratory rate, pulse rate, and HRV (`rmssd`) pacing once upper-chest framing warms up.
- **3-Tier All-Lighting Resilience:** Combines normal/calibrated 6-point Eye Aspect Ratio (`0.110 / 0.140`), a rolling `p75` open-eye envelope fused with relative-EAR drop and Presage `face.blinking` detection, a 2-level **Screen Fill Light** (`Soft` 32px `#f4efe6` / `Bright Ring` 52px `#ffffff` + optional auto-boost after `2.5 s` of `kTooDark`), a **5-second Quick Tune** (2 eye closures), and an honest 0-lux **Single-Switch Fallback (`Enter`)** for keyboard or USB 1-button AAC switches.

---

## Demo

{% youtube INSERT_YOUTUBE_VIDEO_ID %}

Fallback video link: [Watch the 110-second live webcam demo](INSERT_VIDEO_URL)

### Key Interface Views (`1280×800`)

![F1 Camera Consent & Data Handling](https://raw.githubusercontent.com/<your-username>/auravoice/master/docs/screenshots/01-consent.png)
*F1 Consent Gate: Camera starts completely OFF at launch, disclosing RAM-only processing, `enableTelemetry: false`, Relaxed vs. Full Vitals modes, optional 2-step Caregiver Arm, and the 3-part non-medical/non-emergency notice.*

![Live Bio-HUD & Closed-Loop Comfort Pace](https://raw.githubusercontent.com/<your-username>/auravoice/master/docs/screenshots/03-biohud-comfort-pace.png)
*Explainable Live Bio-HUD: 5 per-signal readiness badges (`READY` / `WARMING UP` / `STALE` / `FACE-ONLY` / `NO FACE`), live EAR + upper-chest breathing trace, plain-English pacing explanation (`1.2 s – 3.0 s` scan, `<= 0.85 s` hold), and 1-click Fixed Pace override.*

![1,733-Word Offline Row-Column Spelling Board](https://raw.githubusercontent.com/<your-username>/auravoice/master/docs/screenshots/04-spelling-board.png)
*F8 Offline Row-Column Spelling Board: Hands-free prefix autocomplete (`Wa|` → `water`, `wait`, `warm`, `wash`, `walk`) backed by a local 1,733-word dictionary with zero network calls.*

---

## Code

{% github <your-username>/auravoice %}

### Judge Quick Start (Zero Hardware or API Key Required)

Judges can verify the full scanning loop, Comfort Pace adaptation, 1,733-word Spelling Board, Bio-HUD, and test suite in **Mock Mode** without a webcam or Presage API key:

```powershell
git clone https://github.com/<your-username>/auravoice.git
cd auravoice
npm install
npm run start:mock
npm test
```

- `npm test` runs **48 automated unit and regression tests** (`46` portable tests that pass on any clean clone + `2` local Phase 0 raw-recording regression tests that run when `spike/recordings/` is present and auto-skip cleanly otherwise).
- To test **Live Webcam Mode**, copy `.env.example` to `.env`, set `SMARTSPECTRA_API_KEY=...`, and run `npm start`.
- To build a standalone unpacked Windows desktop executable (`dist/win-unpacked/AuraVoice.exe`), run `npm run build:win`. `src/main/packagedEnv.js` automatically points native DLL resolution (`SMARTSPECTRA_CAPI_PATH` and `PATH`) to `app.asar.unpacked` for `@smartspectra/node-sdk-win32-x64` and `koffi`, and loads `.env` from next to `AuraVoice.exe` or `%APPDATA%\AuraVoice\.env`.

### Mock Mode Keyboard Shortcuts

| Key | Action |
|---|---|
| `B` (hold `>= 0.70 s`) | Hold virtual eyes closed to see the live countdown ring, hear the *Ready tick*, and release to select |
| `L` | Trigger an instant simulated `0.75 s` deliberate eye-hold selection |
| `N` | Trigger a `0.18 s` natural blink (verifies zero false triggers) |
| `P` | Simulate a `3.1 s` eye closure to toggle hands-free Pause / Resume |
| `Enter` | Single-Switch selection fallback (`trigger: 'single_switch'`) |
| `Space` | Quick keyboard Pause / Resume toggle |

---

## How It Responds to Human Signals

Every physiological and facial input in AuraVoice comes from **one local `@smartspectra/node-sdk` v3.5.0 stream** decoded via `@smartspectra/node-sdk/messages` (`decodeMetrics`) with `enableTelemetry: false`. There is **no** secondary computer-vision library (no MediaPipe JS/Python, no OpenCV face mesh) and **no** cloud inference.

### Single-SDK Signal-to-Behavior Mapping

| Presage SDK Metric (`@smartspectra/node-sdk` v3.5.0) | Rate & Empirical Warmup | `ReadinessTracker` Gate | Closed-Loop UI Behavior Controlled |
|---|---|---|---|
| `face.landmarks` (478 2D points → 6-pt left/right EAR) + `face.blinking` | ~30 Hz, immediate (`~1–2 s`) | `stable === true` + `validation === kOk` (`fastStaleMs = 4 s`) | **1.** Deliberate eye hold (`>= 0.70 s` default, `2-frame` entry confirm, `>= 70%` firm-closure guard, *Ready tick* cue) selects the active tile.<br>**2.** Extended eye hold (`>= 3.0 s`) pauses/resumes scanning (`>= 2.15 s` safety margin above `0.85 s` hold ceiling).<br>**3.** Natural blink rate & duration (`40–450 ms`, excluding aborted holds `> 450 ms`, `>= 3` blinks for `durationReady`, `>= 10 s` for `rateReady`) feed *Comfort Pace*.<br>**4.** Rolling `p75` open-eye envelope + relative-EAR (`0.68×`) + `face.blinking` fusion maintain closure detection in dim rooms. |
| `face.expression` (`HAPPY`, `SURPRISE`, `NEUTRAL`) | ~30 Hz, immediate (`~1–2 s`) | `stable === true` (`fastStaleMs = 4 s`) | Samples a **1.0 s window *before* eye closure** (preventing eyelid motion from distorting expression scores). If `HAPPY` or `SURPRISE` reaches `>= 35%`, shapes local OS TTS rate/pitch into `Warm` or `Curious`; otherwise defaults safely to `Calm` (or locks via 1-click manual override). |
| `breathing.upperTrace` | ~20–30 Hz, `~39–44 s` warmup (Full Vitals Mode) | `Full Vitals` + finite numeric sample + `stable === true` (`slowStaleMs = 18 s`, independent of `breathing.rate`) | Computes a non-clinical **breathing steadiness** proxy (`weight 0.20`, normalized dynamically across currently `READY` fast proxies) that gently widens `scanIntervalMs` (`1.2 s → 3.0 s`, EMA `alpha = 0.25`, `80 ms` hysteresis) and renders the live Bio-HUD waveform. |
| `breathing.rate` (RPM) | ~0.2–1 Hz, `~39–44 s` warmup (Full Vitals Mode) | `Full Vitals` + `value > 0` + `stable === true` (`slowStaleMs = 18 s`, independent of `upperTrace`) | Contributes to the slow **session drift** factor relative to the user's own session-start baseline (never compared against population norms). |
| `cardio.pulseRate` (BPM) & `cardio.hrv` (`rmssd`, ms) | Pulse `~20 s` (`19.7 s` in Phase 0); HRV `~74 s` (`74.2 s` in Phase 0; `~75 s` recommended) | `Full Vitals` + finite `value > 0` / `rmssd > 0` + `stable === true` (`slowStaleMs = 18 s`) | Contributes to the slow **session drift** factor (capped at `22%` total weight) easing `scanIntervalMs` during prolonged sessions. `NaN` and `<= 0` packets are strictly rejected at two layers. |
| Interaction recovery (`Back / Undo`, 120 s window) | Event-driven | Immediate (cleared cleanly between test blocks) | **Undo cluster** widens `scanIntervalMs` and adds a bounded safety margin to `minSelectMs` (`<= 850 ms` for `700 ms` base; `<= 800 ms` when base `<= 600 ms`; `25 ms` hysteresis). |

### Honesty Gate: 5-State `ReadinessTracker`

Physiological vitals take time to converge on optical webcam streams. `ReadinessTracker` tracks every signal across **5 explicit states**—`READY`, `WARMING_UP`, `STALE`, `FACE_ONLY_MODE`, and `NO_FACE`—and `SmartSpectraAdapter` never caches stale vitals across 30 Hz face frames. Any signal not currently `READY` is **mathematically excluded** from `ComfortPaceEngine` weights rather than synthesized or frozen.

### Real-World Engineering Lessons on Windows (`@smartspectra/node-sdk` v3.5.0)

Building and benchmarking AuraVoice on Windows 11 surfaced four practical SDK findings that shaped the architecture:

1. **Windows camera selection:** Passing `CameraSelection.front` or `CameraSelection.back` fails with `kInputUnavailable` on standard Windows UVC webcams because Windows drivers rarely expose mobile-style facing metadata. AuraVoice uses `CameraSelection.default` and `CameraSelection.byId(...)` enumerated from `SmartSpectraSDK.availableCameras()`.
2. **Unavailable breathing metrics trap:** Requesting any of the 5 currently unavailable respiratory metrics (`BREATHING_AMPLITUDE`, `APNEA`, `RESPIRATORY_LINE_LENGTH`, `BASELINE`, `INHALE_EXHALE_RATIO`) causes `sdk.start()` to fail immediately with `kConfigurationFailed`. Requesting `[...faceMetrics, ...breathingMetrics, ...cardioMetrics]` from the supported export lists starts cleanly every time.
3. **Posture realism (`kChestNotVisible`):** Full Vitals Mode requires both face and upper chest in frame (`kOk` ~96% when seated upright at 50–70 cm). Real laptop and wheelchair/bedside users slouch or lean closer, triggering `kChestNotVisible`. Designing **Relaxed Posture (Face-Only)** as the default mode kept hands-free blink communication reliable at relaxed angles while making **Full Vitals** an explicit opt-in upgrade.
4. **17:15 dusk EAR compression:** During live Phase 4 testing at dusk in an unlit room, resting open-eye 6-point EAR compressed from `~0.24` down to `~0.14–0.16`, preventing closures from crossing a rigid `0.110` threshold. We solved this without adding a second CV model by combining a rolling `p75` open-eye envelope, relative-EAR drop fused with Presage's `face.blinking` flag, a 2-level warm/bright **Screen Fill Light**, a **5-second Quick Tune**, and a 0-lux **Single-Switch (`Enter`)** fallback.

---

## Prize Categories

- **Primary Category — Best Accessibility or Wellbeing Use:** AuraVoice addresses hands-free everyday communication without specialized eye-tracking hardware, pairing row-column offline spelling, local-only voices, WCAG AA / AAA High Contrast, 3 font scales, Caregiver Arm consent, and 3-tier low-light / single-switch resilience.
- **Secondary Alignment — Best Overall Human-Sensing Experience:** Demonstrates genuine closed-loop reactivity where live multi-signal human state (`landmarks`, `blinking`, `expression`, `breathing.upperTrace`, `breathing.rate`, `pulseRate`, `hrv`) continuously reshapes UI timing in an explainable, user-overridable way rather than displaying passive health numbers.

---

## Consent and Data Handling

- **Camera OFF at launch (F1 Consent Gate):** No `SmartSpectraSDK` instance is created and no webcam LED turns on until the user explicitly clicks **I Agree — Start Live Camera**. An optional 2-step **Caregiver Arm** lets a helper temporarily arm the camera solely to capture a `0.70 s` blink confirmation, with an immediate **Cancel / Disarm — Turn Camera Off** button, `Esc` shortcut, and automatic `60 s` disarm timeout.
- **Zero video or image storage:** Video frames exist only in volatile RAM inside the local SDK native pipeline. Zero photos, zero `.mp4` files, and zero raw landmark images are written to disk.
- **SDK telemetry disabled & 100% offline speech:** Every SDK instance hardcodes `enableTelemetry: false` (outbound network use is limited strictly to Presage API key authentication over TLS in Live Mode; Mock and Replay Modes make zero network connections). `SpeechController` filters strictly for `localService === true` OS voices so typed or selected phrases are never sent to cloud TTS endpoints.
- **Instant pause & 1-click local data deletion:** Holding eyes closed for `3.0 s` (or pressing `Space` / `Ctrl+Shift+P`) pauses scanning immediately. Clicking **Delete All Data** wipes local JSON settings, interaction logs, and test exports on disk and resets session state.
- **Hardened Electron boundary:** Runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, a strict Content-Security-Policy (`connect-src 'none'` in the renderer), and allowlisted replay paths confined to `spike/recordings/`.

---

## Validation and Honest Limitations

![AuraVoice ABBA / BAAB Benchmark Chart](https://raw.githubusercontent.com/<your-username>/auravoice/master/docs/charts/ab-results.svg)

### 1. Phase 0 SDK Gate Verification (`4 / 4` Passed on Real Recordings)

- **Deliberate Closure Recall (Test A1):** **18 / 20** (`90%`) intentional long blinks detected on `20261212-133029_long-blink-20.jsonl` (`close <= 0.110`, `open >= 0.140`, `minMs = 600 ms`), capturing **5 / 18 (`27.8%`)** extended holds that brief-blink `blinking.detected` alone missed.
- **Natural-Use False Positive Rejections (Test A2):** **0 false positives** across **8,212** continuous frames (`288.5 s @ 28.5 Hz`, **23 / 23** natural blinks filtered out).
- **Local TTS & Pre-Blink Expression Cues (Tests B & C):** Verified **3** local offline Windows English voices (`Microsoft David`, `Mark`, `Zira`; `0` Vietnamese voices installed) and **1,151** expression frames `@ 30.4 Hz` (`100% stable`): `HAPPY` peaked at **100.0%** (`Warm`), `SURPRISE` peaked at **98.2%** (`Curious`), and resting neutral `SAD` bias (`Top-1: 40.0%`) mapped safely to `Calm`.

### 2. Phase 4 Controlled Live Self-Benchmark (`N = 1`, `200` Live Eye-Blink Trials)

Conducted live via webcam in Relaxed Face-Only mode (`trigger = long_blink`, hands off mouse and keyboard) using a counterbalanced **ABBA** block order when `Fresh` (`4 × 25 = 100` trials) and an inverted **BAAB** order during `Extended Session (Post-25m)` (`4 × 25 = 100` trials):

| Condition | Mode | Trials | Errors | Error Rate | Avg Time to Speak | Total Undos | Pace Adj. Rate | Avg Scan / Hold |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **Fresh (ABBA)** | Fixed Pace | 50 | 9 | 18.0% | 7.79 s (`7786 ms`) | 1 | 0.0% | `1600 ms / 600 ms` |
| **Fresh (ABBA)** | Comfort Pace | 50 | 7 | **14.0%** | 9.54 s (`9535 ms`) | **0** | **62.0%** | `1822 ms / 631 ms` |
| **Extended Post-25m (BAAB)** | Fixed Pace | 50 | 8 | 16.0% | 9.33 s (`9333 ms`) | 2 | 0.0% | `1600 ms / 600 ms` |
| **Extended Post-25m (BAAB)** | Comfort Pace | 50 | 8 | 16.0% | **9.24 s** (`9238 ms`) | **0** | **80.0%** | `1941 ms / 665 ms` |
| **Overall Pooled** | **Fixed Pace** | **100** | **17** | **17.0%** | **8.56 s** (`8560 ms`) | **3** | **0.0%** | `1600 ms / 600 ms` |
| **Overall Pooled** | **Comfort Pace** | **100** | **15** | **15.0%** (`-2.0 pp`) | **9.39 s** (`9386 ms`) | **0** | **71.0%** | `1882 ms / 648 ms` |

- Across `200` live trials, *Comfort Pace* reduced pooled selection errors from **17.0% to 15.0%** (`-2.0` percentage points / `-11.8%` relative) and eliminated post-error **`Back / Undo` recoveries from `3` down to `0`**.
- In the `Fresh` block, slowing average scan cadence from `1600 ms` to `1822 ms` traded `+1.75 s` per phrase for a `-4.0 pp` error drop (`18.0% → 14.0%`). In the `Extended (Post-25m)` block, *Comfort Pace* intervened on **80.0%** of trials (vs. `62.0%` when `Fresh`) and matched Fixed Pace accuracy while finishing slightly faster (`9.24 s` vs. `9.33 s`, `-95 ms`) with `0` Undos.

### 3. 3-Arm Uncached Full-Vitals Replay Ablation (`2,395` Real SDK Frames, `72.9 s`)

Replaying the raw Phase 0 Full-Vitals recording (`20261212-133029_long-blink-20.jsonl`, `18` detected long blinks, `700 ms` base hold) with **zero cross-packet vitals caching** isolates the exact contribution of Presage upper-chest breathing and cardio signals:

| Ablation Arm | Avg Scan (`ms`) | Peak Scan (`ms`) | Hold (`ms`) | Pace Adj. Rate | Breathing READY | Pulse READY | HRV READY | Vitals Active |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **1. Fixed Pace** | `1600` | `1600` | `700` | `0.0%` | `0.0%` | `0.0%` | `0.0%` | `0.0%` |
| **2. Comfort Pace — Face-Only** | `1600` | `1600` | `700` | `0.0%` | `0.0%` | `0.0%` | `0.0%` | `0.0%` |
| **3. Comfort Pace — Full Presage Vitals** | **`1643` (`+43`)** | **`1971` (`+371`)** | `700` | **`19.6%`** | **`46.7%`** | **`83.7%`** | **`8.2%`** | **`82.6%`** |

Because this `72.9 s` capture had zero Undo errors and steady voluntary blinks, the Face-Only arm stayed at the `1600 ms` baseline (`0.0%` adjustment), proving that **100% of the `+43 ms` average and `+371 ms` peak scan easing (`19.6%` of frames, `82.6%` vitals-active frames)** came directly from live Presage breathing irregularity and cardio drift once `ReadinessTracker` unlocked them (`pulseRate` at `19.7 s`, `breathing` at `~39.6–43.6 s`, `hrv` at `74.2 s`).

### 4. Honest Limitations

- **`N = 1` author self-experiment (not a clinical AAC study):** All `200` live trials were performed by the developer (`N = 1`) rather than individuals with ALS, cerebral palsy, locked-in syndrome, or other motor impairments. A `-2.0 pp` (`17 → 15` errors) difference on `200` trials demonstrates end-to-end closed-loop mechanics and directional error/undo reduction, **not** statistical significance (`p < 0.05`) or clinical efficacy. Real AAC users exhibit diverse involuntary blink patterns, ptosis, nystagmus, and individual **pacing profiles** that require participatory co-design.
- **Full Vitals warmup & posture constraints:** Presage `breathing` (`~39–44 s`) and `cardio.hrv` (`~74 s`) require ~75 seconds of relatively steady upper-chest framing before all 5 Bio-HUD badges reach `READY`. Users in reclined or close-up postures typically operate in **Relaxed Face-Only Mode**, where *Comfort Pace* relies on blink-timing shifts and Undo clusters.
- **Optical camera physics at 0 lux:** Standard RGB webcams cannot track eyelid landmarks in pitch-black rooms without illumination. AuraVoice mitigates dim rooms via **Screen Fill Light** (`Soft` / `Bright Ring`) and `Auto-Adaptive` relative-EAR + `face.blinking` fusion, and surfaces an honest **Single-Switch (`Enter`)** fallback when ambient light drops to 0 lux.
- **Pre-blink expression sensitivity & OS voice availability:** Subtle resting facial asymmetry can bias baseline expression scores toward `Calm`, and users with facial paralysis should lock a preferred tone (`Calm / Warm / Curious`) via the 1-click manual override. Offline TTS voice variety depends on the host OS language packs installed (`3` English voices, `0` Vietnamese voices on our Windows 11 test machine).
- **Strictly an everyday communication aid:** AuraVoice does not measure, infer, or report medical conditions, and the `Call someone` chime is strictly a local room-attention sound—never a replacement for certified nurse-call or emergency dispatch hardware.
