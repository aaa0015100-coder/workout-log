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
T.done();
