import { buildCueDrill, backingIsSilentAfterCue } from "../signals/cue.mjs";
import { gradeTake } from "../analysis/pitch.mjs";
import { cueCsv, summarizeCue } from "../review/results.mjs";
import { drawTrace } from "../review/plot.mjs";
import { captureCueReview, catalogSelection, readCueJournal, saveCueReview } from "../session/practice.mjs";

const $ = id => document.getElementById(id);
const formatCents = value => value === null ? "—" : (value > 0 ? "+" : "") + value.toFixed(1) + " ¢";
const formatHz = value => value.toFixed(2) + " Hz";

// Self-contained cue-withdrawal workbench. It reuses the same Transport as
// the main review (passed in) but keeps its own drill state and journal.
export function openCueBench({ player, referenceOf, selectionOf }) {
  const state = {
    cueFraction: 0.5,
    driftCents: 0,
    clicks: true,
    focusBeat: 0,
    drill: null,
    beats: [],
    track: [],
    saved: null,
    journal: [],
    playTime: null
  };

  const announce = message => { $("cue-position").textContent = message; };

  function currentCues() {
    return state.drill?.cues ?? null;
  }

  function build() {
    player.stop();
    state.saved = null;
    const { phrase, take } = selectionOf();
    const reference = referenceOf();
    state.phrase = phrase;
    state.take = take;
    state.cueFraction = Number($("cue-fraction").value);
    state.driftCents = Number($("cue-drift").value);
    state.clicks = $("cue-clicks").checked;
    state.drill = buildCueDrill(phrase, take, reference.hz, {
      cueFraction: state.cueFraction,
      driftCents: state.driftCents,
      clicks: state.clicks
    });
    // The score uses the *student* signal: only the un-cued tail is graded,
    // so the target cue (silent there anyway) and clicks cannot enter it.
    const graded = gradeTake(state.drill.student, state.drill.score, state.drill.cues);
    state.track = graded.track;
    state.beats = graded.beats;
    state.focusBeat = Math.max(0, Math.min(state.focusBeat, state.beats.length - 1));
    render();
  }

  function render() {
    renderCards();
    renderPlot();
    renderSummary();
    for (const id of ["cue-fraction", "cue-drift", "cue-clicks", "cue-build", "cue-save"]) {
      $(id).disabled = Boolean(state.saved);
    }
    $("cue-back").hidden = !state.saved;
  }

  function renderSummary() {
    const summary = summarizeCue(state.beats);
    const driftText = state.driftCents === 0 ? "尾音保持" :
      "尾音漂移 " + (state.driftCents > 0 ? "+" : "") + state.driftCents + " ¢";
    $("cue-summary").textContent =
      state.phrase.name + " · " + state.take.name + " · 每拍 " +
      Math.round(state.cueFraction * 100) + "% 处撤提示 · " + driftText +
      " · 撤后 " + summary.within + "/" + summary.expected +
      " 拍在 ±15 ¢ 内 · 缺唱 " + summary.missing + " 拍";
  }

  function statusText(beat) {
    if (beat.status === "rest") return "休止";
    if (beat.status === "missing") return "缺唱";
    return formatCents(beat.cents);
  }

  function renderCards() {
    const host = $("cue-beat-cards");
    host.replaceChildren(...state.beats.map(beat => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "beat";
      button.dataset.beat = beat.index;
      button.dataset.missing = String(beat.status === "missing");
      button.dataset.far = String(beat.cents !== null && Math.abs(beat.cents) > 15);
      button.setAttribute("aria-pressed", String(beat.index === state.focusBeat));
      const title = document.createElement("small");
      title.textContent = beat.bar + "." + beat.number + " 拍 · " + beat.label;
      const value = document.createElement("strong");
      value.textContent = statusText(beat);
      const cueLine = document.createElement("small");
      cueLine.textContent = beat.cue === null ? "无提示（休止）" :
        "撤于 " + beat.cue.toFixed(2) + " s · 前段覆盖 " + Math.round(beat.cuedCoverage * 100) + "%";
      button.append(title, value, cueLine);
      return button;
    }));
    const beat = state.beats[state.focusBeat];
    if (beat) {
      $("cue-selected").textContent = "已选 " + beat.bar + "." + beat.number + " 拍 · " +
        beat.start.toFixed(2) + "–" + beat.end.toFixed(2) + " s · " +
        (beat.targetHz === null ? "休止拍" : "目标 " + formatHz(beat.targetHz)) +
        (beat.cue === null ? "" : " · 撤提示 " + beat.cue.toFixed(2) + " s") +
        " · 撤后发声覆盖 " + Math.round(beat.coverage * 100) + "%" +
        " · 前段覆盖 " + Math.round(beat.cuedCoverage * 100) + "%";
    }
  }

  function renderPlot() {
    drawTrace($("cue-trace"), state.beats, state.track, state.focusBeat, state.playTime, currentCues());
  }

  function markPosition(time) {
    state.playTime = time;
    renderPlot();
    $("cue-position").textContent = time === null ? "" : time.toFixed(2) + " s";
  }

  function play(signal, start, end) {
    player.play(signal, start, end, markPosition)
      .catch(() => announce("音频输出不可用，可以重试或查看逐拍数值。"));
  }

  function renderJournal() {
    const list = $("cue-journal");
    if (!state.journal.length) {
      const empty = document.createElement("li");
      empty.textContent = "还没有保存的撤提示复听点。";
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...state.journal.map(record => {
      const item = document.createElement("li");
      const selection = catalogSelection(record.phraseId, record.takeId);
      const text = document.createElement("span");
      text.textContent = (selection ? selection.phrase.name + " · " + selection.take.name : "录音已不可用") +
        " · 撤于 " + Math.round(record.cueFraction * 100) + "% · A4 " + formatHz(record.reference.hz) +
        " · " + new Date(record.savedAt).toLocaleString("zh-CN");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "打开复听";
      button.disabled = !selection || !record.beats[record.focusBeat];
      button.addEventListener("click", () => openSaved(record, selection));
      item.append(text, button);
      return item;
    }));
  }

  // Reopen a saved drill: rebuild the identical audio from the stored setup
  // and restore the saved per-beat tail scores and cue evidence.
  function openSaved(record, selection) {
    player.stop();
    state.saved = record;
    state.phrase = selection.phrase;
    state.take = selection.take;
    state.cueFraction = record.cueFraction;
    state.driftCents = record.driftCents;
    state.clicks = record.clicks;
    state.focusBeat = record.focusBeat;
    $("cue-fraction").value = String(record.cueFraction);
    $("cue-drift").value = String(record.driftCents);
    $("cue-clicks").checked = Boolean(record.clicks);
    state.drill = buildCueDrill(state.phrase, state.take, record.reference.hz, {
      cueFraction: record.cueFraction, driftCents: record.driftCents, clicks: record.clicks
    });
    state.track = gradeTake(state.drill.student, state.drill.score, state.drill.cues).track;
    state.beats = record.beats;
    render();
  }

  function viewForCapture() {
    return {
      phrase: state.phrase,
      take: state.take,
      reference: referenceOf(),
      cueFraction: state.cueFraction,
      driftCents: state.driftCents,
      clicks: state.clicks,
      focusBeat: state.focusBeat,
      beats: state.beats
    };
  }

  $("cue-fraction").addEventListener("change", build);
  $("cue-drift").addEventListener("change", build);
  $("cue-clicks").addEventListener("change", build);
  $("cue-build").addEventListener("click", build);
  $("cue-back").addEventListener("click", () => { state.saved = null; build(); });
  $("cue-stop").addEventListener("click", () => player.stop());
  $("cue-play-mix").addEventListener("click", () => play(state.drill.mix, 0));
  $("cue-play-tail").addEventListener("click", () => play(state.drill.student, 0));
  $("cue-play-beat").addEventListener("click", () => {
    const beat = state.beats[state.focusBeat];
    play(state.drill.mix, beat.start, beat.end);
  });
  // Cued-section evidence: play only the still-cued prefix [start, cue) from
  // the full mix, so the earlier (excluded-from-score) section stays audible.
  $("cue-play-cued").addEventListener("click", () => {
    const beat = state.beats[state.focusBeat];
    if (beat.cue === null) { announce("休止拍没有前段证据。"); return; }
    play(state.drill.mix, beat.start, beat.cue);
  });
  $("cue-beat-cards").addEventListener("click", event => {
    const button = event.target.closest("[data-beat]");
    if (!button) return;
    state.focusBeat = Number(button.dataset.beat);
    renderCards();
    markPosition(state.playTime);
  });
  $("cue-save").addEventListener("click", () => {
    const record = captureCueReview(viewForCapture(), crypto.randomUUID(), Date.now());
    try {
      state.journal = saveCueReview(localStorage, record);
      renderJournal();
      announce("已保存撤提示复听点。");
    } catch {
      announce("无法写入本机记录，可以下载撤提示 CSV。");
    }
  });
  $("cue-download").addEventListener("click", () => {
    const record = captureCueReview(viewForCapture(), "", 0);
    const url = URL.createObjectURL(new Blob([cueCsv(record)], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pitchloom-cue-" + record.takeId + ".csv";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  window.addEventListener("resize", renderPlot);

  try {
    state.journal = readCueJournal(localStorage);
  } catch {
    announce("撤提示本机记录暂时无法读取。");
  }
  build();
  renderJournal();

  return {
    // Test/debug hook used by the browser check.
    backingSilent: beatIndex => backingIsSilentAfterCue(state.drill, beatIndex),
    rebuild: build
  };
}
