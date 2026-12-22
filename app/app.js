// App ôn HSK5: thẻ từ, trắc nghiệm từ vựng, bài khóa bấm tra từ, bài tập có chấm và lưu bài làm.
// Không dùng thư viện ngoài; tiến độ lưu trên máy chủ (data/user/progress.json) để Mac và điện thoại dùng chung.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pad = (n) => String(n).padStart(2, "0");
const dayNum = (t = Date.now()) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
const fmtDay = (d) => { const x = new Date(d * 86400000); return `${pad(x.getUTCDate())}/${pad(x.getUTCMonth() + 1)}`; };
const fmtTime = (t) => { const x = new Date(t); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)} ${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- Tiến độ học và đồng bộ ----------
const LOCAL = "hsk5-progress";
let P = null;
const blank = () => ({ rev: 0, cards: {}, log: [], answers: {}, saved: {}, settings: { newPerDay: 10 } });
const normalize = (d) => ({ ...blank(), ...d, settings: { ...blank().settings, ...(d && d.settings) } });

function merge(mine, theirs) {
  // Hai thiết bị cùng ghi: mỗi mục giữ bản có thời điểm mới hơn, nhật ký thì gộp lại.
  const out = normalize(theirs);
  const newer = (a, b, key) => (!b || (a && (a[key] || 0) >= (b[key] || 0)) ? a : b);
  for (const [id, c] of Object.entries(mine.cards)) out.cards[id] = newer(c, out.cards[id], "last");
  for (const [id, a] of Object.entries(mine.answers)) out.answers[id] = newer(a, out.answers[id], "t");
  for (const [id, s] of Object.entries(mine.saved)) out.saved[id] = newer(s, out.saved[id], "t");
  out.relearn = out.relearn || {};
  for (const [id, r] of Object.entries(mine.relearn || {})) out.relearn[id] = newer(r, out.relearn[id], "t");
  // Thẻ ôn cấu trúc và sổ câu sai cũng gộp theo thời điểm như trên.
  if (mine.gcards || out.gcards) { out.gcards = out.gcards || {}; for (const [id, c] of Object.entries(mine.gcards || {})) out.gcards[id] = newer(c, out.gcards[id], "last"); }
  if (mine.confuse || out.confuse) { out.confuse = out.confuse || {}; for (const [id, c] of Object.entries(mine.confuse || {})) out.confuse[id] = newer(c, out.confuse[id], "t"); }
  if (mine.wrong || out.wrong) { out.wrong = out.wrong || {}; for (const [id, w] of Object.entries(mine.wrong || {})) out.wrong[id] = newer(w, out.wrong[id], "t"); }
  const seen = new Set(out.log.map((e) => e.id));
  out.log = out.log.concat(mine.log.filter((e) => !seen.has(e.id))).sort((a, b) => a.t - b.t);
  // Điểm kiểm tra và kỷ lục trò chơi: gộp theo thời điểm, không để bản nào đè mất bản nào.
  const tests = new Map([...(out.tests || []), ...(mine.tests || [])].map((t) => [t.t, t]));
  if (tests.size) out.tests = [...tests.values()].sort((a, b) => a.t - b.t);
  if (mine.games) out.games = { ...(out.games || {}), ...mine.games };
  out.settings = mine.settings;
  return out;
}

function setSync(text, err) { const el = $("#sync"); el.textContent = text; el.className = err ? "err" : ""; }

// Bộ nhớ đệm IndexedDB cho nội dung bài học (~5.8 MB): chỉ tải lại bài nào đã thay đổi.
const lessonCache = (() => {
  let dbp = null;
  const open = () => {
    if (!("indexedDB" in window)) return Promise.resolve(null);
    return (dbp = dbp || new Promise((res) => {
      try {
        const req = indexedDB.open("hsk5-cache", 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("lessons")) req.result.createObjectStore("lessons", { keyPath: "k" }); };
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
      } catch { res(null); }
    }));
  };
  return {
    async getAll(ns) {
      const map = new Map();
      const db = await open();
      if (!db) return map;
      return new Promise((res) => {
        try {
          const tx = db.transaction("lessons", "readonly"), cur = tx.objectStore("lessons").getAll();
          cur.onsuccess = () => {
            for (const r of cur.result || []) if (r.ns === ns) map.set(r.id, r);
            res(map);
          };
          cur.onerror = () => res(map);
        } catch { res(map); }
      });
    },
    async putMany(ns, rows) {
      if (!rows.length) return;
      const db = await open();
      if (!db) return;
      return new Promise((res) => {
        try {
          const tx = db.transaction("lessons", "readwrite"), st = tx.objectStore("lessons");
          for (const r of rows) st.put({ k: `${ns}:${r.id}`, ns, id: r.id, stamp: r.stamp, d: r.d, imgs: r.imgs || {} });
          tx.oncomplete = () => res();
          tx.onerror = () => res();
        } catch { res(); }
      });
    },
    async prune(ns, keepIds) {
      const db = await open();
      if (!db) return;
      return new Promise((res) => {
        try {
          const keep = new Set(keepIds);
          const tx = db.transaction("lessons", "readwrite"), st = tx.objectStore("lessons"), cur = st.getAllKeys();
          cur.onsuccess = () => {
            for (const k of cur.result || []) {
              if (typeof k === "string" && k.startsWith(ns + ":") && !keep.has(Number(k.slice(ns.length + 1)))) st.delete(k);
            }
          };
          tx.oncomplete = () => res();
          tx.onerror = () => res();
        } catch { res(); }
      });
    },
  };
})();

// Nơi lưu dữ liệu. Mặc định là máy chủ chạy trên máy (server.js); bản online thay các hàm này bằng Supabase.
const store = {
  key: () => LOCAL,
  async get() { return (await fetch("/api/progress")).json(); },
  async put(doc) {
    const res = await fetch("/api/progress", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(doc) });
    if (res.ok) return { rev: (await res.json()).rev };
    if (res.status === 409) return { conflict: await res.json() };
    throw new Error(res.status);
  },
  async lessons() {
    const [list, cached] = await Promise.all([
      fetch("/api/lessons").then((r) => r.json()),
      lessonCache.getAll("local"),
    ]);
    const stale = list.filter((m) => { const c = cached.get(m.id); return !c || !m.mtime || c.stamp !== String(m.mtime); });
    if (stale.length) {
      const fresh = await Promise.all(stale.map(async (m) => ({
        id: m.id,
        stamp: String(m.mtime || ""),
        d: await fetch(`/data/lessons/${pad(m.id)}.json`).then((r) => r.json()),
        imgs: await fetch(`/api/images/${m.id}`).then((r) => r.json()).catch(() => ({})),
      })));
      for (const r of fresh) cached.set(r.id, r);
      lessonCache.putMany("local", fresh);
    }
    lessonCache.prune("local", list.map((m) => m.id));
    return list.map((m) => { const r = cached.get(m.id); return { d: r.d, imgs: r.imgs || {} }; });
  },
  async url(path) { return "/" + path; },
  async backups() {
    const res = await fetch("/api/backups");
    return res.ok ? res.json() : [];
  },
  async backupDoc(id) {
    const res = await fetch(`/api/backups/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error("Không đọc được bản lưu");
    return res.json();
  },
};
// Đường dẫn phát âm thanh; bản online phải xin đường dẫn tạm nên kết quả được nhớ lại.
const urlCache = {};
const mediaUrl = (path) => (urlCache[path] = urlCache[path] || store.url(path));
const audio = (path) => {
  const el = h("audio", { controls: true, preload: "none" });
  mediaUrl(path).then((u) => (u ? (el.src = u) : el.replaceWith(h("div", { class: "sub" }, "Chưa có âm thanh cho phần này."))));
  return el;
};

async function loadProgress() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(store.key())); } catch {}
  try {
    const remote = normalize(await store.get());
    // Bản lưu tạm trên máy này còn thay đổi chưa gửi được thì gộp vào.
    P = local && local.dirty ? merge(normalize(local), remote) : remote;
    P.rev = remote.rev;
    if (local && local.dirty) save();
    setSync("Đã lưu");
  } catch {
    P = normalize(local || {});
    setSync("Mất kết nối máy chủ", true);
  }
}

let saveTimer = null, pushing = false, pending = false;
function save() {
  try { localStorage.setItem(store.key(), JSON.stringify({ ...P, dirty: true })); } catch {}
  setSync("Đang lưu…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(push, 300);
}
async function push() {
  if (pushing) { pending = true; return; }
  pushing = true;
  try {
    for (let tries = 0; tries < 4; tries++) {
      const res = await store.put(P);
      if (!res.conflict) {
        P.rev = res.rev;
        try { localStorage.setItem(store.key(), JSON.stringify(P)); } catch {}
        setSync("Đã lưu");
        break;
      }
      P = merge(P, res.conflict);
      P.rev = res.conflict.rev || 0;
    }
  } catch {
    setSync("Chưa lưu được, sẽ thử lại", true);
    saveTimer = setTimeout(push, 5000);
  }
  pushing = false;
  if (pending) { pending = false; push(); }
}
const logEvent = (e) => P.log.push({ id: uid(), t: Date.now(), ...e });

// ---------- Dữ liệu bài học ----------
let LESSONS = [];           // dữ liệu đầy đủ từng bài
const lessonById = (id) => LESSONS.find((l) => l.id === Number(id));

async function loadLessons() {
  LESSONS = (await store.lessons()).map(({ d, imgs }) => {
    d.items = d.vocab.map((v) => ({
      id: `${d.id}:${v.n}`, lesson: d.id, n: v.n, hanzi: v.hanzi, pinyin: v.pinyin, pos: v.pos, vi: v.vi,
      emoji: v.emoji || "", img: v.img || (imgs[v.n] ? `data/images/${pad(d.id)}/${imgs[v.n]}` : ""), imgCredit: v.imgCredit,
      clip: v.clip, ex: v.ex || [],
    }));
    // 练一练 của sách: mỗi câu luyện đi kèm một mục cấu trúc, làm xong lưu lại và gửi giáo viên chữa.
    const drills = d.grammar.flatMap((g) => (g.book && g.book.drill ? g.book.drill.items : []).map((text, k) => (
      { gid: g.id, word: g.title, task: g.book.drill.title, text, a: (g.book.drill.answers || [])[k], tokens: (g.book.drill.tokens || [])[k], first: k === 0, prompt: `[${g.title}] ${g.book.drill.title}: ${text}` })));
    if (drills.length && !d.exercises.some((x) => x.type === "drill")) {
      let lastGt = -1;
      d.exercises.forEach((x, idx) => { if (x.group === "gt") lastGt = idx; });
      const at = lastGt >= 0 ? lastGt + 1 : d.exercises.findIndex((x) => x.type === "retell");
      d.exercises.splice(at < 0 ? d.exercises.length : at, 0, { id: `${pad(d.id)}-drill`, group: "gt", type: "drill", title: "注释 · 练一练 (Luyện tập ngữ pháp trong sách)", items: drills });
    }
    // Bài tập đặt câu sinh từ phần cấu trúc: mỗi điểm "cách dùng" một đề, xếp vào nhóm luyện thêm cuối bài.
    // Xếp theo mã mục (thứ tự lúc soạn) để thứ tự đề không đổi khi phần cấu trúc được xếp lại theo sách.
    const gnum = (g) => Number((g.id.match(/-g(\d+)$/) || [0, 999])[1]);
    const pts = d.grammar.filter((g) => g.kind === "cách dùng" && g.id).sort((a, b) => gnum(a) - gnum(b));
    if (pts.length && !d.exercises.some((x) => x.type === "compose")) {
      d.exercises.push({ id: `${pad(d.id)}-compose`, group: "extra", type: "compose", title: "Luyện thêm (ngoài sách): Đặt câu với cấu trúc",
        items: pts.map((g) => { const pt = (g.points || [])[0] || {}; return { prompt: `Đặt một câu có dùng: ${g.title}`, word: g.title, pattern: pt.pattern, model: (pt.examples || [])[0] }; }) });
    }
    return d;
  });
}
function savedItems() {
  return Object.entries(P.saved).filter(([, s]) => !s.del)
    .map(([w, s]) => ({ id: `s:${w}`, lesson: s.lesson, hanzi: w, pinyin: s.p, pos: "", vi: s.vi, emoji: "", img: "", ex: [] }));
}
const allItems = () => LESSONS.flatMap((l) => l.items).concat(savedItems());

// ---------- Ôn ngắt quãng ----------
// Điểm: 0 quên, 1 khó, 2 nhớ, 3 dễ. Khoảng cách tính theo ngày; quên thì hỏi lại ngay trong phiên.
function nextCard(card, g, today = dayNum()) {
  const c = card ? { ...card } : { ivl: 0, ease: 2.5, reps: 0, lapses: 0, first: today };
  if (g === 0) { c.lapses += c.reps ? 1 : 0; c.reps = 0; c.ivl = 0; c.ease = Math.max(1.3, c.ease - 0.2); }
  else if (c.reps === 0) { c.ivl = [0, 1, 2, 4][g]; c.reps = 1; }
  else {
    if (g === 1) { c.ivl = Math.max(1, c.ivl * 1.2); c.ease = Math.max(1.3, c.ease - 0.15); }
    if (g === 2) c.ivl = Math.max(1, c.ivl * c.ease);
    if (g === 3) { c.ivl = Math.max(1, c.ivl * c.ease * 1.3); c.ease += 0.15; }
    c.reps += 1;
  }
  c.ivl = Math.round(c.ivl * 10) / 10;
  c.due = today + Math.round(c.ivl);
  c.last = Date.now();
  return c;
}
// Từ cần học lại: từ nào bị quên (hoặc làm sai) thì tự vào danh sách này, nhớ đúng RELEARN_GOAL lần liên tiếp thì ra.
const RELEARN_GOAL = 2;
function trackRelearn(id, remembered) {
  P.relearn = P.relearn || {};
  const cur = P.relearn[id];
  if (!remembered) P.relearn[id] = { streak: 0, since: cur && !cur.done ? cur.since : Date.now(), t: Date.now() };
  else if (cur && !cur.done) {
    const streak = cur.streak + 1;
    P.relearn[id] = streak >= RELEARN_GOAL ? { done: true, t: Date.now() } : { ...cur, streak, t: Date.now() };
  }
}
// Lần đầu có tính năng này: đưa vào danh sách những từ mà lượt ôn gần nhất trước đây là "quên".
function backfillRelearn() {
  if (P.relearn) return;
  P.relearn = {};
  const last = {};
  for (const e of P.log) if (e.k === "card") last[e.r] = e;
  for (const [id, e] of Object.entries(last)) if (e.g === 0) P.relearn[id] = { streak: 0, since: e.t, t: e.t };
  if (Object.keys(P.relearn).length) save();
}
const relearnItems = () => { const r = P.relearn || {}; return allItems().filter((i) => r[i.id] && !r[i.id].done).sort((a, b) => r[a.id].since - r[b.id].since); };
// Cặp từ hay nhầm: chọn nhầm từ này thành từ kia thì ghi lại, lần sau cố ý cho hai từ đứng chung một câu hỏi.
// Mỗi lần chọn đúng khi từ kia cũng có mặt thì trừ một; về 0 là hết nhầm.
const pairKey = (a, b) => [a.id, b.id].sort().join("|");
function confusedWith(it) {
  const ids = Object.entries(P.confuse || {}).filter(([k, c]) => c.n > 0 && k.split("|").includes(it.id)).map(([k]) => k.split("|").find((x) => x !== it.id));
  return ids.length ? allItems().filter((o) => ids.includes(o.id)) : [];
}
function noteConfuse(it, picked, opts) {
  P.confuse = P.confuse || {};
  if (picked !== it) { const k = pairKey(it, picked); P.confuse[k] = { n: ((P.confuse[k] || {}).n || 0) + 1, t: Date.now() }; }
  else for (const o of opts) { const k = o !== it && pairKey(it, o), c = k && P.confuse[k]; if (c && c.n > 0) P.confuse[k] = { n: c.n - 1, t: Date.now() }; }
  save();
}
function confusePairs() {
  const byId = new Map(allItems().map((i) => [i.id, i]));
  return Object.entries(P.confuse || {}).filter(([, c]) => c.n > 0).map(([k, c]) => ({ a: byId.get(k.split("|")[0]), b: byId.get(k.split("|")[1]), n: c.n }))
    .filter((p) => p.a && p.b).sort((x, y) => y.n - x.n);
}
function grade(item, g, mode) {
  P.cards[item.id] = nextCard(P.cards[item.id], g);
  trackRelearn(item.id, g > 0);
  logEvent({ k: "card", r: item.id, g, m: mode });
  save();
}
const ivlLabel = (card, g) => { const d = Math.round(nextCard(card, g).ivl); return g === 0 ? "hỏi lại ngay" : d <= 1 ? "mai" : `${d} ngày`; };
const status = (id) => { const c = P.cards[id]; return !c ? "new" : c.ivl >= 7 ? "known" : "learn"; };
const dueItems = () => { const t = dayNum(); return allItems().filter((i) => P.cards[i.id] && P.cards[i.id].due <= t); };
function newItemsToday() {
  const t = dayNum();
  const introduced = Object.values(P.cards).filter((c) => c.first === t).length;
  return allItems().filter((i) => !P.cards[i.id]).slice(0, Math.max(0, P.settings.newPerDay - introduced));
}
function streak() {
  const days = new Set(P.log.map((e) => dayNum(e.t)));
  let d = dayNum(), n = 0;
  if (!days.has(d)) d -= 1;
  while (days.has(d)) { n++; d--; }
  return n;
}

// ---------- Phát âm ----------
// Câu và từ chưa có tệp đọc của giáo trình được đọc bằng giọng Microsoft Edge: máy chủ sinh tệp mp3 một lần,
// lưu lại, lần sau chỉ trả đường dẫn. Máy chủ không đọc được thì dùng giọng của thiết bị.
function deviceSpeak(text, rate) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN"; u.rate = rate * 0.75;
  const v = speechSynthesis.getVoices().find((x) => x.lang.replace("_", "-").startsWith("zh-CN"));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
const ttsUrls = {};
function ttsUrl(text) {
  const t = text.replace(/[•·]/g, "").replace(/\s+/g, " ").trim();
  if (!ttsUrls[t]) {
    ttsUrls[t] = (async () => {
      const headers = typeof authHeader === "function" ? await authHeader() : {};
      const r = await fetch("/api/tts?text=" + encodeURIComponent(t), { headers });
      if (!r.ok) throw new Error(`tts ${r.status}`);
      return (await r.json()).url;
    })();
    ttsUrls[t].catch(() => delete ttsUrls[t]);    // lỗi thì lần sau thử lại
  }
  return ttsUrls[t];
}
// rate: tốc độ phát, 1 là bình thường; không truyền thì theo nút "Đọc chậm".
let speakSeq = 0;
async function speak(text, rate) {
  const r = rate || (slow() ? 0.8 : 1), seq = ++speakSeq;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  player.pause();
  try {
    const url = await ttsUrl(text);
    if (seq !== speakSeq) return;                 // người dùng đã bấm câu khác trong lúc chờ
    player.src = url;
    player.preservesPitch = true;
    player.playbackRate = r;
    await player.play();
  } catch (e) {
    if (seq === speakSeq) deviceSpeak(text, r);
  }
}
// Từ mới được phát bằng tệp đọc thật của giáo trình (mỗi từ một tệp, cắt sẵn);
// từ chưa có tệp riêng thì đọc bằng giọng Edge như trên.
const player = new Audio();
const slow = () => P && P.settings.slow !== false;     // mặc định đọc chậm
function findVocab(w) {
  if (!w) return null;
  const clean = String(w).replace(/^[A-D]\.\s*/, "").trim();
  return (curLesson && curLesson.items && curLesson.items.find((i) => i.hanzi === clean))
    || LESSONS.flatMap((l) => l.items || []).find((i) => i.hanzi === clean) || null;
}
function vocabHint(w) {
  const v = findVocab(w);
  return v ? `${v.pinyin} — ${v.vi}` : "";
}
async function pronounce(x) {
  if (typeof x === "string") {
    const clean = x.replace(/^[A-D]\.\s*/, "").replace(/___+/g, "，").replace(/\s*／\s*/g, "，").trim();
    if (!clean) return;
    if (clean.length <= 6 && !/[，。！？、]/.test(clean)) {
      const hit = findVocab(clean);
      if (hit && hit.clip) x = hit;
      else return speak(clean);
    } else return speak(clean);
  }
  if (!x.clip) return speak(x.hanzi);
  ++speakSeq;                                     // bỏ câu Edge đang chờ tải, nếu có
  try {
    const url = await mediaUrl(x.clip);
    if (!url) return speak(x.hanzi);
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    player.pause();
    player.src = url;
    player.preservesPitch = true;
    player.playbackRate = slow() ? 0.75 : 1;
    await player.play();
  } catch { speak(x.hanzi); }
}
// Câu ví dụ cách dùng của một từ: tô đậm từ đang học, bấm vào câu để nghe đọc cả câu.
function exampleView(item, max = 2) {
  if (!item.ex || !item.ex.length) return null;
  return h("div", { class: "examples" }, item.ex.slice(0, max).map(([zh, vi]) => {
    const at = zh.indexOf(item.hanzi);
    const body = at < 0 ? [zh] : [zh.slice(0, at), h("b", {}, item.hanzi), zh.slice(at + item.hanzi.length)];
    return h("div", { class: "example", title: "Bấm để nghe", onclick: (e) => { e.stopPropagation(); speak(zh); } },
      h("div", { class: "zh" }, body), h("div", { class: "sub" }, vi));
  }));
}
const speakBtn = (x) => h("button", { class: "btn", title: "Nghe phát âm", onclick: (e) => { e.stopPropagation(); pronounce(x); } }, "🔊");

// ---------- Điều hướng ----------
const view = $("#view");
const routes = [];
const route = (re, fn) => routes.push([re, fn]);
let READY = false;
// Menu trên điện thoại: bấm nút để mở, chọn mục xong tự đóng.
const topBar = $("#top"), menuBtn = $("#menu");
const setMenu = (open) => { topBar.classList.toggle("open", open); menuBtn.setAttribute("aria-expanded", String(open)); menuBtn.textContent = open ? "✕ Đóng" : "☰ Menu"; };
menuBtn.addEventListener("click", () => setMenu(!topBar.classList.contains("open")));
$("#top nav").addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
function markNav() {
  // Tô đậm mục đang mở: ưu tiên mục trùng hẳn đường dẫn, không có thì lấy mục cùng nhóm (phần đầu đường dẫn).
  const path = location.hash.replace(/^#\/?/, "");
  const links = [...document.querySelectorAll("#top nav a")].filter((a) => (a.getAttribute("href") || "").startsWith("#/"));
  const to = (a) => a.getAttribute("href").replace(/^#\/?/, "");
  const exact = links.some((a) => to(a) === path);
  document.querySelectorAll("#top nav a").forEach((a) => a.classList.remove("on"));
  for (const a of links) a.classList.toggle("on", exact ? to(a) === path : to(a).split("/")[0] === path.split("/")[0] && !to(a).includes("/"));
}
function render() {
  setMenu(false);
  markNav();
  if (!READY) return;
  closeSheet();
  document.onkeydown = null;
  const path = location.hash.replace(/^#\/?/, "");
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) { view.replaceChildren(); fn(...m.slice(1)); window.scrollTo(0, 0); return; }
  }
  location.hash = "#/";
}
const go = (p) => { location.hash = p; };
// Thêm nội dung vào trang; nhận cả mảng lồng nhau và bỏ qua giá trị rỗng.
const add = (...kids) => view.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));

// ---------- Trang chủ ----------
route(/^$/, () => {
  if (typeof teacherHome === "function" && teacherHome()) return;
  const due = dueItems(), fresh = newItemsToday(), items = allItems();
  const today = dayNum();
  const doneToday = P.log.filter((e) => dayNum(e.t) === today && e.k === "card").length;
  add(
    h("h1", {}, "Hôm nay"),
    h("div", { class: "grid" },
      h("div", { class: "stat" }, h("b", {}, due.length), h("span", {}, "thẻ đến hạn ôn")),
      h("div", { class: "stat" }, h("b", {}, fresh.length), h("span", {}, "từ mới hôm nay")),
      h("div", { class: "stat" }, h("b", {}, doneToday), h("span", {}, "lượt ôn đã làm hôm nay")),
      h("div", { class: "stat" }, h("b", {}, streak()), h("span", {}, "ngày học liên tiếp"))),
    h("div", { class: "card row" },
      h("button", { class: "btn pri big", disabled: !(due.length + fresh.length), onclick: () => go("#/study/due/mix") },
        due.length + fresh.length ? `Bắt đầu ôn (${due.length + fresh.length} thẻ)` : "Hôm nay đã ôn xong"),
      due.length + fresh.length ? h("a", { class: "btn", href: "#/study/due/flash", title: "Ôn tất cả bằng thẻ lật, tự chấm" }, "Chỉ thẻ lật") : null,
      due.length + fresh.length ? h("a", { class: "btn", href: "#/study/due/auto", title: "Tự đọc, tự lật, tự chuyển thẻ" }, "Thẻ lật tự động") : null,
      h("span", { class: "sub" }, `Đã học ${items.filter((i) => P.cards[i.id]).length}/${items.length} từ · `,
        h("label", {}, "từ mới mỗi ngày ",
          h("select", { onchange: (e) => { P.settings.newPerDay = Number(e.target.value); save(); render(); } },
            [5, 10, 15, 20, 30].map((n) => h("option", { value: n, selected: n === P.settings.newPerDay }, n)))))),
    typeof importCard === "function" ? importCard() : null,
    typeof reviewNotice === "function" ? reviewNotice() : null,
    typeof homeExtras === "function" ? homeExtras() : null,
    typeof reviewExtras === "function" ? reviewExtras() : null,
    h("h2", {}, "Bài học"),
    LESSONS.length ? null : h("div", { class: "card sub" }, "Chưa có bài học nào. Quản trị cần nạp nội dung trước."),
    LESSONS.map((l) => {
      const learned = l.items.filter((i) => P.cards[i.id]).length;
      const exDone = l.exercises.filter((x) => exSummary(l, x)).length;
      return h("a", { class: "card", href: `#/lesson/${l.id}/words`, style: "display:block;color:inherit" },
        h("h3", {}, `Bài ${l.id}: `, h("span", { class: "zh" }, l.title.zh)),
        h("div", { class: "sub" }, `${l.title.vi} · ${learned}/${l.items.length} từ đã học · ${exDone}/${l.exercises.length} bài tập đã làm`),
        h("div", { class: "bar" }, h("i", { style: `width:${Math.round(100 * learned / l.items.length)}%` })));
    }));
});

// ---------- Trang bài học ----------
const TABS = [["words", "Từ mới"], ["text", "Bài khóa"], ["grammar", "Cấu trúc"], ["ex", "Bài tập"]];
const MODES = [["flash", "Thẻ lật"], ["auto", "Thẻ lật tự động"], ["vi", "Chữ → nghĩa"], ["han", "Nghĩa → chữ"], ["listen", "Nghe chọn từ"], ["pic", "Nhìn hình đoán từ"], ["cloze", "Điền từ vào câu"], ["dict", "Nghe chép câu"], ["type", "Gõ chữ Hán"], ["write", "Tập viết"]];

route(/^lesson\/(\d+)\/(\w+)$/, (id, tab) => {
  const l = lessonById(id);
  if (!l) return go("#/");
  add(
    h("h1", {}, `Bài ${l.id}: `, h("span", { class: "zh" }, l.title.zh)),
    h("div", { class: "sub" }, l.title.vi),
    h("div", { class: "tabs" }, TABS.map(([k, name]) => h("a", { href: `#/lesson/${l.id}/${k}`, class: k === tab ? "on" : "" }, name))));
  ({ words: tabWords, text: tabText, grammar: tabGrammar, ex: tabEx }[tab] || tabWords)(l);
});

function tabWords(l) {
  const pics = l.items.filter((i) => i.img || i.emoji).length;
  add(
    h("div", { class: "card" },
      h("div", { class: "sub" }, "Chọn cách ôn. Kết quả mỗi lượt đều được ghi lại để xếp lịch ôn."),
      h("div", { class: "row", style: "margin-top:8px" },
        MODES.map(([m, name]) => h("button", { class: "btn" + (m === "flash" ? " pri" : ""), disabled: m === "pic" && pics < 4,
          onclick: () => go(m === "write" ? `#/write/${l.id}/${l.items[0].n}` : `#/study/l${l.id}/${m}`) }, m === "pic" ? `${name} (${pics})` : name)),
        h("button", { class: "btn", onclick: () => go(`#/game/l${l.id}`) }, "🎮 Trò chơi ghép cặp")),
      h("div", { class: "row sub", style: "margin-top:10px" },
        h("button", { class: "btn" + (slow() ? " on" : ""), onclick: () => { P.settings.slow = !slow(); save(); render(); } }, slow() ? "Đọc chậm: đang bật" : "Đọc chậm: đang tắt"),
        l.items.some((i) => i.clip) ? "Bài này phát âm bằng giọng đọc thật của giáo trình." : "Bài này chưa có giọng đọc thật cho từng từ, đang dùng giọng của thiết bị.")),
    [].concat(l.audio.vocab).map(audio),
    // Mỗi từ một dòng gọn: chữ Hán, pinyin, nghĩa. Bấm vào dòng nghĩa để mở hoặc đóng câu ví dụ.
    h("div", { class: "wordlist" }, l.items.map((i) => {
      const ex = exampleView(i, 2);
      const box = ex ? h("div", { hidden: true }, ex) : null;
      const arrow = ex ? h("span", { class: "more" }, "ví dụ ›") : null;
      return h("div", { class: "word" },
        h("div", { class: "wtop" },
          h("span", { class: "dot " + status(i.id), title: { new: "Chưa học", learn: "Đang học", known: "Đã thuộc" }[status(i.id)] }),
          h("span", { class: "num", title: "Số thứ tự trong sách" }, i.n),
          h("span", { class: "h", onclick: () => pronounce(i) }, i.hanzi),
          h("span", { class: "p" }, i.pinyin),
          h("a", { class: "btn mini", href: `#/write/${l.id}/${i.n}`, title: "Xem cách viết và tập viết" }, "✍")),
        h("div", { class: "wmean" + (ex ? " tap" : ""), onclick: () => {
          if (!box) return;
          box.hidden = !box.hidden;
          arrow.textContent = box.hidden ? "ví dụ ›" : "ẩn ví dụ ⌄";
        } }, h("span", {}, i.emoji ? i.emoji + " " : "", i.vi, i.pos ? h("span", { class: "tag" }, i.pos) : null), arrow),
        box);
    })),
    h("div", { class: "sub", style: "margin-top:8px" }, "Chấm xám: chưa học · vàng: đang học · xanh: đã thuộc (khoảng ôn từ 7 ngày). Bấm vào chữ Hán để nghe, bấm vào dòng nghĩa để xem câu ví dụ."),
    // Danh sách phụ cuối bảng từ của sách: tên riêng (专有名词) và thuật ngữ (科学名词). Không đưa vào lịch ôn.
    ["专有名词", "科学名词"].map((grp) => {
      const list = (l.names || []).filter((x) => (x.group || "专有名词") === grp);
      return list.length ? [h("h2", {}, grp === "专有名词" ? "Tên riêng " : "Thuật ngữ khoa học ", h("span", { class: "zh sub" }, grp)),
        h("div", { class: "wordlist" }, list.map((x) => h("div", { class: "word nodot" },
          h("div", { class: "wtop" }, h("span", { class: "num" }, x.n), h("span", { class: "h", onclick: () => speak(x.hanzi) }, x.hanzi), h("span", { class: "p" }, x.pinyin)),
          h("div", { class: "wmean" }, h("span", {}, x.vi)))))] : null;
    }));
}

// ---------- Bài khóa: đánh dấu từ mới, bấm vào từ để tra ----------
const HAN = /[一-鿿]/;
// Một dòng chữ đã tách từ: từ nào cũng bấm được để xem pinyin và nghĩa. Dùng cho bài khóa và phần cấu trúc.
function tokenLine(l, toks, repaint) {
  const byN = l.byN || (l.byN = Object.fromEntries(l.items.map((i) => [i.n, i])));
  return toks.map(([w, n]) => {
    if (!HAN.test(w)) return w;
    const g = l.gloss[w], item = n ? byN[n] : null;
    const info = item && item.hanzi === w ? { hanzi: w, pinyin: item.pinyin, vi: item.vi, pos: item.pos, n, item }
      : { hanzi: w, pinyin: g ? g[0] : "", vi: g ? g[1] : "", pos: "", n, base: item };
    const saved = P.saved[w] && !P.saved[w].del;
    return h("span", { class: "w" + (n ? " new" : "") + (saved ? " saved" : ""), onclick: (e) => { e.stopPropagation(); openWord(info, l, e.currentTarget, repaint || (() => {})); } },
      h("ruby", {}, w, h("rt", {}, info.pinyin)));
  });
}
function tabText(l) {
  const box = h("div", { class: "card text" });
  const paint = () => box.replaceChildren(...l.textTokens.map((para) => h("p", {}, tokenLine(l, para, paint))));
  paint();
  add(
    [].concat(l.audio.text).map(audio),
    h("div", { class: "row" },
      h("button", { class: "btn", onclick: (e) => { box.classList.toggle("py"); e.target.classList.toggle("on"); } }, "Hiện pinyin"),
      h("span", { class: "sub" }, "Nền vàng: từ mới của bài · gạch chấm xanh: từ bạn đã lưu · bấm vào từ bất kỳ để xem pinyin và nghĩa.")),
    box);
}

function closeSheet() { const s = $("#sheet"); s.hidden = true; s.replaceChildren(); document.querySelectorAll(".w.sel").forEach((x) => x.classList.remove("sel")); }
function openWord(info, l, el, repaint) {
  closeSheet();
  el.classList.add("sel");
  const saved = P.saved[info.hanzi] && !P.saved[info.hanzi].del;
  const sheet = $("#sheet");
  sheet.append(h("div", { class: "in" },
    h("div", { class: "big" }, info.hanzi),
    h("div", { class: "body" },
      h("div", { class: "py" }, info.pinyin || "—", info.pos ? h("span", { class: "tag" }, info.pos) : null,
        info.n ? h("span", { class: "tag acc" }, `từ mới số ${info.n}`) : null),
      h("div", {}, info.vi || "Chưa có nghĩa cho từ này."),
      info.item ? exampleView(info.item, 1) : null,
      info.base ? h("div", { class: "sub" }, `Từ gốc trong bảng từ mới: ${info.base.hanzi} (${info.base.pinyin}) ${info.base.vi}`) : null,
      h("div", { class: "row", style: "margin-top:8px" },
        speakBtn(info.item || info.hanzi),
        h("a", { class: "btn", href: info.item ? `#/write/${l.id}/${info.item.n}` : `#/write/w/${encodeURIComponent(info.hanzi)}` }, "✍ Cách viết"),
        info.n ? null : h("button", { class: "btn" + (saved ? " on" : ""), onclick: () => {
          P.saved[info.hanzi] = saved ? { del: true, t: Date.now() } : { p: info.pinyin, vi: info.vi, lesson: l.id, t: Date.now() };
          save(); repaint(); closeSheet();
        } }, saved ? "Bỏ khỏi sổ từ" : "Lưu vào sổ từ để ôn"),
        h("button", { class: "btn", onclick: closeSheet }, "Đóng")))));
  sheet.hidden = false;
  // Từ mới của bài: vừa hiện nghĩa vừa đọc luôn. Từ khác thì chờ bấm nút loa.
  if (info.item) pronounce(info.item);
}

// ---------- Cấu trúc ----------
// Nội dung một mục cấu trúc, xếp theo sách: lời giải thích tiếng Việt, rồi nguyên văn giải thích và ví dụ của sách.
// Mục chưa có phần của sách thì hiện ví dụ tự soạn. Dùng chung cho thẻ "Cấu trúc" và phiên ôn cấu trúc.
function grammarBody(g, l) {
  const book = g.book && g.book.parts;
  // Câu của sách: bấm vào từ để tra, bấm loa để nghe cả câu. Dữ liệu cũ chưa tách từ thì hiện chữ thường.
  const bookLine = (zh, toks) => toks && l ? h("span", { class: "text tap" }, tokenLine(l, toks)) : h("span", { class: "zh" }, zh);
  const hear = (zh) => h("button", { class: "btn mini say", title: "Nghe cả câu", onclick: () => speak(zh) }, "🔊");
  const zhLine = (t) => h("span", { class: "zh", style: "cursor:pointer", title: "Bấm để nghe", onclick: () => speak(t) }, t);
  const out = [g.summary ? h("div", { class: "sub" }, g.summary) : null];
  for (const pt of g.points || []) {
    out.push(h("p", {}, h("b", { class: "zh", style: "color:var(--acc)" }, pt.pattern), h("br"), pt.explain));
    if (!book) out.push(h("ul", { class: "exs" }, pt.examples.map((x) => h("li", {}, zhLine(x.zh), h("br"), h("span", { class: "sub" }, x.vi)))));
  }
  if (book) out.push(h("div", { class: "book" }, h("div", { class: "sub" }, "Theo sách"), book.map((pt) => [
    pt.explain ? h("p", {}, bookLine(pt.explain, pt.explainTokens)) : null,
    pt.examples.length ? h("ol", { class: "exs" }, pt.examples.map((x) => typeof x === "string" ? h("li", {}, zhLine(x))
      : h("li", {}, bookLine(x.zh, x.tokens), hear(x.zh), x.vi ? h("div", { class: "sub" }, x.vi) : null))) : null])));
  if (g.compare) {
    const [a, b] = g.title.split("và").map((x) => x.trim());
    out.push(h("p", {}, g.compare.same), h("div", { class: "wrap" }, h("table", { class: "cmp" },
      h("tr", {}, h("th", {}), h("th", { class: "zh" }, a), h("th", { class: "zh" }, b)),
      g.compare.rows.map((r) => h("tr", {}, h("td", {}, r.aspect), h("td", {}, r.a), h("td", {}, r.b))))));
  }
  if (g.collocations) out.push(h("div", { class: "wrap" }, h("table", { class: "cmp" }, g.collocations.map((c) =>
    h("tr", {}, h("td", { class: "zh", style: "font-size:22px;white-space:nowrap" }, c.word), h("td", { class: "zh" }, c.with.join("　")))))));
  // Bảng kết hợp từ: mỗi dòng hiện hai vế (bấm tra từng từ), các tổ hợp kèm pinyin và nghĩa (bấm để nghe),
  // rồi một câu ví dụ đầy đủ. Dữ liệu cũ chỉ có hai ô chữ thì hiện như bảng thường.
  const words = (toks, zh) => toks && l ? h("span", { class: "text tap" }, tokenLine(l, toks)) : h("span", { class: "zh" }, zh);
  // Câu ví dụ của bảng: bản dịch ẩn, bấm "Xem nghĩa" mới hiện, để tự đoán nghĩa trước.
  const exampleToggle = (ex) => {
    const vi = h("div", { class: "sub", hidden: true }, ex.vi);
    const btn = h("button", { class: "btn mini", onclick: () => { vi.hidden = !vi.hidden; btn.textContent = vi.hidden ? "Xem nghĩa" : "Ẩn nghĩa"; } }, "Xem nghĩa");
    return h("div", { class: "cex" }, h("span", { class: "sub" }, "Ví dụ: "), words(ex.tokens, ex.zh), hear(ex.zh), ex.vi ? btn : null, vi);
  };
  for (const t of g.table || []) out.push(h("div", { class: "colloc" },
    h("div", { class: "chead" }, h("b", { class: "zh" }, t.head.join(" + ")), t.headVi ? h("span", { class: "sub" }, ` ${t.headVi.join(" + ")}`) : null),
    t.rows.map((r) => Array.isArray(r) ? h("div", { class: "crow" }, h("span", { class: "zh" }, r[0], " + ", r[1])) : h("div", { class: "crow" },
      h("div", { class: "cpair" }, words(r.leftTokens, r.left), h("span", { class: "plus" }, "+"), words(r.rightTokens, r.right)),
      r.note ? h("div", { class: "cnote" }, r.note.explain ? h("div", {}, h("b", {}, "Giải thích: "), r.note.explain) : null,
        r.note.usage ? h("div", {}, h("b", {}, "Cách dùng: "), r.note.usage) : null) : null,
      h("div", { class: "combos" }, r.combos.map((c) => h("button", { class: "combo", title: "Bấm để nghe", onclick: () => speak(c.zh) },
        h("span", { class: "zh" }, c.zh), h("span", { class: "py" }, c.py), c.vi ? h("span", { class: "vi" }, c.vi) : null))),
      r.ex ? exampleToggle(r.ex) : null))));
  return out;
}
function tabGrammar(l) {
  if (!l.grammar.length) add(h("div", { class: "card sub" }, "Bài này chưa có phần cấu trúc."));
  else if (typeof grammarStudyBox === "function") add(grammarStudyBox(l));
  const compose = l.exercises.find((x) => x.type === "compose"), drill = l.exercises.find((x) => x.type === "drill");
  for (const g of l.grammar) {
    const n = drill ? drill.items.filter((it) => it.gid === g.id).length : 0;
    add(h("div", { class: "card" },
      h("h3", {}, h("span", { class: "zh" }, g.title), h("span", { class: "tag acc" }, g.kind), g.extra ? h("span", { class: "tag" }, "ngoài phần chú thích của sách") : null),
      grammarBody(g, l),
      h("div", { class: "row", style: "margin-top:10px" },
        n ? h("a", { class: "btn mini", href: `#/ex/${l.id}/${drill.id}` }, `练一练 · ${n} câu`) : null,
        compose && compose.items.some((it) => it.word === g.title) ? h("a", { class: "btn mini", href: `#/ex/${l.id}/${compose.id}` }, "✍ Đặt câu") : null)));
  }
}

// ---------- Bài tập ----------
const ansKey = (x, i) => `${x.id}:${i}`;
let curLesson = null;
// Bản online gắn thêm nút nộp bài và phần giáo viên đã chấm vào dưới mỗi bài viết.
const teacherBox = (x, it, i, a, draw) => (typeof submitBox === "function" ? submitBox(curLesson, x, it, i, a, draw) : null);
const AUTO = new Set(["fill", "choice", "position", "order", "match"]);
function exSummary(l, x) {
  const got = x.items.map((_, i) => P.answers[ansKey(x, i)]).filter((a) => a && a.done);
  if (!got.length) return "";
  const last = Math.max(...got.map((a) => a.t));
  if (AUTO.has(x.type)) return `Đã làm ${got.length}/${x.items.length} câu, đúng ${got.filter((a) => a.ok).length} · ${fmtTime(last)}`;
  return `Đã viết ${got.length}/${x.items.length} · ${fmtTime(last)}`;
}
const EX_GROUPS = [
  ["gt", "Bài tập Giáo trình (课后练习 · 注释)"],
  ["ext", "Mở rộng & Vận dụng (扩展 · 运用)"],
  ["wb", "Sách bài tập (练习册 · 听力 / 阅读 / 书写)"],
  ["extra", "Luyện thêm (ngoài sách)"],
];
function tabEx(l) {
  const renderCard = (x) => h("div", { class: "card" },
    h("h3", {}, x.title),
    h("div", { class: "sub" }, `${x.items.length} câu · `, exSummary(l, x) || "Chưa làm"),
    h("div", { class: "row", style: "margin-top:8px" },
      h("button", { class: "btn pri", onclick: () => go(`#/ex/${l.id}/${x.id}`) }, exSummary(l, x) ? "Xem lại / làm tiếp" : "Làm bài")));
  const grouped = EX_GROUPS.flatMap(([gk, gtitle]) => {
    const xs = l.exercises.filter((x) => (x.group || "gt") === gk);
    return xs.length ? [h("h2", {}, gtitle), ...xs.map(renderCard)] : [];
  });
  add(l.exercises.length ? null : h("div", { class: "card sub" }, "Bài này chưa có bài tập."),
    grouped,
    h("h2", {}, "Âm thanh sách bài tập"),
    l.audio.workbook.map((a, i) => [h("div", { class: "sub" }, `Phần ${i + 1}`), audio(a)]));
}

const stripPunct = (s) => s.replace(/[。，！？、；：“”\s.,!?]/g, "");
// So hai chuỗi theo từng chữ: trả về [chuỗi đã gõ với chữ thừa bị gạch, chuỗi đúng với chữ còn thiếu được tô].
function charDiff(a, b) {
  const n = a.length, m = b.length, t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const mine = [], right = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { mine.push(a[i]); right.push(b[j]); i++; j++; }
    else if (j < m && (i === n || t[i][j + 1] >= t[i + 1][j])) right.push(h("span", { class: "miss" }, b[j++]));
    else mine.push(h("span", { class: "extra" }, a[i++]));
  }
  return [mine, right];
}
const blankify = (q, filled) => q.split("___").flatMap((part, i, arr) => (i < arr.length - 1 ? [part, filled] : [part]));

route(/^ex\/(\d+)\/([\w-]+)$/, (lid, xid) => {
  const l = lessonById(lid), x = l && l.exercises.find((e) => e.id === xid);
  if (!x) return go("#/");
  curLesson = l;
  const list = h("ol", { class: "ex" });
  const draw = () => {
    list.replaceChildren(...x.items.map((it, i) => h("li", {}, EX[x.type](x, it, i, draw))));
    const done = x.items.filter((_, i) => (P.answers[ansKey(x, i)] || {}).done).length;
    foot.replaceChildren(...[
      AUTO.has(x.type) ? h("button", { class: "btn pri big", disabled: !x.items.some((_, i) => { const a = P.answers[ansKey(x, i)]; return a && !a.done && (Array.isArray(a.v) ? a.v.some(Boolean) : a.v != null && a.v !== ""); }),
        onclick: () => { checkAll(l, x); draw(); } }, "Kiểm tra") : null,
      done ? h("button", { class: "btn", onclick: () => {
        if (!confirm("Xóa bài làm hiện tại của bài tập này để làm lại? Lịch sử các lần làm trước vẫn được giữ.")) return;
        x.items.forEach((_, i) => { const a = P.answers[ansKey(x, i)]; if (a) P.answers[ansKey(x, i)] = { hist: a.hist, t: Date.now() }; });
        save(); draw();
      } }, "Làm lại từ đầu") : null,
      h("span", { class: "sub" }, `${done}/${x.items.length} câu đã xong`)].filter(Boolean));
    drawNav();
  };
  // Chuyển sang bài tập khác ngay tại đây, không phải quay ra danh sách.
  const nav = h("div", {});
  const drawNav = () => {
    const at = l.exercises.indexOf(x), next = l.exercises[at + 1], after = lessonById(l.id + 1);
    nav.replaceChildren(
      h("div", { class: "row", style: "margin-top:14px" },
        next ? h("button", { class: "btn pri big", onclick: () => go(`#/ex/${l.id}/${next.id}`) }, `Bài tiếp theo: ${next.title} →`)
          : after && after.exercises.length ? h("button", { class: "btn pri big", onclick: () => go(`#/ex/${after.id}/${after.exercises[0].id}`) }, `Sang bài ${after.id}: ${after.exercises[0].title} →`)
          : h("button", { class: "btn pri big", onclick: () => go(`#/lesson/${l.id}/ex`) }, "Đã hết bài tập của bài này")),
      h("h2", {}, `Bài tập của bài ${l.id}`),
      h("div", { class: "exlist" }, l.exercises.map((e, i) => h("a", { class: "btn" + (e === x ? " on" : ""), href: `#/ex/${l.id}/${e.id}` },
        h("b", {}, `${i + 1}. ${e.title}`), h("div", { class: "sub" }, exSummary(l, e) || "Chưa làm")))));
  };
  const foot = h("div", { class: "row", style: "margin-top:14px" });
  const wordBankBox = x.type === "fill" ? h("div", { class: "card" },
    h("div", { class: "row", style: "margin-bottom:8px" },
      h("b", {}, "Từ cho sẵn (bấm vào từ để nghe thử):"),
      h("button", { class: "btn", onclick: () => speak(x.bank.join("，")) }, "🔊 Nghe tất cả")),
    h("div", { class: "chips" }, x.bank.map((w) => {
      const v = findVocab(w);
      return h("button", { class: "btn zh", title: vocabHint(w) || "Bấm để nghe phát âm", onclick: () => pronounce(w) },
        "🔊 ", w, v ? h("span", { class: "sub", style: "font-size:12px;margin-left:4px" }, v.pinyin) : null);
    }))) : null;
  const lessonAudioBox = x.id.endsWith("-retell") && l.audio && l.audio.text ? h("div", { class: "card" },
    h("div", { class: "sub" }, "Nghe lại bài khóa trước khi kể lại:"), [].concat(l.audio.text).map(audio)) : null;
  add(
    h("a", { href: `#/lesson/${l.id}/ex`, class: "sub" }, `← Bài ${l.id}: bài tập`),
    h("h1", {}, x.title),
    typeof exerciseReviewBox === "function" ? exerciseReviewBox(x) : null,
    lessonAudioBox,
    x.context ? h("div", { class: "card zh", style: "white-space:pre-wrap" },
      h("div", { style: "margin-bottom:6px" }, h("button", { class: "btn", onclick: () => speak(x.context) }, "🔊 Nghe đọc nội dung")),
      x.context) : null,
    wordBankBox,
    h("div", { class: "card" }, list, foot), nav);
  draw();
});

function setDraft(x, i, v) {
  const k = ansKey(x, i), old = P.answers[k] || {};
  P.answers[k] = { ...old, v, done: false, ok: undefined, t: Date.now() };
  save();
}
function isRight(x, it, v) {
  if (x.type === "choice") return v === it.a;
  if (x.type === "match") return v === it.r;
  if (x.type === "order") {
    const u = stripPunct((v || []).join(""));
    return String(it.a).split("/").some((ans) => u === stripPunct(ans));
  }
  if (x.type === "fill" && Array.isArray(it.a)) {
    return Array.isArray(v) && v.length === it.a.length && it.a.every((ans, idx) => v[idx] === ans);
  }
  if (typeof it.a === "string" && it.a.includes("/")) return it.a.split("/").includes(v);
  return v === it.a;
}
function checkAll(l, x) {
  let right = 0, n = 0;
  x.items.forEach((it, i) => {
    const k = ansKey(x, i), a = P.answers[k];
    if (!a || a.v == null || a.v === "" || (Array.isArray(a.v) && !a.v.some(Boolean))) return;
    n++;
    a.ok = isRight(x, it, a.v); a.done = true; a.t = Date.now();
    if (typeof trackWrong === "function") trackWrong(k, a.ok);
    if (a.ok) right++;
  });
  logEvent({ k: "ex", l: l.id, r: x.id, ok: right, n });
  save();
}
const feedback = (a, correctText, why) => !a || !a.done ? null
  : h("div", { class: "fb " + (a.ok ? "ok" : "bad"), style: why && why.includes("\n") ? "white-space:pre-line" : "" },
    a.ok ? "Đúng " : ["Chưa đúng. Đáp án: ", h("span", { class: "zh" }, correctText), " "],
    correctText ? speakBtn(String(correctText).split("/")[0].replace(/—/g, "")) : null,
    why ? (why.includes("\n") ? [h("button", { class: "btn", style: "margin-left:6px", onclick: () => speak(why.replace(/^录音文本：\s*/, "")) }, "🔊 Nghe lời thoại"), `\n${why}`] : ` — ${why}`) : "");

function fillSpokenText(it, a) {
  const parts = it.q.split("___");
  if (Array.isArray(it.a)) {
    const vals = a.done ? it.a : (Array.isArray(a.v) ? a.v : []);
    return parts.map((p, idx) => p + (idx < parts.length - 1 ? (vals[idx] || "，") : "")).join("");
  }
  const val = a.done ? String(it.a).split("/")[0] : (a.v || "，");
  return parts.join(val);
}

const EX = {
  fill(x, it, i, draw) {
    const a = P.answers[ansKey(x, i)] || {};
    if (Array.isArray(it.a)) {
      const cur = Array.isArray(a.v) ? a.v : [];
      const parts = it.q.split("___");
      const nodes = [];
      parts.forEach((p, b) => {
        nodes.push(p);
        if (b < parts.length - 1) {
          nodes.push(h("select", { disabled: a.done, onchange: (e) => {
            const val = e.target.value;
            if (val) pronounce(val);
            const next = it.a.map((_, idx) => idx === b ? val : (cur[idx] || ""));
            setDraft(x, i, next); draw();
          } }, h("option", { value: "" }, "…"), x.bank.map((w) => h("option", { value: w, selected: cur[b] === w }, w))));
          if (cur[b]) nodes.push(" ", speakBtn(cur[b]), " ");
        }
      });
      return [h("span", { class: "zh" }, nodes), " ", speakBtn(fillSpokenText(it, a)), feedback(a, it.a.join(" ／ "))];
    }
    const sel = h("select", { disabled: a.done, onchange: (e) => {
      if (e.target.value) pronounce(e.target.value);
      setDraft(x, i, e.target.value); draw();
    } }, h("option", { value: "" }, "…"), x.bank.map((w) => h("option", { value: w, selected: a.v === w }, w)));
    return [h("span", { class: "zh" }, blankify(it.q, sel)),
      a.v ? [" ", h("button", { class: "btn", title: "Nghe từ đã chọn", onclick: () => pronounce(a.v) }, `🔊 ${a.v}`)] : null,
      " ", speakBtn(fillSpokenText(it, a)),
      feedback(a, it.a)];
  },
  choice(x, it, i, draw) {
    const a = P.answers[ansKey(x, i)] || {};
    const isListenOnlyQ = /^第\s*\d+\s*题$/.test((it.q || "").trim());
    const spokenQ = () => {
      if (it.q.includes("___") && (a.v != null || a.done)) {
        const chosen = String(it.options[a.done ? it.a : a.v] || "").replace(/^[A-D]\.\s*/, "");
        const parts = chosen.split(/\s*／\s*/);
        let idx = 0;
        return it.q.replace(/___/g, () => parts[idx++] || parts[0] || "，");
      }
      return it.q;
    };
    return [
      it.section ? h("div", { class: "drillhead" }, h("b", {}, it.section)) : null,
      it.audio ? audio(it.audio) : null,
      it.passage ? h("div", { class: "card zh", style: "white-space:pre-wrap;margin:8px 0" },
        h("div", { style: "margin-bottom:6px" }, h("button", { class: "btn", onclick: () => speak(it.passage) }, "🔊 Nghe đọc đoạn văn")),
        it.passage) : null,
      h("div", { class: "zh", style: "white-space:pre-wrap" }, it.q, !isListenOnlyQ ? [" ", h("button", { class: "btn", title: "Nghe đọc câu", onclick: () => speak(spokenQ()) }, "🔊")] : null),
      h("div", { class: "row", style: "margin-top:6px" }, it.options.map((o, j) =>
        h("div", { class: "row", style: "gap:4px" },
          h("button", { class: "btn zh" + (a.v === j ? " on" : ""), disabled: a.done, onclick: () => {
            if (!x.id.endsWith("-wb-listen")) pronounce(o);
            setDraft(x, i, j); draw();
          } }, o),
          h("button", { class: "btn", title: "Nghe thử phương án này", onclick: (e) => { e.stopPropagation(); pronounce(o); } }, "🔊")))),
      feedback(a, it.options[it.a], it.why)];
  },
  match(x, it, i, draw) {
    const a = P.answers[ansKey(x, i)] || {};
    const gItems = x.items.filter((m) => m.group === it.group);
    const opts = gItems.map((m) => m.r).slice().sort((p, q) => p.localeCompare(q, "zh"));
    const head = (i === 0 || x.items[i - 1].group !== it.group) ? h("div", { class: "drillhead" },
      h("b", {}, `Nhóm (${it.group}) — Từ cột phải (bấm để nghe thử): `),
      h("div", { class: "chips", style: "margin-top:6px" }, opts.map((w) => h("button", { class: "btn zh", title: vocabHint(w) || "Bấm để nghe phát âm", onclick: () => pronounce(w) }, "🔊 ", w)))) : null;
    const sel = h("select", { class: "zh", disabled: a.done, onchange: (e) => {
      if (e.target.value) pronounce(e.target.value);
      setDraft(x, i, e.target.value); draw();
    } }, h("option", { value: "" }, "— Chọn từ ghép —"), opts.map((w) => h("option", { value: w, selected: a.v === w }, w)));
    return [head,
      h("div", { class: "row zh" },
        h("button", { class: "btn zh", title: vocabHint(it.l) || "Bấm để nghe phát âm", onclick: () => pronounce(it.l) }, "🔊 ", h("b", {}, it.l)),
        h("span", { class: "sub" }, "↔"),
        sel,
        a.v ? h("button", { class: "btn", title: "Nghe cụm từ đã ghép", onclick: () => speak(it.l + a.v) }, "🔊 Nghe cụm") : null),
      feedback(a, `${it.l} — ${it.r}`)];
  },
  position(x, it, i, draw) {
    const a = P.answers[ansKey(x, i)] || {};
    const cleanSentence = it.q.replace(/[A-D]/g, "");
    return [h("div", { class: "zh" }, it.q, " ", speakBtn(cleanSentence), "　（",
      h("button", { class: "btn zh", title: vocabHint(it.word) || "Bấm để nghe từ cần điền", onclick: () => pronounce(it.word) }, "🔊 ", h("b", {}, it.word)), "）"),
      h("div", { class: "row", style: "margin-top:6px" }, ["A", "B", "C", "D"].map((o) =>
        h("button", { class: "btn" + (a.v === o ? " on" : ""), disabled: a.done, onclick: () => { setDraft(x, i, o); draw(); } }, o))),
      feedback(a, it.a)];
  },
  order(x, it, i, draw) {
    const k = ansKey(x, i), a = P.answers[k] || {};
    const built = Array.isArray(a.v) ? a.v : [];
    // Thứ tự xáo trộn cố định theo từng câu để không nhảy lung tung mỗi lần vẽ lại.
    const pool = it.words.map((w, j) => ({ w, j })).sort((p, q) => ((p.j * 7 + i * 3) % it.words.length) - ((q.j * 7 + i * 3) % it.words.length) || p.j - q.j);
    const used = [...built];
    const left = pool.filter((p) => { const at = used.indexOf(p.w); if (at >= 0) { used.splice(at, 1); return false; } return true; });
    return [
      h("div", { class: "chips built" }, built.length ? [
        ...built.map((w, j) => h("button", { class: "btn on", disabled: a.done,
          onclick: () => { setDraft(x, i, built.filter((_, q) => q !== j)); draw(); } }, w)),
        h("button", { class: "btn", title: "Nghe câu đã ghép", onclick: () => speak(built.join("")) }, "🔊 Nghe câu")
      ] : h("span", { class: "sub" }, "Bấm các từ bên dưới theo đúng thứ tự (bấm từ sẽ phát âm)")),
      h("div", { class: "chips" }, left.map((p) => h("button", { class: "btn", disabled: a.done, onclick: () => {
        pronounce(p.w);
        setDraft(x, i, [...built, p.w]); draw();
      } }, "🔊 ", p.w))),
      feedback(a, it.a, a.done ? it.vi : "")];
  },
  translate(x, it, i, draw) {
    const k = ansKey(x, i), a = P.answers[k] || {};
    const toZh = it.dir === "vi-zh";
    const ta = h("textarea", { class: toZh ? "zh" : "", placeholder: toZh ? "Viết câu tiếng Trung của bạn…" : "Viết câu tiếng Việt của bạn…", disabled: a.done }, a.v || "");
    const out = [h("div", { class: toZh ? "" : "zh" }, it.q, !toZh ? [" ", speakBtn(it.q)] : null), ta];
    if (!a.done) {
      out.push(h("div", { class: "row", style: "margin-top:6px" },
        h("button", { class: "btn pri", onclick: () => {
          if (!ta.value.trim()) return ta.focus();
          P.answers[k] = { ...a, v: ta.value.trim(), done: true, t: Date.now() }; save(); draw();
          if (typeof autoSubmit === "function") autoSubmit(curLesson, x, it, i, ta.value.trim(), draw);
        } }, "Lưu và xem đáp án mẫu"),
        toZh ? h("button", { class: "btn", onclick: () => { if (ta.value.trim()) speak(ta.value.trim()); } }, "🔊 Nghe thử câu") : null));
    } else {
      out.push(h("div", { class: "fb model" }, "Đáp án mẫu: ", h("span", { class: toZh ? "zh" : "" }, it.a), toZh ? [" ", speakBtn(it.a)] : null),
        h("div", { class: "row", style: "margin-top:6px" }, h("span", { class: "sub" }, "Tự chấm:"),
          [["ok", "Đúng ý"], ["near", "Gần đúng"], ["bad", "Chưa đúng"]].map(([v, name]) =>
            h("button", { class: "btn" + (a.self === v ? (v === "bad" ? " bad" : " ok") : ""), onclick: () => {
              if (!a.self) logEvent({ k: "write", l: null, r: k, self: v });
              P.answers[k] = { ...a, self: v, ok: v !== "bad", t: Date.now() }; save(); draw();
            } }, name)),
          h("button", { class: "btn", onclick: () => { P.answers[k] = { ...a, done: false, self: undefined, hist: keepHist(a) }; save(); draw(); } }, "Sửa bài")),
        teacherBox(x, it, i, a, draw), history(a));
    }
    return out;
  },
  drill(x, it, i, draw) {
    const k = ansKey(x, i), a = P.answers[k] || {};
    const note = h("span", { class: "sub" });
    const ta = h("textarea", { class: "zh", placeholder: "Viết câu trả lời của bạn…", oninput: () => refresh() }, a.v || "");
    const refresh = () => { const v = ta.value.trim(); note.textContent = a.done && v === a.v ? `Đã lưu lúc ${fmtTime(a.t)}` : a.done && v ? "Có thay đổi chưa lưu" : ""; };
    refresh();
    return [it.first ? h("div", { class: "drillhead" },
      h("button", { class: "btn zh", onclick: () => pronounce(it.word) }, "🔊 ", h("b", {}, it.word)),
      h("span", { class: "sub zh" }, ` ${it.task}`)) : null,
      h("div", { class: "row" },
        it.tokens ? h("div", { class: "text tap", style: "white-space:pre-line;flex:1" }, tokenLine(curLesson, it.tokens)) : h("div", { class: "zh", style: "white-space:pre-line;flex:1" }, it.text),
        speakBtn(it.text)),
      ta,
      h("div", { class: "row", style: "margin-top:6px" },
        h("button", { class: "btn pri", onclick: () => {
          const v = ta.value.trim();
          if (!v) return ta.focus();
          if (v === a.v && a.done) return;
          P.answers[k] = { ...a, v, done: true, t: Date.now(), hist: a.done ? keepHist(a) : a.hist };
          logEvent({ k: "write", l: null, r: k });
          save(); draw();
          if (typeof autoSubmit === "function") autoSubmit(curLesson, x, it, i, v, draw);
        } }, a.done ? "Lưu bản mới" : "Lưu"),
        h("button", { class: "btn", onclick: () => { if (ta.value.trim()) speak(ta.value.trim()); } }, "🔊 Nghe câu"),
        note),
      a.done && it.a ? h("div", { class: "fb model" }, "Đáp án tham khảo (sách): ", h("span", { class: "zh" }, it.a), " ", speakBtn(it.a)) : null,
      a.done ? teacherBox(x, it, i, a, draw) : null, history(a)];
  },
  compose(x, it, i, draw) {
    const k = ansKey(x, i), a = P.answers[k] || {};
    // Các phần chữ Hán trong tên cấu trúc đều phải có mặt trong câu thì mới tính là đã dùng.
    const parts = it.word.match(/[一-鿿]+/g) || [];
    const uses = (v) => parts.every((w) => v.includes(w));
    const note = h("span", { class: "sub" });
    const ta = h("textarea", { class: "zh", placeholder: "Viết câu của bạn bằng tiếng Trung…", oninput: () => refresh() }, a.v || "");
    const refresh = () => {
      const v = ta.value.trim();
      note.textContent = !v ? "" : !uses(v) ? `Câu chưa có ${it.word}` : a.done && v === a.v ? `Đã lưu lúc ${fmtTime(a.t)}` : a.done ? "Có thay đổi chưa lưu" : "";
      note.style.color = v && !uses(v) ? "var(--bad)" : "";
    };
    refresh();
    return [h("b", {}, "Đặt một câu có dùng: ",
      h("button", { class: "btn zh", style: "color:var(--acc)", onclick: () => pronounce(it.word) }, "🔊 ", it.word)),
      it.pattern ? h("div", { class: "sub zh" }, it.pattern) : null, ta,
      h("div", { class: "row", style: "margin-top:6px" },
        h("button", { class: "btn pri", onclick: () => {
          const v = ta.value.trim();
          if (!v || !uses(v)) return ta.focus();
          if (v === a.v && a.done) return;
          P.answers[k] = { ...a, v, done: true, t: Date.now(), hist: a.done ? keepHist(a) : a.hist };
          logEvent({ k: "write", l: null, r: k });
          save(); draw();
          if (typeof autoSubmit === "function") autoSubmit(curLesson, x, it, i, v, draw);
        } }, a.done ? "Lưu bản mới" : "Lưu câu"),
        h("button", { class: "btn", onclick: () => { if (ta.value.trim()) speak(ta.value.trim()); } }, "🔊 Nghe câu"),
        note),
      a.done && it.model ? h("div", { class: "fb model" }, "Câu mẫu để so: ", h("span", { class: "zh", style: "cursor:pointer", onclick: () => speak(it.model.zh) }, it.model.zh), " ", speakBtn(it.model.zh), h("div", { class: "sub" }, it.model.vi)) : null,
      a.done ? teacherBox(x, it, i, a, draw) : null, history(a)];
  },
  retell(x, it, i, draw) {
    const k = ansKey(x, i), a = P.answers[k] || {};
    const kws = h("div", { class: "chips", style: "margin:6px 0" });
    const count = h("span", { class: "sub" });
    const ta = h("textarea", { class: "zh", style: "min-height:150px", placeholder: "Viết bài của bạn bằng tiếng Trung…",
      oninput: () => refresh() }, a.v || "");
    const refresh = () => {
      const v = ta.value;
      kws.replaceChildren(...it.keywords.map((w) => h("button", {
        class: "btn zh kw" + (v.includes(w) ? " used on" : ""),
        title: vocabHint(w) || "Bấm để nghe phát âm",
        onclick: () => pronounce(w)
      }, "🔊 ", w)));
      const used = it.keywords.filter((w) => v.includes(w)).length;
      count.textContent = `${(v.match(/[一-鿿]/g) || []).length} chữ · dùng ${used}/${it.keywords.length} từ gợi ý (bấm vào từ để nghe)`
        + (a.done ? ` · đã lưu lúc ${fmtTime(a.t)}` : "") + (a.done && v !== a.v ? " · có thay đổi chưa lưu" : "");
    };
    refresh();
    return [h("div", { class: "row" }, h("b", {}, it.prompt), speakBtn(it.prompt.replace(/^[^：:]+[：:]\s*/, ""))), kws, ta,
      h("div", { class: "row", style: "margin-top:6px" },
        h("button", { class: "btn pri", onclick: () => {
          const v = ta.value.trim();
          if (!v) return ta.focus();
          if (v === a.v && a.done) return;
          P.answers[k] = { ...a, v, done: true, t: Date.now(), hist: a.done ? keepHist(a) : a.hist };
          logEvent({ k: "write", l: null, r: k });
          save(); draw();
          if (typeof autoSubmit === "function") autoSubmit(curLesson, x, it, i, v, draw);
        } }, a.done ? "Lưu bản mới" : "Lưu bài viết"),
        h("button", { class: "btn", onclick: () => { if (ta.value.trim()) speak(ta.value.trim()); } }, "🔊 Nghe bài viết"),
        count),
      teacherBox(x, it, i, a, draw), history(a)];
  },
};
// Giữ lại tối đa 8 bản viết trước để xem lại.
const keepHist = (a) => (a.v ? [{ v: a.v, t: a.t }, ...(a.hist || [])].slice(0, 8) : a.hist);
const history = (a) => !a.hist || !a.hist.length ? null : h("details", { style: "margin-top:6px" },
  h("summary", { class: "sub" }, `Các bản viết trước (${a.hist.length})`),
  a.hist.map((v) => h("div", { class: "fb" }, h("span", { class: "sub" }, fmtTime(v.t) + " · "), h("span", { class: "zh" }, v.v))));

// ---------- Phiên ôn từ ----------
let autoPos = {};               // từ đang xem của thẻ lật tự động
route(/^study\/(\w+)\/(\w+)$/, (scope, mode) => {
  let pool, queue, back;
  if (scope === "due") { pool = allItems(); queue = [...dueItems(), ...newItemsToday()]; back = "#/"; }
  else if (scope === "saved") { pool = savedItems(); queue = shuffle(pool); back = "#/saved"; }
  else if (scope === "weak") { pool = allItems(); queue = weakItems(); back = "#/score"; }
  else if (scope === "relearn") { pool = allItems(); queue = relearnItems(); back = "#/saved"; }
  else {
    const l = lessonById(scope.slice(1));
    if (!l) return go("#/");
    pool = l.items; back = `#/lesson/${l.id}/words`;
    const t = dayNum(), rank = (i) => { const c = P.cards[i.id]; return !c ? 1 : c.due <= t ? 0 : 2; };
    queue = mode === "flash" ? [...pool].sort((a, b) => rank(a) - rank(b)) : mode === "auto" ? [...pool] : shuffle(pool);
  }
  if (mode === "pic") queue = queue.filter((i) => i.img || i.emoji);
  // Điền từ vào câu: chỉ những từ có câu ví dụ chứa đúng từ đó.
  const clozeOf = (i) => i.ex.filter(([zh]) => zh.includes(i.hanzi));
  if (mode === "cloze") queue = queue.filter((i) => clozeOf(i).length);
  if (mode === "dict") queue = queue.filter((i) => i.ex.length);
  const total = queue.length;
  const tally = { right: 0, wrong: 0 };
  const stage = h("div", {});
  // Ôn trộn: mỗi từ được hỏi bằng kiểu hợp với độ thuộc của nó, càng thuộc càng khó.
  const mix = mode === "mix";
  const canHear = true;                                      // giọng Edge, thiếu thì giọng của thiết bị
  function pickMode(it) {
    const c = P.cards[it.id];
    if (!c || !c.reps) return "flash";                       // từ mới hoặc vừa quên: xem lại thẻ
    if (c.ivl < 2) return "vi";                              // mới học: nhận ra nghĩa
    if (c.ivl < 5) return "han";                             // nhớ được vài ngày: từ nghĩa chọn chữ
    if (c.ivl < 12) return clozeOf(it).length ? "cloze" : "han";   // khoảng một tuần: dùng trong câu
    if (c.ivl < 25 || !canHear || !it.ex.length) return "type";    // hơn chục ngày: tự gõ chữ
    return "dict";                                           // đã thuộc lâu: nghe chép cả câu
  }
  const name = () => (mix ? "Ôn trộn · " : "") + ((MODES.find((m) => m[0] === mode) || [])[1] || "");
  add(stage, h("div", { style: "margin-top:36px;text-align:center" }, h("a", { href: back, class: "btn" }, "Thoát phiên ôn")));

  const picture = (it) => {
    if (!it.img) return h("div", { class: "emoji" }, it.emoji);
    const el = h("img", { alt: "" });
    // Ảnh không tải được thì quay về hình biểu tượng.
    const fallback = () => el.replaceWith(h("div", { class: "emoji" }, it.emoji || "🖼️"));
    el.onerror = fallback;
    mediaUrl(it.img).then((u) => (u ? (el.src = u) : fallback()));
    return el;
  };
  // Thẻ đáp án gọn một hàng để kết quả và nút "Tiếp" nằm trọn trong màn hình điện thoại.
  const answerCard = (it, ok) => h("div", { class: "answer " + (ok ? "ok" : "bad") },
    h("div", { class: "zh" }, it.hanzi),
    h("div", {}, h("b", {}, ok ? "Đúng" : "Chưa đúng"), h("span", { style: "color:var(--acc)" }, ` · ${it.pinyin}`),
      h("div", {}, it.emoji ? it.emoji + " " : "", it.vi, it.pos ? h("span", { class: "tag" }, it.pos) : null),
      mode === "cloze" ? null : exampleView(it, 1)));
  const head = () => h("div", { class: "row sub", style: "justify-content:space-between" },
    h("span", {}, name()), h("span", {}, `Còn ${queue.length} thẻ · đúng ${tally.right} · sai ${tally.wrong}`));

  function finish() {
    document.onkeydown = null;
    stage.replaceChildren(h("div", { class: "card", style: "text-align:center" },
      h("h1", {}, total ? "Xong phiên ôn" : "Không có thẻ nào cần ôn"),
      total ? h("p", {}, `Đúng ${tally.right} · sai ${tally.wrong} · ${total} từ`) : null,
      h("div", { class: "row", style: "justify-content:center" },
        h("button", { class: "btn pri", onclick: () => go(back) }, "Quay lại"),
        total ? h("button", { class: "btn", onclick: render }, "Ôn thêm lượt nữa") : null)));
  }
  function done(it, g) {
    grade(it, g, mode);
    if (g === 0) { tally.wrong++; queue.push(it); } else tally.right++;
    queue.shift();
    next();
  }
  function next() {
    if (!queue.length) return finish();
    if (mode === "auto") return autoplay();
    const it = queue[0];
    if (mix) mode = pickMode(it);
    (mode === "flash" ? flash : mode === "dict" ? dictation : quiz)(it);
  }
  // Nghe chép câu: nghe một câu ví dụ, gõ lại, so từng chữ với câu đúng.
  // Gõ đúng cả câu thì tính "nhớ", sai chỗ khác nhưng đúng từ đang học thì tính "khó", còn lại là "quên".
  function dictation(it) {
    const [zh, vi] = shuffle(it.ex)[0];
    const want = stripPunct(zh);
    let typed = null, hint = false;
    const input = h("textarea", { class: "zh wide", placeholder: "Gõ lại câu bạn nghe được", autocomplete: "off" });
    const score = () => (stripPunct(typed) === want ? 2 : typed.includes(it.hanzi) ? 1 : 0);
    const submit = () => { if (input.value.trim()) { typed = input.value.trim(); draw(); } };
    const draw = () => {
      const body = [head(),
        h("div", { class: "card flash quiz slim" },
          h("div", { class: "row", style: "justify-content:center" },
            h("button", { class: "btn", onclick: () => speak(zh) }, "🔊 Nghe lại"),
            h("button", { class: "btn", onclick: () => speak(zh, 0.6) }, "🐢 Chậm hơn"),
            typed == null && !hint ? h("button", { class: "btn", onclick: () => { hint = true; draw(); } }, "Gợi ý nghĩa") : null),
          hint || typed != null ? h("div", { class: "sub" }, vi) : null,
        )];
      if (typed == null) {
        body.push(input, h("div", { class: "row", style: "margin-top:10px" },
          h("button", { class: "btn pri", onclick: submit }, "Kiểm tra"),
          h("button", { class: "btn", onclick: () => { typed = "？"; draw(); } }, "Không nghe ra")));
      } else {
        const g = score(), [mine, right] = charDiff(stripPunct(typed), want);
        body.push(h("div", { class: "answer " + (g ? "ok" : "bad"), style: "display:block" },
          h("b", {}, g === 2 ? "Đúng cả câu" : g === 1 ? `Chưa đúng hết, nhưng đúng từ ${it.hanzi}` : "Chưa đúng"),
          g === 2 ? null : h("div", { class: "sub" }, "Bạn gõ: ", h("span", { class: "zh", style: "font-size:20px;white-space:normal" }, mine)),
          h("div", { class: "sub" }, "Câu đúng: ", h("span", { class: "zh", style: "font-size:20px;white-space:normal" }, g === 2 ? zh : right)),
          h("div", { class: "sub" }, `${it.hanzi} · ${it.pinyin} · ${it.vi}`)),
          h("button", { class: "btn pri big next", style: "width:100%;margin-top:10px", onclick: () => done(it, g) }, "Tiếp"));
      }
      stage.replaceChildren(...body.flat().filter(Boolean));
      if (typed == null) input.focus(); else stage.querySelector(".next").scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    document.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); typed == null ? submit() : done(it, score()); } };
    draw();
    speak(zh);
  }
  const flashCfg = () => (P.settings.flash = { size: "md", stroke: false, ...P.settings.flash });
  // Hiển thị chữ Hán trên thẻ lật: chữ thường / to / rất to, hoặc ô vẽ thứ tự nét viết trực tiếp.
  function makeFlashHanzi(it, f) {
    const chars = [...it.hanzi].filter((c) => /[\u4e00-\u9fff]/.test(c));
    if (!f.stroke || !chars.length || typeof loadWriter !== "function") return h("div", { class: "big" }, it.hanzi);
    const px = f.size === "xl" ? 176 : f.size === "lg" ? 140 : 108;
    const row = h("div", { class: "flash-strokes" });
    const status = h("div", { class: "sub" }, "Đang tải nét viết…");
    const writers = [];
    let animSeq = 0;
    const playAll = async (e) => {
      if (e) e.stopPropagation();
      const me = ++animSeq;
      for (const w of writers) {
        if (me !== animSeq || !row.isConnected) return;
        await new Promise((res) => w.animateCharacter({ onComplete: res }));
      }
    };
    const writeHref = it.lesson && it.n ? `#/write/${it.lesson}/${it.n}` : `#/write/w/${encodeURIComponent(it.hanzi)}`;
    const wrap = h("div", { class: "flash-strokes-wrap" },
      row,
      h("div", { class: "row", style: "justify-content:center;margin-top:8px" },
        h("button", { class: "btn mini", onclick: playAll }, "↻ Xem lại nét"),
        h("a", { class: "btn mini", href: writeHref, onclick: (e) => e.stopPropagation() }, "✍ Tập viết")),
      status);
    loadWriter().then(() => {
      if (!row.isConnected) return;
      status.textContent = "";
      chars.forEach((c) => {
        const box = h("div", { class: "flash-char", style: `width:${px}px;height:${px}px`, title: "Bấm để xem lại nét viết" });
        row.append(box);
        const w = HanziWriter.create(box, c, {
          width: px, height: px, padding: 6, showOutline: true,
          strokeColor: cssVar("--stroke"), radicalColor: cssVar("--radical"), outlineColor: cssVar("--line"),
          strokeAnimationSpeed: 1, delayBetweenStrokes: 200,
          onLoadCharDataError: () => { box.textContent = c; box.classList.add("fallback"); },
        });
        box.addEventListener("click", (e) => { e.stopPropagation(); animSeq++; w.animateCharacter(); });
        writers.push(w);
      });
      setTimeout(() => playAll(), 200);
    }).catch(() => {
      if (!wrap.isConnected) return;
      wrap.replaceChildren(h("div", { class: "big" }, it.hanzi), h("div", { class: "sub" }, "Cần có mạng để hiển thị nét viết."));
    });
    return wrap;
  }
  function flashTools(onChange, extraBtn) {
    const f = flashCfg();
    return h("div", { class: "row flash-tools" },
      h("label", { class: "sub" }, "Cỡ chữ ",
        h("select", { onchange: (e) => { f.size = e.target.value; save(); onChange(); } },
          [["md", "Thường"], ["lg", "To"], ["xl", "Rất to"]].map(([v, t]) => h("option", { value: v, selected: f.size === v }, t)))),
      h("button", { class: "btn mini" + (f.stroke ? " on" : ""), onclick: () => { f.stroke = !f.stroke; save(); onChange(); } },
        f.stroke ? "✍ Đang hiện cách viết" : "✍ Hiện cách viết"),
      extraBtn || null);
  }
  // Thẻ lật tự động: tự đọc, tự lật, tự sang từ kế tiếp theo số giây đã chọn. Chỉ để xem và nghe nên không tính vào lịch ôn.
  function autoplay() {
    const o = P.settings.auto = { sec: 3, front: "han", ex: true, loop: false, ...P.settings.auto };
    // Trang có thể vẽ lại giữa chừng (đồng bộ từ máy khác), nên nhớ từ đang xem để chạy tiếp.
    let i = Math.max(0, autoPos.scope === scope ? queue.findIndex((x) => x.id === autoPos.id) : 0);
    let open = false, paused = false, run = 0, lock = null;
    let hanCache = { key: "", el: null };
    const it = () => queue[i];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const keepAwake = async (on) => {
      try {
        if (on && !(lock && !lock.released) && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); if (paused || !stage.isConnected) lock.release(); }
        else if (!on && lock) lock.release();
      } catch {}
    };
    const quiet = () => { ++speakSeq; player.pause(); if ("speechSynthesis" in window) speechSynthesis.cancel(); };
    // Mỗi lần dừng hoặc chuyển thẻ thì tăng run; vòng cũ thấy số đã đổi sẽ tự thoát.
    async function play() {
      const me = ++run, alive = () => me === run && !paused && stage.isConnected;
      const heard = async (say) => {
        await say();
        for (let n = 0; n < 150 && alive() && ((!player.paused && !player.ended) || ("speechSynthesis" in window && speechSynthesis.speaking)); n++) await sleep(100);
      };
      keepAwake(true);
      while (alive()) {
        if (!open) {
          if (o.front === "han") await heard(() => pronounce(it()));
          await sleep(o.sec * 1000);
          if (!alive()) return;
          open = true; draw();
          if (o.front === "vi") await heard(() => pronounce(it()));
        }
        if (o.ex && it().ex.length) { await sleep(600); if (!alive()) return; await heard(() => speak(it().ex[0][0])); }
        await sleep(o.sec * 1000);
        if (!alive()) return;
        if (i + 1 >= queue.length && !o.loop) return end();
        i = (i + 1) % queue.length; open = false; draw();
      }
    }
    const move = (d) => { quiet(); i = (i + d + queue.length) % queue.length; open = false; draw(); if (!paused) play(); };
    const toggle = () => { paused = !paused; if (paused) { run++; quiet(); keepAwake(false); } draw(); if (!paused) play(); };
    const flip = () => { open = !open; draw(); if (!paused) { quiet(); play(); } };
    function end() {
      run++; keepAwake(false); autoPos = {}; document.onkeydown = null;
      stage.replaceChildren(h("div", { class: "card", style: "text-align:center" }, h("h1", {}, `Đã xem hết ${queue.length} từ`),
        h("div", { class: "row", style: "justify-content:center" },
          h("button", { class: "btn pri", onclick: render }, "Xem lại từ đầu"),
          h("button", { class: "btn", onclick: () => go(`#/study/${scope}/vi`) }, "Kiểm tra: Chữ → nghĩa"),
          h("button", { class: "btn", onclick: () => go(back) }, "Quay lại"))));
    }
    const option = (label, key, list) => h("label", {}, label + " ", h("select", { onchange: (e) => {
      o[key] = typeof o[key] === "number" ? Number(e.target.value) : typeof o[key] === "boolean" ? e.target.value === "true" : e.target.value;
      save(); if (key === "front") open = false; draw(); if (!paused) { quiet(); play(); } } },
      list.map(([v, t]) => h("option", { value: String(v), selected: o[key] === v }, t))));
    function draw() {
      const x = it(), again = P.relearn && P.relearn[x.id] && !P.relearn[x.id].done;
      const f = flashCfg();
      autoPos = { scope, id: x.id };
      const front = o.front === "han";
      const showHan = open || front;
      let han = null;
      if (showHan) {
        const key = `${x.id}:${f.size}:${f.stroke}`;
        if (hanCache.key !== key) hanCache = { key, el: makeFlashHanzi(x, f) };
        han = hanCache.el;
      }
      const vi = h("div", { class: "vi" }, x.emoji ? x.emoji + " " : "", x.vi);
      stage.replaceChildren(
        h("div", { class: "row sub", style: "justify-content:space-between" }, h("span", {}, name()), h("span", {}, `${i + 1}/${queue.length}`)),
        flashTools(() => { hanCache = { key: "", el: null }; draw(); },
          h("button", { class: "btn mini", onclick: () => go(`#/study/${scope}/flash`) }, "✋ Chuyển sang lật tay")),
        h("div", { class: `card flash auto sz-${f.size}`, onclick: flip },
          showHan ? han : vi,
          open ? [h("div", { class: "py" }, x.pinyin), vi, x.pos ? h("span", { class: "tag" }, x.pos) : null, exampleView(x, 1)] : null),
        h("div", { class: "autobar" },
          h("button", { class: "btn", title: "Từ trước", onclick: () => move(-1) }, "‹ Trước"),
          h("button", { class: "btn pri", onclick: toggle }, paused ? "Chạy tiếp" : "Tạm dừng"),
          h("button", { class: "btn", title: "Từ sau", onclick: () => move(1) }, "Sau ›")),
        h("div", { class: "row", style: "justify-content:center;margin-top:10px" },
          h("button", { class: "btn" + (again ? " on" : ""), disabled: !!again, onclick: () => { trackRelearn(x.id, false); save(); draw(); } }, again ? "Đã có trong danh sách học lại" : "Chưa nhớ, thêm vào học lại")),
        h("div", { class: "row sub", style: "justify-content:center;margin-top:14px" },
          option("Mỗi mặt", "sec", [1, 2, 3, 5, 8].map((n) => [n, `${n} giây`])),
          option("Mặt trước", "front", [["han", "chữ Hán"], ["vi", "nghĩa Việt"]]),
          option("Đọc câu ví dụ", "ex", [[true, "có"], [false, "không"]]),
          option("Hết danh sách", "loop", [[false, "dừng"], [true, "lặp lại"]])),
        h("div", { class: "sub", style: "text-align:center;margin-top:10px" }, "Chế độ này chỉ để xem và nghe, không thay đổi lịch ôn."));
    }
    // Rời trang thì tắt tiếng và cho màn hình ngủ lại.
    window.addEventListener("hashchange", () => { run++; quiet(); keepAwake(false); }, { once: true });
    document.onkeydown = (e) => {
      if (e.target.closest && e.target.closest("select, input, button, a")) return;
      if (e.key === " ") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") move(1);
      else if (e.key === "ArrowLeft") move(-1);
    };
    draw(); play();
  }
  function flash(it) {
    let open = false;
    let hanCache = { key: "", el: null };
    const card = P.cards[it.id];
    const draw = () => {
      const f = flashCfg();
      const key = `${it.id}:${f.size}:${f.stroke}`;
      if (hanCache.key !== key) hanCache = { key, el: makeFlashHanzi(it, f) };
      stage.replaceChildren(
        head(),
        flashTools(() => { hanCache = { key: "", el: null }; draw(); },
          !mix ? h("button", { class: "btn mini", onclick: () => { autoPos = { scope, id: it.id }; go(`#/study/${scope}/auto`); } }, "▶ Tự động") : null),
        h("div", { class: `card flash sz-${f.size}`, onclick: () => { if (!open) { open = true; draw(); } } },
          hanCache.el,
          open ? [h("div", { class: "py" }, it.pinyin), h("div", { class: "vi" }, it.emoji ? it.emoji + " " : "", it.vi),
            it.pos ? h("span", { class: "tag" }, it.pos) : null, it.img ? picture(it) : null, exampleView(it)]
            : h("div", { class: "sub" }, card ? "Bấm để xem nghĩa" : "Từ mới · bấm để xem nghĩa"),
          speakBtn(it)),
        open ? h("div", { class: "grade" }, [["Quên", "bad"], ["Khó", ""], ["Nhớ", "ok"], ["Dễ", "ok"]].map(([label, cls], g) =>
          h("button", { class: "btn " + cls, onclick: () => done(it, g) }, label, h("small", {}, ivlLabel(card, g)))))
          : h("button", { class: "btn pri big", style: "width:100%", onclick: () => { open = true; draw(); } }, "Lật thẻ"));
    };
    document.onkeydown = (e) => {
      if (e.target.closest && e.target.closest("select, input, button, a")) return;
      if (!open && (e.key === " " || e.key === "Enter")) { e.preventDefault(); open = true; draw(); }
      else if (open && "1234".includes(e.key)) done(it, Number(e.key) - 1);
    };
    draw();
  }
  function quiz(it) {
    let others = shuffle((pool.length >= 4 ? pool : allItems()).filter((o) => o.hanzi !== it.hanzi && o.vi !== it.vi));
    // Câu điền từ: đưa các từ cùng từ loại lên trước để không loại được đáp án chỉ nhờ ngữ pháp.
    const sent = mode === "cloze" ? shuffle(clozeOf(it))[0] : null;
    if (sent) others = others.filter((o) => !sent[0].includes(o.hanzi)).sort((a, b) => (b.pos === it.pos) - (a.pos === it.pos));
    // Từ từng bị nhầm với từ này được đưa vào làm đáp án nhiễu trước tiên.
    const foes = confusedWith(it).filter((o) => others.includes(o));
    others = [...foes, ...others.filter((o) => !foes.includes(o))].slice(0, 3);
    const opts = shuffle([it, ...others]);
    const hanOpts = mode !== "vi";
    const typing = mode === "type" || (mode === "cloze" && P.settings.clozeType);
    let picked = null;
    const choose = (o) => { picked = o; noteConfuse(it, o, opts); draw(); };
    const gap = () => { const at = sent[0].indexOf(it.hanzi); return [sent[0].slice(0, at), h("span", { class: "gap" }, picked ? it.hanzi : "　　"), sent[0].slice(at + it.hanzi.length)]; };
    const prompt = {
      vi: () => [h("div", { class: "big" }, it.hanzi), speakBtn(it)],
      han: () => [h("div", { class: "vi" }, it.vi), it.pos ? h("span", { class: "tag" }, it.pos) : null],
      listen: () => [h("button", { class: "btn", onclick: () => pronounce(it) }, "🔊 Nghe lại")],
      pic: () => [picture(it), h("div", { class: "sub" }, "Hình này gợi đến từ nào?")],
      type: () => [h("div", { class: "vi" }, it.vi), it.pos ? h("span", { class: "tag" }, it.pos) : null],
      cloze: () => [h("div", { class: "zh sent" }, gap()), h("div", { class: "sub" }, sent[1]),
        picked ? h("button", { class: "btn mini", onclick: () => speak(sent[0]) }, "🔊 Nghe cả câu")
          : h("button", { class: "btn mini", onclick: () => { P.settings.clozeType = !P.settings.clozeType; save(); quiz(it); } }, P.settings.clozeType ? "Đổi sang chọn đáp án" : "Tự gõ (khó hơn)")],
    }[mode];
    const after = (ok) => [answerCard(it, ok),
      h("button", { class: "btn pri big next", style: "width:100%;margin-top:10px", onclick: () => done(it, ok ? 2 : 0) }, "Tiếp")];
    // Sau khi trả lời, kéo màn hình vừa đủ để thấy nút "Tiếp".
    const showNext = () => { const b = stage.querySelector(".next"); if (b) b.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
    const draw = () => {
      const body = [head(), h("div", { class: "card flash quiz" + (mode === "listen" ? " slim" : "") }, prompt())];
      if (typing) {
        const input = h("input", { class: "type", placeholder: "Gõ chữ Hán", autocomplete: "off", disabled: picked != null, value: picked || "" });
        const submit = () => { if (input.value.trim()) { picked = input.value.trim(); draw(); } };
        body.push(input, picked == null
          ? h("div", { class: "row", style: "margin-top:10px" }, h("button", { class: "btn pri", onclick: submit }, "Kiểm tra"),
            h("button", { class: "btn", onclick: (e) => { e.target.replaceWith(h("span", { style: "color:var(--acc)" }, it.pinyin)); } }, "Gợi ý pinyin"),
            h("button", { class: "btn", onclick: () => { picked = "?"; draw(); } }, "Không nhớ"))
          : after(picked === it.hanzi));
        document.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); picked == null ? submit() : done(it, picked === it.hanzi ? 2 : 0); } };
        stage.replaceChildren(...body.flat());
        if (picked == null) input.focus(); else showNext();
        return;
      }
      body.push(h("div", { class: "opts" + (hanOpts ? " han" : "") }, opts.map((o) =>
        h("button", { class: "btn" + (picked ? (o === it ? " ok" : o === picked ? " bad" : "") : ""), disabled: !!picked,
          onclick: () => choose(o) }, hanOpts ? o.hanzi : o.vi))));
      if (picked) body.push(after(picked === it));
      document.onkeydown = (e) => {
        if (!picked && "1234".includes(e.key) && opts[e.key - 1]) choose(opts[e.key - 1]);
        else if (picked && e.key === "Enter") done(it, picked === it ? 2 : 0);
      };
      stage.replaceChildren(...body.flat());
      if (picked) showNext();
    };
    draw();
    if (mode === "listen") pronounce(it);
  }
  next();
});

// ---------- Sổ từ ----------
route(/^saved$/, () => {
  const items = savedItems();
  const again = relearnItems();
  const pairs = confusePairs();
  add(h("h1", {}, "Sổ từ"),
    h("h2", {}, `Từ cần học lại (${again.length})`),
    h("div", { class: "sub" }, `Từ nào bạn quên hoặc làm sai sẽ tự vào đây. Nhớ đúng ${RELEARN_GOAL} lần liên tiếp thì từ đó tự rời danh sách.`),
    again.length ? [h("div", { class: "row", style: "margin:12px 0" },
        h("button", { class: "btn pri", onclick: () => go("#/study/relearn/flash") }, "Học lại bằng thẻ lật"),
        h("button", { class: "btn", onclick: () => go("#/study/relearn/auto") }, "Thẻ lật tự động"),
        h("button", { class: "btn", onclick: () => go("#/study/relearn/vi") }, "Chữ → nghĩa"),
        h("button", { class: "btn", onclick: () => go("#/study/relearn/han") }, "Nghĩa → chữ"),
        h("button", { class: "btn", onclick: () => go("#/study/relearn/listen") }, "Nghe chọn từ")),
      h("div", { class: "wrap" }, h("table", { class: "words" }, again.map((i) => h("tr", {},
        h("td", { class: "h", onclick: () => pronounce(i) }, i.hanzi), h("td", { class: "p" }, i.pinyin),
        h("td", {}, i.vi, i.lesson ? h("span", { class: "tag" }, `bài ${i.lesson}`) : null),
        h("td", { class: "sub", style: "white-space:nowrap" }, `đã nhớ ${P.relearn[i.id].streak}/${RELEARN_GOAL}`)))))]
      : h("div", { class: "card sub" }, "Hiện không có từ nào cần học lại."),
    pairs.length ? [h("h2", {}, `Cặp từ hay nhầm (${pairs.length})`),
      h("div", { class: "sub" }, "Bạn từng chọn nhầm từ này thành từ kia. Hai từ sẽ được hỏi chung trong cùng một câu cho tới khi bạn phân biệt được."),
      h("div", { class: "pairs" }, pairs.map((p) => h("div", { class: "card pair" },
        [p.a, p.b].map((i) => h("div", { onclick: () => pronounce(i) }, h("span", { class: "zh" }, i.hanzi), h("span", { class: "p" }, ` ${i.pinyin}`), h("div", { class: "sub" }, i.vi))),
        h("span", { class: "tag" }, `nhầm ${p.n} lần`))))] : null,
    h("h2", {}, `Từ bạn đã lưu (${items.length})`),
    h("div", { class: "sub" }, "Những từ bạn lưu khi đọc bài khóa. Chúng cũng được đưa vào lịch ôn hằng ngày."),
    items.length ? h("div", { class: "row", style: "margin:12px 0" },
      h("button", { class: "btn pri", onclick: () => go("#/study/saved/flash") }, "Thẻ lật"),
      h("button", { class: "btn", onclick: () => go("#/study/saved/auto") }, "Thẻ lật tự động"),
      h("button", { class: "btn", disabled: items.length < 4, onclick: () => go("#/study/saved/vi") }, "Chữ → nghĩa"),
      h("button", { class: "btn", disabled: items.length < 4, onclick: () => go("#/study/saved/han") }, "Nghĩa → chữ"),
      h("button", { class: "btn", disabled: items.length < 6, onclick: () => go("#/game/saved") }, "🎮 Ghép cặp")) : null,
    items.length ? h("div", { class: "wrap" }, h("table", { class: "words" }, items.map((i) => h("tr", {},
      h("td", {}, h("span", { class: "dot " + status(i.id) })),
      h("td", { class: "h", onclick: () => pronounce(i) }, i.hanzi), h("td", { class: "p" }, i.pinyin),
      h("td", {}, i.vi, h("span", { class: "tag" }, `bài ${i.lesson}`)),
      h("td", {}, h("button", { class: "btn", onclick: () => { P.saved[i.hanzi] = { del: true, t: Date.now() }; save(); render(); } }, "Bỏ"))))))
      : h("div", { class: "card sub" }, "Chưa có từ nào. Mở bài khóa, bấm vào một từ rồi chọn “Lưu vào sổ từ để ôn”."));
});

// ---------- Lịch sử ----------
// Một ngày trong lịch sử: liệt kê từ đã quên (kèm nghĩa) và từ đã nhớ.
function dayWords(cards) {
  const byId = Object.fromEntries(allItems().map((i) => [i.id, i]));
  const uniq = (ev) => [...new Set(ev.map((e) => e.r))].map((id) => byId[id]).filter(Boolean);
  const forgot = uniq(cards.filter((e) => e.g === 0)), kept = uniq(cards.filter((e) => e.g > 0)).filter((i) => !forgot.includes(i));
  const still = (i) => P.relearn && P.relearn[i.id] && !P.relearn[i.id].done;
  return [
    h("div", {}, `Ôn từ: ${cards.length} lượt, nhớ ${cards.filter((e) => e.g > 0).length}, quên ${cards.filter((e) => e.g === 0).length}`),
    forgot.length ? h("div", { style: "margin-top:8px" }, h("b", { style: "color:var(--bad)" }, `Từ đã quên (${forgot.length})`),
      h("div", { class: "wrap" }, h("table", { class: "words" }, forgot.map((i) => h("tr", {},
        h("td", { class: "h", onclick: () => pronounce(i) }, i.hanzi), h("td", { class: "p" }, i.pinyin), h("td", {}, i.vi),
        h("td", { class: "sub", style: "white-space:nowrap" }, still(i) ? "đang học lại" : "đã nhớ lại")))))) : null,
    kept.length ? h("details", { style: "margin-top:8px" }, h("summary", { class: "sub" }, `Từ đã nhớ (${kept.length})`),
      h("div", { class: "zh", style: "margin-top:6px;line-height:2" }, kept.map((i) => h("span", { class: "kw", title: i.vi, onclick: () => pronounce(i) }, i.hanzi)))) : null,
  ];
}

route(/^history$/, () => {
  add(h("h1", {}, "Lịch sử học"));
  const exName = (id) => { for (const l of LESSONS) { const x = l.exercises.find((e) => e.id === id); if (x) return `Bài ${l.id} · ${x.title}`; } return id; };
  const days = {};
  for (const e of P.log) (days[dayNum(e.t)] = days[dayNum(e.t)] || []).push(e);
  const keys = Object.keys(days).map(Number).sort((a, b) => b - a);
  if (!keys.length) add(h("div", { class: "card sub" }, "Chưa có hoạt động nào được ghi lại."));
  for (const d of keys.slice(0, 60)) {
    const ev = days[d], cards = ev.filter((e) => e.k === "card");
    add(h("div", { class: "card" },
      h("h3", {}, fmtDay(d), d === dayNum() ? " · hôm nay" : ""),
      cards.length ? dayWords(cards) : null,
      ev.filter((e) => e.k === "ex").map((e) => h("div", {}, `${exName(e.r)}: đúng ${e.ok}/${e.n} câu · ${fmtTime(e.t).slice(6)}`)),
      ev.filter((e) => e.k === "write").length ? h("div", {}, `Bài viết / câu dịch đã lưu: ${ev.filter((e) => e.k === "write").length}`) : null));
  }
  const written = [];
  for (const l of LESSONS) for (const x of l.exercises) if (!AUTO.has(x.type)) x.items.forEach((it, i) => {
    const a = P.answers[ansKey(x, i)];
    if (a && a.done && a.v) written.push({ l, x, it, a });
  });
  if (written.length) {
    add(h("h2", {}, "Bài viết và câu dịch đã lưu"));
    for (const w of written.sort((p, q) => q.a.t - p.a.t)) {
      add(h("a", { class: "card", style: "display:block;color:inherit", href: `#/ex/${w.l.id}/${w.x.id}` },
        h("div", { class: "sub" }, `Bài ${w.l.id} · ${w.x.title} · ${fmtTime(w.a.t)}`),
        h("div", { class: "sub" }, w.it.prompt || w.it.q), h("div", { class: "zh" }, w.a.v)));
    }
  }
});

// ---------- Sao lưu và khôi phục tiến độ cá nhân ----------
function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return blob.size;
}
function fmtSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}
function progressPayload(doc) {
  const { rev, dirty, ...rest } = normalize(doc);
  return rest;
}
function buildProgressBackup(doc, extra = {}) {
  return {
    format: "hsk5-progress-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    source: typeof ONLINE !== "undefined" && ONLINE ? "online" : "local",
    account: typeof ME !== "undefined" && ME ? ME.email : null,
    ...extra,
    progress: progressPayload(doc),
  };
}
function parseProgressBackup(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Tệp không phải định dạng JSON hợp lệ.");
  let doc = null, meta = {};
  if (raw.format === "hsk5-progress-backup" && raw.progress && typeof raw.progress === "object") {
    doc = raw.progress;
    meta = { exportedAt: raw.exportedAt, account: raw.account, source: raw.source };
  } else if ("cards" in raw || "answers" in raw || "saved" in raw || "log" in raw || "settings" in raw) {
    doc = raw;
  } else {
    throw new Error("Tệp không phải bản sao lưu tiến độ Ôn HSK5.");
  }
  if (doc.cards && (typeof doc.cards !== "object" || Array.isArray(doc.cards))) throw new Error("Dữ liệu thẻ từ không hợp lệ.");
  if (doc.answers && (typeof doc.answers !== "object" || Array.isArray(doc.answers))) throw new Error("Dữ liệu bài tập không hợp lệ.");
  if (doc.saved && (typeof doc.saved !== "object" || Array.isArray(doc.saved))) throw new Error("Dữ liệu sổ từ không hợp lệ.");
  if (doc.log && !Array.isArray(doc.log)) throw new Error("Dữ liệu nhật ký không hợp lệ.");
  return { doc: normalize(doc), meta };
}
function progressSummaryText(doc) {
  const d = normalize(doc);
  const parts = [
    `${Object.keys(d.cards).length} thẻ từ`,
    `${Object.keys(d.answers).length} câu bài tập`,
    `${Object.keys(d.saved).length} từ trong sổ từ`,
    `${d.log.length} lượt hoạt động`,
  ];
  const gCount = Object.keys(d.gcards || {}).length;
  if (gCount) parts.push(`${gCount} cấu trúc`);
  if (d.tests && d.tests.length) parts.push(`${d.tests.length} bài đánh giá`);
  return parts.join(" · ");
}
function applyRestore(importedDoc, mode) {
  // Lưu nhanh trạng thái trước khi khôi phục vào trình duyệt phòng khi cần hoàn tác.
  try { localStorage.setItem("hsk5-pre-restore-backup", JSON.stringify(buildProgressBackup(P))); } catch {}
  const rev = P.rev || 0;
  P = mode === "replace" ? normalize(importedDoc) : merge(normalize(importedDoc), P);
  P.rev = rev;
  backfillRelearn();
  if (typeof backfillWrong === "function") backfillWrong();
  save();
}

route(/^backup$/, () => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const exportOut = h("div", { class: "sub", style: "margin-top:8px" });
  const importOut = h("div", { style: "margin-top:8px" });
  const preview = h("div", { style: "margin-top:10px" });
  const snapBox = h("div", { class: "sub" }, "Đang tải danh sách bản lưu tự động…");

  const showMsg = (el, text, bad) => el.replaceChildren(h("div", { class: "fb " + (bad ? "bad" : "ok") }, text));

  const fileInput = h("input", {
    type: "file",
    accept: ".json,application/json",
    style: "display:block;margin-top:10px",
    onchange: async (e) => {
      preview.replaceChildren();
      importOut.replaceChildren();
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        const { doc, meta } = parseProgressBackup(raw);
        const info = [
          h("div", {}, h("b", {}, file.name), ` (${fmtSize(file.size)})`),
          meta.exportedAt ? h("div", { class: "sub" }, `Thời điểm sao lưu: ${fmtTime(new Date(meta.exportedAt).getTime())}` + (meta.account ? ` · ${meta.account}` : "")) : null,
          h("div", { class: "sub", style: "margin-top:4px" }, `Nội dung tệp: ${progressSummaryText(doc)}`),
          h("div", { class: "row", style: "margin-top:10px" },
            h("button", { class: "btn pri", onclick: () => {
              applyRestore(doc, "merge");
              showMsg(importOut, "Đã gộp bản sao lưu vào tiến độ hiện tại và đang đồng bộ.");
              setTimeout(render, 800);
            } }, "Gộp với dữ liệu hiện tại"),
            h("button", { class: "btn", onclick: () => {
              if (!confirm("Thay thế toàn bộ tiến độ hiện tại bằng nội dung tệp này? Tiến độ mới hơn hiện có sẽ bị ghi đè.")) return;
              applyRestore(doc, "replace");
              showMsg(importOut, "Đã khôi phục (ghi đè) toàn bộ tiến độ từ tệp sao lưu và đang đồng bộ.");
              setTimeout(render, 800);
            } }, "Ghi đè toàn bộ dữ liệu")),
        ];
        preview.replaceChildren(h("div", { class: "fb" }, info));
      } catch (err) {
        showMsg(importOut, "Không đọc được tệp sao lưu: " + (err.message || err), true);
      }
    },
  });

  add(
    h("h1", {}, "Sao lưu và khôi phục"),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Tải bản sao lưu tiến độ"),
      h("div", { class: "sub" }, "Lưu toàn bộ thẻ từ, bài tập đã làm, sổ từ, cấu trúc, điểm đánh giá và cài đặt cá nhân thành một tệp JSON trên thiết bị."),
      h("div", { style: "margin-top:8px" }, h("b", {}, "Dữ liệu hiện tại: "), progressSummaryText(P)),
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn pri", onclick: () => {
          const name = `hsk5-backup-${todayStr}.json`;
          const size = downloadJson(name, buildProgressBackup(P));
          exportOut.textContent = `Đã tải tệp ${name} (${fmtSize(size)}).`;
        } }, "Tải tệp sao lưu (.json)")),
      exportOut),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Khôi phục từ tệp sao lưu"),
      h("div", { class: "sub" }, "Chọn tệp sao lưu (.json) đã tải trước đó (hỗ trợ cả tệp xuất từ đây lẫn tệp progress.json ở bản chạy trên máy). Nên chọn “Gộp” để không mất tiến độ mới học."),
      fileInput,
      preview,
      importOut),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Bản lưu tự động theo ngày"),
      h("div", { class: "sub", style: "margin-bottom:10px" }, "Mỗi ngày trước lần thay đổi đầu tiên, hệ thống tự giữ lại một bản sao tiến độ để khôi phục khi cần."),
      snapBox)
  );

  store.backups().then((list) => {
    if (!list || !list.length) {
      snapBox.textContent = "Chưa có bản lưu tự động theo ngày nào.";
      return;
    }
    const snapOut = h("div", { style: "margin-top:8px" });
    snapBox.replaceChildren(
      h("div", { class: "wrap" }, h("table", { class: "cmp" },
        h("tr", {}, h("th", {}, "Ngày"), h("th", {}, "Thông tin"), h("th", {}, "Thao tác")),
        list.map((b) => h("tr", {},
          h("td", {}, b.day),
          h("td", { class: "sub" }, b.size ? fmtSize(b.size) : (b.rev != null ? `phiên bản #${b.rev}` : "")),
          h("td", {}, h("div", { class: "row" },
            h("button", { class: "btn", onclick: async (e) => {
              e.target.disabled = true;
              try {
                const doc = await store.backupDoc(b.id);
                const name = `hsk5-backup-${b.day}.json`;
                const size = downloadJson(name, buildProgressBackup(doc, { snapshotDay: b.day }));
                showMsg(snapOut, `Đã tải bản lưu ngày ${b.day} (${fmtSize(size)}).`);
              } catch (err) { showMsg(snapOut, err.message || String(err), true); }
              e.target.disabled = false;
            } }, "Tải về"),
            h("button", { class: "btn", onclick: async (e) => {
              e.target.disabled = true;
              try {
                const doc = await store.backupDoc(b.id);
                applyRestore(doc, "merge");
                showMsg(snapOut, `Đã gộp bản lưu ngày ${b.day} vào tiến độ hiện tại.`);
                setTimeout(render, 800);
              } catch (err) { showMsg(snapOut, err.message || String(err), true); }
              e.target.disabled = false;
            } }, "Gộp"),
            h("button", { class: "btn", onclick: async (e) => {
              if (!confirm(`Khôi phục (ghi đè) tiến độ về bản lưu ngày ${b.day}? Dữ liệu học sau thời điểm đó sẽ bị thay thế.`)) return;
              e.target.disabled = true;
              try {
                const doc = await store.backupDoc(b.id);
                applyRestore(doc, "replace");
                showMsg(snapOut, `Đã khôi phục tiến độ về bản lưu ngày ${b.day}.`);
                setTimeout(render, 800);
              } catch (err) { showMsg(snapOut, err.message || String(err), true); }
              e.target.disabled = false;
            } }, "Khôi phục"))))))),
      snapOut);
  }).catch(() => {
    snapBox.textContent = "Không tải được danh sách bản lưu tự động.";
  });
});

// ---------- Khởi động ----------
window.addEventListener("hashchange", render);
window.addEventListener("focus", async () => {
  // Quay lại app sau khi học trên thiết bị khác: lấy bản mới nhất nếu máy này không có gì chưa gửi.
  if (!READY || pushing || $("#sync").textContent !== "Đã lưu") return;
  try {
    const remote = normalize(await store.get());
    if ((remote.rev || 0) !== P.rev) { P = remote; render(); }
  } catch {}
});
async function start() {
  view.replaceChildren(h("p", { class: "sub" }, "Đang tải…"));
  try { await Promise.all([loadProgress(), loadLessons()]); backfillRelearn(); if (typeof backfillWrong === "function") backfillWrong(); READY = true; render(); }
  catch (e) { console.error(e); view.replaceChildren(h("div", { class: "card" }, "Không tải được dữ liệu. Hãy kiểm tra kết nối rồi tải lại trang.")); }
}
// online.js quyết định chạy ở chế độ trên máy hay online rồi gọi start().
const bootApp = () => (typeof bootOnline === "function" ? bootOnline() : start());
if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", bootApp);
else bootApp();
