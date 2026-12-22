#!/usr/bin/env python3
"""瀏覽器測試（Playwright）。只印失敗摘要。
用法：python3 tests/e2e.py [--full] [--shots 目錄]
  預設快速模式：390 淺色／深色＋1280，各分頁開啟檢查溢出；記錄訓練完整操作一次（390）。
  --full：v1.0 用，寬度 320／390／768／1280 × 深淺色。
"""
import argparse, datetime, functools, http.server, json, os, socketserver, sys, tempfile, threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "workout-log-data"
fails = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Quiet, directory=ROOT)
    httpd = socketserver.TCPServer(("127.0.0.1", 0), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/index.html"


CHECK_JS = """() => ({ sw: document.documentElement.scrollWidth, w: innerWidth,
  bad: (document.body.innerText.match(/undefined|NaN|\\[object Object\\]|\\bnull\\b/) || [""])[0] })"""


def check(page, where):
    r = page.evaluate(CHECK_JS)
    ok(r["sw"] <= r["w"], f"{where}：橫向溢出 scrollWidth={r['sw']} > {r['w']}")
    ok(not r["bad"], f"{where}：畫面出現 {r['bad']}")


def watch(page, errs, reqs, base):
    page.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
    page.on("console", lambda m: errs.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("request", lambda r: reqs.append(r.url) if not (r.url.startswith(base) or r.url.startswith("data:") or r.url.startswith("blob:")) else None)
    page.on("dialog", lambda d: d.accept())


def seed(n, active=True):
    today = datetime.date.today()
    lib = [("b-bench", "wr"), ("b-squat", "wr"), ("b-pullup", "bw"), ("b-plank", "time"), ("b-treadmill", "dist"), ("b-lat-raise", "wr"), ("c-long", "wr")]
    ws = []
    for i in range(n):
        d = today - datetime.timedelta(days=i * 2 + 1)
        ents = []
        for k in range(3 + i % 4):
            ex, t = lib[(i + k) % len(lib)]
            sets = []
            for j in range(3 + (i + k) % 3):
                if t == "time":
                    sets.append({"t": 45 + j * 15})
                elif t == "dist":
                    sets.append({"d": 3.5, "t": 1500})
                elif t == "bw":
                    sets.append({"w": -20 if i % 2 else 10, "r": 8 - j})
                else:
                    sets.append({"w": 60 + j * 2.5 + i, "r": 8 - j, "kind": "w" if j == 0 else "n", "done": True})
            ents.append({"exId": ex, "assist": t == "bw" and i % 2 == 1, "memo": "握距加寬 <b>x</b>" if k == 0 and i % 3 == 0 else "", "sets": sets})
        ws.append({"id": f"w{i}", "date": d.isoformat(), "start": 1700000000000 + i, "end": 1700000000000 + i + 3600000, "memo": "睡不好" if i % 5 == 0 else "", "created": 1700000000000 + i, "updated": 1700000000000 + i, "entries": ents})
    if active:
        ws.append({"id": "wa", "date": today.isoformat(), "start": 1800000000000, "created": 1800000000000, "updated": 1800000000000,
                   "entries": [{"exId": "b-bench", "sets": [{"w": 70, "r": 8, "done": True}, {}, {}]}, {"exId": "b-pullup", "assist": True, "sets": [{}, {}]}, {"exId": "b-plank", "sets": [{}]}, {"exId": "b-treadmill", "sets": [{}]}]})
    exs = [{"id": "c-long", "name": "超長名稱的自訂動作測試 Super Long Custom Exercise Name For Overflow", "en": "Long", "part": "back", "type": "wr", "created": 1, "updated": 1},
           {"id": "c-hid", "name": "隱藏的動作", "part": "core", "type": "wr", "hidden": True, "created": 1, "updated": 1}]
    tpls = [{"id": "t1", "name": "推日", "items": [{"exId": "b-bench", "sets": 4}, {"exId": "b-ohp", "sets": 3}, {"exId": "b-pushdown", "sets": 3}], "created": 1, "updated": 1},
            {"id": "t2", "name": "很長的範本名稱測試 Leg Day Heavy Squat Focus", "items": [{"exId": "b-squat", "sets": 5}, {"exId": "c-long", "sets": 3}], "created": 1, "updated": 1}]
    bws = [{"date": (today - datetime.timedelta(days=d)).isoformat(), "w": 72 + (d % 7) * 0.3 - d * 0.02, "updated": 1} for d in range(0, 90, 3)]
    return {"schema": 3, "bodyweights": bws, "exercises": exs, "workouts": ws, "templates": tpls, "active": "wa" if active else None, "settings": {"unit": "kg", "step": 2.5, "lastBackup": 0}}


def data_of(page):
    return page.evaluate(f"() => JSON.parse(localStorage.getItem('{KEY}') || 'null')")


def wait_text(page, t):
    try:
        page.wait_for_selector(f"text={t}", timeout=3000)
        return True
    except Exception:
        return False


def go_tab(page, t):
    page.click(f"[data-act=tab][data-v={t}]")


def overview(browser, url, base, W, scheme, shots, tag):
    ctx = browser.new_context(viewport={"width": W, "height": 860}, color_scheme=scheme)
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    page.evaluate(f"d => localStorage.setItem('{KEY}', JSON.stringify(d))", seed(30))
    page.reload()
    where = f"{W}px {scheme}"
    check(page, f"{where} 訓練（進行中）")
    if shots:
        page.screenshot(path=os.path.join(shots, f"{tag}-train.png"), full_page=False)
    page.click("[data-act=set-more] >> nth=1")
    page.click("[data-act=e-menu] >> nth=0")
    check(page, f"{where} 訓練（展開組與選單）")
    page.click("[data-act=pick]")
    check(page, f"{where} 加入動作")
    page.click("[data-act=pick-close]")
    for t, name in [("history", "歷史"), ("stats", "統計"), ("ex", "動作"), ("settings", "設定")]:
        go_tab(page, t)
        check(page, f"{where} {name}")
        if shots and t in ("history", "stats"):
            page.screenshot(path=os.path.join(shots, f"{tag}-{t}.png"), full_page=t == "stats")
    go_tab(page, "history")
    page.click("[data-act=h-view][data-v=cal]")
    check(page, f"{where} 月曆")
    if shots:
        page.screenshot(path=os.path.join(shots, f"{tag}-cal.png"), full_page=False)
    page.click("[data-act=h-view][data-v=list]")
    go_tab(page, "history")
    page.click("[data-act=open-w] >> nth=1")
    check(page, f"{where} 歷史訓練")
    go_tab(page, "ex")
    page.click("[data-act=ex-page][data-id=b-bench]")
    ok(page.locator("svg.chart").count() == 1, f"{where} 動作頁應有趨勢圖")
    check(page, f"{where} 動作頁")
    if shots:
        page.screenshot(path=os.path.join(shots, f"{tag}-trend.png"), full_page=False)
    page.click("[data-act=ex-range][data-v=all]")
    page.click("[data-act=ex-metric][data-v=vol]")
    check(page, f"{where} 動作頁（訓練量、全部）")
    page.click("[data-act=xp-back]")
    page.click("[data-act=ex-page][data-id=c-long]")
    check(page, f"{where} 自訂動作頁")
    page.click("[data-act=xp-edit]")
    check(page, f"{where} 動作表單")
    page.click("[data-act=ex-cancel]")
    page.click("[data-act=xp-back]")
    # 休息計時列
    go_tab(page, "train")
    page.click("[data-act=set-done] >> nth=1")
    ok(page.is_visible("#restbar"), f"{where} 勾完成後出現休息計時")
    check(page, f"{where} 休息計時")
    if shots:
        page.screenshot(path=os.path.join(shots, f"{tag}-rest.png"), full_page=False)
    page.click("[data-act=rest-skip]")
    ok(not errs, f"{where} console：" + "; ".join(errs[:3]))
    ok(not reqs, f"{where} 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def flow(browser, url, base, tmp, shots):
    ctx = browser.new_context(viewport={"width": 390, "height": 860}, accept_downloads=True)
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    ok(page.is_visible("text=還沒有訓練紀錄"), "空狀態引導")
    check(page, "空狀態")
    # 開始訓練 → 自動進入加入動作
    page.click("[data-act=start]")
    ok(page.is_visible("#pick-q"), "開始後應進入加入動作")
    page.fill("#pick-q", "臥推")
    ok(page.locator("[data-act=pick-ex]").count() >= 3, "搜尋臥推應有多個結果")
    page.click("[data-act=pick-ex][data-id=b-bench]")
    ok(page.is_visible("text=第一次記錄這個動作"), "第一次的提示")
    page.fill("[data-sf=w] >> nth=0", "60")
    page.fill("[data-sf=r] >> nth=0", "8")
    page.locator("[data-sf=r] >> nth=0").blur()
    page.click("[data-act=add-set]")
    ok(page.input_value("[data-sf=w] >> nth=1") == "60" and page.input_value("[data-sf=r] >> nth=1") == "8", "＋一組 複製上一組")
    page.click("[data-act=w-step][data-dir='1'] >> nth=1")
    ok(page.input_value("[data-sf=w] >> nth=1") == "62.5", "＋ 加 2.5 kg")
    page.click("[data-act=set-done] >> nth=0")
    ok(page.get_attribute("[data-act=set-done] >> nth=0", "aria-pressed") == "true", "勾選完成")
    # 錯誤輸入不改資料
    page.fill("[data-sf=r] >> nth=1", "abc")
    page.locator("[data-sf=r] >> nth=1").blur()
    ok(page.input_value("[data-sf=r] >> nth=1") == "8", "錯誤數字還原")
    # 重新整理後資料還在
    page.reload()
    d = data_of(page)
    sets = d["workouts"][0]["entries"][0]["sets"]
    ok(len(sets) == 2 and sets[0]["w"] == 60 and sets[1]["w"] == 62.5 and sets[0]["done"], f"重新整理後資料：{sets}")
    ok(page.is_visible("text=進行中"), "重新整理後仍是進行中")
    # 加入自訂動作（從選單建立）
    page.click("[data-act=pick]")
    page.fill("#pick-q", "我的划船")
    page.click("[data-act=new-ex-pick]")
    ok(page.input_value("#x-name") == "我的划船", "新增動作帶入搜尋字")
    page.click("[data-act=ex-save]")
    ok(page.locator(".entry").count() == 2, "自訂動作加入訓練")
    # 同名動作擋下
    page.click("[data-act=pick]")
    page.fill("#pick-q", "槓鈴臥推")
    page.click("[data-act=new-ex-pick]")
    page.click("[data-act=ex-save]")
    ok(page.is_visible("text=已經有「槓鈴臥推」"), "同名動作要擋下")
    page.click("[data-act=ex-cancel]")
    page.click("[data-act=pick-close]")
    # 刪除動作 → 復原
    page.click("[data-act=e-menu] >> nth=1")
    page.click("[data-act=e-del]")
    ok(page.locator(".entry").count() == 1, "刪除動作")
    page.click("#toast [data-act=undo]")
    ok(page.locator(".entry").count() == 2, "復原刪除的動作")
    # 刪除一組 → 復原
    page.click("[data-act=set-more] >> nth=1")
    page.click("[data-act=del-set]")
    ok(page.locator(".entry >> nth=0").locator(".srow").count() == 1, "刪除一組")
    page.click("#toast [data-act=undo]")
    ok(page.locator(".entry >> nth=0").locator(".srow").count() == 2, "復原刪除的組")
    if shots:
        page.screenshot(path=os.path.join(shots, "flow-workout.png"), full_page=True)
    # 完成訓練：空的自訂動作被清掉
    page.click("[data-act=finish]")
    d = data_of(page)
    ok(d["active"] is None and len(d["workouts"]) == 1 and len(d["workouts"][0]["entries"]) == 1, f"完成後清掉空動作：{d['workouts'][0]['entries'] if d['workouts'] else d}")
    ok(page.is_visible("text=最近訓練"), "完成後回到開始畫面")
    # 第二次訓練：帶入上次
    page.click("[data-act=start]")
    page.click("[data-act=pick-ex][data-id=b-bench]")
    ok(page.is_visible("text=60×8、62.5×8"), "上次紀錄文字")
    ok(page.locator(".entry .srow").count() == 2, "帶入上次組數")
    ok(page.get_attribute("[data-sf=w] >> nth=1", "placeholder") == "62.5", "placeholder 帶上次重量")
    page.click("[data-act=set-done] >> nth=1")
    ok(page.input_value("[data-sf=w] >> nth=1") == "62.5" and page.input_value("[data-sf=r] >> nth=1") == "8", "空白時勾完成採用上次數字")
    page.click("[data-act=finish]")
    d = data_of(page)
    ok(len(d["workouts"]) == 2 and len(d["workouts"][1]["entries"][0]["sets"]) == 1, "第二次只存有資料的組")
    # 歷史：開啟、改日期、刪除→復原
    go_tab(page, "history")
    ok(page.locator(".hrow").count() == 2, "歷史有 2 筆")
    page.fill("#h-q", "深蹲")
    ok(page.is_visible("text=沒有符合條件的訓練"), "搜尋沒結果")
    page.click("[data-act=h-clear]")
    page.click("[data-act=open-w] >> nth=1")
    page.click("text=日期、備註與更多")
    y = (datetime.date.today() - datetime.timedelta(days=3)).isoformat()
    page.fill("#w-date", y)
    page.locator("#w-date").dispatch_event("change")
    d = data_of(page)
    ok(any(w["date"] == y for w in d["workouts"]), "改日期")
    page.click("text=日期、備註與更多")
    page.click("[data-act=w-del]")
    ok(len(data_of(page)["workouts"]) == 1, "刪除訓練")
    page.click("#toast [data-act=undo]")
    ok(len(data_of(page)["workouts"]) == 2, "復原刪除的訓練")
    # 單位 lb
    go_tab(page, "settings")
    page.click("label:has(input[data-set=unit][value=lb])")
    go_tab(page, "history")
    ok(page.locator(".hrow >> nth=0").inner_text().find("lb") >= 0, "改 lb 後訓練量用 lb")
    go_tab(page, "settings")
    page.click("label:has(input[data-set=unit][value=kg])")
    # 匯出 → 清空 → 匯入（取代）
    before = data_of(page)
    with page.expect_download() as dl:
        page.click("[data-act=export]")
    path = os.path.join(tmp, "backup.json")
    dl.value.save_as(path)
    exp = json.load(open(path))
    ok(exp.get("app") == "workout-log" and len(exp["workouts"]) == 2, "匯出內容")
    ok(page.is_visible("text=上次備份：今天"), "上次備份更新")
    page.evaluate(f"() => localStorage.removeItem('{KEY}')")
    page.reload()
    go_tab(page, "settings")
    page.set_input_files("input[data-file=import]", path)
    ok(wait_text(page, "檔案內有 2 次訓練"), "匯入預覽")
    page.click("[data-act=imp-replace]")
    page.click("[data-act=imp-replace-ok]")
    after = data_of(page)
    ok(after and after["workouts"] == before["workouts"], "匯出→匯入後 workouts 相同")
    ok(after and sorted(x["id"] for x in after["exercises"]) == sorted(x["id"] for x in before["exercises"]), "匯出→匯入後 exercises 相同")
    # 匯入壞檔：報錯且資料不變
    bad = os.path.join(tmp, "bad.json")
    open(bad, "w").write("{oops")
    page.set_input_files("input[data-file=import]", bad)
    ok(wait_text(page, "現有資料沒有變動"), "壞檔報錯")
    ok(data_of(page)["workouts"] == before["workouts"], "壞檔不動資料")
    # 合併同一份：不新增
    page.set_input_files("input[data-file=import]", path)
    page.wait_for_selector("[data-act=imp-merge]", timeout=3000)
    page.click("[data-act=imp-merge]")
    ok(len(data_of(page)["workouts"]) == 2, "重複合併不新增")
    # 補登過去日期：沒有開始時間
    go_tab(page, "train")
    page.click("text=補登其他日期")
    past = (datetime.date.today() - datetime.timedelta(days=10)).isoformat()
    page.fill("#new-date", past)
    page.locator("#new-date").dispatch_event("change")
    page.click("[data-act=start]")
    page.click("[data-act=pick-ex][data-id=b-squat]")
    page.fill("[data-sf=w] >> nth=0", "100")
    page.fill("[data-sf=r] >> nth=0", "5")
    page.locator("[data-sf=r] >> nth=0").blur()
    page.click("[data-act=finish]")
    w = [x for x in data_of(page)["workouts"] if x["date"] == past]
    ok(len(w) == 1 and w[0]["start"] is None, "補登的訓練沒有開始時間")
    # 空訓練完成 → 捨棄
    page.click("[data-act=start]")
    page.click("[data-act=pick-close]")
    page.click("[data-act=finish]")
    ok(page.is_visible("text=已捨棄"), "空訓練捨棄提示")
    ok(len(data_of(page)["workouts"]) == 3, "空訓練不存")
    check(page, "flow 結束")
    ok(not errs, "flow console：" + "; ".join(errs[:3]))
    ok(not reqs, "flow 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def flow_storage_fail(browser, url, base):
    """寫入失敗要提示，不可默默失敗。"""
    ctx = browser.new_context(viewport={"width": 390, "height": 860})
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    page.evaluate("() => { Storage.prototype.setItem = function(){ throw new Error('QuotaExceededError'); }; }")
    page.click("[data-act=start]")
    ok(page.is_visible("text=儲存失敗"), "寫入失敗要提示")
    ok(not errs, "storage-fail console：" + "; ".join(errs[:3]))
    ctx.close()


def flow_v02(browser, url, base, shots):
    """v0.2：PR、休息計時、動作頁、範本、再做一次、每個動作的休息秒數。"""
    ctx = browser.new_context(viewport={"width": 390, "height": 860})
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    page.evaluate(f"d => localStorage.setItem('{KEY}', JSON.stringify(d))", seed(12))
    page.reload()
    # PR：比過去最重的還重
    page.fill("[data-sf=w] >> nth=1", "120")
    page.fill("[data-sf=r] >> nth=1", "5")
    page.locator("[data-sf=r] >> nth=1").blur()
    page.click("[data-act=set-done] >> nth=1")
    ok(page.locator(".prb").count() == 1, "勾完成的新紀錄要標 PR")
    ok(wait_text(page, "新紀錄"), "新紀錄提示")
    # 休息計時：預設 90 秒
    ok(page.is_visible("#restbar") and page.inner_text("#rt") in ("1:30", "1:29"), f"休息計時 1:30：{page.inner_text('#rt')}")
    page.click("[data-act=rest-plus]")
    t = page.inner_text("#rt")
    ok(t in ("1:45", "1:44"), f"+15 秒：{t}")
    page.evaluate("() => { UI.rest.end = Date.now() - 2000; }")
    page.wait_for_timeout(400)
    ok("over" in (page.get_attribute("#restbar", "class") or "") and page.inner_text("#rlab") == "時間到", "時間到狀態")
    ok(page.inner_text("#rt").startswith("+0:0"), f"超時顯示：{page.inner_text('#rt')}")
    page.click("[data-act=rest-skip]")
    ok(not page.is_visible("#restbar"), "關閉休息計時")
    # 取消勾選不會開始計時
    page.click("[data-act=set-done] >> nth=1")
    ok(not page.is_visible("#restbar"), "取消勾選不計時")
    page.click("[data-act=set-done] >> nth=1")
    page.click("[data-act=rest-skip]")
    # 每個動作自己的休息秒數
    page.click("[data-act=e-menu] >> nth=0")
    page.select_option("select[data-xr=b-bench]", "120")
    d = data_of(page)
    ok(next(x for x in d["exercises"] if x["id"] == "b-bench").get("rest") == 120, "動作休息秒數存檔")
    page.click("[data-act=e-menu] >> nth=0")
    page.click("[data-act=set-done] >> nth=2")
    ok(page.inner_text("#rt") in ("2:00", "1:59"), f"動作自己的秒數：{page.inner_text('#rt')}")
    page.click("[data-act=rest-skip]")
    # 動作頁：從訓練點進去，PR 點、切換、點圖上的點
    page.click(".ename-btn >> nth=0")
    ok(page.locator("svg.chart").count() == 1, "從訓練打開動作頁")
    ok(page.locator(".chart .cp.pr").count() >= 1, "圖上要標出 PR 點")
    page.click("[data-act=ex-range][data-v=all]")
    n = page.locator("rect.chit").count()
    page.locator("rect.chit >> nth=0").click()
    first = page.inner_text(".ptinfo .pd")
    page.locator(f"rect.chit >> nth={n - 1}").click()
    ok(page.inner_text(".ptinfo .pd") != first, "點圖上的點切換明細")
    page.click("[data-act=ex-metric][data-v=e1rm]")
    ok(page.locator(".prt").count() == 3, "個人紀錄三格")
    check(page, "動作頁（從訓練）")
    page.click("[data-act=xp-back]")
    ok(page.locator(".entry").count() == 4, "返回訓練")
    # 存成範本
    page.click("text=日期、備註與更多")
    page.click("[data-act=tpl-from-w]")
    ok(page.input_value("#t-name") != "", "存成範本帶入名稱")
    ok(page.locator(".tprow").count() == 4, "存成範本帶入動作")
    page.fill("#t-name", "今天的課表")
    page.click("[data-act=tpl-save]")
    d = data_of(page)
    ok(len(d["templates"]) == 3, "新增範本")
    page.click("[data-act=finish]")
    # 開始畫面：範本、再做一次
    ok(page.locator("[data-act=tpl-start]").count() == 3, "開始畫面列出範本")
    check(page, "開始畫面（有範本）")
    if shots:
        page.screenshot(path=os.path.join(shots, "start.png"), full_page=True)
    page.click("[data-act=tpl-start][data-id=t1]")
    ok(page.locator(".entry").count() == 3, "從範本開始：3 個動作")
    ok(page.locator(".entry >> nth=0").locator(".srow").count() == 4, "從範本開始：組數照範本")
    page.click("[data-act=finish]")
    ok(wait_text(page, "已捨棄"), "範本開始後沒填就捨棄")
    page.click("[data-act=again] >> nth=0")
    n_again = page.locator(".entry").count()
    ok(n_again >= 1, "再做一次")
    page.click("text=日期、備註與更多")
    page.click("[data-act=w-del]")
    # 編輯範本：加入動作、調組數、移動、刪除→復原
    page.click("[data-act=tpl-edit][data-id=t1]")
    page.click("[data-act=tpl-add]")
    page.fill("#pick-q", "深蹲")
    page.click("[data-act=pick-ex][data-id=b-squat]")
    ok(page.locator(".tprow").count() == 4, "範本加入動作")
    page.click("[data-act=ti-sets][data-i='0'][data-dir='1']")
    page.click("[data-act=ti-move][data-i='3'][data-dir='-1']")
    page.click("[data-act=ti-del][data-i='1']")
    check(page, "範本編輯")
    if shots:
        page.screenshot(path=os.path.join(shots, "tpl.png"), full_page=True)
    page.click("[data-act=tpl-save]")
    t1 = next(t for t in data_of(page)["templates"] if t["id"] == "t1")
    ok([i["exId"] for i in t1["items"]] == ["b-bench", "b-squat", "b-pushdown"] and t1["items"][0]["sets"] == 5, f"範本編輯結果：{t1['items']}")
    page.click("[data-act=tpl-edit][data-id=t1]")
    page.click("[data-act=tpl-del]")
    ok(len(data_of(page)["templates"]) == 2, "刪除範本")
    page.click("#toast [data-act=undo]")
    ok(len(data_of(page)["templates"]) == 3, "復原範本")
    # 範本名稱空白、沒有動作要擋下
    page.click("[data-act=tpl-new]")
    page.click("[data-act=tpl-save]")
    ok(wait_text(page, "請填範本名稱"), "空白名稱擋下")
    page.fill("#t-name", "空的")
    page.click("[data-act=tpl-save]")
    ok(wait_text(page, "至少要有一個動作"), "沒有動作擋下")
    page.click("[data-act=tpl-cancel]")
    # 關掉休息計時
    go_tab(page, "settings")
    page.click("label:has(input[data-set=restOn])")
    go_tab(page, "train")
    page.click("[data-act=tpl-start][data-id=t2]")
    page.fill("[data-sf=w] >> nth=0", "100")
    page.fill("[data-sf=r] >> nth=0", "5")
    page.locator("[data-sf=r] >> nth=0").blur()
    page.click("[data-act=set-done] >> nth=0")
    ok(not page.is_visible("#restbar"), "關掉計時後不倒數")
    # 匯出含範本，重新匯入後相同
    before = data_of(page)
    page.evaluate("() => { const t = store.exportAll(S); window.__exp = JSON.stringify(t); }")
    back = page.evaluate("() => mergeData(freshData(), store.importAll(window.__exp), 'replace').data.templates")
    ok(back == before["templates"], "匯出→匯入範本相同")
    ok(not errs, "v02 console：" + "; ".join(errs[:3]))
    ok(not reqs, "v02 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def flow_v03(browser, url, base, shots):
    """v0.3：次數 −／＋、目標與建議、範本目標、加重幅度、統計分頁、體重、總負重、月曆。"""
    ctx = browser.new_context(viewport={"width": 390, "height": 860})
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    d0 = seed(12)
    d0["bodyweights"] = []
    page.evaluate(f"d => localStorage.setItem('{KEY}', JSON.stringify(d))", d0)
    page.reload()
    # 次數 −／＋
    ph = page.get_attribute("[data-sf=r] >> nth=1", "placeholder")
    page.click("[data-act=r-step][data-dir='1'] >> nth=1")
    ok(page.input_value("[data-sf=r] >> nth=1") == str(int(ph or 0) + 1), f"次數 ＋ 從提示數字加 1：{ph} → {page.input_value('[data-sf=r] >> nth=1')}")
    page.click("[data-act=r-step][data-dir='-1'] >> nth=1")
    ok(page.input_value("[data-sf=r] >> nth=1") == str(int(ph or 0)), "次數 −")
    page.click("[data-act=r-step][data-dir='-1'] >> nth=2")
    ok(page.input_value("[data-sf=r] >> nth=2") == str(int(page.get_attribute("[data-sf=r] >> nth=2", "placeholder") or 0) - 1), "空白時按 − 從提示數字減 1")
    # 目標次數 → 建議
    page.click("[data-act=e-menu] >> nth=0")
    page.fill(".entry >> nth=0 >> [data-tk=lo]", "8")
    page.fill(".entry >> nth=0 >> [data-tk=hi]", "12")
    page.locator(".entry >> nth=0 >> [data-tk=hi]").blur()
    page.wait_for_timeout(50)
    t = next(e for e in data_of(page)["workouts"] if e["id"] == "wa")["entries"][0]["target"]
    ok(t == {"lo": 8, "hi": 12}, f"目標存檔：{t}")
    ok(page.locator(".entry >> nth=0 >> .sug").count() == 1 and "建議" in page.inner_text(".entry >> nth=0 >> .sug"), "有目標就出現建議")
    sug = page.inner_text(".entry >> nth=0 >> .sug")
    page.click("[data-act=e-menu] >> nth=0")
    check(page, "訓練（建議）")
    if shots:
        page.screenshot(path=os.path.join(shots, "v03-train.png"), full_page=False)
    # 加重幅度：臥推設 5 kg
    page.click(".ename-btn >> nth=0")
    page.click("[data-act=xp-edit]")
    page.select_option("#x-inc", "5")
    page.click("[data-act=ex-save]")
    ok(next(x for x in data_of(page)["exercises"] if x["id"] == "b-bench").get("inc") == 5, "加重幅度存檔")
    page.click("[data-act=xp-back]")
    ok(page.inner_text(".entry >> nth=0 >> .sug") != sug or "維持" in sug, "改加重幅度後建議跟著變")
    # 體重：訓練頁填當天體重
    page.click("text=日期、備註與更多")
    page.fill("#w-bw", "73.5")
    page.locator("#w-bw").blur()
    page.wait_for_timeout(50)
    ok(any(b["w"] == 73.5 for b in data_of(page)["bodyweights"]), "訓練頁記錄體重")
    # 範本目標
    page.click("[data-act=finish]")
    page.click("[data-act=tpl-edit][data-id=t1]")
    page.fill("[data-ti='0'][data-tk=lo]", "5")
    page.fill("[data-ti='0'][data-tk=hi]", "")
    check(page, "範本（目標）")
    page.click("[data-act=tpl-save]")
    t1 = next(t for t in data_of(page)["templates"] if t["id"] == "t1")
    ok(t1["items"][0]["lo"] == 5 and t1["items"][0]["hi"] == 5, f"範本目標存檔：{t1['items'][0]}")
    page.click("[data-act=tpl-start][data-id=t1]")
    ok("目標" in page.inner_text(".entry >> nth=0 >> .sug") or "建議" in page.inner_text(".entry >> nth=0 >> .sug"), "從範本開始帶入目標")
    page.click("[data-act=finish]")
    # 統計分頁：每週、每月、體重
    go_tab(page, "stats")
    ok(page.locator(".prow").count() >= 14, "各部位每週與每月長條")
    page.click("[data-act=wk][data-dir='-1']")
    page.click("[data-act=mo][data-dir='-1']")
    check(page, "統計（上週、上個月）")
    page.fill("#bw-w", "72.4")
    page.click("[data-act=bw-save]")
    ok(len(data_of(page)["bodyweights"]) == 1 and data_of(page)["bodyweights"][0]["w"] == 72.4, "同一天再記會覆蓋")
    page.fill("#bw-date", (datetime.date.today() - datetime.timedelta(days=5)).isoformat())
    page.fill("#bw-w", "72")
    page.click("[data-act=bw-save]")
    n = len(data_of(page)["bodyweights"])
    ok(n == 2, f"統計頁記錄體重：{n}")
    ok(page.locator("svg.chart").count() == 1, "兩筆體重就有圖")
    page.click("[data-act=bw-del] >> nth=0")
    ok(len(data_of(page)["bodyweights"]) == 1, "刪除體重")
    page.click("#toast [data-act=undo]")
    ok(len(data_of(page)["bodyweights"]) == 2, "復原體重")
    page.fill("#bw-w", "abc")
    page.click("[data-act=bw-save]")
    ok(len(data_of(page)["bodyweights"]) == 2, "不合法的體重不存")
    # 自體重動作：總負重
    go_tab(page, "ex")
    page.click("[data-act=ex-page][data-id=b-pullup]")
    ok(page.locator("[data-act=ex-metric][data-v=load]").count() == 1, "有體重時自體重動作有總負重")
    page.click("[data-act=ex-metric][data-v=load]")
    ok(page.locator("svg.chart").count() == 1, "總負重的圖")
    check(page, "自體重動作（總負重）")
    # 月曆：點只有一次訓練的日子直接打開
    go_tab(page, "history")
    page.click("[data-act=h-view][data-v=cal]")
    ok(page.locator(".cday.on").count() >= 1, "月曆標出訓練日")
    page.click("[data-act=cal-nav][data-dir='-1']")
    page.click("[data-act=cal-today]")
    page.locator(".cday.on >> nth=0").click()
    ok(page.locator(".whead").count() == 1, "點月曆的日子打開訓練")
    ok(not errs, "v03 console：" + "; ".join(errs[:3]))
    ok(not reqs, "v03 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def flow_v04(browser, url, base, shots):
    """v0.4：釘選常用、調整動作順序（↑↓ 與拖曳）、恢復預設。"""
    ctx = browser.new_context(viewport={"width": 390, "height": 860})
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    page.evaluate(f"d => localStorage.setItem('{KEY}', JSON.stringify(d))", seed(8))
    page.reload()
    ex_of = lambda i: next(x for x in data_of(page)["exercises"] if x["id"] == i)
    # 釘選
    go_tab(page, "ex")
    page.click("[data-act=ex-pin][data-id=b-dip]")
    ok(ex_of("b-dip").get("pin") is True, "釘選存檔")
    ok(page.get_attribute("[data-act=ex-pin][data-id=b-dip]", "aria-pressed") == "true", "釘選按鈕狀態")
    page.click("[data-act=ex-page][data-id=b-squat]")
    page.click("[data-act=xp-pin]")
    ok(ex_of("b-squat").get("pin") is True, "動作頁也能釘選")
    page.click("[data-act=xp-back]")
    go_tab(page, "train")
    page.click("[data-act=pick]")
    first = page.locator(".sec-title >> nth=0").inner_text()
    ok(first.startswith("常用"), f"加入動作最上面是常用：{first}")
    names = page.locator(".list >> nth=0").inner_text()
    ok("雙槓撐體" in names and "槓鈴深蹲" in names, "常用裡有釘選的動作")
    page.click("[data-act=pick-close]")
    # 調整順序：↑↓
    go_tab(page, "ex")
    page.click("[data-act=ro-start]")
    chest = lambda: page.eval_on_selector_all(".rolist[data-part=chest] .rorow", "els => els.map(e => e.dataset.id)")
    before = chest()
    page.click(".rolist[data-part=chest] [data-act=ro-move][data-i='0'][data-dir='1']")
    ok(chest()[:2] == [before[1], before[0]], "↓ 往下移一格")
    check(page, "調整順序")
    if shots:
        page.screenshot(path=os.path.join(shots, "reorder.png"), full_page=False)
    # 拖曳：把第 4 個拖到最上面
    cur = chest()
    h = page.locator(".rolist[data-part=chest] .rorow >> nth=3").locator(".handle").bounding_box()
    top = page.locator(".rolist[data-part=chest] .rorow >> nth=0").bounding_box()
    page.mouse.move(h["x"] + h["width"] / 2, h["y"] + h["height"] / 2)
    page.mouse.down()
    page.mouse.move(h["x"] + h["width"] / 2, top["y"] + 4, steps=12)
    page.mouse.up()
    after = chest()
    ok(after[0] == cur[3] and sorted(after) == sorted(cur), f"拖曳到最上面：{after[:4]}")
    page.click("[data-act=ro-done]")
    d = {x["id"]: x.get("ord") for x in data_of(page)["exercises"] if x["part"] == "chest" and not x.get("hidden")}
    ok(all(d[i] == n for n, i in enumerate(after)), "完成後寫入順序")
    first_chest = page.locator("[data-act=ex-page] >> nth=0").get_attribute("data-id")
    ok(first_chest == after[0], f"動作分頁照新順序：{first_chest}")
    go_tab(page, "train")
    page.click("[data-act=pick]")
    page.click("[data-act=pick-part][data-v=chest]")
    ok(page.locator("[data-act=pick-ex] >> nth=0").get_attribute("data-id") == after[0], "加入動作也照新順序")
    page.click("[data-act=pick-close]")
    # 取消不存
    go_tab(page, "ex")
    page.click("[data-act=ro-start]")
    page.click(".rolist[data-part=chest] [data-act=ro-move][data-i='0'][data-dir='1']")
    page.click("[data-act=ro-cancel]")
    ok(page.locator("[data-act=ex-page] >> nth=0").get_attribute("data-id") == after[0], "取消不改順序")
    # 恢復預設 → 復原
    page.click("[data-act=ro-start]")
    page.click("[data-act=ro-reset]")
    ok(page.locator("[data-act=ex-page] >> nth=0").get_attribute("data-id") == "b-bench", "恢復預設順序")
    page.click("#toast [data-act=undo]")
    ok(page.locator("[data-act=ex-page] >> nth=0").get_attribute("data-id") == after[0], "復原自訂順序")
    check(page, "動作分頁（釘選、順序）")
    ok(not errs, "v04 console：" + "; ".join(errs[:3]))
    ok(not reqs, "v04 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def flow_v05(browser, url, base, shots):
    """v0.5：動作的固定備註（動作表單、訓練中的「⋯」、動作頁）。"""
    ctx = browser.new_context(viewport={"width": 390, "height": 860})
    page = ctx.new_page()
    errs, reqs = [], []
    watch(page, errs, reqs, base)
    page.goto(url)
    page.evaluate(f"d => localStorage.setItem('{KEY}', JSON.stringify(d))", seed(6))
    page.reload()
    ex_of = lambda i: next(x for x in data_of(page)["exercises"] if x["id"] == i)
    ok(not page.is_visible(".entry >> nth=0 >> .fixnote"), "沒有固定備註時不顯示")
    # 動作頁 → 編輯 → 固定備註
    page.click(".ename-btn >> nth=0")
    page.click("[data-act=xp-edit]")
    page.fill("#x-note", "座椅高度 4、握距寬一指 <b>x</b>")
    page.click("[data-act=ex-save]")
    ok(ex_of("b-bench").get("note") == "座椅高度 4、握距寬一指 <b>x</b>", "表單存固定備註")
    ok(page.locator(".xhead .fixnote").count() == 1, "動作頁顯示固定備註")
    page.click("[data-act=xp-back]")
    ok(page.inner_text(".entry >> nth=0 >> .fixnote") == "座椅高度 4、握距寬一指 <b>x</b>", "動作卡顯示固定備註（已跳脫）")
    check(page, "訓練（固定備註）")
    if shots:
        page.screenshot(path=os.path.join(shots, "v05-note.png"), full_page=False)
    # 訓練中的「⋯」修改
    page.click("[data-act=e-menu] >> nth=0")
    page.fill("[data-xn=b-bench]", "座椅 5")
    page.locator("[data-xn=b-bench]").blur()
    page.wait_for_timeout(50)
    ok(ex_of("b-bench").get("note") == "座椅 5", "訓練中改固定備註")
    ok(page.inner_text(".entry >> nth=0 >> .fixnote") == "座椅 5", "動作卡跟著更新")
    page.fill("[data-xn=b-bench]", "")
    page.locator("[data-xn=b-bench]").blur()
    page.wait_for_timeout(50)
    ok(ex_of("b-bench").get("note") == "" and not page.is_visible(".entry >> nth=0 >> .fixnote"), "清空固定備註後隱藏")
    # 下一次加入同一個動作也會顯示
    page.fill("[data-xn=b-bench]", "記得收肩胛")
    page.locator("[data-xn=b-bench]").blur()
    page.click("[data-act=e-menu] >> nth=0")
    page.click("[data-act=finish]")
    page.click("[data-act=start]")
    page.click("[data-act=pick-ex][data-id=b-bench]")
    ok(page.inner_text(".entry >> nth=0 >> .fixnote") == "記得收肩胛", "新的訓練加入同一個動作也顯示")
    ok(not errs, "v05 console：" + "; ".join(errs[:3]))
    ok(not reqs, "v05 外部請求：" + ", ".join(reqs[:3]))
    ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--shots")
    a = ap.parse_args()
    if a.shots:
        os.makedirs(a.shots, exist_ok=True)
    httpd, url = serve()
    base = url.rsplit("/", 1)[0]
    with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
        b = p.chromium.launch()
        try:
            if a.full:
                for W in [320, 390, 768, 1280]:
                    for sc in ["light", "dark"]:
                        overview(b, url, base, W, sc, a.shots, f"{W}-{sc}")
            else:
                overview(b, url, base, 390, "light", a.shots, "390-light")
                overview(b, url, base, 390, "dark", a.shots, "390-dark")
                overview(b, url, base, 1280, "light", a.shots, "1280-light")
            flow(b, url, base, tmp, a.shots)
            flow_storage_fail(b, url, base)
            flow_v02(b, url, base, a.shots)
            flow_v03(b, url, base, a.shots)
            flow_v04(b, url, base, a.shots)
            flow_v05(b, url, base, a.shots)
        except Exception as e:
            fails.append(f"例外：{type(e).__name__}: {str(e)[:1500]}")
        finally:
            b.close()
            httpd.shutdown()
    if fails:
        print(f"✗ e2e：{len(fails)} 項失敗")
        for f in fails[:40]:
            print("  - " + f)
        sys.exit(1)
    if os.environ.get("VERBOSE"):
        print("✓ e2e 通過")


if __name__ == "__main__":
    main()
