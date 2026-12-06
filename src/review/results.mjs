export function summarize(beats, tolerance = 15) {
  const sounded = beats.filter(beat => beat.targetHz !== null);
  const measured = sounded.filter(beat => beat.cents !== null);
  return {
    within: measured.filter(beat => Math.abs(beat.cents) <= tolerance).length,
    measured: measured.length,
    expected: sounded.length
  };
}

// Cue drills are scored only on the un-cued tail. Missing target beats (no
// voiced student frame after the cue) are reported separately from rests.
export function summarizeCue(beats, tolerance = 15) {
  const base = summarize(beats, tolerance);
  const cued = beats.filter(beat => beat.cue !== null && beat.cue !== undefined);
  return {
    ...base,
    cuedBeats: cued.length,
    missing: beats.filter(beat => beat.status === "missing").length
  };
}

export function compareBeats(current, previous) {
  const previousByIndex = new Map(previous.map(beat => [beat.index, beat]));
  return current.map(beat => {
    const other = previousByIndex.get(beat.index);
    return {
      index: beat.index,
      otherCents: other?.cents ?? null,
      difference: beat.cents === null || other?.cents == null ? null : beat.cents - other.cents
    };
  });
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function reviewCsv(record) {
  const header = [
    "phrase", "take", "reference_a4_hz", "beat", "bar", "pulse",
    "start_seconds", "end_seconds", "target_hz", "coverage", "cents", "status", "focus"
  ];
  const rows = record.beats.map(beat => [
    record.phraseId, record.takeId, record.reference.hz.toFixed(3), beat.index + 1, beat.bar,
    beat.number, beat.start.toFixed(4), beat.end.toFixed(4),
    beat.targetHz?.toFixed(3), beat.coverage.toFixed(3), beat.cents?.toFixed(1),
    beat.status, beat.index === record.focusBeat ? "yes" : ""
  ]);
  return [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

// Cue-withdrawal export. Adds the cue position and the cued-section coverage
// so the withdrawal point is visible in every per-beat row while the cued
// evidence (cued_coverage) stays reviewable. Rests carry no cue.
export function cueCsv(record) {
  const header = [
    "phrase", "take", "reference_a4_hz", "beat", "bar", "pulse",
    "start_seconds", "cue_seconds", "end_seconds", "target_hz",
    "tail_coverage", "cued_coverage", "cents", "status", "focus"
  ];
  const rows = record.beats.map(beat => [
    record.phraseId, record.takeId, record.reference.hz.toFixed(3), beat.index + 1, beat.bar,
    beat.number, beat.start.toFixed(4), beat.cue?.toFixed(4), beat.end.toFixed(4),
    beat.targetHz?.toFixed(3), beat.coverage.toFixed(3), beat.cuedCoverage.toFixed(3),
    beat.cents?.toFixed(1), beat.status, beat.index === record.focusBeat ? "yes" : ""
  ]);
  return [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
