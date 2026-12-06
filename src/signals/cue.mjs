import { makeScore } from "../score/phrases.mjs";
import { sampleRate } from "./samples.mjs";

// Cue-withdrawal long-note drills.
//
// A drill mixes two layers over the original beat grid:
//   - a student voice that keeps sounding for the whole beat, including after
//     the cue is removed (optionally drifting once the cue is gone);
//   - a target cue that plays the beat's target pitch and is forced to true
//     digital silence at a configurable cue point, while the beat keeps its
//     original length.
// The click layer (metronome) stays optional so "silent after cue" can mean
// an actually silent backing track when it is off.

function noiseFrom(seed) {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2147483648 - 1;
  };
}

function fade(elapsed, duration, attack, release) {
  return Math.max(0, Math.min(1, elapsed / attack, (duration - elapsed) / release));
}

// Seconds of the cue point inside one beat. A null/undefined fraction uses
// half of the beat. The point is clamped so both the cued and the un-cued
// sections contain at least one analysis frame.
export function cueTime(beat, fraction) {
  const duration = beat.end - beat.start;
  const ratio = fraction === null || fraction === undefined || !Number.isFinite(fraction)
    ? 0.5
    : Math.min(0.9, Math.max(0.1, fraction));
  return beat.start + ratio * duration;
}

// Per-beat cue points for a score. `cueFraction` may be a global ratio or a
// Map keyed by beat index; rests never carry a cue.
export function cuePoints(score, cueFraction = 0.5) {
  return score.map(beat => {
    if (beat.targetHz === null) return null;
    const fraction = cueFraction instanceof Map
      ? cueFraction.get(beat.index)
      : cueFraction;
    return cueTime(beat, fraction ?? 0.5);
  });
}

function blankBuffer(score) {
  return new Float32Array(Math.ceil(score.at(-1).end * sampleRate));
}

// Student voice over the whole beat. The steady (cued) portion follows the
// take's signed cent offset with vibrato; after the cue point an optional
// linear drift (cents) grows across the tail so an unsupported note can
// visibly wander once the target cue is gone.
export function studentSignal(phrase, take, { cues, driftCents = 0 } = {}) {
  const score = makeScore(phrase, take.recordedA4);
  const pcm = blankBuffer(score);
  const noise = noiseFrom(7211 + take.id.length);
  for (let frame = 0; frame < pcm.length; frame++) pcm[frame] = 0.004 * noise();
  for (const beat of score) {
    if (beat.targetHz === null || take.silent?.includes(beat.index)) continue;
    const from = beat.start + 0.024;
    const to = beat.end - 0.047;
    const basePitch = beat.targetHz * 2 ** (take.offsets[beat.index] / 1200);
    const cue = cues?.[beat.index] ?? cueTime(beat, 0.5);
    let phase = 0;
    for (let frame = Math.ceil(from * sampleRate); frame < Math.ceil(to * sampleRate); frame++) {
      const t = frame / sampleRate - from;
      const tailSeconds = Math.max(0, frame / sampleRate - cue);
      const tailSpan = Math.max(0.001, to - cue);
      const drift = driftCents * Math.min(1, tailSeconds / tailSpan);
      const vibratoCents = 6 * Math.sin(2 * Math.PI * 5 * t);
      phase += 2 * Math.PI * basePitch * 2 ** ((vibratoCents + drift) / 1200) / sampleRate;
      const envelope = fade(t, to - from, 0.045, 0.051);
      pcm[frame] += envelope * (0.30 * Math.sin(phase) +
        0.10 * Math.sin(2 * phase + 0.3) + 0.045 * Math.sin(3 * phase + 0.1));
    }
  }
  return { pcm, sampleRate };
}

// Target cue layer. Every sample at or after the cue point is forced to zero,
// so the backing is genuinely silent there rather than faded into the mix.
export function cueTargetSignal(score, cues) {
  const pcm = blankBuffer(score);
  for (const beat of score) {
    if (beat.targetHz === null) continue;
    const cue = cues[beat.index] ?? cueTime(beat, 0.5);
    const first = Math.ceil(beat.start * sampleRate);
    const last = Math.min(pcm.length, Math.round(cue * sampleRate));
    for (let frame = first; frame < last; frame++) {
      const t = frame / sampleRate - beat.start;
      const duration = cue - beat.start;
      pcm[frame] += 0.20 * Math.sin(2 * Math.PI * beat.targetHz * t) *
        fade(t, duration - 0.04, 0.025, 0.03);
    }
  }
  return { pcm, sampleRate };
}

// Metronome clicks are a separate layer so the target can be fully silent
// after the cue while clicks still mark the unchanged beat boundaries.
export function cueClickSignal(score, cues) {
  const pcm = blankBuffer(score);
  for (const beat of score) {
    const accent = beat.number === 1 ? 1300 : 860;
    const last = Math.ceil(beat.end * sampleRate);
    for (let frame = Math.ceil(beat.start * sampleRate); frame < last; frame++) {
      const t = frame / sampleRate - beat.start;
      if (t < 0.04) {
        pcm[frame] += 0.25 * Math.sin(2 * Math.PI * accent * t) * fade(t, 0.04, 0.003, 0.035);
      }
    }
  }
  return pcm;
}

function mixInto(pcm, layer, gain = 1) {
  for (let frame = 0; frame < pcm.length; frame++) pcm[frame] += gain * layer[frame];
}

// Build the complete drill: student voice + target cue (+ optional clicks),
// alongside the isolated layers used for review and evidence playback.
export function buildCueDrill(phrase, take, referenceHz, {
  cueFraction = 0.5, driftCents = 0, clicks = true
} = {}) {
  const score = makeScore(phrase, referenceHz);
  const cues = cuePoints(score, cueFraction);
  const student = studentSignal(phrase, take, { cues, driftCents });
  const target = cueTargetSignal(score, cues);
  const pcm = new Float32Array(student.pcm.length);
  mixInto(pcm, student.pcm);
  mixInto(pcm, target.pcm);
  if (clicks) mixInto(pcm, cueClickSignal(score, cues));
  return {
    score,
    cues,
    student,
    target,
    clicks: clicks ? { pcm: cueClickSignal(score, cues), sampleRate } : null,
    mix: { pcm, sampleRate }
  };
}

// True when the backing (target, and clicks when present) has no energy
// between the cue point and that beat's original end. Used by tests and the
// review UI. Later beats' onset clicks are outside this range.
export function backingIsSilentAfterCue(drill, beatIndex) {
  const beat = drill.score[beatIndex];
  const cue = drill.cues[beatIndex];
  if (cue === null || cue === undefined) return true;
  const first = Math.round(cue * sampleRate);
  const last = Math.round(beat.end * sampleRate);
  const layers = [drill.target.pcm];
  if (drill.clicks) layers.push(drill.clicks.pcm);
  return layers.every(pcm => pcm.subarray(first, last).every(value => value === 0));
}
