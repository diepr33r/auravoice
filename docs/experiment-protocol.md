# AuraVoice — Controlled Self-Benchmark (N=1) Protocol (Phase 4)

**Goal:** Empirically evaluate whether AuraVoice's **Comfort Pace** (selection-difficulty pacing driven by a single local `@smartspectra/node-sdk` pipeline) reduces unintended selections and undos compared to a **Fixed Pace** control baseline — especially during an **Extended Session (Post-25m)** — while measuring any speed or false-slowdown trade-offs honestly.

---

## 1. Core Hypothesis
> In blink-controlled scanning, the input channel itself carries pacing proxies. Over an extended session, natural blink timing and rate shift and undos cluster, making unintended selections more likely under a rigid scanner. **Comfort Pace** responds by primarily slowing `scanIntervalMs` (`1200 ms → 3000 ms`) and gently bounding `minSelectMs` (`600 ms → 800 ms`) using only `READY` signals from Presage SmartSpectra (`face.landmarks`, optional `breathing.upperTrace` / `breathing.rate`, `cardio.pulseRate`, `cardio.hrv`) plus local `Undo` events.

---

## 2. Counterbalanced ABBA / BAAB Design
To control for learning effects, order bias, and session drift across blocks (following the counterbalanced validation structure of Round 1 winner *CrossRoads*), each condition uses **4 blocks × 25 target selections = 100 trials** (50 Fixed Pace + 50 Comfort Pace), totaling **200 target selections**:

### Condition 1 — `Fresh` (Start of Session, ~10–12 min)
| Block | Mode | Trials | Condition Tag |
| :--- | :--- | :---: | :--- |
| Block 1 | **Fixed Pace** | 25 | `fresh` |
| Block 2 | **Comfort Pace** | 25 | `fresh` |
| Block 3 | **Comfort Pace** | 25 | `fresh` |
| Block 4 | **Fixed Pace** | 25 | `fresh` |

### Continuous Screen Interval (~25 min)
- Perform ~25 minutes of ordinary continuous laptop reading/work (standard everyday desk usage; no unsafe straining).

### Condition 2 — `Extended Session (Post-25m)` (~10–12 min)
Block order is **reversed (BAAB)** to counter order bias across the two conditions:

| Block | Mode | Trials | Condition Tag |
| :--- | :--- | :---: | :--- |
| Block 5 | **Comfort Pace** | 25 | `extended` |
| Block 6 | **Fixed Pace** | 25 | `extended` |
| Block 7 | **Fixed Pace** | 25 | `extended` |
| Block 8 | **Comfort Pace** | 25 | `extended` |

---

## 3. Recommended Posture, Full Vitals Warmup & Ablation Recording
1. **Primary Mode — Seated Desk (`Full Vitals Mode`):** Select **Full Vitals — Face + Breathing + Cardio** on the F1 Consent screen with your upper chest visible to the laptop webcam. Wait **~75 seconds** (verify `Breath`, `Pulse`, `HRV` badges reach `READY` in **Bio-HUD**, then optionally hide Bio-HUD into **Focus View**) before starting Block 1 so Presage's physiological signals participate honestly.
2. **Record Numeric Signals for Ablation:** On at least one `Extended Session (Post-25m)` Comfort Pace block (e.g., Block 5 or Block 8), click **Record signals** in the footer before starting the block and **Stop recording** right after. This saves numeric-only JSONL (0 video frames) to `data/recordings/`, enabling exact side-by-side **Face-Only vs Full Vitals** replay ablation on the identical real session.
3. **Single Personal Baseline (F2 Calibration):** Run **F2 Calibration (60s)** once before Block 1. Do **not** recalibrate between blocks so Fixed Pace and Comfort Pace share the exact same personal baseline.
4. **Identical Base Parameters:** Both arms start from `baseScanIntervalMs = 1600 ms`, `baseMinSelectMs = 600 ms` (Comfort ceiling `800 ms`), `pauseHoldMs = 3000 ms`. *(Note: following Phase 4 data collection, the default app setting was raised to `700 ms` with an `850 ms` Comfort ceiling in commit `920ffcd`; all 200 Phase 4 trials ran strictly at the historical `600 ms` baseline.)*
5. **Strictly Hands-Free Trials:** Keep hands off keyboard and mouse during each 25-trial block; use pointer/keyboard only between blocks to start the next F9 Test Mode run.
6. **Target Board:** All 8 blocks run on the 3×3 **Essentials** board via F9 **Test Mode** (which automatically prevents consecutive duplicate targets).

---

## 4. Measured Metrics (4 Core Metrics + Telemetry)
Every trial is logged automatically by F9 Test Mode to `data/test-sessions.jsonl` and exported to RFC-4180 CSV:

| Metric | Definition | Role |
| :--- | :--- | :--- |
| **Error Rate (%)** | `incorrectSelections / totalTrials × 100` (`selectedPhrase !== targetPhrase`). An incorrect selection closes the trial immediately and advances to the next target so retry loops cannot distort latency. | Primary accuracy metric |
| **Avg Time to Speak (s / ms)** | Mean elapsed time from target prompt to phrase selection (any time spent in `Paused` state is automatically subtracted by `TestSessionRunner.pauseTrial/resumeTrial`). | End-to-end communication speed trade-off |
| **Total Undos** | Count of `Back / Undo` selections during trials. Reflexive `Back / Undo` within 8 seconds of an immediately preceding error trial (`k - 1`) is attributed to trial `k - 1`; otherwise it is attributed to the current trial `k`. | Recovery / friction proxy |
| **Block Isolation Rule** | Starting each ABBA block calls `prepareTestBlock` to clear prior Undo clusters and reset Comfort Pace EMA smoothing back to base while preserving the live camera, 75s vitals warmup, rolling 60s blink window, and any active JSONL recording. | Prevents cross-block contamination |
| **Pace Adjustment Rate (%) / Slowdown Triggers** | Share of trials where `comfortAdjusted === true` (shifted from Fixed base) | Measures adaptation engagement in `Post-25m` AND false slowdowns in `Fresh` |
| **Effective `scanIntervalMs` & `minSelectMs`** | Active Comfort Pace parameters at selection | Verifies bounded ergonomic pacing (`<= 800 ms` hold) |
| **`metricsMode` (`face` / `all`)** | Active sensing mode during the trial | Supports 3-arm ablation analysis |
| **Rolling Blink Proxies** | 60s rolling `blinkRatePerMin` & `avgBlinkDurationMs` | Quantifies blink-timing shift across conditions |

---

## 5. Reproducible Analysis & Ablation Commands
After completing all 8 blocks:
1. Click **Export CSV** inside **Test Mode** (saves to `data/exports/`), or analyze `data/test-sessions.jsonl` directly:
   ```powershell
   npm run analyze:experiment
   ```
   This prints the **Controlled Self-Benchmark (N=1)** Markdown tables (including 3-arm ablation if both Face-Only and Full Vitals trials are present) and writes the 4-panel dark-theme chart to `docs/charts/ab-results.svg`.
2. Run direct **Face-Only vs Full Vitals Replay Ablation** on your recorded `Extended Session (Post-25m)` numeric JSONL file:
   ```powershell
   npm run analyze:experiment -- --replay-ablation data/recordings/<your-recording>.jsonl
   ```

---

## 6. Honest Limitations & Reporting Policy
All outcomes — whether strongly positive, modest, or mixed — will be published transparently in `README.md` and the DEV.to write-up with these explicit disclosures:
- **Sample size (`N = 1`):** Controlled self-benchmark by the solo author, who is familiar with the layout and blink timing.
- **Not a clinical AAC evaluation:** Not yet tested with people living with motor or speech disabilities (e.g., ALS, cerebral palsy, post-stroke); eyelid biomechanics, endurance, and motor control vary substantially across individuals.
- **Eyelid & optical constraints:** Long-blink switching is unsuitable for users with severe ptosis, involuntary blepharospasm, or inability to sustain 0.6s eye closure (Phase 4 benchmark baseline; current app default is `0.70 s`). Strong glasses glare or dim/backlit lighting can degrade EAR stability.
- **Dual-role blink feedback loop:** Because blink timing serves as both the selection gesture and the primary fast pacing proxy, Comfort Pace caps `minSelectMs` conservatively at `800 ms` (for the Phase 4 `600 ms` baseline; current app default scales `700 ms → 850 ms` ceiling) and places primary weight on slowing `scanIntervalMs`.
- **Non-medical, non-emergency scope:** AuraVoice is an everyday assistive communication aid — not a medical or diagnostic device, and `Call someone` is a room attention chime only, not an emergency alarm.
