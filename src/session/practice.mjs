import { phrases } from "../score/phrases.mjs";

export const initialReference = Object.freeze({ hz: 440, backgroundId: null, frames: 0 });
export const recordsKey = "pitchloom.reviews.v1";
export const cueRecordsKey = "pitchloom.cueReviews.v1";

export function catalogSelection(phraseId, takeId) {
  const phrase = phrases.find(item => item.id === phraseId);
  const take = phrase?.takes.find(item => item.id === takeId);
  return take ? { phrase, take } : null;
}

export function captureReview({ phrase, take, reference, focusBeat, beats }, id, savedAt) {
  return {
    id,
    savedAt,
    phraseId: phrase.id,
    takeId: take.id,
    reference: { ...reference },
    focusBeat,
    beats: beats.map(beat => ({ ...beat }))
  };
}

export function readJournal(storage) {
  const raw = storage.getItem(recordsKey);
  if (raw === null) return [];
  const entries = JSON.parse(raw);
  const validBeat = beat => beat && Number.isInteger(beat.index) &&
    ["start", "end", "coverage"].every(key => Number.isFinite(beat[key])) &&
    ["targetHz", "cents"].every(key => beat[key] === null || Number.isFinite(beat[key]));
  const valid = record => record && typeof record.id === "string" &&
    Number.isFinite(record.savedAt) && Number.isFinite(record.reference?.hz) &&
    record.reference.hz > 0 && Number.isInteger(record.focusBeat) &&
    Array.isArray(record.beats) && record.beats.length > 0 && record.beats.every(validBeat);
  if (!Array.isArray(entries) || !entries.every(valid)) {
    throw new Error("本机记录格式无法读取");
  }
  return entries;
}

export function saveReview(storage, record) {
  const next = [record, ...readJournal(storage)];
  storage.setItem(recordsKey, JSON.stringify(next));
  return next;
}

// A cue review snapshots the withdrawal setup (fraction, drift, clicks) plus
// the per-beat cue seconds and both coverages, so a saved drill can be
// reopened with its cued-section evidence and tail-only score intact.
export function captureCueReview(view, id, savedAt) {
  return {
    id,
    savedAt,
    kind: "cue",
    phraseId: view.phrase.id,
    takeId: view.take.id,
    reference: { ...view.reference },
    cueFraction: view.cueFraction,
    driftCents: view.driftCents,
    clicks: view.clicks,
    focusBeat: view.focusBeat,
    beats: view.beats.map(beat => ({ ...beat }))
  };
}

const validCueBeat = beat => beat && Number.isInteger(beat.index) &&
  ["start", "end", "coverage", "cuedCoverage"].every(key => Number.isFinite(beat[key])) &&
  ["targetHz", "cents"].every(key => beat[key] === null || Number.isFinite(beat[key])) &&
  (beat.cue === null || Number.isFinite(beat.cue));

const validCueRecord = record => record && record.kind === "cue" &&
  typeof record.id === "string" && Number.isFinite(record.savedAt) &&
  Number.isFinite(record.reference?.hz) && record.reference.hz > 0 &&
  Number.isFinite(record.cueFraction) && Number.isInteger(record.focusBeat) &&
  Array.isArray(record.beats) && record.beats.length > 0 && record.beats.every(validCueBeat);

export function readCueJournal(storage) {
  const raw = storage.getItem(cueRecordsKey);
  if (raw === null) return [];
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries) || !entries.every(validCueRecord)) {
    throw new Error("撤提示记录格式无法读取");
  }
  return entries;
}

export function saveCueReview(storage, record) {
  const next = [record, ...readCueJournal(storage)];
  storage.setItem(cueRecordsKey, JSON.stringify(next));
  return next;
}
