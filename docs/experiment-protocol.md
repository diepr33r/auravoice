# AuraVoice — Controlled A/B Experiment Protocol (Phase 4)

**Goal:** Empirically evaluate whether AuraVoice's **Comfort Pace** (fatigue-aware pacing driven by live Presage SmartSpectra signals) reduces unintended selections and undos compared to a **Fixed Pace** control baseline, especially as natural eye fatigue increases during sustained hands-free use.

---

## 1. Core Hypothesis
> The input channel itself is a physiological signal. As eye fatigue builds, natural blinks become more frequent and longer, making accidental long-blink selections more likely. Fixed-pace scanning cannot adapt until after errors happen. **Comfort Pace** dynamically eases `scanIntervalMs` and raises `minSelectMs` in response to personal blink drift and recent undos—aiming to protect accuracy before unintended selections accumulate.

---

## 2. Counterbalanced ABBA Experimental Design
To control for learning effects, order bias, and gradual fatigue drift across blocks (following the counterbalanced validation approach of Round 1 winner *CrossRoads*), each condition uses **4 blocks × 25 target selections = 100 trials** (50 Fixed Pace + 50 Comfort Pace), totaling **200 target selections**:

### Condition 1 — `Fresh` (Rested Eyes, ~10–12 min)
| Block | Mode | Trials | Condition Tag |
| :--- | :--- | :---: | :--- |
| Block 1 | **Fixed Pace** | 25 | `fresh` |
| Block 2 | **Comfort Pace** | 25 | `fresh` |
| Block 3 | **Comfort Pace** | 25 | `fresh` |
| Block 4 | **Fixed Pace** | 25 | `fresh` |

### Fatigue Interval (~20–30 min)
- Perform 20–30 minutes of ordinary continuous laptop reading/screen work (no unsafe eye straining; natural continuous screen use).

### Condition 2 — `Fatigued` (After 20–30 min Continuous Use, ~10–12 min)
Order is **reversed (BAAB)** to counter order effects across the two conditions:

| Block | Mode | Trials | Condition Tag |
| :--- | :--- | :---: | :--- |
| Block 5 | **Comfort Pace** | 25 | `fatigued` |
| Block 6 | **Fixed Pace** | 25 | `fatigued` |
| Block 7 | **Fixed Pace** | 25 | `fatigued` |
| Block 8 | **Comfort Pace** | 25 | `fatigued` |

---

## 3. Controlled Environment & Protocol Rules
1. **Input Source:** Live Camera Mode using `@smartspectra/node-sdk` with `enableTelemetry: false`.
2. **Environment Consistency:** Keep seating distance, laptop angle, and front-facing lighting constant across all 8 blocks (`validationStatus = kOk`).
3. **Single Personal Baseline (F2 Calibration):** Run **F2 Calibration (60s)** once at the very beginning of the `Fresh` condition before Block 1. Do **not** recalibrate between blocks so Fixed and Comfort Pace share the exact same personal baseline.
4. **Identical Base Parameters:** Both Fixed and Comfort Pace start from the exact same base settings (`baseScanIntervalMs = 1600ms`, `baseMinSelectMs = 600ms`, `pauseHoldMs = 3000ms`).
5. **Strictly Hands-Free Trials:** During each 25-trial block, keep both hands off the keyboard and mouse—all selections and undos are performed purely via deliberate long blinks. Use mouse/keyboard only between blocks to start the next Test Mode run.
6. **Target Board:** All 8 blocks run on the 3×3 **Essentials** board via F9 **Test Mode** (which automatically prevents consecutive duplicate targets).

---

## 4. Measured Metrics
Every trial is logged automatically by F9 Test Mode to `data/test-sessions.jsonl` and exported to CSV:

| Metric | Definition | Role |
| :--- | :--- | :--- |
| **Error Rate (%)** | `incorrectSelections / totalTrials × 100` | Primary accuracy metric |
| **Avg & Median Selection Time (ms)** | Elapsed ms from target presentation to selection | Speed / comfort trade-off |
| **Total Undos** | Count of `Back / Undo` selections during trials | Frustration / recovery proxy |
| **Effective `scanIntervalMs` (ms)** | Active scan dwell time at trial selection | Verifies Comfort Pace adaptation |
| **Effective `minSelectMs` (ms)** | Active long-blink hold threshold at trial selection | Verifies blink-threshold protection |
| **Live Blink Rate & Avg Duration** | Rolling 60s natural blink stats (`blinkRatePerMin`, `avgBlinkDurationMs`) | Physiological fatigue check (`Fresh` vs `Fatigued`) |

---

## 5. Reproducible Analysis & Chart Generation
After completing all 8 blocks:
1. Click **📥 Export CSV** inside **🧪 Test Mode** (saves to `data/exports/`), or analyze `data/test-sessions.jsonl` directly.
2. Run:
   ```powershell
   npm run analyze:experiment
   ```
   *(Or pass explicit CSV files: `npm run analyze:experiment -- data/exports/auravoice-test-*.csv`)*
3. The script prints a complete Markdown summary table and writes the dark-theme comparison chart to `docs/charts/ab-results.svg`.

---

## 6. Honest Limitations & Reporting Policy
Regardless of whether the results show a large improvement, modest benefit, or mixed trade-off, all numbers will be reported truthfully in `README.md` and the DEV.to submission with the following explicit limitations:
- **Sample size (`n = 1`):** Self-tested by the solo author, who is already familiar with the interface and blink timing.
- **Not a clinical AAC study:** Not yet evaluated with target users living with motor/speech disabilities (e.g., ALS, cerebral palsy, post-stroke); real-world blink biomechanics and endurance will vary widely across individuals.
- **Controlled indoor environment:** Tested on a single Windows laptop webcam under consistent front lighting; outdoor glare or dim lighting affects camera readiness.
- **Fatigue proxy:** 20–30 minutes of continuous screen use induces mild everyday eye fatigue rather than severe neuromuscular fatigue.
- **Non-medical scope:** AuraVoice is an everyday assistive communication aid—not a medical, clinical, or diagnostic device.
