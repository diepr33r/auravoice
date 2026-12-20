# AuraVoice — 110-Second Live Demo Video Script (`1:50`)

**Challenge:** Presage SmartSpectra SDK Challenge: Round Two  
**Target Length:** `1:50` (`110 s`) · **Resolution:** `1280×800` (or `1920×1080` canvas) · **Mode:** **100% Real Live Webcam** (never substitute Mock Mode for Live footage)  
**Scope Notice:** Everyday hands-free communication aid · Not a medical or diagnostic device · Not an emergency alarm.

---

## 1. Pre-Filming Setup Checklist (OBS Studio / Clipchamp)

### Lighting & Environment
- [ ] Place a soft front light behind the monitor (no window/lamp directly behind your head).
- [ ] Set laptop display brightness to **`100%`** (enables natural front illumination and makes **Screen Fill Light** visibly effective if toggled).
- [ ] Sit upright with **head + upper chest clearly inside the webcam frame** so SmartSpectra's `Full Vitals Mode` locks `breathing`, `pulse`, and `HRV` cleanly (zero `kChestNotVisible` warnings).
- [ ] Close unrelated apps/notifications and set Windows **Do Not Disturb** ON.
- [ ] Keep both hands visibly free (resting on desk edge or raised slightly during hands-free selections) so judges immediately see zero mouse/keyboard input.

### OBS Studio / Clipchamp Capture Setup
- [ ] **Canvas / Output:** `1280×720` or `1920×1080`, `30 fps`, H.264 MP4 (`>= 6 Mbps`).
- [ ] **Source 1 — Window Capture:** `AuraVoice` Electron window (`1280×800`, scaled cleanly to fill frame without cropping top bar or privacy footer).
- [ ] **Source 2 — Picture-in-Picture Camera (optional external phone/second cam or corner webcam crop):** Shows **both hands visibly off mouse/keyboard** in a small corner box that does **not** cover the **Bio-HUD**, **Listener Banner**, or bottom privacy footer.
- [ ] **Audio — Desktop Audio:** Active so viewers clearly hear:
  - Local OS **Microsoft Zira** speech output (`localService === true`)
  - Soft **Ready tick** (`440 → 587 Hz`) played once when eye hold reaches `100%`
  - Optional F7 room attention bell (if demonstrated in B-roll)
- [ ] **Warmup Handling (Be 100% Honest):** `Full Vitals Mode` takes `~60–75 s` to lock all vitals (`pulse ~13–20 s`, `breathing ~32–45 s`, `HRV ~67–74 s`). Record continuously during live warmup, then either:
  - Apply **`4× speedup`** with an explicit caption: *"4× speedup during ~75s SmartSpectra Full Vitals warmup"*, **OR**
  - Place a clean cut with a visible elapsed-time badge (`t = 0:08 → t = 1:15`, labeled *"After 75s real SDK warmup"*). Never hide or fake warmup with Mock Mode.
- [ ] **Privacy Pre-Check:** Verify `.env` is closed, no API key is on screen, and no Windows username path appears in any browser/terminal overlay.

---

## 2. Six-Scene Second-by-Second Shot List (`0:00 → 1:50`)

| Scene | Time | Duration | On-Screen Action (Live Webcam) | Voiceover / Key Proof Point |
| :---: | :---: | :---: | :--- | :--- |
| **1. Consent & Setup** | `0:00–0:15` | `15 s` | App opens on **F1 Camera Consent** (`CAMERA OFF`). Briefly hover over the 4 transparency cards (`Signals Read`, `Zero Video Saved`, `enableTelemetry: false`, `Pause & Delete Anytime`) and 3-part footer. Select **Full Vitals — Face + Breathing + Cardio**, click **I Agree — Start Live Camera**. | Camera starts completely OFF. One local `@smartspectra/node-sdk` pipeline (`enableTelemetry: false`, zero video saved, zero cloud AI). Everyday communication aid — not a medical or diagnostic device, not an emergency alarm. |
| **2. Hands-Free 3×3 Board** | `0:15–0:38` | `23 s` | Show both hands clearly off mouse/keyboard. Let natural blinks pass (ignored). When the teal `.scan-active` frame reaches **`I'm thirsty`**, hold eyes closed **`0.70 s`** until the circular SVG arc fills and the soft *Ready tick* chimes, then reopen. Full-width Listener Banner displays `"I am thirsty. Could I have some water?"` while Microsoft Zira speaks locally. | Zero expensive eye-tracker needed. 6-point EAR from SmartSpectra's 478 landmarks separates brief natural blinks from deliberate `0.70 s` AAC holds, with instant local speech and listener readout. |
| **3. Tone Cue & 3s Pause** | `0:38–0:55` | `17 s` | **Shot 3A (`0:38–0:47`):** Smile for ~1 second *before* closing eyes on **`Thank you`** → Listener Banner tags **`Warm`** (`1s pre-blink expression`). Briefly click **`Tone cue: Calm`** pill to show 1-click manual override for limited facial movement.<br/>**Shot 3B (`0:47–0:55`):** Hold eyes closed **`3.0 s`** to pause scanning (`PAUSED` banner), then hold `3.0 s` again to resume cleanly. | Pre-closure expression anchoring reads resting intent *before* blink motion distorts the face. Manual override locks `Calm` anytime, and a `3.0 s` hold pauses or resumes hands-free. |
| **4. Live Bio-HUD & Comfort Pace** | `0:55–1:18` | `23 s` | Toggle **`Bio-HUD`** ON *(with honest `4× speedup` or timestamp badge if jumping past the ~75 s live vitals warmup)*. Hold shot clearly on right sidebar showing all **5 `READY` badges** (`EAR`, `Expr`, `Breath`, `Pulse`, `HRV`), live **EAR** & **Breathing wave (`upperTrace`)**, diagnostic line (`Live EAR · Open · Close Thr · SDK Blink · Light`), and plain-language **`Comfort Pace`** explanation easing scan (`1.2 s–3.0 s`) & hold (`<= 0.85 s`). Click **`Fixed Pace`** to show instant manual lock, then switch back. | **Core closed-loop differentiator:** Presage signals don't just sit on a dashboard — they actively pace scanning speed and hold margin based on selection-difficulty proxies (blink-timing shift, Undo clusters, breathing steadiness, and slow session drift). Non-ready signals are strictly excluded, never faked. |
| **5. Spelling, Lighting & AAA** | `1:18–1:35` | `17 s` | **Shot 5A (`1:18–1:25`):** Select **`Spell`** → F8 offline **1,733-word** Row-Column Spelling Board (`Wa` → shows `water`, `wait`, `warm`, `wash`, `walk`).<br/>**Shot 5B (`1:25–1:31`):** Cycle **`Fill Light`** (`Off → Soft → Bright Ring`) and press **`Enter`** once to demonstrate zero-light Single-Switch fallback (`trigger: 'single_switch'`).<br/>**Shot 5C (`1:31–1:35`):** Open **Settings** and flip **High Contrast Mode (WCAG AAA)** ON. | Built for real rooms and postures: offline spelling, 2-level screen Fill Light + Quick Tune (5 s) + 0-lux Single-Switch (`Enter`), Relaxed Face-Only mode, and WCAG AAA High Contrast. |
| **6. Validation & End Card** | `1:35–1:50` | `15 s` | Flash `docs/charts/ab-results.svg` cleanly (or overlay card) showing:<br/>• **N=1 Self-Benchmark (200 live trials, ABBA/BAAB):** Error `17% → 15%`, Undos `3 → 0`, Avg Time `8.56 s → 9.39 s`<br/>• **3-Arm Uncached Replay Ablation (2,395 frames):** `+43 ms` avg / `+371 ms` peak scan easing, `82.6%` Vitals Active vs `0%` Face-Only.<br/>Quick cut showing **`Delete All Data (F6)`** button in Settings, then clean dark-graphite end card with repo URL & non-medical scope line. | Honest N=1 pilot data, reproducible 3-arm ablation, 48/48 passing automated tests, and full local data control. MIT open source — judges can test immediately via `npm run start:mock`. |

---

## 3. Suggested Subtitle & Audio Notes
- Load `docs/demo-subtitles.srt` directly into YouTube Studio (or Clipchamp / OBS burn-in) so captions match every scene millisecond-for-millisecond.
- Place captions cleanly **above the bottom privacy footer** or at top-center during Scene 4 so viewers can still read `0 video frames · Telemetry off` and the live Bio-HUD diagnostics.
- Keep background music off (or `<= -24 dB`) so Microsoft Zira TTS and the soft *Ready tick* remain crystal clear.

---

## 4. Post-Recording Judge Verification Checklist

Before uploading to YouTube / Vimeo and embedding in DEV.to, verify all 8 items:

1. [ ] **Total runtime <= `2:00`** (target `1:45–1:55`).
2. [ ] **Real live webcam proven:** `CAMERA LIVE (LOCAL RAM)` LED visible in Scenes 1–4, real EAR/breathing waveforms moving live, **not** Mock Mode disguised as Live.
3. [ ] **Hands visibly free** during at least the `0.70 s` phrase selection and `3.0 s` pause hold.
4. [ ] **Audio is crisp:** local TTS `"I am thirsty..."`, `"Thank you..."`, and the soft *Ready tick* are audible without clipping or background hiss.
5. [ ] **Subtitles synced & unobstructed:** `docs/demo-subtitles.srt` aligns with all 6 scenes and does **not** obscure the Bio-HUD waveforms, `READY` badges, or footer privacy line.
6. [ ] **Zero secrets or personal info:** no `.env`, no API key, no personal Windows username path, no unrelated browser tabs.
7. [ ] **Honest warmup & N=1 disclosure:** if the ~75 s Full Vitals warmup is sped up or cut, the speed/time label is clearly visible; Phase 4 benchmark is explicitly labeled `N=1 self-benchmark`.
8. [ ] **100% non-medical & non-emergency copy:** no claim of medical diagnosis, clinical monitoring, or emergency alerting anywhere in speech, captions, or end card.
