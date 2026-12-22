// 靜態檢查（00 第七節之 1）
const { readHTML, scriptOf, suite } = require("./harness");
const T = suite("static");
const html = readHTML();
const js = scriptOf(html);
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || "";

// 1. 靜態 id 不重複（排除含 ${} 的動態 id）
const ids = [...html.matchAll(/\bid="([^"$]+)"/g)].map(m => m[1]);
const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
T.ok(!dup.length, "重複的 id：" + [...new Set(dup)].join(", "));

// 2. 沒有寫死色碼：token 定義行之外不可有 #hex / rgb()
const cssLines = css.split("\n").filter(l => !/^\s*--[\w-]+:/.test(l) && !/^\s*:root|^@media \(prefers-color-scheme/.test(l));
const tokenBlockFree = css.replace(/:root\{[\s\S]*?\}/g, "").replace(/@media \(prefers-color-scheme: dark\)\{:root:not\(\[data-theme="light"\]\)\{[\s\S]*?\}\}/g, "").replace(/:root\[data-theme="dark"\]\{[\s\S]*?\}/g, "");
const hexInCss = tokenBlockFree.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
T.ok(!hexInCss.length, "CSS 有寫死色碼：" + hexInCss.join(", "));
const rgb = (tokenBlockFree.match(/rgba?\([^)]*\)/g) || []).filter(x => x.replace(/\s/g, "") !== "rgba(0,0,0,.18)");
T.ok(!rgb.length, "CSS 有寫死 rgb()：" + rgb.join(", "));
const hexInJs = (js.match(/["'`][^"'`\n]*#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b[^"'`\n]*["'`]/g) || []).filter(s => !/&#\d+;/.test(s));
T.ok(!hexInJs.length, "JS 有寫死色碼：" + hexInJs.join(" | "));
const named = (js.match(/fillStyle\s*=\s*"[^"]+"/g) || []).filter(s => !/"white"/.test(s));
T.ok(!named.length, "canvas 用了未允許的顏色：" + named.join(", "));
T.ok(!/style="[^"]*(color|background)\s*:/i.test(html), "inline style 裡寫了顏色");

// 3. 沒有外部載入、沒有 cookie
T.ok(!/(src|href)\s*=\s*["']?https?:/i.test(html), "有 http(s) 外部載入");
T.ok(!/url\(\s*["']?https?:/i.test(css), "CSS 有外部 url()");
T.ok(!/\bfetch\s*\(|XMLHttpRequest|\bimport\s*\(|navigator\.sendBeacon|new\s+WebSocket|<link[^>]+stylesheet/.test(html), "有網路請求或外部樣式");
T.ok(!/document\.cookie/.test(js), "用了 cookie");
T.ok(!/claude:/.test(html.match(/<head>[\s\S]*?<\/head>/)[0]), "head 有 claude: meta");

// 4. localStorage 只在 store 內，鍵名只有允許的
const sStart = js.indexOf("const store = {"), sEnd = js.indexOf("function validateImport");
T.ok(sStart > 0 && sEnd > sStart, "找不到 store 區塊");
const lsUses = [...js.matchAll(/localStorage/g)].map(m => m.index);
T.ok(lsUses.length > 0 && lsUses.every(i => i > sStart && i < sEnd), "store 以外用到 localStorage");
T.ok(!/indexedDB\.open/.test(js.slice(0, sStart) + js.slice(sEnd)), "store 以外開 IndexedDB");
const keys = [...js.slice(sStart, sEnd).matchAll(/"(workout-log[^"]*)"/g)].map(m => m[1]);
const allowed = ["workout-log-data", "workout-log-theme", "workout-log-data-bad", "workout-log"];
T.ok(keys.every(k => allowed.includes(k)), "未允許的儲存鍵：" + keys.filter(k => !allowed.includes(k)).join(", "));

// 5. 使用者文字插入 HTML 都經過 esc()
const risky = /\$\{(?![^}]*\b(?:esc|shortDate|dateLabel)\()[^}]*\b(?:w|e|e0|x|ex|d|s|t|p|it|imp|dup|r|UI)\.(name|en|memo|id|wid|exId|date|pickQ|hQ|exQ|exErr)\b[^}]*\}/g;
// toast() 與 UI.exErr 會在顯示時經過 esc()；欄位只當條件或函式參數（後面接 ? 或 )）的不算
const bad = (js.split("\n").filter(l => !/toast\(|persistUndoable\(|UI\.exErr = /.test(l)).join("\n").match(risky) || [])
  .filter(m => !/\.trim\(\)|[!=]==|\.get\(/.test(m))
  .filter(m => !/^\$\{[^}]*?\b\w+\.(?:name|en|memo|id|wid|exId|date|pickQ|hQ|exQ|exErr)\b\s*(?:\)|\?)/.test(m));
T.ok(!bad.length, "未跳脫的使用者文字：" + bad.join(" | "));
T.ok(!/\.innerHTML\s*=\s*(?![\s]|render\w*\(|target\[1\]\(\)|esc\()/.test(js), "innerHTML 指派了未經 render／esc 的內容");

// 6. 版本常數格式、外層
T.ok(/const APP_VERSION = "\d+\.\d+";/.test(js) && /const UPDATED = "\d{4}-\d{2}-\d{2}";/.test(js), "APP_VERSION／UPDATED 格式");
T.ok(/^<!doctype html>/i.test(html) && /<html lang="zh-Hant">/.test(html) && /viewport-fit=cover/.test(html), "GitHub Pages 外層");
T.ok(/rel="apple-touch-icon" href="data:image\/png;base64,/.test(html), "apple-touch-icon 需為 data URI");
T.ok(/\.seg input\{[^}]*width:1px;height:1px/.test(css), ".seg input 要 1px");
T.ok(!/\(\?<[=!]/.test(js), "用了 lookbehind（iOS 舊版不支援）");

// 7. 文字與底色的對比 ≥ 4.5（淺色、深色都算）
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const tokensOf = block => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]));
const light = tokensOf(css.match(/:root\{[\s\S]*?\}/)[0]);
const dark = { ...light, ...tokensOf(css.match(/:root\[data-theme="dark"\]\{[\s\S]*?\}/)[0]) };
const autoDark = { ...light, ...tokensOf(css.match(/@media \(prefers-color-scheme: dark\)\{[\s\S]*?\}\}/)[0]) };
T.eq(autoDark, dark, "自動深色與手動深色的 token 要相同");
const pairs = [["ink", "bg"], ["ink", "surface"], ["ink", "surface2"], ["ink", "warn-bg"], ["ink", "danger-bg"], ["muted", "bg"], ["muted", "surface"], ["muted", "surface2"], ["muted", "accent-weak"], ["accent", "bg"], ["accent", "surface"], ["accent", "surface2"], ["accent", "accent-weak"], ["accent", "warn-bg"], ["accent-ink", "accent"], ["bar-ink", "bar"], ["bar-muted", "bar"], ["surface", "ok"], ["ok", "surface"], ["warn", "surface"], ["info", "surface"], ["danger", "surface"], ["danger", "danger-bg"], ["bg", "ink"]];
[["淺色", light], ["深色", dark]].forEach(([n, t]) => pairs.forEach(([a, b]) => T.ok(ratio(t[a], t[b]) >= 4.5, `${n} ${a} 在 ${b} 上對比 ${ratio(t[a], t[b]).toFixed(2)}`)));

T.done();
