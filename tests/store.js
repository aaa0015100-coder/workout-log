// 存取往返、schema 升級、匯出→匯入（合併／取代）、壞檔不動原資料、資料操作
const { load, fakeStorage, suite } = require("./harness");
const T = suite("store");

function sample(){
  return {
    schema: 1,
    exercises: [{ id: "c-1", name: "自訂推", en: "My Press", part: "chest", type: "wr", created: 10, updated: 10 }],
    workouts: [
      { id: "w1", date: "2026-11-01", start: 1000, end: 4000000, memo: "<b>累</b>", created: 1000, updated: 1000,
        entries: [{ id: "e1", exId: "b-bench", sets: [{ id: "s1", w: 60, r: 8, kind: "w" }, { id: "s2", w: 80, r: 5 }, { id: "s3", w: 80, r: 5, rpe: 8.5, done: true }] },
                  { id: "e2", exId: "c-1", sets: [{ id: "s4", w: 20, r: 12 }] }] },
      { id: "w2", date: "2026-11-03", created: 2000, updated: 2000,
        entries: [{ id: "e3", exId: "b-pullup", assist: true, sets: [{ id: "s5", w: -20, r: 8 }] }, { id: "e4", exId: "b-plank", sets: [{ id: "s6", t: 60 }] },
                  { id: "e5", exId: "b-treadmill", sets: [{ id: "s7", d: 3.2, t: 1200 }] }, { id: "e6", exId: "missing", sets: [{ id: "s8", w: 1, r: 1 }] }] }
    ],
    active: "w2",
    settings: { unit: "kg", step: 2.5, lastBackup: 0 }
  };
}

// 1. 空資料：內建動作齊全
{
  const { run } = load();
  const r = run("store.load()");
  T.ok(!r.error, "空資料不應有錯誤");
  T.eq(r.data.workouts.length, 0, "空資料 workouts");
  T.ok(r.data.exercises.length >= 50 && r.data.exercises.every(x => x.builtin), "內建動作數量");
  T.eq(new Set(r.data.exercises.map(x => x.id)).size, r.data.exercises.length, "內建動作 id 不重複");
  T.eq(new Set(r.data.exercises.map(x => x.name)).size, r.data.exercises.length, "內建動作名稱不重複");
}

// 2. 存取往返與正規化
{
  const ls = fakeStorage({ "workout-log-data": JSON.stringify(sample()) });
  const { run } = load({ localStorage: ls });
  const r = run("store.load()");
  T.ok(!r.error, "讀取 sample 錯誤：" + r.error);
  const d = r.data;
  T.eq(d.workouts.length, 2, "workouts 數");
  T.eq(d.workouts[1].entries.map(e => e.id), ["e3", "e4", "e5"], "未知動作的 entry 被移除");
  T.eq(d.active, "w2", "active 保留");
  T.eq(d.workouts[0].entries[0].sets[2].rpe, 8.5, "RPE 保留");
  T.ok(d.exercises.some(x => x.id === "c-1") && d.exercises.some(x => x.id === "b-bench"), "自訂＋內建動作");
  run("S = store.load().data");
  T.ok(run("store.save(S)"), "save 成功");
  const again = run("store.load()").data;
  T.eq(again, d, "存→讀 結果相同");
}

// 3. 壞資料：不刪原資料，另存 bad
{
  const ls = fakeStorage({ "workout-log-data": "{壞掉的" });
  const { run } = load({ localStorage: ls });
  const r = run("store.load()");
  T.eq(r.error, "corrupt", "壞資料回報 corrupt");
  T.eq(ls.getItem("workout-log-data-bad"), "{壞掉的", "壞資料另存");
  T.eq(ls.getItem("workout-log-data"), "{壞掉的", "原資料沒被覆蓋");
}

// 4. 較新版本 → 唯讀
{
  const ls = fakeStorage({ "workout-log-data": JSON.stringify({ schema: 99, workouts: [] }) });
  const { run } = load({ localStorage: ls });
  T.eq(run("store.load()").error, "newer", "較新 schema 回報 newer");
}

// 5. 寫入失敗回傳 false
{
  const ls = fakeStorage(); ls.failWrites = true;
  const { run } = load({ localStorage: ls });
  T.ok(run("store.save(freshData())") === false, "空間滿時 save 回傳 false");
}

// 6. 匯出 → 匯入（取代）相同
{
  const ls = fakeStorage({ "workout-log-data": JSON.stringify(sample()) });
  const { run, ctx } = load({ localStorage: ls });
  run("S = store.load().data");
  const text = run("JSON.stringify(store.exportAll(S))");
  const exp = JSON.parse(text);
  T.ok(exp.exercises.every(x => !x.builtin || x.updated > 0), "沒改過的內建動作不匯出");
  ctx.TEXT = text;
  run("var imp = store.importAll(TEXT)");
  T.ok(!run("imp.error"), "匯入自己的備份不應出錯");
  const back = run("mergeData(freshData(), imp, 'replace').data");
  const cur = run("S");
  T.eq(back.workouts, cur.workouts, "取代後 workouts 相同");
  T.eq(back.exercises.map(x => x.id).sort(), cur.exercises.map(x => x.id).sort(), "取代後 exercises 相同");
  T.eq(back.active, "w2", "取代保留 active");
}

// 7. 合併：較新的 updated 優先、同名自訂動作對應、不重複
{
  const { run, ctx } = load();
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  const inc = sample();
  inc.exercises = [{ id: "c-other", name: "自訂推", part: "chest", type: "wr", created: 5, updated: 5 }, { id: "c-new", name: "新動作", type: "bw", part: "core", created: 5, updated: 5 }];
  inc.workouts[0].updated = 9999; inc.workouts[0].memo = "新的";
  inc.workouts[1].updated = 1; inc.workouts[1].memo = "舊的";
  inc.workouts.push({ id: "w3", date: "2026-11-05", created: 3000, updated: 3000, entries: [{ id: "e9", exId: "c-other", sets: [{ id: "s9", w: 30, r: 10 }] }, { id: "e10", exId: "c-new", sets: [{ id: "s10", r: 10 }] }] });
  ctx.TEXT = JSON.stringify(inc);
  run("var imp = store.importAll(TEXT)");
  const r = run("mergeData(S, imp, 'merge')");
  T.eq([r.wAdded, r.wUpdated, r.exAdded], [1, 1, 1], "合併計數");
  const d = r.data;
  T.eq(d.workouts.find(w => w.id === "w1").memo, "新的", "較新的覆蓋");
  T.ok(d.workouts.find(w => w.id === "w2").memo !== "舊的", "較舊的不覆蓋");
  const w3 = d.workouts.find(w => w.id === "w3");
  T.eq(w3.entries.map(e => e.exId), ["c-1", "c-new"], "同名自訂動作對應到現有 id");
  T.eq(d.exercises.filter(x => x.name === "自訂推").length, 1, "同名動作不重複");
  // 再合併一次：不應再新增
  run("S = mergeData(S, imp, 'merge').data");
  const r2 = run("mergeData(S, imp, 'merge')");
  T.eq([r2.wAdded, r2.wUpdated, r2.exAdded], [0, 0, 0], "重複合併不新增");
}

// 8. 匯入錯誤檔案
{
  const { run, ctx } = load();
  const cases = [["不是 json", "格式錯誤"], [JSON.stringify({ app: "perfume-log", items: [] }), "不是健身紀錄"], [JSON.stringify({ schema: 99, workouts: [] }), "較新版本"], [JSON.stringify([1, 2]), "找不到"], [JSON.stringify({ foo: 1 }), "找不到"], ["", "格式錯誤"]];
  cases.forEach(([text, want]) => { ctx.TEXT = text; const r = run("store.importAll(TEXT)"); T.ok(r.error && r.error.includes(want), `壞檔「${text.slice(0, 20)}」應報錯含「${want}」，得到 ${r.error}`); });
  ctx.TEXT = JSON.stringify({ app: "workout-log", workouts: [null, 1, "x", { id: "ok", date: "bad", entries: "x" }] });
  const r = run("store.importAll(TEXT)");
  T.eq([r.workouts.length, r.skipped], [1, 3], "略過格式錯的訓練");
  T.ok(/^\d{4}-\d{2}-\d{2}$/.test(r.workouts[0].date), "錯誤日期補成合法日期");
}

// 9. 資料操作：加入動作帶入上次組數、完成訓練清掉空組、單位換算
{
  const { run } = load();
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  run("S = { ...S, workouts: S.workouts.concat([normalizeWorkout({ id: 'w9', date: '2026-11-10', created: 9000 })]) }");
  run("var r = addEntry(S, 'w9', 'b-bench'); S = r.data");
  T.eq(run("S.workouts.find(w => w.id === 'w9').entries[0].sets.length"), 2, "帶入上次正式組數（不含熱身）");
  T.eq(run("lastPerf('b-bench', S.workouts.find(w => w.id === 'w9')).date"), "2026-11-01", "lastPerf 找到上次");
  T.eq(run("compactSets(lastPerf('b-bench', S.workouts.find(w => w.id === 'w9')).sets, exMap().get('b-bench'), 'kg', false)"), "80×5 ×2", "上次文字");
  T.eq(run("lastPerf('b-bench', S.workouts.find(w => w.id === 'w1'))"), null, "更早的沒有上次");
  run("r = addEntry(S, 'w9', 'b-pullup'); S = r.data");
  T.ok(run("S.workouts.find(w => w.id === 'w9').entries[1].assist") === true, "輔助設定沿用上次");
  run("S = updW(S, 'w9', c => { c.entries[0].sets[0].w = 82.5; c.entries[0].sets[0].r = 5; })");
  run("S = { ...S, active: 'w9' }");
  const f = run("finishWorkout(S, 'w9', Date.now())");
  T.ok(!f.dropped, "有資料不應捨棄");
  T.eq(f.data.workouts.find(w => w.id === "w9").entries.map(e => e.sets.length), [1], "空組與空動作被清掉");
  T.eq(f.data.active, null, "完成後 active 清空");
  const f2 = run("finishWorkout(updW(S, 'w9', c => { c.entries = []; }), 'w9', Date.now())");
  T.ok(f2.dropped && !f2.data.workouts.some(w => w.id === "w9"), "沒資料的訓練被捨棄");
  T.eq(run("fmtW(fromUnit(135, 'lb'), 'lb')"), "135", "lb 往返");
  T.eq(run("fmtW(61.25, 'kg')"), "61.25", "kg 小數");
  T.eq(run("setText({ w: -20, r: 8 }, { type: 'bw' }, 'kg', true)"), "輔助 20×8", "輔助文字");
  T.eq(run("setText({ w: 10, r: 8 }, { type: 'bw' }, 'kg', false)"), "+10×8", "加重文字");
  T.eq(run("setText({ d: 3.2, t: 1200 }, { type: 'dist' }, 'kg', false)"), "3.2 km・20 分", "距離文字");
  T.eq(run("setText({ t: 90 }, { type: 'time' }, 'kg', false)"), "1 分 30 秒", "時間文字");
  T.eq(run("wStats(S.workouts.find(w => w.id === 'w1')).vol"), 800 + 240, "訓練量不含熱身");
}

// 10. 日期：只記日期的欄位不因時區跑掉
{
  const { run } = load();
  T.ok(run("isDate('2026-02-29')") === false, "不存在的日期");
  T.ok(run("isDate('2028-02-29')") === true, "閏年");
  T.eq(run("weekStart('2026-12-06')"), "2026-11-30", "週日的週一");
  T.eq(run("weekStart('2026-11-30')"), "2026-11-30", "週一本身");
}
// v1.0：省空間的存法、兩個分頁、壞資料第二格、忘了按完成、補登、日期
{
  const ls = fakeStorage({ "workout-log-data": JSON.stringify(sample()) });
  const { run, ctx } = load({ localStorage: ls });
  run("S = store.load().data");
  const mem = run("JSON.parse(JSON.stringify(S))");
  T.ok(run("store.save(S)"), "v1.0 save");
  const raw = ls.getItem("workout-log-data");
  T.ok(!/"(rpe|t|d|w|r)":null|"kind":"n"|"done":false|"assist":false|"target":null/.test(raw), "存檔省略預設值");
  T.eq(run("store.load().data"), mem, "省略預設值後讀回來完全相同");
  const full = run("JSON.stringify(store.exportAll(S))");
  T.ok(/"kind":"n"/.test(full), "匯出檔保留完整欄位");
  // v0.5 存的完整格式也讀得回來
  ls.setItem("workout-log-data", JSON.stringify(mem));
  T.eq(run("store.load().data"), mem, "舊版完整格式讀得回來");
  // 別的分頁改過
  T.eq(run("store.changed()"), null, "沒人改過時 changed 是 null");
  const other = JSON.parse(ls.getItem("workout-log-data")); other.workouts[0].memo = "另一個分頁";
  ls.setItem("workout-log-data", JSON.stringify(other));
  T.eq(run("store.changed().data.workouts[0].memo"), "另一個分頁", "別的分頁改過要讀到新的");
  T.eq(run("store.changed()"), null, "讀過之後就不算改過");
  ls.removeItem("workout-log-data");
  T.eq(run("store.changed()"), null, "被清掉時保留記憶體裡的資料");
}
{
  const ls = fakeStorage({ "workout-log-data": "{第一份", });
  const { run } = load({ localStorage: ls });
  run("store.load()"); run("store.load()");
  ls.setItem("workout-log-data", "{第二份"); run("store.load()");
  T.eq([ls.getItem("workout-log-data-bad"), ls.getItem("workout-log-data-bad2")], ["{第一份", "{第二份"], "兩份壞資料都留著");
  T.eq(run("store.getBad()"), "{第二份", "下載的是最新那份");
}
{
  const { run } = load();
  const H = 3600000, t = Date.now() - 20 * H;
  const mk = upd => `finishWorkout({ ...freshData(), active: "z", workouts: [normalizeWorkout({ id: "z", start: ${t}, created: ${t}, updated: ${upd}, entries: [{ exId: "b-bench", sets: [{ w: 60, r: 8 }] }] })] }, "z", ${t + 20 * H})`;
  T.eq(run(`${mk(t + H)}.data.workouts[0].end`), t + H, "隔很久才按完成：結束時間用最後一次修改");
  T.eq(run(`${mk(t + 19 * H)}.data.workouts[0].end`), t + 20 * H, "剛改過就按完成：結束時間是現在");
  T.eq(run(`${mk(t)}.data.workouts[0].end`), t + 20 * H, "開始後沒修改過：結束時間是現在");
  // 補登
  const now = new Date(2026, 11, 22, 9, 0).getTime();
  T.eq(run(`(() => { const w = newWorkoutFrom(freshData(), [{ exId: "b-bench", sets: 3 }], ${now}, "2026-12-13").data.workouts[0]; return [w.date, w.start, w.entries[0].sets.length]; })()`), ["2026-12-13", null, 3], "從範本補登");
  T.eq(run(`newWorkoutFrom(freshData(), [], ${now}).data.workouts[0].start`), now, "今天的訓練有開始時間");
  // 日期用本地的日曆天
  const y = new Date(2026, 11, 21, 23, 50).getTime(), m = new Date(2026, 11, 22, 0, 10).getTime();
  T.eq(run(`daysSince(${y}, ${m})`), 1, "昨晚備份，過了午夜就是 1 天前");
  const iso = new Date(2026, 11, 22, 0, 30).toISOString();
  T.eq(run(`validateImport(JSON.stringify({ workouts: [], exported: "${iso}" })).exported`), "2026-12-22", "匯出日期用本地時間");
  T.eq(run(`validateImport(JSON.stringify({ workouts: [], exported: "亂寫" })).exported`), "", "匯出日期壞掉時不顯示");
  T.eq(run("normalizeSet({ w: -600 }).w"), -600, "輔助重量上限和輸入框一致");
  T.eq(run(`(() => { const s = new Set(); for(let i = 0; i < 5000; i++) s.add(sid()); return [s.size, [...s].every(x => x.length === 8)]; })()`), [5000, true], "短編號不重複、長度固定");
}

T.done();

// ===== v0.2 =====
const T2 = suite("store-v02");
{
  const { run, ctx } = load();
  // schema 1 → 2
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  T2.eq(run("S.schema"), run("SCHEMA"), "升級後是最新 schema");
  T2.eq(run("S.templates"), [], "舊資料沒有範本");
  T2.eq(run("[S.settings.restOn, S.settings.restSec, S.settings.restLoud]"), [true, 90, false], "休息計時預設值");
  T2.eq(run("S.exercises.find(x => x.id === 'b-bench').rest"), null, "動作休息秒數預設空白");
  T2.eq(run("normalizeSettings({ restSec: 7, restOn: false, restLoud: true })"), { unit: "kg", step: 2.5, lastBackup: 0, restOn: false, restSec: 90, restLoud: true }, "不合法的休息秒數改回 90");
  // 範本正規化
  const t = run("normalizeTemplate({ name: '', items: [{ exId: 'b-bench', sets: 99 }, { exId: 'b-bench', sets: 2 }, { exId: 'b-squat' }, null, { sets: 3 }] })");
  T2.eq([t.name, t.items], ["未命名範本", [{ exId: "b-bench", sets: 3, lo: null, hi: null }, { exId: "b-squat", sets: 3, lo: null, hi: null }]], "範本正規化（重複動作、超出範圍的組數、缺 exId）");
  T2.eq(run("cleanTemplates([normalizeTemplate({ id: 't', name: 'x', items: [{ exId: 'nope' }, { exId: 'b-dip', sets: 2 }] })], new Set(S.exercises.map(x => x.id)))[0].items"), [{ exId: "b-dip", sets: 2, lo: null, hi: null }], "範本移除不存在的動作");
  // Epley
  T2.ok(Math.abs(run("e1rm(100, 5)") - 116.6667) < 0.001, "Epley 100×5");
  T2.eq(run("e1rm(100, 1)"), 100, "1 下等於重量");
  T2.eq(run("e1rm(100, 13)"), null, "超過 12 下不估算");
  T2.eq(run("e1rm(0, 5)"), null, "沒有重量不估算");
  // 趨勢序列
  const ser = run("exSeries('b-bench')");
  T2.eq(ser.length, 1, "臥推一個點");
  T2.eq([ser[0].maxW, ser[0].vol, Math.round(ser[0].e1rm * 100) / 100], [80, 800, 93.33], "點的數值不含熱身");
  T2.eq(run("exSeries('b-treadmill')[0].pace"), 1200 / 3.2, "配速＝秒／公里");
  T2.eq(run("exSeries('b-pullup')[0].maxR"), 8, "自體重最多次數");
  // PR
  run("var w9 = normalizeWorkout({ id: 'w9', date: '2026-11-10', created: 9000, entries: [{ id: 'e', exId: 'b-bench', sets: [{ id: 'a', w: 80, r: 5, done: true }, { id: 'b', w: 82.5, r: 5, done: true }, { id: 'c', w: 82.5, r: 5, done: true }, { id: 'd', w: 100, r: 1, kind: 'w', done: true }, { id: 'f', w: 75, r: 10, done: true }, { id: 'g', w: 90, r: 3, done: false }] }, { id: 'e2', exId: 'b-squat', sets: [{ id: 'h', w: 100, r: 5, done: true }] }] }); S = { ...S, workouts: S.workouts.concat([w9]) };");
  T2.eq([...run("prSets(S.workouts.find(w => w.id === 'w9'), 'b-bench')")], ["b", "f"], "PR：超過最大重量或估算 1RM，熱身與未完成不算，同重量只標第一組");
  T2.eq([...run("prSets(S.workouts.find(w => w.id === 'w9'), 'b-squat')")], [], "第一次做的動作不標 PR");
  T2.eq([...run("prSets(S.workouts.find(w => w.id === 'w1'), 'b-bench')")], [], "最早一次不標 PR");
  // 新訓練：從範本、再做一次
  const items = run("itemsFromWorkout(S.workouts.find(w => w.id === 'w9'))");
  T2.eq(items, [{ exId: "b-bench", sets: 5, lo: null, hi: null }, { exId: "b-squat", sets: 1, lo: null, hi: null }], "再做一次帶入動作與正式組數（不含熱身）");
  run("var nw = newWorkoutFrom(S, [{ exId: 'b-bench', sets: 4 }, { exId: 'gone', sets: 3 }, { exId: 'b-plank', sets: 2 }], new Date(2026, 11, 22, 10).getTime())");
  T2.eq(run("nw.data.active === nw.wid"), true, "新訓練設為進行中");
  T2.eq(run("nw.data.workouts.find(w => w.id === nw.wid).entries.map(e => [e.exId, e.sets.length])"), [["b-bench", 4], ["b-plank", 2]], "範本的動作與組數，不存在的動作略過");
  T2.eq(run("nw.data.workouts.find(w => w.id === nw.wid).date"), "2026-12-22", "新訓練日期用本地時間");
  T2.eq(run("tplNameFor([{ exId: 'b-bench' }, { exId: 'b-dip' }, { exId: 'b-ohp' }, { exId: 'b-squat' }, { exId: 'b-curl' }])"), "胸＋肩＋腿", "範本預設名稱用部位");
  // 被範本用到的動作不能刪
  run("S = { ...S, templates: [normalizeTemplate({ id: 'tp', name: 'x', items: [{ exId: 'c-1' }] })] }");
  T2.ok(run("referenced('c-1')") === true, "範本用到的動作算有引用");
  // 範本的匯出匯入與合併
  run("S = { ...S, templates: [normalizeTemplate({ id: 'tp', name: '推', items: [{ exId: 'c-1', sets: 4 }], created: 1, updated: 5 })] }");
  ctx.TEXT = run("JSON.stringify(store.exportAll(S))");
  run("var imp = store.importAll(TEXT)");
  T2.eq(run("mergeData(freshData(), imp, 'replace').data.templates"), run("S.templates"), "取代後範本相同");
  const inc = { app: "workout-log", schema: 2, exercises: [{ id: "c-x", name: "自訂推", type: "wr", part: "chest" }], workouts: [],
    templates: [{ id: "tp", name: "推（新）", items: [{ exId: "c-1", sets: 5 }], created: 1, updated: 9 }, { id: "tq", name: "另一個", items: [{ exId: "c-x", sets: 2 }, { exId: "zzz", sets: 2 }], created: 1, updated: 1 }] };
  ctx.TEXT = JSON.stringify(inc);
  const r = run("mergeData(S, store.importAll(TEXT), 'merge')");
  T2.eq(r.tAdded, 1, "合併新增範本數");
  T2.eq(r.data.templates.find(t => t.id === "tp").name, "推（新）", "範本較新的覆蓋");
  T2.eq(r.data.templates.find(t => t.id === "tq").items, [{ exId: "c-1", sets: 2, lo: null, hi: null }], "合併時同名動作對應、不存在的動作移除");
  ctx.TEXT = JSON.stringify({ app: "workout-log", schema: 2, templates: [] });
  T2.ok(!run("store.importAll(TEXT)").error, "只有範本的檔案也能匯入");
  // 座標刻度
  const tk = run("niceTicks(61.3, 95.5, 3)");
  T2.ok(tk.lo <= 61.3 && tk.hi >= 95.5 && tk.ticks.length >= 3 && tk.ticks.length <= 6, "刻度涵蓋範圍：" + JSON.stringify(tk));
  const tk2 = run("niceTicks(8, 8, 3, true)");
  T2.ok(tk2.lo <= 8 && tk2.hi >= 8 && tk2.ticks.every(v => Number.isInteger(v)), "次數刻度為整數：" + JSON.stringify(tk2));
  T2.eq(run("addMonths('2026-03-31', -1)"), "2026-02-28", "月份往前不跑到下個月");
  T2.eq(run("addMonths('2026-12-22', -6)"), "2026-06-22", "6 個月前");
}
T2.done();


// ===== v0.3 =====
const T3 = suite("store-v03");
{
  const { run, ctx } = load();
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  T3.eq(run("S.bodyweights"), [], "升級後沒有體重紀錄");
  T3.eq(run("S.workouts[0].entries[0].target"), null, "舊的動作沒有目標");
  T3.eq(run("S.exercises.find(x => x.id === 'b-bench').inc"), null, "加重幅度預設空白");
  // 目標次數
  T3.eq(run("normTarget({ lo: 12, hi: 8 })"), { lo: 8, hi: 12 }, "上下限顛倒會對調");
  T3.eq(run("normTarget({ lo: '5' })"), { lo: 5, hi: 5 }, "只填一個數字");
  T3.eq(run("normTarget({ lo: 'abc', hi: '' })"), null, "不合法就是沒有目標");
  T3.eq(run("normTarget({ lo: 0, hi: 200 })"), null, "超出 1–100 不算");
  T3.eq(run("targetText({ lo: 8, hi: 12 })") + "|" + run("targetText({ lo: 5, hi: 5 })"), "8–12|5", "目標文字");
  // 進步建議：三次臥推，目標 8–12
  const mk = (id, date, sets) => ({ id, date, created: Date.parse(date), entries: [{ id: id + "e", exId: "b-bench", target: { lo: 8, hi: 12 }, sets: sets.map(([w, r, kind]) => ({ w, r, kind: kind || "n", done: true })) }] });
  const base = { schema: 3, workouts: [], settings: { unit: "kg", step: 2.5 } };
  const sugOf = (ws, cur) => { ctx.D = { ...base, workouts: ws.concat([cur]) }; run("S = migrate(D).data"); return run(`suggest(S.workouts.find(w => w.id === "${cur.id}"), S.workouts.find(w => w.id === "${cur.id}").entries[0])`); };
  const now = mk("c", "2026-12-20", []);
  let g = sugOf([mk("a", "2026-12-10", [[40, 10, "w"], [60, 12], [60, 12], [60, 12], [50, 8]])], now);
  T3.eq([g.kind, g.w], ["up", 62.5], "每組都做到上限 → 加重（熱身與較輕的組不算）");
  g = sugOf([mk("a", "2026-12-10", [[60, 12], [60, 10], [60, 9]])], now);
  T3.eq([g.kind, g.w], ["keep", 60], "沒全部做到上限 → 維持");
  g = sugOf([mk("a", "2026-12-08", [[60, 7], [60, 6]]), mk("b", "2026-12-10", [[60, 8], [60, 7]])], now);
  T3.eq([g.kind, g.w], ["down", 55], "連續 2 次沒做到下限 → 減重約 10%");
  g = sugOf([mk("b", "2026-12-10", [[60, 8], [60, 7]])], now);
  T3.eq(g.kind, "keep", "只有一次沒做到下限 → 維持");
  g = sugOf([], now);
  T3.eq(g, null, "沒有紀錄不給建議");
  ctx.D = { ...base, exercises: [{ id: "b-bench", name: "槓鈴臥推", type: "wr", part: "chest", builtin: true, inc: 5, created: 0, updated: 1 }], workouts: [mk("a", "2026-12-10", [[60, 12], [60, 12]]), now] };
  run("S = migrate(D).data");
  T3.eq(run("suggest(S.workouts.find(w => w.id === 'c'), S.workouts.find(w => w.id === 'c').entries[0]).w"), 65, "動作自己的加重幅度");
  run("var cw = S.workouts.find(w => w.id === 'c'), ce = { ...cw.entries[0], sets: [{ id: 'x', kind: 'n', w: null, r: null }, { id: 'y', kind: 'w', w: null, r: null }] }");
  const ph0 = run("placeholderFor(ce, ce.sets[0], 0, lastPerf('b-bench', cw), suggest(cw, ce))");
  T3.eq([ph0.w, ph0.r], [65, 8], "建議值當提示：加重後次數回到下限");
  T3.eq(run("placeholderFor(ce, ce.sets[1], 1, lastPerf('b-bench', cw), suggest(cw, ce)).w"), 60, "熱身組的提示不用建議值");
  // 目標沿用與範本帶入
  run("var nw = newWorkoutFrom(S, [{ exId: 'b-bench', sets: 3, lo: 5, hi: 5 }, { exId: 'b-squat', sets: 2 }], Date.now())");
  T3.eq(run("nw.data.workouts.find(w => w.id === nw.wid).entries.map(e => e.target)"), [{ lo: 5, hi: 5 }, null], "範本的目標帶進訓練");
  run("S = migrate(D).data; S = { ...S, workouts: S.workouts.concat([normalizeWorkout({ id: 'z', date: '2026-12-21', created: Date.parse('2026-12-21') })]) }; var r = addEntry(S, 'z', 'b-bench')");
  T3.eq(run("r.data.workouts.find(w => w.id === 'z').entries[0].target"), { lo: 8, hi: 12 }, "沒用範本時沿用上次的目標");
  T3.eq(run("itemsFromWorkout(S.workouts.find(w => w.id === 'a'))"), [{ exId: "b-bench", sets: 2, lo: 8, hi: 12 }], "再做一次／存成範本帶入目標");
  // 體重
  T3.eq(run("dedupeBW([normalizeBW({ date: '2026-12-02', w: 70, updated: 1 }), normalizeBW({ date: '2026-12-01', w: 71, updated: 1 }), normalizeBW({ date: '2026-12-02', w: 69, updated: 5 }), normalizeBW({ date: 'x', w: 70 }), normalizeBW({ date: '2026-12-03', w: 5 })]).map(b => [b.date, b.w])"), [["2026-12-01", 71], ["2026-12-02", 69]], "體重一天一筆、較新的覆蓋、不合法的略過");
  run("S = { ...S, bodyweights: dedupeBW([{ date: '2026-12-01', w: 70, updated: 1 }, { date: '2026-12-10', w: 72, updated: 1 }]) }");
  T3.eq([run("bwAt('2026-12-05')"), run("bwAt('2026-12-10')"), run("bwAt('2026-11-20')"), run("bwAt('2026-10-01')")], [70, 72, 70, null], "某天的體重：之前最近一筆，或 30 天內之後的第一筆");
  T3.eq(run("upsertBW(S, '2026-12-01', null).bodyweights.map(b => b.date)"), ["2026-12-10"], "刪除體重");
  T3.eq(run("upsertBW(S, '2026-12-05', 71.5).bodyweights.map(b => b.w)"), [70, 71.5, 72], "新增體重依日期排序");
  ctx.TEXT = run("JSON.stringify(store.exportAll(S))");
  T3.eq(run("mergeData(freshData(), store.importAll(TEXT), 'replace').data.bodyweights"), run("S.bodyweights"), "體重匯出→匯入相同");
  ctx.TEXT = JSON.stringify({ app: "workout-log", schema: 3, bodyweights: [{ date: "2026-12-10", w: 73, updated: 9 }, { date: "2026-12-11", w: 74, updated: 1 }] });
  T3.eq(run("mergeData(S, store.importAll(TEXT), 'merge').data.bodyweights.map(b => [b.date, b.w])"), [["2026-12-01", 70], ["2026-12-10", 73], ["2026-12-11", 74]], "體重合併：同一天較新的覆蓋");
  // 統計
  ctx.D = { schema: 3, exercises: [], settings: {}, workouts: [
    { id: "a", date: "2026-12-14", created: 1, start: 1000, end: 3601000, entries: [{ exId: "b-bench", sets: [{ w: 40, r: 10, kind: "w" }, { w: 60, r: 8 }, { w: 60, r: 8 }] }, { exId: "b-treadmill", sets: [{ d: 3, t: 900 }] }] },
    { id: "b", date: "2026-12-21", created: 2, entries: [{ exId: "b-squat", sets: [{ w: 100, r: 5 }, { w: 100, r: 5 }, { w: 100, r: 5 }] }, { exId: "b-bench", sets: [{ w: 62.5, r: 8 }] }] },
    { id: "c", date: "2026-11-30", created: 0, entries: [{ exId: "b-bench", sets: [{ w: 57.5, r: 8 }] }] }
  ] };
  run("S = migrate(D).data");
  T3.eq(Object.fromEntries(run("[...partSets('2026-12-15', '2026-12-21')]")), { legs: 3, chest: 1 }, "每週各部位正式組數（不含熱身、有氧）");
  T3.eq(Object.fromEntries(run("[...partSets('2026-12-08', '2026-12-14')]")), { chest: 2 }, "上週");
  T3.eq(Object.fromEntries(run("[...partLast('2026-12-22')]")), { legs: "2026-12-21", chest: "2026-12-21" }, "各部位上次練的日期");
  const mr = run("monthReport('2026-12')");
  T3.eq([mr.n, mr.mins, mr.sets, mr.vol, mr.top[0]], [2, 60, 8, 60 * 8 * 2 + 1500 + 62.5 * 8, ["b-bench", 2]], "每月報告的次數、時間、組數（含熱身，跟訓練摘要一致）、訓練量、最常做");
  T3.eq(run("monthPRs('2026-12').map(x => [x.ex.id, x.date, x.k])"), [["b-bench", "2026-12-21", "maxW"], ["b-bench", "2026-12-14", "maxW"]], "這個月的新紀錄（第一次做的不算）");
  T3.eq([run("shiftMonth('2026-01', -1)"), run("addDays('2026-12-31', 1)")], ["2025-12", "2027-01-01"], "跨年的月份與日期");
}
T3.done();


// ===== v0.4 =====
const T4 = suite("store-v04");
{
  const { run, ctx } = load();
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  T4.eq(run("S.exercises.find(x => x.id === 'b-bench').pin") + "|" + run("S.exercises.find(x => x.id === 'b-bench').ord"), "false|null", "升級後沒有釘選、沒有自訂順序");
  const chest = () => run("exGroups(S.exercises).find(g => g[2] === 'chest')[1].map(x => x.id)");
  const def = chest();
  T4.eq(def.slice(0, 3), ["b-bench", "b-incline-bench", "b-db-bench"], "預設照內建順序");
  T4.eq(def[def.length - 1], "c-1", "自訂動作排在部位的最後");
  run("S = applyOrder(S, { chest: ['c-1', 'b-dip', 'b-bench'] }, 123)");
  T4.eq(run("S.exercises.filter(x => x.ord != null).map(x => [x.id, x.ord]).sort()"), [["b-bench", 2], ["b-dip", 1], ["c-1", 0]], "applyOrder 寫入 ord");
  T4.eq(chest().slice(0, 3), ["c-1", "b-dip", "b-bench"], "調整過的排前面，順序照 ord");
  T4.eq(run("S.exercises.find(x => x.id === 'b-pushup').updated"), 0, "沒動到的動作不更新 updated");
  T4.eq(run("S.exercises.find(x => x.id === 'b-dip').updated"), 123, "有動到的動作更新 updated");
  run("var before = S; S = applyOrder(S, { chest: ['c-1', 'b-dip', 'b-bench'] }, 999)");
  T4.ok(run("S.exercises.find(x => x.id === 'b-dip').updated") === 123, "順序沒變就不更新");
  run("S = resetOrder(S, 456)");
  T4.eq(chest(), def, "恢復預設順序");
  run("S = togglePin(S, 'b-dip', 789)");
  T4.eq([run("S.exercises.find(x => x.id === 'b-dip').pin"), run("S.exercises.find(x => x.id === 'b-dip').updated")], [true, 789], "釘選");
  run("S = togglePin(S, 'b-dip', 790)");
  T4.eq(run("S.exercises.find(x => x.id === 'b-dip').pin"), false, "取消釘選");
  // 匯出匯入保留順序與釘選；合併時較新的覆蓋
  run("S = togglePin(applyOrder(S, { chest: ['b-dip', 'b-bench'] }, 1000), 'b-bench', 1001)");
  ctx.TEXT = run("JSON.stringify(store.exportAll(S))");
  const back = run("mergeData(freshData(), store.importAll(TEXT), 'replace').data.exercises.filter(x => x.pin || x.ord != null).map(x => [x.id, x.pin, x.ord]).sort()");
  T4.eq(back, [["b-bench", true, 1], ["b-dip", false, 0]], "匯出→匯入保留順序與釘選");
  T4.eq(run("normalizeExercise({ name: 'x', ord: -3, pin: 'yes' })").ord, null, "不合法的 ord 當作沒有");
}
T4.done();


// ===== v0.5 =====
const T5 = suite("store-v05");
{
  const { run, ctx } = load();
  run("S = migrate(" + JSON.stringify(sample()) + ").data");
  T5.eq(run("S.exercises.find(x => x.id === 'b-bench').note"), "", "升級後固定備註是空字串");
  T5.eq(run("normalizeExercise({ name: 'x', note: 'a'.repeat(300) }).note.length"), 200, "固定備註最多 200 字");
  T5.eq(run("normalizeExercise({ name: 'x', note: { bad: 1 } }).note"), "", "不合法的備註當空白");
  run("S = { ...S, exercises: S.exercises.map(x => x.id === 'b-bench' ? { ...x, note: '座椅 4', updated: 5 } : x) }");
  ctx.TEXT = run("JSON.stringify(store.exportAll(S))");
  T5.eq(run("mergeData(freshData(), store.importAll(TEXT), 'replace').data.exercises.find(x => x.id === 'b-bench').note"), "座椅 4", "固定備註匯出→匯入");
  T5.ok(run("JSON.stringify(Object.keys(builtinEx(BUILTIN[0]))) === JSON.stringify(Object.keys(normalizeExercise({ name: 'x' })))"), "builtinEx 與 normalizeExercise 欄位順序一致");
}
T5.done();
