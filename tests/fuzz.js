// 隨機資料跑所有 render 函式與 store 操作，輸出不可有 undefined / NaN / [object Object] / null，也不可拋錯
const { load, suite } = require("./harness");
const T = suite("fuzz");
const { run, ctx } = load();

let seed = 7;
function rnd(){ seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
const pickOne = a => a[Math.floor(rnd() * a.length)];
const WEIRD = ["", " ", "臥推", "<script>alert(1)</script>", "&amp;\"'<>", "🏋️‍♂️💪", "x".repeat(300), null, undefined, 123, {}, [], true, "-5", "abc", "1e9"];
const NUMS = [null, undefined, "", 0, -1, 2.5, 60, 1e9, NaN, "80", "abc", -20, 0.333333, Infinity, true];

function randSet(){ return { id: pickOne([undefined, "s" + Math.floor(rnd() * 50)]), w: pickOne(NUMS), r: pickOne(NUMS), t: pickOne(NUMS), d: pickOne(NUMS), kind: pickOne(["n", "w", "d", "x", null]), rpe: pickOne(NUMS), done: pickOne([true, false, "yes"]) }; }
function randData(exIds){
  const exercises = Array.from({ length: Math.floor(rnd() * 8) }, (_, i) => ({ id: pickOne(["c" + i, undefined, "b-bench"]), name: pickOne(WEIRD), en: pickOne(WEIRD), note: pickOne(WEIRD), pin: pickOne([true, false, "y"]), ord: pickOne(NUMS), part: pickOne(["chest", "legs", "zzz", null]), type: pickOne(["wr", "bw", "time", "dist", "bad"]), hidden: pickOne([true, false]), created: pickOne(NUMS), updated: pickOne(NUMS) }));
  const ids = exIds.concat(exercises.map(x => x.id)).concat(["nope", null]);
  const workouts = Array.from({ length: Math.floor(rnd() * 25) }, (_, i) => ({
    id: pickOne(["w" + i, undefined, "w0"]), date: pickOne(["2026-11-0" + (1 + (i % 9)), "2026-13-01", "", null, "2026-12-04", 5]),
    start: pickOne(NUMS), end: pickOne(NUMS), memo: pickOne(WEIRD), created: pickOne(NUMS), updated: pickOne(NUMS),
    entries: pickOne([null, "x", Array.from({ length: Math.floor(rnd() * 6) }, () => ({ id: pickOne([undefined, "e" + Math.floor(rnd() * 9)]), exId: pickOne(ids), assist: pickOne([true, false]), memo: pickOne(WEIRD), target: pickOne([null, undefined, { lo: 8, hi: 12 }, { lo: pickOne(NUMS), hi: pickOne(NUMS) }, "x"]), sets: pickOne([null, Array.from({ length: Math.floor(rnd() * 7) }, randSet)]) }))])
  }));
  const templates = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => ({ id: pickOne(["t" + i, undefined]), name: pickOne(WEIRD), items: pickOne([null, Array.from({ length: Math.floor(rnd() * 6) }, () => ({ exId: pickOne(ids), sets: pickOne(NUMS), lo: pickOne(NUMS), hi: pickOne(NUMS) }))]), created: pickOne(NUMS), updated: pickOne(NUMS) }));
  const bodyweights = Array.from({ length: Math.floor(rnd() * 12) }, (_, i) => ({ date: pickOne(["2026-12-0" + (1 + (i % 9)), "2026-11-15", "bad", null]), w: pickOne([70, 72.5, "71", -1, null, 1e6, 65.25]), updated: pickOne(NUMS) }));
  return { schema: pickOne([1, 2, 3, undefined, "1"]), bodyweights: pickOne([bodyweights, bodyweights, null, "x"]), templates: pickOne([templates, templates, null, "x"]), exercises: pickOne([exercises, null, "x"]), workouts: pickOne([workouts, workouts, null]), active: pickOne(["w0", "w1", null, 5]), settings: pickOne([{ unit: pickOne(["kg", "lb", "st"]), step: pickOne([2.5, 5, 3, "x"]), lastBackup: pickOne(NUMS) }, null, "x"]) };
}

const BAD = /undefined|NaN|\[object Object\]|\bnull\b/;
const exIds = run("BUILTIN.map(b => 'b-' + b[0])");
const renders = ["renderTabs()", "renderNotices()", "renderStart()", "renderHistory()", "renderExercises()", "renderSettings()", "renderMain()"];
for(let k = 0; k < 300; k++){
  ctx.RAW = randData(exIds.slice(0, 10));
  let ok = true;
  try{
    run("var m = migrate(RAW); S = m.data || freshData();");
  }catch(e){
    // migrate 對非物件以外的輸入不應拋錯
    ok = false; T.ok(false, `#${k} migrate 拋錯：${e.message}`);
  }
  if(!ok) continue;
  run(`UI.tab = "${pickOne(["train", "history", "ex", "settings"])}"; UI.view = "main"; UI.wid = null; UI.hQ = ${JSON.stringify(pickOne(["", "推", "<b>"]))}; UI.hPart = ${JSON.stringify(pickOne(["", "chest"]))}; UI.exQ = ${JSON.stringify(pickOne(["", "bench", "&"]))}; UI.showHidden = ${rnd() < .5}; UI.loadError = ${JSON.stringify(pickOne(["", "corrupt", "newer"]))};`);
  run(`S = { ...S, settings: { ...S.settings, unit: "${pickOne(["kg", "lb"])}" } };`);
  const outs = [];
  for(const r of renders){
    try{ outs.push([r, run(r)]); }catch(e){ T.ok(false, `#${k} ${r} 拋錯：${e.message}`); }
  }
  // 每一次訓練都用編輯畫面跑一次，含展開組與動作選單
  const wids = run("S.workouts.map(w => w.id)");
  wids.slice(0, 6).forEach(id => {
    try{
      run(`UI.tab = "history"; UI.view = "workout"; UI.wid = ${JSON.stringify(id)}; var w = curWorkout(); UI.openEntry = w && w.entries[0] ? w.entries[0].id : null; UI.openSet = w && w.entries[0] && w.entries[0].sets[0] ? w.entries[0].sets[0].id : null;`);
      outs.push(["renderMain(workout)", run("renderMain()")]);
      run(`UI.view = "pick"; UI.pickQ = ${JSON.stringify(pickOne(["", "臥", "zz", "<i>"]))}; UI.pickPart = ${JSON.stringify(pickOne(["", "legs"]))};`);
      outs.push(["renderPick", run("renderMain()")]);
      run(`if(w && w.entries[0]){ var r2 = finishWorkout(S, w.id, Date.now()); var r3 = addEntry(S, w.id, "b-squat"); }`);
    }catch(e){ T.ok(false, `#${k} workout ${id} 拋錯：${e.message}`); }
  });
  // 動作頁（趨勢圖）：每種指標、範圍、選點
  try{
    const cands = run("S.exercises.filter(x => exSeries(x.id).length).map(x => x.id).slice(0, 4).concat(['b-plank', 'b-treadmill', 'b-pullup', 'c0'])");
    for(const id of cands){
      for(const rg of ["3m", "all"]){
        run(`UI.view = "expage"; UI.exFrom = "list"; UI.exId = ${JSON.stringify(id)}; UI.exRange = "${rg}"; UI.ptSel = ${pickOne(["null", "0", "999", "-3"])}; UI.chartW = ${pickOne([240, 340, 700])};`);
        const ms = run(`(METRICS[(exMap().get(${JSON.stringify(id)}) || {}).type] || []).map(m => m[0])`);
        for(const m of ms.length ? ms : [""]){ run(`UI.exMetric = "${m}";`); outs.push([`renderExPage ${id} ${m} ${rg}`, run("renderMain()")]); }
      }
    }
    run(`UI.view = "main"; UI.exId = null;`);
  }catch(e){ T.ok(false, `#${k} expage 拋錯：${e.message}`); }
  // 範本編輯、休息計時列
  try{
    run(`UI.tplDraft = { id: ${JSON.stringify(pickOne(["", "t1"]))}, name: ${JSON.stringify(pickOne(["", "推日", "<b>x</b>"]))}, items: S.exercises.slice(0, ${Math.floor(rnd() * 5)}).map((x, i) => ({ exId: x.id, sets: 1 + i })) }; UI.tplErr = ${JSON.stringify(pickOne(["", "name", "items"]))}; UI.view = "tpl";`);
    outs.push(["renderTpl", run("renderMain()")]);
    run(`UI.view = "pick"; UI.pickFor = "tpl";`);
    outs.push(["renderPick(tpl)", run("renderMain()")]);
    run(`UI.view = "main"; UI.pickFor = ""; UI.tplDraft = null; UI.tab = "train"; S = { ...S, active: null };`);
    outs.push(["renderStart(templates)", run("renderMain()")]);
    run(`UI.rest = { end: Date.now() + 5000, total: ${pickOne([30, 90, 300])}, name: ${JSON.stringify(pickOne(["", "臥推", "<i>"]))}, fired: false };`);
    outs.push(["renderRestBar", run("renderRestBar()")]);
    run(`UI.rest = null;`);
    run(`for(const t of S.templates) newWorkoutFrom(S, t.items, Date.now()); for(const w of S.workouts.slice(0, 3)) itemsFromWorkout(w);`);
  }catch(e){ T.ok(false, `#${k} tpl/rest 拋錯：${e.message}`); }
  // 統計分頁、歷史月曆
  try{
    run(`UI.view = "main"; UI.tab = "stats"; UI.wkOff = ${pickOne([0, -1, -5])}; UI.moYm = ${JSON.stringify(pickOne(["", "2026-11", "2026-12", "2020-01"]))}; UI.bwRange = "${pickOne(["3m", "all"])}"; UI.bwSel = ${pickOne(["null", "0", "99"])}; UI.chartW = ${pickOne([240, 340])};`);
    outs.push(["renderStatsPage", run("renderMain()")]);
    run(`UI.tab = "history"; UI.hView = "cal"; UI.calYm = ${JSON.stringify(pickOne(["", "2026-11", "2026-12"]))}; UI.calDay = ${JSON.stringify(pickOne(["", "2026-12-04", "2026-11-03"]))};`);
    outs.push(["renderHistCal", run("renderMain()")]);
    run(`UI.hView = "list"; UI.tab = "train";`);
    run(`for(const w of S.workouts.slice(0, 5)) for(const e of w.entries){ suggest(w, e); const l = lastPerf(e.exId, w), g = suggest(w, e); e.sets.forEach((x, i) => placeholderFor(e, x, i, l, g)); }`);
    for(const id of ["b-pullup", "b-dip"]){ run(`UI.view = "expage"; UI.exFrom = "list"; UI.exId = "${id}"; UI.exMetric = "load"; UI.exRange = "all";`); outs.push([`renderExPage ${id} load`, run("renderMain()")]); }
    run(`UI.view = "main"; UI.exId = null;`);
  }catch(e){ T.ok(false, `#${k} stats/cal 拋錯：${e.message}`); }
  // 動作表單
  try{
    run(`var x = S.exercises[${Math.floor(rnd() * 5)}]; UI.exDraft = { id: x.id, name: x.name, en: x.en, part: x.part, type: x.type, origType: x.type, hidden: x.hidden, builtin: x.builtin }; UI.view = "exform"; UI.exErr = ${JSON.stringify(pickOne(["", "<b>錯</b>"]))};`);
    outs.push(["renderExForm", run("renderMain()")]);
    run(`UI.exDraft = null; UI.view = "main";`);
  }catch(e){ T.ok(false, `#${k} exform 拋錯：${e.message}`); }
  // 匯入預覽
  try{
    ctx.TEXT = JSON.stringify(randData(exIds));
    run(`UI.tab = "settings"; UI.imp = store.importAll(TEXT); UI.impConfirm = ${rnd() < .3};`);
    outs.push(["renderImport", run("renderSettings()")]);
    run(`if(!UI.imp.error){ mergeData(S, UI.imp, "merge"); mergeData(S, UI.imp, "replace"); } UI.imp = null;`);
  }catch(e){ T.ok(false, `#${k} import 拋錯：${e.message}`); }
  for(const [r, html] of outs){
    const text = String(html).replace(/<[^>]*>/g, " ");
    const m = text.match(BAD);
    if(m){ T.ok(false, `#${k} ${r} 出現 ${m[0]}：…${text.slice(Math.max(0, m.index - 60), m.index + 40).replace(/\s+/g, " ")}…`); break; }
    if(/<script>alert/.test(html)){ T.ok(false, `#${k} ${r} 未跳脫 <script>`); break; }
  }
  // 存取往返後資料不變
  run("var j = JSON.stringify(S); store.save(S); var back = store.load().data;");
  T.ok(run("JSON.stringify(back) === j"), `#${k} 存取往返不同`);
}

// 大量資料：600 次訓練，render 不可太慢
{
  run(`S = freshData(); var ws = []; for(let i = 0; i < 600; i++){ const d = new Date(2024, 0, 1 + i); ws.push(normalizeWorkout({ id: "big" + i, date: ymd(d), created: i, entries: BUILTIN.slice(i % 40, i % 40 + 6).map(b => ({ exId: "b-" + b[0], sets: [{ w: 60, r: 8 }, { w: 62.5, r: 6 }, { w: 65, r: 5 }] })) })); } S = { ...S, workouts: ws };`);
  const t0 = Date.now();
  run(`UI.tab = "history"; UI.view = "main"; UI.hQ = ""; UI.hPart = ""; renderMain(); UI.hQ = "深蹲"; renderHistList(); UI.tab = "ex"; renderMain(); UI.tab = "train"; UI.view = "main"; renderMain();`);
  run(`S = { ...S, active: "big599" }; UI.tab = "train"; renderMain(); UI.view = "pick"; renderMain();`);
  run(`UI.view = "expage"; UI.exFrom = "list"; UI.exRange = "all"; UI.exMetric = "e1rm"; for(const b of BUILTIN.slice(0, 10)){ UI.exId = "b-" + b[0]; renderMain(); } UI.view = "main"; UI.exId = null;`);
  run(`UI.tab = "train"; S = { ...S, active: "big599" }; var bw = S.workouts.find(w => w.id === "big599"); bw.entries.forEach(e => prSets(bw, e.exId));`);
  run(`S = { ...S, bodyweights: dedupeBW(Array.from({ length: 400 }, (_, i) => ({ date: ymd(new Date(2024, 0, 1 + i * 2)), w: 70 + (i % 9) * 0.4, updated: 1 }))) }; UI.view = "main"; UI.tab = "stats"; UI.moYm = "2025-06"; renderMain(); UI.tab = "history"; UI.hView = "cal"; UI.calYm = "2025-06"; renderMain(); UI.hView = "list";`);
  run(`var bw2 = S.workouts.find(w => w.id === "big599"); bw2.entries.forEach(e => { e.target = { lo: 8, hi: 12 }; suggest(bw2, e); });`);
  const dt = Date.now() - t0;
  T.ok(dt < 1500, `600 次訓練 render 太慢：${dt} ms`);
  T.ok(run("JSON.stringify(S).length") < 4_000_000, "600 次訓練資料超過 4MB");
}
T.done();
