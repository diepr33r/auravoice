# AuraVoice

**Hands-free desktop communication aid with closed-loop, selection-difficulty *Comfort Pace* — powered by a single local Presage SmartSpectra SDK pipeline.**

> **Everyday communication aid · Not a medical or diagnostic device · Not an emergency alarm.**  
> All optical and physiological processing runs locally in RAM (`enableTelemetry: false`). Zero video frames are ever saved or uploaded, zero secondary vision libraries are used, and zero cloud AI APIs are called.

---

## Demo Video

[![Watch the AuraVoice 2-Minute Live Webcam Demo](docs/cover-image.png)](https://youtu.be/1Rwo2D_Xevo)

*Watch the 2-minute live webcam demo (`01:58`, 1080p with English captions): https://youtu.be/1Rwo2D_Xevo*

---

## Why AuraVoice?

Most webcam-based demos treat sensing as a passive dashboard (displaying BPM numbers next to a video feed). **AuraVoice closes the loop for hands-free AAC (Augmentative and Alternative Communication):**

1. **Deliberate long-blink input (no expensive eye-tracker required):** A 3×3 auto-scanning phrase board and 1,733-word offline Row-Column Spelling Board controlled strictly by intentional `0.70 s` eye closures (ignoring natural blinks), with a `3.0 s` eye hold to pause/resume anytime.
2. **Closed-loop *Comfort Pace*:** Instead of forcing users to chase a rigid scanning clock across long sessions, AuraVoice continuously adapts `scanIntervalMs` (`1.2 s → 3.0 s`) and `minSelectMs` (`0.70 s → 0.85 s`) using **selection-difficulty pacing proxies** — natural blink-timing shifts, Undo clusters, breathing steadiness, and slow session drift vs. the user's own baseline.
3. **Optional local voice tone cues:** Aggregates resting facial expression scores from the **1-second window *before* eye closure** (`Warm`, `Curious`, or `Calm`) so Windows local OS TTS conveys intent without blink-motion distortion — with a 1-click manual override for users with limited facial movement.
4. **Honest signal gating & graceful degradation:** Every signal passes through `ReadinessTracker`. If a sensor is `WARMING_UP`, `STALE`, `FACE_ONLY_MODE`, or `NO_FACE`, it is **strictly excluded** from Comfort Pace and shown transparently — never fabricated.

**Target Presage Challenge Round Two Themes:** Assistive Technology / Accessibility · Closed-Loop Human-Computer Interaction · Privacy-Preserving Edge Sensing.

---

## Visual Showcase (`1280×800`)

| F1 Camera Consent & Data Handling | Focus View — 3×3 Auto-Scanning Board |
| :---: | :---: |
| ![F1 Camera Consent Screen](docs/screenshots/01-consent.png) | ![AuraVoice Focus View 3x3 Phrase Grid](docs/screenshots/02-workspace-focus.png) |
| *Camera starts OFF; explicit consent, zero video saved, `enableTelemetry: false`.* | *Quiet dark-graphite chrome, teal scan focus, full-width Listener Banner + Recent chips.* |

| Explainable Live Bio-HUD & Comfort Pace | F8 Offline 1,733-Word Spelling Board |
| :---: | :---: |
| ![Live Bio-HUD with EAR and Breathing Waveforms](docs/screenshots/03-biohud-comfort-pace.png) | ![Offline Row-Column Spelling Board with Word Prediction](docs/screenshots/04-spelling-board.png) |
| *Real-time EAR/breathing waveforms, `READY` badges, diagnostic strip, and plain-language pacing explanation.* | *Hands-free Row-Column scanning with instant offline prefix suggestions (`water`, `wait`, `warm`…).* |

<p align="center">
  <img src="docs/screenshots/05-high-contrast-settings.png" alt="WCAG AAA High Contrast Mode and Settings Modal" width="78%" /><br/>
  <em>WCAG AAA High Contrast Mode, All-Lighting controls, 5s Quick Tune, Local OS voices, and Caregiver Custom Board editor.</em>
</p>

---

## How AuraVoice Responds to Presage SmartSpectra Signals

Every optical and physiological signal comes from **one local `@smartspectra/node-sdk` v3.5.0 callback** (decoded via `@smartspectra/node-sdk/messages` with `enableTelemetry: false`). There is **no MediaPipe JS/Python, no OpenCV face mesh, and no second vision pipeline**.

| SmartSpectra Signal | Cadence / Warmup | `READY` Gate | Parameter Controlled | Fallback When Not `READY` |
| :--- | :--- | :--- | :--- | :--- |
| `face.landmarks` (478 pts → 6-pt EAR) + `face.blinking` | ~30 Hz · Immediate | `stable === true` & `kOk` | Long-blink input (`0.70 s`), `3.0 s` pause hold, natural blink-timing/rate proxies, relative-EAR + SDK blinking fusion | Safely paused (`NO_FACE`); zero false triggers |
| `face.expression` (`HAPPY`, `SURPRISE`, `NEUTRAL`) | ~30 Hz · Immediate | `stable === true` | Optional F4 voice tone cue (`Warm / Curious / Calm`) from the 1 s pre-closure window | Falls back to `Calm`; 1-click manual lock |
| `breathing.upperTrace` | ~20–30 Hz · ~39–44 s (Full Vitals) | `metricsMode === 'all'` & `stable` | Fast pacing proxy: breathing steadiness (weight 0.20, normalized across `READY` fast proxies, easing `scanIntervalMs`) | Strictly excluded (`FACE_ONLY_MODE` / `WARMING_UP` / `STALE`) |
| `breathing.rate` | ~0.2–1 Hz · ~39–44 s (Full Vitals) | `metricsMode === 'all'` & `stable` | Slow session drift factor on `scanIntervalMs` (split freshness from `upperTrace`) | Strictly excluded until `READY` |
| `cardio.pulseRate` & `cardio.hrv` (`rmssd`) | ~0.2–1 Hz · ~20 s (pulse) / ~74 s (HRV; ~75 s full convergence) | `metricsMode === 'all'` & `stable` & `> 0` | Slow session drift factor (max 22% weight) relative to user's own session start | Strictly excluded; `NaN` / `<= 0` rejected |
| Interaction events (`Back / Undo`) | Event-driven (120 s) | Always local | Undo cluster slows `scanIntervalMs` and adds bounded safety margin to `minSelectMs` | Zero contribution when idle |

See [docs/signal-mapping.md](docs/signal-mapping.md) for full ergonomic bounds and the 3-tier All-Lighting table.

---

## Architecture

```mermaid
flowchart LR
    Cam["Webcam (RAM Only)"] --> SDK["@smartspectra/node-sdk v3.5.0<br/>(enableTelemetry: false)"]
    SDK --> Adapter["SmartSpectraAdapter<br/>(src/signals/sdkAdapter.js)"]
    Mock["MockSignalSource / SignalReplayer<br/>(Zero Camera / Zero Key)"] -.-> Main

    subgraph Main["Electron Main Process (src/main/index.js)"]
        direction TB
        LBD["LongBlinkDetector<br/>(Relative EAR + SDK Blink Fusion)"]
        ETD["ExpressionToneDetector<br/>(1s Pre-Closure Anchor)"]
        RT["ReadinessTracker<br/>(READY / WARMING_UP / STALE / NO_FACE)"]
        BS["BlinkStatsTracker &<br/>BreathingIrregularityDetector"]
        CAL["CalibrationSession<br/>(Full 60s & Quick 5s Tune)"]
        CP["ComfortPaceEngine<br/>(EMA + Hysteresis, <= 850 ms Hold)"]
        LS["LocalStore (JSON Only,<br/>0 Video Frames)"]
    end

    Adapter --> Main
    Main <-->|"Context-Isolated Sandbox IPC<br/>(src/main/preload.cjs)"| UI

    subgraph UI["Renderer Process (src/renderer/)"]
        direction TB
        Board["3x3 Multi-Context Boards<br/>(Essentials / Social / Desk & Calls / Custom)"]
        Spell["F8 Row-Column Spelling Board<br/>(1,733-Word Offline Predictor)"]
        HUD["Explainable Live Bio-HUD<br/>(ResizeObserver + rAF ~18 fps)"]
        Test["F9 Self-Scoring Test Mode<br/>(ABBA Trials + Charts + CSV)"]
        TTS["SpeechController<br/>(100% Local OS speechSynthesis)"]
    end
```

---

## Key Features (F1–F9)

- **F1 — Camera Consent & Privacy Screen:** Camera starts completely OFF. Transparent 4-card disclosure with standard click-to-start, Replay, Mock Mode, and optional 2-step Caregiver Blink-to-Confirm Arm (`60 s` auto-disarm).
- **F2 — Personal Calibration (60 s Full & 5 s Quick Tune):** Learns personal open/closed EAR thresholds, natural blink timing, and optional vitals session anchors; falls back safely to Phase 0 defaults if separation is weak, preserving `>= 0.022–0.025` hysteresis even in dim rooms.
- **F3 — Multi-Context 3×3 Phrase Boards:** `Essentials`, `Social & Chat`, `Desk & Calls`, and a Caregiver-editable `Custom` board — with a circular countdown arc around the active tile.
- **F4 — Expressive Local TTS & Listener Banner:** Uses local OS voices (`localService === true`, e.g., Microsoft Zira) with full-width Listener Banner text, 3 Recent Phrase replay chips, and 1-click `Tone cue` override (`Auto / Warm / Curious / Calm`).
- **F5 — Comfort Pace (Selection-Difficulty Pacing):** Closed-loop EMA-smoothed adaptation (`1.2 s → 3.0 s` scan, `0.70 s → 0.85 s` hold) with `Fixed Pace` manual lock and zero clinical/medical claims.
- **F6 — Pause & Privacy Controls:** `3.0 s` eye hold (or `Space` / `Ctrl+Shift+P`) pauses/resumes scanning, persistent Camera LED indicator, and 1-click **Delete All Data**.
- **F7 — Room Attention Chime (`Call someone`):** Synthesized Web Audio 3-burst bell + `"I need help!"` with persistent caregiver dismiss banner (explicitly labeled as a room attention chime — *not* an emergency/nurse-call alarm).
- **F8 — Offline 1,733-Word Spelling Board:** 100% hands-free Row-Column scanning with instant prefix prediction (`src/renderer/assets/common-words-1000.json`), `Speak`, `Space`, `Delete`, `Clear`, and `Back to board`.
- **F9 — Self-Scoring Test Mode:** Built-in ABBA experiment runner logging per-trial accuracy, time-to-speak, reflexive Undo attribution, pause-subtracted timing, Comfort Pace adjustment rate, Canvas comparison charts, and RFC-4180 CSV export.
- **3-Tier All-Lighting Resilience:**
  - *Normal light:* Adaptive EAR + `0.70 s` sustained firm closure (`minCloseConfirmFrames = 2`, `minFirmClosedRatio = 0.70`, `maxHysteresisHoverMs = 220 ms`, soft ready-lock audio cue).
  - *Dim room / dusk:* Rolling `p75` open-eye envelope (breaks `< 0.165` EAR deadlock), Presage `sdk.face.blinking` fusion, **2-level Screen Fill Light** (`Soft` 32 px / `Bright Ring` 52 px with optional auto-boost after `2.5 s` of `kTooDark`), and **Quick Tune (5 s)**.
  - *Zero light (0 lux):* Honest physics notice + **Single-Switch Fallback (`Enter`)** for keyboard or USB 1-button AAC switches (logged separately as `trigger: 'single_switch'`).
- **Relaxed Posture vs. Full Vitals:** Defaults to **Relaxed Posture (Face-Only)** so seated/reclining users are never blocked by `kChestNotVisible`, with opt-in **Full Vitals Mode** for upright desk use.

---

## Empirical Validation & Honest Limitations

![AuraVoice Phase 4 Controlled Self-Benchmark (N=1) Results](docs/charts/ab-results.svg)

### 1. Phase 0 SDK Feasibility Gate ([docs/phase0-benchmark.md](docs/phase0-benchmark.md))
- **Deliberate long blinks (Test A1):** **18 / 20** detected (`>= 18 / 20` gate) using 6-pt EAR from SmartSpectra's 478 landmarks (`27.8%` beyond brief-blink `blinking.detected`).
- **5-minute natural use (Test A2):** **0 false positives** across `8,212` frames (`23 / 23` natural blinks filtered out).
- **Local TTS (Test B):** 3 local Windows EN voices (`David`, `Mark`, `Zira`), pitch & rate separation verified.
- **Expression mapping (Test C):** `HAPPY` peak `100.0%` (`Warm`), `SURPRISE` peak `98.2%` (`Curious`), resting bias safely mapped to `Calm`.

### 2. Phase 4 Controlled Self-Benchmark — N = 1, 200 Live Trials ([docs/experiment-protocol.md](docs/experiment-protocol.md) · [docs/experiment-results.md](docs/experiment-results.md))
- Counterbalanced **ABBA** (`Fresh`, 100 trials) and **BAAB** (`Extended Session Post-25m`, 100 trials) — hands off mouse/keyboard throughout:
  - **Overall Error Rate:** `17.0%` (`Fixed`) → **`15.0%`** (`Comfort Pace`, **−2.0 pp** / −11.8% relative)
  - **Overall Total Undos:** `3` (`Fixed`) → **`0`** (`Comfort Pace`)
  - **Overall Avg Time to Speak:** `8.56 s` (`Fixed`) → `9.39 s` (`Comfort Pace`, `+0.83 s` deliberate pacing trade-off)
  - **Pace Adjustment Rate:** `62.0%` (`Fresh`) · `80.0%` (`Extended Post-25m`)

### 3. 3-Arm Replay Ablation — Real `Full Vitals` Webcam Data (Uncached Packet Fidelity)
Replaying `20261212-133029_long-blink-20.jsonl` (**2,395 numeric frames · 72.9 s · 18 long blinks**) without cross-packet vitals caching:

| Arm | Avg Scan | Peak Scan | Pace Adj. Rate | Breathing READY | Pulse READY | HRV READY | Vitals Active |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Fixed Pace (Control) | 1600 ms | 1600 ms | 0.0% | n/a | n/a | n/a | 0.0% |
| Comfort Pace — Face-Only | 1600 ms | 1600 ms | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| **Comfort Pace — Full Presage Vitals** | **1643 ms** (+43 ms) | **1971 ms** (+371 ms) | **19.6%** | **46.7%** | **83.7%** | **8.2%** | **82.6%** |

### Honest Limitations
- **N = 1 exploratory self-benchmark:** All live benchmark trials were run by the solo author, not clinical AAC participants. Individual eyelid biomechanics, pacing profiles, and communication needs vary widely.
- **Modest error delta (−2.0 pp):** `Extended` tied on error rate (`16%` vs. `16%`) due to an evening low-light transition spike in Block #5 (`24%`) before stabilizing (`8%` in Block #8). That discovery drove the post-benchmark `0.70 s` sustained-closure guards and 3-tier All-Lighting upgrade.
- **High `Fresh` adjustment rate (62%):** Indicates blink-timing triggers remain somewhat sensitive during active communication and merit wider deadbands in future tuning.
- **RGB webcam physics & OS TTS:** No RGB webcam can see in pitch darkness (0 lux); AuraVoice explicitly falls back to Single-Switch (`Enter`). Tested on Windows 11 with local English SAPI voices (`Zira / David / Mark`).
- **Non-medical, non-emergency scope:** Everyday communication aid only — not a medical, diagnostic, or clinical nurse-call device.

---

## Quick Start for Judges (No Webcam or API Key Needed!)

```bash
git clone https://github.com/diepr33r/auravoice.git
cd auravoice
npm install
npm run start:mock
```

Click **I Agree — Start Mock Mode (No Camera)** to test the entire app immediately:
- `B` (hold) or `L` — simulate deliberate long blink (`0.70 s` select) · `N` — natural blink (ignored) · `P` — `3 s` pause hold
- `Enter` — Zero-Light Single-Switch fallback · `Space` — manual Pause/Resume
- Toggle **Bio-HUD**, enable **Sim vitals** + **Blink shift: High**, test **Warm / Curious** face simulation, open **Spell**, **Test Mode**, **Fill Light** (`Off → Soft → Bright`), and **Settings → High Contrast Mode**.

### Run Live with Webcam & SmartSpectra SDK
1. Copy `.env.example` to `.env` and add your key:
   ```env
   SMARTSPECTRA_API_KEY=your_key_here
   ```
2. Start the app:
   ```bash
   npm start
   ```

### Tests, Analysis & Windows Packaging
```bash
# Run 48 tests total (46 portable + 2 local Phase 0 recording tests that auto-skip on clean clones)
npm test

# Re-run experiment analyzer & 3-arm uncached replay ablation
npm run analyze:experiment -- --replay-ablation data/recordings/<your-session>.jsonl

# Build unpacked Windows x64 executable (dist/win-unpacked/AuraVoice.exe)
npm run build:win
```

In packaged builds, `src/main/packagedEnv.js` loads `.env` from either the folder beside `AuraVoice.exe` or `%APPDATA%\AuraVoice\.env` and resolves unpacked native `@smartspectra/node-sdk-win32-x64` / `koffi` binaries outside `app.asar`, while runtime JSON logs are stored under `%APPDATA%\AuraVoice\data`.

---

## Consent, Privacy & Data Handling

- **Camera OFF on launch:** Live video never starts before explicit consent on the F1 screen.
- **Zero video saved or uploaded:** Frames exist strictly in RAM for SmartSpectra metric decoding; no photos or video clips are ever written to disk.
- **Telemetry disabled:** Every SDK instance explicitly sets `enableTelemetry: false`.
- **100% local speech:** `SpeechController` enforces `localService === true` OS voices whenever available.
- **User control:** Pause anytime (`3.0 s` eye hold / `Space`), and erase all local settings, baselines, logs, and exports with **Delete All Data**.
- **Security:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and IPC path/recording allowlisting.

---

## License

Released under the [MIT License](LICENSE).
