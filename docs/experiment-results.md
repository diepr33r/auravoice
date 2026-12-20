# Phase 4 Controlled Self-Benchmark Results (N = 1)

**Date:** 2026-12-19  
**Platform:** Windows 11 (x64) · Integrated Webcam (`1280x720 @ 30 fps`) · `@smartspectra/node-sdk` v3.5.0 (`enableTelemetry: false`)  
**Study Type:** Controlled Self-Benchmark (**N = 1**, solo developer; **not** a clinical AAC trial)

---

## 1. Study Disclosure & Counterbalanced Design

| Parameter | Actual Execution |
| :--- | :--- |
| **Participant** | N = 1 (solo author, hands off mouse/keyboard during all 200 selections) |
| **Total Trials** | **200** real live-camera long-blink selections across **8 blocks × 25 trials** |
| **Condition 1 — `Fresh`** | 4 blocks × 25 trials (**ABBA**: Fixed → Comfort → Comfort → Fixed; block completion timestamps `15:39–16:09`, actual start→end `15:35–16:09`) |
| **Between-Cluster Break** | `92 min` total elapsed gap between Block #4 end (`16:09`) and Block #5 start (`17:41`): ~35+ min normal computer/reading use plus the `17:15` pause to implement dusk lighting fix `e81d006` (no recalibration) |
| **Condition 2 — `Extended Session (Post-25m)`** | 4 blocks × 25 trials (**BAAB**: Comfort → Fixed → Fixed → Comfort; block completion timestamps `17:44–18:12`, actual start→end `17:41–18:12`) |
| **Sensing Mode for 200-Trial Benchmark** | **Relaxed Posture (Face-Only)** — chosen because sitting strictly upright to satisfy `kChestNotVisible` across 40 minutes proved fatiguing in real use (matching real-world reclining/seated AAC ergonomics) |
| **Presage Full-Vitals Verification** | Complemented by a **3-Arm Replay Ablation** on real live `Full Vitals` capture (`20261212-133029_long-blink-20.jsonl`, 72.9s, 2,395 numeric frames, uncached packet-level fidelity) |
| **Error Criterion** | Automatic F9 Test Mode log: `selectedPhrase !== targetPhrase` |

---

## 2. Core 4-Metric Results (Fixed Pace vs. Comfort Pace)

![AuraVoice Phase 4 ABBA/BAAB Benchmark Results](charts/ab-results.svg)

| Condition | Mode | Trials | Error Rate | Avg Time to Speak | Median Time | Total Undos | Pace Adj. Rate (Triggers) | Avg Scan (ms) | Avg Hold (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Fresh** | Fixed Pace | 50 | 18.0% (9/50) | 7.79s (7787 ms) | 7507 ms | 1 | 0% (0) | 1600 | 600 |
| **Fresh** | **Comfort Pace** | 50 | **14.0%** (7/50) | 9.54s (9535 ms) | 8708 ms | **0** | 62.0% (31) | 1822 | 631 |
| **Extended Session (Post-25m)** | Fixed Pace | 50 | 16.0% (8/50) | 9.33s (9332 ms) | 6548 ms | 2 | 0% (0) | 1600 | 600 |
| **Extended Session (Post-25m)** | **Comfort Pace** | 50 | 16.0% (8/50) | **9.24s** (9237 ms) | 7828 ms | **0** | 80.0% (40) | 1941 | 665 |
| **Overall Pooled** | Fixed Pace | 100 | 17.0% (17/100) | 8.56s (8560 ms) | 6938 ms | 3 | 0% (0) | 1600 | 600 |
| **Overall Pooled** | **Comfort Pace** | 100 | **15.0%** (15/100) | 9.39s (9386 ms) | 8511 ms | **0** | 71.0% (71) | 1882 | 648 |

### Key Deltas (Comfort Pace vs. Fixed Pace)
- **Fresh (100 trials):** Error Rate **-4.0 pp** (18% → 14%) · Avg Time to Speak **+1.75s** · Undos **-1** (1 → 0) · Pace Adj. Rate **62%**
- **Extended Session Post-25m (100 trials):** Error Rate **0.0 pp** (16% vs. 16%) · Avg Time to Speak **-0.09s / -95 ms** (9.33s → 9.24s) · Undos **-2** (2 → 0) · Pace Adj. Rate **80%**
- **Overall (200 trials):** Error Rate **-2.0 pp** (-11.8% relative error reduction, 17% → 15%) · Avg Time to Speak **+0.83s** · Undos **-3** (3 → 0) · Pace Adj. Rate **71%**

### Block-by-Block Log (All 8 Completed Blocks)

| Block | Completed (Local) | Mode | Condition | Trials | Error Rate | Avg Speak Time | Undos | Pace Adj. | Notes |
| :---: | :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **#1** | 15:39 | Fixed | Fresh | 25 | 16% | 8.47s | 0 | 0% | Commit `c06bd6c`, afternoon indoor light |
| **#2** | 15:43 | Comfort | Fresh | 25 | 8% | 7.63s | 0 | 52% | Commit `c06bd6c` |
| **#3** | 16:06 | Comfort | Fresh | 25 | 20% | 11.44s | 0 | 72% | Commit `c06bd6c` |
| **#4** | 16:09 | Fixed | Fresh | 25 | 20% | 7.10s | 1 | 0% | Commit `c06bd6c` |
| **#5** | 17:44 | Comfort | Extended | 25 | 24% | 8.74s | 0 | 96% | Commit `e81d006`, dusk + Screen Fill-Light ON |
| **#6** | 17:52 | Fixed | Extended | 25 | 12% | 11.12s | 1 | 0% | Commit `e81d006`, dusk + Screen Fill-Light ON |
| **#7** | 18:08 | Fixed | Extended | 25 | 20% | 7.54s | 1 | 0% | Commit `e81d006`, dusk + Screen Fill-Light ON |
| **#8** | 18:12 | Comfort | Extended | 25 | 8% | 9.73s | 0 | 64% | Commit `e81d006`, dusk + Screen Fill-Light ON |

---

## 3. 3-Arm Replay Ablation: Quantifying Presage Breathing, Pulse & HRV Contribution

To directly answer *"What do Presage SmartSpectra's contactless vitals contribute beyond face-landmark blink timing?"*, we replayed our real live `Full Vitals` webcam recording (`20261212-133029_long-blink-20.jsonl`, **2,395 numeric frames · 72.9s · 18 deliberate long blinks**) with **packet-level uncached vitals** (exact parity with live `SmartSpectraAdapter`) through identical detector/baseline settings (`data/settings.json`: close `0.110` / open `0.140`, base hold `700ms`, baseline `15/m`, `220ms`) across three arms. *(Reproducibility note: raw recordings in `spike/recordings/` are gitignored for local privacy; reviewers can capture a fresh numeric-only session via **Record signals** and run the same `--replay-ablation` command.)*

| Ablation Arm | Avg Scan (ms) | Peak Scan (ms) | Avg Hold (ms) | Pace Adj. Rate | Breathing READY | Pulse READY | HRV READY | Vitals Active in Pacing |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. Fixed Pace (Control)** | 1600 | 1600 | 700 | 0.0% | n/a | n/a | n/a | 0.0% |
| **2. Comfort Pace — Face-Only** | 1600 | 1600 | 700 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| **3. Comfort Pace — Full Presage Vitals** | **1643** | **1971** | 700 | **19.6%** | **46.7%** | **83.7%** | **8.2%** | **82.6%** |

- **Full Presage Vitals vs. Face-Only Delta:** **+43 ms** average scan easing and **+371 ms** peak scan easing (`1600 ms → 1971 ms`), with Presage vitals (`breathing.upperTrace` + `breathing.rate` + `cardio.pulseRate` + `cardio.hrv`) actively contributing to Comfort Pace on **82.6%** of post-warmup evaluations while Face-Only remained at `0.0%`. *(Uncached replayer audit fix: removing cross-packet vitals caching in `src/signals/replayer.js` eliminated duplicate `upperTrace` samples and adjusted `Pace Adj. Rate` cleanly from `28.3%` to the true `19.6%`; identical scan results reproduce at `--base-select-ms 600`.)*
- **Accessibility Architecture Rationale:** During live Phase 4 testing, maintaining strict upper-chest visibility (`kChestNotVisible`) across a 40-minute communication session proved ergonomically restrictive for reclining or casually seated users. AuraVoice therefore defaults to **Relaxed Posture (Face-Only)** so communication is never blocked by posture, while offering **Full Vitals Mode** as an opt-in enhancement for upright desk use.

---

## 4. Real-World Protocol Deviations & Post-Benchmark Engineering Discoveries

Running 200 live trials across afternoon and dusk uncovered two critical real-world usability issues that unit tests alone never exposed:

1. **Dusk Low-Light EAR Compression (Between Block #4 and Block #5):**  
   When ambient room light dropped around 17:15, open-eye EAR compressed from `~0.21` to `~0.16–0.19` and dark UI surfaces provided zero front illumination. Rather than hiding this failure, we paused between the `Fresh` and `Extended` clusters to implement **3-Tier All-Lighting Resilience** (commit `e81d006`): a warm-white **Screen Fill-Light** rim (`#f4efe6`), **Auto-Adaptive / Low-Light EAR** thresholds (verified on Phase 0 recordings), and a zero-light **Single-Switch (`Enter`)** fallback. Blocks #5–#8 ran in evening light with `Fill Light` active.
2. **Hysteresis-Band Sensitivity Discovery (During Blocks #5–#8):**  
   During evening testing with `Auto-Adaptive` thresholds (`0.128 / 0.153`), brief downward glances toward the bottom row occasionally crossed `closeThreshold` and hovered in the hysteresis band (`0.130–0.150`), accumulating hold duration without a firm eye closure (explaining the Block #5 spike to `24%` error before stabilizing to `8%` in Block #8). Immediately following Phase 4 data collection (commits `da2bdd1` & `920ffcd`), we tightened `LongBlinkDetector` to require **sustained firm closure** (`minCloseConfirmFrames = 2`, `minFirmClosedRatio = 0.70`, `maxHysteresisHoverMs = 220 ms`, `visualDelayMs = 160 ms`) and raised the default `minSelectMs` from `600 ms` to **`700 ms`** (`Comfort` ceiling `850 ms`) with a soft ready-lock audio cue, preventing brief blinks or downward glances from triggering accidental selections. In addition, the Phase 2 audit tightened `BlinkStatsTracker` (`40–450 ms` natural-blink cap to exclude aborted holds, and `>= 3` blinks required for `durationReady`) to reduce premature `Fresh` pace adjustments (`62%`).

---

## 5. Honest Limitations

- **Single-subject self-benchmark (N = 1):** All 200 trials were performed by the author, not unblinded clinical AAC users. Individual eyelid biomechanics, pacing profiles, and communication endurance vary widely.
- **Modest overall effect size (-2.0 pp):** Across 200 trials, Comfort Pace reduced overall errors modestly (`17% → 15%`) and eliminated Undos (`3 → 0`) at a `+0.83s` speed trade-off. In the `Extended` cluster specifically, error rates tied (`16%` vs. `16%`) due to the Block #5 transition spike (`24%`), though Block #8 dropped to `8%` vs. `20%` in Block #7.
- **High Fresh adjustment rate (62%):** Comfort Pace engaged frequently even during `Fresh` blocks, indicating that baseline blink-rate/duration triggers remain somewhat sensitive during active communication and warrant wider deadbands in future tuning.
- **Split lighting/commit conditions:** Blocks #1–#4 ran in afternoon light (`c06bd6c`) and Blocks #5–#8 ran in dusk lighting with `Fill Light` (`e81d006`); results should be interpreted as an exploratory pilot benchmark, not a controlled clinical study.
- **Non-medical scope:** AuraVoice is an everyday communication aid and backup tool — **not** a medical, diagnostic, or emergency alert device.
