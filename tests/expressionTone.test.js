import test from 'node:test';
import assert from 'node:assert/strict';
import { ExpressionToneDetector } from '../src/detectors/expressionTone.js';
import {
  formatTextForTone,
  isLocalVoice,
  sortPreferredLocalVoices,
  SpeechController,
} from '../src/renderer/speech.js';

test('ExpressionToneDetector aggregates the 1s window BEFORE eye closure to prevent blink distortion', () => {
  const det = new ExpressionToneDetector({ windowMs: 1000, happyThreshold: 35, surpriseThreshold: 35 });

  // 1 second BEFORE eye closure (t = 4000..4950ms): user is clearly smiling (HAPPY = 88%)
  for (let t = 4000; t <= 4950; t += 50) {
    det.pushSample({ stable: true, scores: { HAPPY: 88, SURPRISE: 2, NEUTRAL: 8, SAD: 2 } }, t);
  }

  // User starts closing eyes at t = 5000ms
  det.markEyeCloseStart(5000);

  // During the 700ms eye closure (t = 5050..5700ms), face classifier distorts into SAD = 98%
  for (let t = 5050; t <= 5700; t += 50) {
    det.pushSample({ stable: true, scores: { HAPPY: 0, SURPRISE: 0, NEUTRAL: 2, SAD: 98 } }, t);
  }

  // Selection fires on eye reopen at t = 5750ms -> MUST reflect pre-blink Warm smile!
  const res = det.resolveForSelection(5750);
  assert.equal(res.tone, 'warm');
  assert.equal(res.source, 'auto');
  assert.equal(res.ready, true);
  assert.ok(res.scores.HAPPY >= 80);
});

test('ExpressionToneDetector maps SURPRISE to curious and resting SAD/NEUTRAL to calm', () => {
  const det = new ExpressionToneDetector();

  for (let t = 1000; t <= 1950; t += 50) {
    det.pushSample({ stable: true, scores: { HAPPY: 3, SURPRISE: 72, NEUTRAL: 20, SAD: 5 } }, t);
  }
  assert.equal(det.getToneAt(2000).tone, 'curious');

  det.reset();
  // Resting-face SAD bias observed in Phase 0 Test C safely maps to Calm
  for (let t = 1000; t <= 1950; t += 50) {
    det.pushSample({ stable: true, scores: { HAPPY: 1, SURPRISE: 4, NEUTRAL: 10, SAD: 85 } }, t);
  }
  const calmRes = det.getToneAt(2000);
  assert.equal(calmRes.tone, 'calm');
  assert.equal(calmRes.source, 'auto');
});

test('ExpressionToneDetector ignores unstable samples and supports Manual Tone Override', () => {
  const det = new ExpressionToneDetector();

  // Only unstable samples -> fallback_calm
  det.pushSample({ stable: false, scores: { HAPPY: 100, SURPRISE: 0, NEUTRAL: 0 } }, 1500);
  const unstableRes = det.getToneAt(2000);
  assert.equal(unstableRes.tone, 'calm');
  assert.equal(unstableRes.source, 'fallback_calm');
  assert.equal(unstableRes.ready, false);

  // Manual Override forces exact tone regardless of camera expression
  det.setManualOverride('curious');
  const manualRes = det.getToneAt(2000);
  assert.equal(manualRes.tone, 'curious');
  assert.equal(manualRes.source, 'manual');
  assert.equal(manualRes.ready, true);
});

test('formatTextForTone appends question inflection for Curious tone', () => {
  assert.equal(formatTextForTone('Thank you.', 'curious'), 'Thank you?');
  assert.equal(formatTextForTone('Could I have water?', 'curious'), 'Could I have water?');
  assert.equal(formatTextForTone('Thank you.', 'warm'), 'Thank you.');
  assert.equal(formatTextForTone('Thank you.', 'calm'), 'Thank you.');
});

test('SpeechController strictly prioritizes localService === true voices over remote cloud voices', () => {
  const voices = [
    { name: 'Google US English', lang: 'en-US', localService: false },
    { name: 'Microsoft David', lang: 'en-US', localService: true },
    { name: 'Microsoft Zira', lang: 'en-US', localService: true },
  ];

  assert.equal(isLocalVoice(voices[0]), false);
  assert.equal(isLocalVoice(voices[2]), true);

  const sorted = sortPreferredLocalVoices(voices);
  assert.equal(sorted[0].name, 'Microsoft Zira');
  assert.equal(sorted[1].name, 'Microsoft David');
  assert.equal(sorted[2].name, 'Google US English');

  const ctrl = new SpeechController();
  ctrl.voices = voices;
  // Even if someone asks for a remote voice name, local pool takes priority when local voices exist
  assert.equal(ctrl.resolveVoice('Google US English').localService, true);
  assert.equal(ctrl.resolveVoice('Microsoft David').name, 'Microsoft David');
});
