import test from "node:test";
import assert from "node:assert/strict";
import { makeScore, phrases } from "../src/score/phrases.mjs";
import { sampleRate } from "../src/signals/samples.mjs";
import {
  backingIsSilentAfterCue, buildCueDrill, cuePoints, cueTime, studentSignal
} from "../src/signals/cue.mjs";
import { gradeTake } from "../src/analysis/pitch.mjs";
import { cueCsv, summarizeCue } from "../src/review/results.mjs";
import { captureCueReview, cueRecordsKey, readCueJournal, saveCueReview } from "../src/session/practice.mjs";

const [willow, tide] = phrases;
const [first] = willow.takes;

function close(actual, expected, within) {
  assert.ok(Math.abs(actual - expected) < within, actual + " outside " + expected + " ± " + within);
}

test("cue points sit inside each sounding beat and rests carry no cue", () => {
  const score = makeScore(willow, 442);
  const cues = cuePoints(score, 0.5);
  assert.equal(cues[3], null); // rest beat
  close(cues[0], 0.3, 1e-9);   // 0.6 s beat, half is 0.3
  assert.ok(cues[0] > score[0].start && cues[0] < score[0].end);
  // Fraction is clamped so each side still holds an analysis frame.
  const extreme = cueTime(score[0], 5);
  assert.ok(extreme < score[0].end);
});

test("the target cue is truly silent at and after the cue point while beat length is kept", () => {
  const drill = buildCueDrill(willow, first, 442, { cueFraction: 0.5, clicks: false });
  const beatIndex = 0;
  const cue = drill.cues[beatIndex];
  const firstSilent = Math.round(cue * sampleRate);
  // Target backing is zero from the cue to the original (unchanged) beat end.
  assert.ok(drill.target.pcm.subarray(firstSilent,
    Math.round(drill.score[beatIndex].end * sampleRate)).every(v => v === 0));
  assert.ok(backingIsSilentAfterCue(drill, beatIndex));
  // And it still carries target energy before the cue.
  assert.ok(drill.target.pcm.subarray(0, firstSilent).some(v => v !== 0));
  // The mix keeps the full original duration.
  close(drill.mix.pcm.length / sampleRate, drill.score.at(-1).end, 1e-6);
});

test("scoring uses only post-cue student frames; the cued prefix stays as evidence", () => {
  const drill = buildCueDrill(willow, first, 442, { cueFraction: 0.5, driftCents: 0 });
  const { beats, track } = gradeTake(drill.student, drill.score, drill.cues);
  const beat = beats[0];
  // Only after-cue windows feed the score; the cued prefix stays as evidence.
  const scoredFrames = track.filter(f => f.beat === 0 && f.afterCue);
  const cuedEvidence = track.filter(f => f.beat === 0 && !f.afterCue);
  assert.ok(scoredFrames.length >= 1);
  assert.ok(scoredFrames.every(f => f.start >= beat.cue));
  assert.ok(cuedEvidence.length >= 1, "cued-prefix windows remain on the track");
  assert.ok(cuedEvidence.every(f => f.start < beat.cue));
  assert.ok(beat.cuedCoverage > 0, "cued-section evidence is still measured");
  assert.ok(beat.coverage > 0, "tail coverage is measured separately");
  close(beat.cents, first.offsets[0], 6);
});

test("a drifting tail is reflected in the score and stays near the offset while held", () => {
  const steady = buildCueDrill(willow, first, 442, { cueFraction: 0.25, driftCents: 0 });
  const drifted = buildCueDrill(willow, first, 442, { cueFraction: 0.25, driftCents: 45 });
  const steadyCents = gradeTake(steady.student, steady.score, steady.cues).beats[0].cents;
  const driftedCents = gradeTake(drifted.student, drifted.score, drifted.cues).beats[0].cents;
  assert.ok(driftedCents > steadyCents, "upward drift raises the tail cents");
  assert.ok(driftedCents - steadyCents > 10);
});

test("a beat left unvoiced after the cue is reported as missing, separate from a rest", () => {
  // tide-first has silent: [2]; rebuild a drill whose student omits beat 2.
  const take = tide.takes[0];
  const drill = buildCueDrill(tide, take, 438, { cueFraction: 0.5 });
  const { beats } = gradeTake(drill.student, drill.score, drill.cues);
  assert.equal(beats[2].status, "missing");
  assert.equal(beats[2].cents, null);
  assert.equal(beats[2].coverage, 0);
  assert.equal(beats[4].status, "rest"); // notated rest
  const summary = summarizeCue(beats);
  assert.ok(summary.missing >= 1);
  assert.equal(summary.expected, 5);
});

test("the full mix is silent in the backing after cue even though the student keeps singing", () => {
  const drill = buildCueDrill(willow, first, 442, { cueFraction: 0.5, clicks: true });
  // Clicks land only at each beat's onset; target tone is silent after cue.
  assert.ok(backingIsSilentAfterCue(drill, 1));
  const noClickDrill = buildCueDrill(willow, first, 442, { cueFraction: 0.5, clicks: false });
  assert.ok(backingIsSilentAfterCue(noClickDrill, 1));
  const cue = drill.cues[1];
  // Student voice still has energy after the cue (it does not stop).
  const from = Math.round(cue * sampleRate);
  const to = Math.round(drill.score[1].end * sampleRate);
  assert.ok(drill.student.pcm.subarray(from, to).some(v => Math.abs(v) > 0.05));
});

test("cue CSV marks the withdrawal second and keeps cued evidence coverage per beat", () => {
  const drill = buildCueDrill(willow, first, 442, { cueFraction: 0.5 });
  const { beats } = gradeTake(drill.student, drill.score, drill.cues);
  const record = captureCueReview({
    phrase: willow, take: first, reference: { hz: 442 },
    cueFraction: 0.5, driftCents: 0, clicks: true, focusBeat: 0, beats
  }, "r1", 1);
  const rows = cueCsv(record).trimEnd().split("\r\n");
  assert.equal(rows[0].split(",").slice(0, 9).join(","),
    "phrase,take,reference_a4_hz,beat,bar,pulse,start_seconds,cue_seconds,end_seconds");
  const firstRow = rows[1].split(",");
  assert.equal(firstRow[7], beats[0].cue.toFixed(4));
  assert.equal(Number(firstRow[10]), Number(beats[0].coverage.toFixed(3))); // tail_coverage
  assert.ok(Number(firstRow[11]) > 0);                    // cued_coverage evidence
  // Rest row has an empty cue cell.
  const restRow = rows[4].split(",");
  assert.equal(restRow[7], "");
  assert.equal(restRow[13], "rest");
});

test("cue reviews persist and reopen with cue seconds and both coverages", () => {
  const map = new Map();
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  const drill = buildCueDrill(willow, first, 442, { cueFraction: 0.75, driftCents: -40 });
  const beats = gradeTake(drill.student, drill.score, drill.cues).beats;
  const record = captureCueReview({
    phrase: willow, take: first, reference: { hz: 442 },
    cueFraction: 0.75, driftCents: -40, clicks: false, focusBeat: 2, beats
  }, crypto.randomUUID(), 1);
  saveCueReview(storage, record);
  const [reopened] = readCueJournal(storage);
  assert.equal(reopened.cueFraction, 0.75);
  assert.equal(reopened.driftCents, -40);
  assert.equal(reopened.clicks, false);
  assert.equal(reopened.focusBeat, 2);
  assert.ok(Number.isFinite(reopened.beats[0].cue));
  assert.ok(Number.isFinite(reopened.beats[0].cuedCoverage));
  assert.equal(map.has(cueRecordsKey), true);
  map.set(cueRecordsKey, "invalid");
  assert.throws(() => saveCueReview(storage, record));
});

test("student signal helper honors an externally supplied cue schedule", () => {
  const score = makeScore(willow, 442);
  const cues = cuePoints(score, 0.25);
  const student = studentSignal(willow, first, { cues, driftCents: 30 });
  assert.equal(student.sampleRate, sampleRate);
  const { beats } = gradeTake(student, score, cues);
  assert.equal(beats[3].status, "rest");
  assert.ok(beats[0].cents !== null);
});
