// カイタイ事務 — 試作版（データはブラウザの localStorage に保存）
(() => {
  'use strict';
  const STORE_KEY = 'kaitai-jimu-v1';
  const STRUCT = { wood: '木造', steel: '鉄骨造', rc: '鉄筋コンクリート造', src: '鉄骨鉄筋コンクリート造' };
  const ASB = {
    none: '含有なし', level3: 'あり（レベル3）', level12: 'あり（レベル1・2）', unknown: '未調査',
  };
  // 相場の目安（必ず自社単価に変更する前提）
  const DEFAULT_SETTINGS = {
    name: '', rep: '', address: '', tel: '', permit: '', validDays: 30,
    pWood: 40000, pSteel: 50000, pRc: 65000, pSrc: 75000, pManual: 30, pNarrow: 10,
    pDebris: 12000, pBlock: 8000, pConcrete: 3000, pTree: 15000,
    pAsb3: 3000, pAsb12: 30000, pScaffold: 800, pOverhead: 5,
    // 原価（利益チェック用）
    cLabor: 18000, cWorkers: 3, cMove: 35000, cMachine: 10000, cTruckLoad: 4, cTruck: 15000,
    cDispDebris: 8000,
    // 処分単価（円/t、アスベストは円/㎥）。相場の目安
    dispPrices: { wood: 12, concrete: 3000, concreteR: 4500, mixed: 25000, plastic: 35000, glass: 10000, gypsum: 20000, asphalt: 3000, metal: 5000, asb: 30000, asbsp: 80000 },
    cGuard: 18000, cOutsource: 70, cScrap: 30000, targetMargin: 30,
    // 重機（機種ごと・1台あたり）と職人。相場の目安
    cOperator: 25000, cGas: 22000,
    mDaily: { '0.1': 8000, '0.25': 12000, '0.45': 18000, '0.7': 25000 }, // 損料・燃料（円/日）
    mMove: { '0.1': 20000, '0.25': 30000, '0.45': 40000, '0.7': 55000 }, // 回送（円/片道）
    mAttach: { bucket: 0, breaker: 5000, crusher: 6000, grapple: 3000 }, // アタッチメント（円/日・追加）
    defCarrier: '', defDisposer: '',
    // リースの機械：日額・月極・この日数を超えたら月極・回送費（往復）。相場の目安
    leasePresets: [
      { name: 'バックホー 0.25㎥（ユンボ）', daily: 15000, monthly: 250000, th: 20, transport: 60000 },
      { name: 'バックホー 0.45㎥（ユンボ）', daily: 25000, monthly: 400000, th: 20, transport: 80000 },
      { name: 'ミニユンボ 0.1㎥', daily: 8000, monthly: 130000, th: 20, transport: 30000 },
      { name: '4tダンプ', daily: 12000, monthly: 180000, th: 18, transport: 0 },
      { name: '2tダンプ', daily: 8000, monthly: 120000, th: 18, transport: 0 },
    ],
    sites: [], // 処分場ごとの単価 { id, name, prices: { 種類: 円 } }
    leaseMode: 'calendar', // 月極の区切り：calendar=リース会社の締め日ごと / anniv=借りた日から1か月 / days30=30日ごと
    leaseCompanies: [], // リース会社と締め日 { id, name, close: 1〜28 または '末' }
    alwaysTypes: ['wood', 'concrete', 'concreteR', 'mixed', 'plastic', 'glass', 'gypsum'], wasteVer: 2, customTypes: [], priceUnits: { wood: 'kg', gypsum: '㎥' }, unitVer: 1,
  };
  // マニフェストの廃棄物の種類（sp: 特別管理産業廃棄物 → B2・D票の期限が60日）
  const { WASTE_TYPES, WT } = KJCore;
  const EXPENSE_CATS = ['消耗品', '高速代', '燃料費', 'その他'];
  // 人件費の種類と、日当の初期値に使う設定の項目
  const LABOR_KINDS = { hand: ['作業員・手元', 'cLabor'], op: ['オペレーター', 'cOperator'], gas: ['ガス工', 'cGas'], other: ['その他', 'cLabor'] };
  // 延床1㎡あたりの廃棄物量の目安（トン）
  // c:コンクリート塊 w:木材 a:アスファルト m:混合廃棄物 fe:鉄スクラップ
  const WASTE_FACTOR = {
    wood: { c: 0.25, w: 0.1, a: 0.02, m: 0.04, fe: 0.005 },
    steel: { c: 0.5, w: 0.03, a: 0.02, m: 0.04, fe: 0.08 },
    rc: { c: 1.0, w: 0.02, a: 0.02, m: 0.03, fe: 0.06 },
    src: { c: 1.1, w: 0.02, a: 0.02, m: 0.03, fe: 0.09 },
  };
  // 1日に解体できる坪数の目安（重機あり）
  const TSUBO_PER_DAY = { wood: 8, steel: 5, rc: 3, src: 2.5 };
  const M_SIZES = ['0.1', '0.25', '0.45', '0.7'];
  const ATTACH = { bucket: 'バケット', breaker: 'ブレーカー', crusher: '圧砕機（カッター）', grapple: 'つかみ' };
  const USES = ['専用住宅', '共同住宅', '事務所', '店舗', '倉庫', '工場', 'その他'];

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const yen = (n) => Math.round(n).toLocaleString('ja-JP');
  const blank = (v, w = '　　　　　　') => (v ? esc(v) : `<span class="blank">${w}</span>`);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- 保存 ----------
  // 保存されていた設定に、新しく増えた項目の初期値を足す
  function normalizeSettings(s0) {
    let old = s0 || {};
    if ((old.wasteVer || 1) < 2) old = { ...old, alwaysTypes: DEFAULT_SETTINGS.alwaysTypes, wasteVer: 2 };
    const s = { ...DEFAULT_SETTINGS, ...old };
    // 処分単価：古いデータの「コンクリート塊・木くず・混合廃棄物」の単価を引き継ぐ
    const legacy = {};
    if (old.cDispConcrete != null) legacy.concrete = old.cDispConcrete;
    if (old.cDispWood != null) legacy.wood = old.cDispWood;
    if (old.cDispMixed != null) legacy.mixed = old.cDispMixed;
    s.dispPrices = { ...DEFAULT_SETTINGS.dispPrices, ...(old.dispPrices ? {} : legacy), ...(old.dispPrices || {}) };
    // 単価の単位（円/t・円/kg・円/㎥）：芝はkg、石膏ボードは㎥に。円/tで入っていた芝の単価はkgに直す
    if (!old.unitVer) {
      s.priceUnits = { ...DEFAULT_SETTINGS.priceUnits, ...(old.priceUnits || {}) };
      const toKg = (v) => (v !== '' && v != null && num(v) >= 1000 ? String(num(v) / 1000) : v);
      s.dispPrices = { ...s.dispPrices, wood: toKg(s.dispPrices.wood) };
      s.sites = (s.sites || []).map((st) => (st.prices && !(st.units || {}).wood ? { ...st, prices: { ...st.prices, wood: toKg(st.prices.wood) } } : st));
      s.unitVer = 1;
    }
    return s;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        d.settings = normalizeSettings(d.settings);
        if (d.cases?.length) return d;
      }
    } catch (_) { /* 保存領域が使えない場合は初期状態 */ }
    const first = newCase();
    return { settings: { ...DEFAULT_SETTINGS }, cases: [first], currentId: first.id };
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) { /* noop */ }
    if (window.KJCloud) window.KJCloud.onLocalSave(); // ログインしていれば Supabase にも送る
  }

  function newCase() {
    const d = new Date();
    const no = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(Math.floor(Math.random() * 900) + 100)}`;
    return {
      id: uid(), estimateNo: no, createdAt: d.toISOString(),
      clientName: '', clientAddress: '', clientTel: '', siteAddress: '', contractAmount: '', contractTax: 'ex',
      structure: 'wood', floors: 2, floorArea: '', use: '専用住宅', builtYear: '',
      noHeavy: false, narrowRoad: false, debrisM3: 0, blockM: 0, concreteM2: 0, trees: 0,
      asbestos: 'none', asbestosM2: 0, startDate: '', endDate: '',
      wConcrete: 0, wWood: 0, wAsphalt: 0, wMixed: 0, workDays: '', notes: '', manifests: [], expenses: [], members: [], attend: [], leases: [],
    };
  }

  let state = load();
  const cur = () => state.cases.find((c) => c.id === state.currentId) || state.cases.find((c) => !c.quote) || state.cases[0];
  // 見積だけ（まだ現場でない）は c.quote = 'open'（見積中）／'lost'（失注）。受注したら c.quote を消して現場にする
  const isQuote = (c) => !!(c && c.quote);
  const sitesOnly = () => state.cases.filter((c) => !c.quote);

  // ---------- フォーム <-> データ ----------
  function fillForm(form, obj) {
    $$('input, select, textarea', form).forEach((el) => {
      if (!el.name) return;
      if (!(el.name in obj)) { if (el.hasAttribute('data-blank')) el.value = el.tagName === 'SELECT' ? el.options[0].value : ''; return; }
      if (el.type === 'checkbox') el.checked = !!obj[el.name];
      else el.value = obj[el.name] ?? '';
    });
  }
  function bindForm(form, getObj) {
    form.addEventListener('input', (e) => {
      const el = e.target; if (!el.name) return;
      getObj()[el.name] = el.type === 'checkbox' ? el.checked : el.value;
      save(); renderAll();
    });
  }

  // ---------- 計算 ----------
  function calcEstimate(c, s) {
    const area = num(c.floorArea);
    const tsubo = area * 0.3025;
    const unit = { wood: num(s.pWood), steel: num(s.pSteel), rc: num(s.pRc), src: num(s.pSrc) }[c.structure];
    const lines = [], adj = c.estAdj || {};
    const has = (k) => adj[k] !== undefined && adj[k] !== null && adj[k] !== '';
    const add = (key, name, qty, u, auto, note = '') => {
      const price = has(key) ? num(adj[key]) : auto;
      if (qty > 0 && (auto > 0 || has(key)) && price >= 0) lines.push({ key, name, qty, u, price, auto, adjusted: has(key), amount: Math.round(qty * price), note });
    };
    add('body', `建物本体解体工事（${STRUCT[c.structure]}・${c.floors || '-'}階建）`, +tsubo.toFixed(2), '坪', unit, `延床 ${area}㎡${num(c.height) ? `・高さ ${c.height}m` : ''}`);
    add('scaffold', '仮設工事（養生シート・足場）', area, '㎡', num(s.pScaffold));
    const base = tsubo * (has('body') ? num(adj.body) : unit); // 割増は本体（提案単価を変えたらそれ）に対して
    if (c.noHeavy) add('manual', '手壊し作業割増', 1, '式', base * num(s.pManual) / 100, `本体の${s.pManual}%`);
    if (c.narrowRoad) add('narrow', '小運搬・狭小道路割増', 1, '式', base * num(s.pNarrow) / 100, `本体の${s.pNarrow}%`);
    add('debris', '残置物撤去・処分', num(c.debrisM3), '㎥', num(s.pDebris));
    add('block', 'ブロック塀撤去', num(c.blockM), 'm', num(s.pBlock));
    add('concrete', '土間コンクリート撤去', num(c.concreteM2), '㎡', num(s.pConcrete));
    add('tree', '庭木伐採・抜根', num(c.trees), '本', num(s.pTree));
    if (c.asbestos === 'level3') add('asb3', 'アスベスト含有建材 除去（レベル3）', num(c.asbestosM2), '㎡', num(s.pAsb3));
    if (c.asbestos === 'level12') add('asb12', 'アスベスト 除去（レベル1・2）', num(c.asbestosM2), '㎡', num(s.pAsb12));
    const sub = lines.reduce((a, l) => a + l.amount, 0);
    add('overhead', '諸経費（届出代行・近隣対応・現場管理）', sub > 0 ? 1 : 0, '式', sub * num(s.pOverhead) / 100);
    const net = Math.round(lines.reduce((a, l) => a + l.amount, 0)); // 諸経費も含めた合計
    const tax = Math.floor(net * 0.1);
    return { lines, net, tax, total: net + tax, tsubo };
  }

  // 廃棄物量：入力があればそれを、なければ構造別の目安を使う
  function wasteOf(c) {
    const f = WASTE_FACTOR[c.structure], a = num(c.floorArea);
    const est = {
      concrete: a * f.c + num(c.concreteM2) * 0.15 + num(c.blockM) * 0.2,
      wood: a * f.w + num(c.trees) * 0.1, asphalt: a * f.a, mixed: a * f.m,
    };
    const entered = num(c.wConcrete) + num(c.wWood) + num(c.wAsphalt) + num(c.wMixed) > 0;
    const w = entered ? { concrete: num(c.wConcrete), wood: num(c.wWood), asphalt: num(c.wAsphalt), mixed: num(c.wMixed) } : est;
    return { ...w, iron: a * f.fe, estimated: !entered };
  }

  // 作業日数（休工日を除く実働日）と工程の内訳
  function planOf(c) {
    const tsubo = num(c.floorArea) * 0.3025;
    let rate = TSUBO_PER_DAY[c.structure]; if (c.noHeavy) rate /= 2;
    const body = Math.max(1, Math.ceil(tsubo / rate));
    const phases = [
      { name: '足場・養生シート設置', days: 1 },
      { name: '残置物・内装材の撤去（手作業で分別）', days: Math.max(1, Math.ceil(num(c.debrisM3) / 10) + (num(c.floorArea) > 150 ? 1 : 0)) },
    ];
    if (c.asbestos === 'level3' || c.asbestos === 'level12') {
      phases.push({ name: `アスベスト含有建材の除去（${c.asbestos === 'level3' ? 'レベル3' : 'レベル1・2'}）`, days: Math.max(1, Math.ceil(num(c.asbestosM2) / (c.asbestos === 'level3' ? 60 : 15))) });
    }
    phases.push({ name: `上屋解体（${c.noHeavy ? '手壊し中心' : '重機'}）`, days: Math.max(1, Math.ceil(body * 0.7)) });
    phases.push({ name: '基礎・土間コンクリート撤去', days: Math.max(1, Math.ceil(body * 0.3 + num(c.concreteM2) / 60)) });
    if (num(c.blockM) > 0 || num(c.trees) > 0) phases.push({ name: '外構（ブロック塀・庭木）撤去', days: Math.max(1, Math.ceil(num(c.blockM) / 25 + num(c.trees) / 6)) });
    phases.push({ name: '整地・清掃・最終確認', days: 1 });
    let total = phases.reduce((a, p) => a + p.days, 0);
    const manual = num(c.workDays);
    if (manual > 0 && manual !== total) {
      // 手入力の日数に合わせて上屋解体の日数で調整
      const idx = phases.findIndex((p) => p.name.startsWith('上屋解体'));
      phases[idx].days = Math.max(1, phases[idx].days + (manual - total));
      total = phases.reduce((a, p) => a + p.days, 0);
    }
    return { phases, days: total, auto: !(manual > 0) };
  }

  // 手元の標準人数：設定の作業員数（オペ込み）からオペを引く。手壊しは＋2人
  function handAutoOf(c, s) {
    if (c.noHeavy) return num(s.cWorkers) + 2;
    const ops = (c.machines || []).filter((m) => num(m.count) > 0).reduce((a, m) => a + num(m.ops), 0);
    return Math.max(1, num(s.cWorkers) - ops);
  }
  // この現場の売上（税抜）：請負金額があればそれ、なければ見積
  const hasContract = (c) => num(c.contractAmount) > 0;
  const salesOf = (c, s = state.settings) => (hasContract(c) ? Math.round(c.contractTax === 'in' ? num(c.contractAmount) / 1.1 : num(c.contractAmount)) : calcEstimate(c, s).net);
  function calcCost(c, s) {
    const e = calcEstimate(c, s), w = wasteOf(c), plan = planOf(c), d = plan.days;
    const crew = c.crew || {}, setHand = crew.hand !== undefined && crew.hand !== null && crew.hand !== '';
    const ms = (c.machines || []).filter((m) => num(m.count) > 0), useM = ms.length > 0 && !c.noHeavy;
    const ops = useM ? ms.reduce((a, m) => a + num(m.ops), 0) : 0, gas = num(crew.gas);
    const workers = setHand ? num(crew.hand) : handAutoOf(c, s);
    const md = (k, sz) => num(((s[k] || {})[sz]));
    const tons = w.concrete + w.wood + w.asphalt + w.mixed;
    const trucks = Math.ceil(tons / Math.max(0.5, num(s.cTruckLoad))) + Math.ceil(num(c.debrisM3) / Math.max(1, num(s.cTruckLoad) * 2));
    const asbLine = e.lines.find((l) => l.name.startsWith('アスベスト'));
    const dp = (id) => num((s.dispPrices || {})[id]);
    // 処分単価は種類ごとに 円/t・円/kg・円/㎥（㎥は重さから換算できないので t として扱う）
    const pu = (id) => { const u = (s.priceUnits || {})[id]; return u === 'kg' ? 'kg' : 't'; };
    const dc = (id, t) => (pu(id) === 'kg' ? t * 1000 * dp(id) : t * dp(id));
    const dt = (id, t) => (pu(id) === 'kg' ? `${yen(Math.round(t * 1000))}kg × ${yen(dp(id))}円` : `${t.toFixed(1)}t × ${yen(dp(id))}円`);
    const rows = [
      { name: setHand ? '手元作業員（人工）' : '作業員（人工）', detail: `${workers}人 × ${d}日 × ${yen(s.cLabor)}円`, amount: workers * d * num(s.cLabor) },
      ...(useM ? ms.map((m) => { const daily = md('mDaily', m.size) + num((s.mAttach || {})[m.attach]), mv = md('mMove', m.size);
        return { name: `重機 ${m.size}㎥（${ATTACH[m.attach] || 'バケット'}）×${num(m.count)}台`, detail: `回送 往復 ${yen(mv * 2)}円 ＋ ${d}日 × ${yen(daily)}円（損料・燃料${num((s.mAttach || {})[m.attach]) ? '・アタッチメント' : ''}）`, amount: num(m.count) * (mv * 2 + d * daily) }; })
        : [{ name: '重機（回送・損料・燃料）', detail: c.noHeavy ? '重機なし（手壊し）' : `回送 往復 ${yen(num(s.cMove) * 2)}円 ＋ ${d}日 × ${yen(s.cMachine)}円`, amount: c.noHeavy ? 0 : num(s.cMove) * 2 + d * num(s.cMachine) }]),
      ...(ops ? [{ name: 'オペレーター', detail: `${ops}人 × ${d}日 × ${yen(s.cOperator)}円`, amount: ops * d * num(s.cOperator) }] : []),
      ...(gas ? [{ name: 'ガス工', detail: `${gas}人 × ${d}日 × ${yen(s.cGas)}円`, amount: gas * d * num(s.cGas) }] : []),
      { name: 'ダンプ運搬', detail: `${trucks}台 × ${yen(s.cTruck)}円（${num(s.cTruckLoad)}t積み）`, amount: trucks * num(s.cTruck) },
      { name: '処分費 コンクリートガラ・アスファルトガラ', detail: `${dt('concrete', w.concrete)} ＋ ${dt('asphalt', w.asphalt)}`, amount: dc('concrete', w.concrete) + dc('asphalt', w.asphalt) },
      { name: '処分費 木（シバ）', detail: dt('wood', w.wood), amount: dc('wood', w.wood) },
      { name: '処分費 ミンチ（混合廃棄物）', detail: dt('mixed', w.mixed), amount: dc('mixed', w.mixed) },
      { name: '処分費 残置物', detail: `${num(c.debrisM3)}㎥ × ${yen(s.cDispDebris)}円`, amount: num(c.debrisM3) * num(s.cDispDebris) },
      { name: 'アスベスト除去（外注）', detail: asbLine ? `見積額の${num(s.cOutsource)}%` : 'なし', amount: asbLine ? asbLine.amount * num(s.cOutsource) / 100 : 0 },
      { name: 'ガードマン（交通誘導）', detail: c.narrowRoad ? `1人 × ${d}日 × ${yen(s.cGuard)}円` : '不要（狭小道路でない）', amount: c.narrowRoad ? d * num(s.cGuard) : 0 },
      { name: '養生シート・資材', detail: `延床 ${num(c.floorArea)}㎡ × 300円`, amount: num(c.floorArea) * 300 },
      { name: '鉄スクラップ売却（差し引き）', detail: `約${w.iron.toFixed(2)}t × ${yen(s.cScrap)}円`, amount: -w.iron * num(s.cScrap) },
    ];
    const cost = Math.round(rows.reduce((a, r) => a + r.amount, 0));
    const sales = salesOf(c, s), profit = sales - cost, margin = sales > 0 ? profit / sales * 100 : 0;
    const target = Math.min(90, num(s.targetMargin));
    const minPrice = Math.ceil(cost / (1 - target / 100) / 1000) * 1000;
    return { rows, cost, sales, profit, margin, target, minPrice, plan, w, trucks, e };
  }

  const addDays = (iso, n) => { if (!iso) return null; const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d; };
  const addMonths = (iso, n) => { if (!iso) return null; const d = new Date(iso + 'T00:00:00'); d.setMonth(d.getMonth() + n); return d; };
  const fmtDate = (d) => (d ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日` : '');
  const fmtIso = (iso) => (iso ? fmtDate(new Date(iso + 'T00:00:00')) : '');
  const wareki = (d) => {
    if (!d) return '';
    const y = d.getFullYear();
    return y >= 2019 ? `令和${y - 2018 === 1 ? '元' : y - 2018}年${d.getMonth() + 1}月${d.getDate()}日` : fmtDate(d);
  };
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  // ---------- 描画 ----------
  function renderCaseSelect() {
    const sel = $('#caseSelect');
    sel.innerHTML = sitesOnly().map((c) => `<option value="${c.id}" ${c.id === state.currentId ? 'selected' : ''}>${esc(c.siteName || (c.clientName ? c.clientName + '様邸' : '（名前未入力の現場）'))}${c.siteAddress ? '（' + esc(c.siteAddress) + '）' : ''}</option>`).join('');
  }

  function renderSchedule(c) {
    const area = num(c.floorArea);
    const items = [];
    const status = (due) => {
      if (!due) return '';
      const diff = Math.round((due - today()) / 86400000);
      if (diff < 0) return `<span class="badge late">${-diff}日超過</span>`;
      if (diff <= 7) return `<span class="badge soon">あと${diff}日</span>`;
      return `<span class="badge">あと${diff}日</span>`;
    };
    const item = (need, title, due, sub) => items.push(`<div class="deadline ${need ? 'need' : 'ok'}"><div class="when">${need ? '要' : '不要'}｜${title} ${due ? `— 期限 ${fmtDate(due)}` : ''} ${need ? status(due) : ''}</div><div class="sub">${sub}</div></div>`);

    if (!c.startDate) items.push('<p class="hint">着工予定日を入力すると、各届出の期限を自動計算します。</p>');
    item(area >= 80, '建設リサイクル法 事前届出', addDays(c.startDate, -7),
      `延床面積80㎡以上の解体は、発注者（施主）が着工7日前までに届出（業者が委任を受けて代行するのが一般的）。現在の延床：${area || '-'}㎡。→「書類 › 届出」`);
    item(area >= 80, '石綿（アスベスト）事前調査結果報告（電子報告）', addDays(c.startDate, -1),
      '解体部分の床面積80㎡以上は、元請業者が工事開始前に「石綿事前調査結果報告システム」で労働基準監督署・自治体へ報告。調査は有資格者が実施。');
    if (c.asbestos === 'unknown') item(true, 'アスベスト事前調査の実施', addDays(c.startDate, -14), '調査結果が「未調査」です。面積にかかわらず事前調査は必須です。');
    if (c.asbestos === 'level12') item(true, '特定粉じん排出等作業 実施届出', addDays(c.startDate, -14), 'レベル1・2の除去は、作業開始14日前までに都道府県等へ届出が必要。');
    const by = parseInt(String(c.builtYear).replace(/[^0-9]/g, ''), 10);
    if (by) {
      if (by <= 2006) items.unshift(`<div class="deadline need"><div class="when">アスベスト判定｜${by}年築：含有の可能性あり</div><div class="sub">2006年9月以前に着工した建物は、石綿含有建材が使われている可能性があります。有資格者による書面調査・目視調査、必要に応じて分析調査を行ってください。${by === 2006 ? '（2006年築は着工日が9月1日より前か後かを確認）' : ''}</div></div>`);
      else items.unshift(`<div class="deadline ok"><div class="when">アスベスト判定｜${by}年築：含有の可能性は低い</div><div class="sub">着工日が2006年9月1日以降であることを設計図書等で確認できれば、書面調査で「含有なし」と判断できます。事前調査と結果報告（80㎡以上）自体は必要です。</div></div>`);
    }
    item(true, '近隣挨拶', addDays(c.startDate, -7), '着工1週間〜10日前が目安。→「書類 › 挨拶文」');
    item(!!c.narrowRoad, '道路使用許可（所轄警察署）', addDays(c.startDate, -7), '道路上に車両を止めて作業する場合に必要。処理に数日かかるため早めに申請。');
    item(true, '建物取毀証明書の発行 → 施主の滅失登記', addMonths(c.endDate, 1), '解体完了後、施主が1か月以内に法務局へ建物滅失登記。→「書類 › 取毀証明」');
    const ms = manifestsOf(c), open = ms.filter((m) => m.kind === 'paper' && !(m.b2 && m.d && m.e)).length;
    item(true, 'マニフェスト（産業廃棄物管理票）の交付・回収', null, `搬出ごとに交付。紙の場合はB2・D票90日、E票180日以内の返送を確認。登録 ${ms.length}枚${open ? `（返送待ち ${open}枚）` : ''} →「処分」タブ`);
    $('#scheduleOut').innerHTML = `<h2>期限・やることチェック</h2>${items.join('')}`;
  }

  function companyBlock(s) {
    return `<div>${blank(s.name, '（会社名：設定タブで入力）')}<br>${blank(s.address)}<br>TEL ${blank(s.tel)}<br>${s.permit ? esc(s.permit) : ''}<br>${blank(s.rep)}　印</div>`;
  }

  function renderEstimate(c, s) {
    const e = calcEstimate(c, s);
    renderEstPanel(c, s, e);
    const issued = new Date(c.createdAt || Date.now());
    const valid = new Date(issued); valid.setDate(valid.getDate() + num(s.validDays || 30));
    const rows = e.lines.map((l) => `<tr><td>${esc(l.name)}${l.note ? `<br><span class="small">${esc(l.note)}</span>` : ''}</td><td class="num">${l.u === '式' ? 1 : l.qty.toLocaleString('ja-JP')}</td><td>${l.u}</td><td class="num">${l.u === '式' ? '' : yen(l.price)}</td><td class="num">${yen(l.amount)}</td></tr>`).join('');
    $('#estimateOut').innerHTML = `
      <h1>御見積書</h1>
      <div class="two">
        <div><div style="font-size:18px;border-bottom:1px solid #000;padding:0 8px">${blank(c.clientName, '　　　　　　　　')} 様</div>
          <p class="small">下記の通りお見積り申し上げます。</p>
          <div class="total">御見積金額　¥${yen(e.total)}－（税込）</div>
          <table><tr><th>工事名</th><td>${blank(c.clientName, '')}様邸 解体工事</td></tr>
            <tr><th>工事場所</th><td>${blank(c.siteAddress)}</td></tr>
            <tr><th>工期</th><td>${fmtIso(c.startDate) || '別途協議'} 〜 ${fmtIso(c.endDate)}</td></tr>
            <tr><th>有効期限</th><td>${fmtDate(valid)}</td></tr></table></div>
        <div class="small right">No. ${esc(c.estimateNo)}<br>${fmtDate(issued)}<br><br>${companyBlock(s)}</div>
      </div>
      <table><thead><tr><th>項目</th><th>数量</th><th>単位</th><th>単価</th><th>金額</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="blank">延床面積を入力すると明細が作られます</td></tr>'}</tbody>
        <tfoot><tr><th colspan="4" class="right">小計（税抜）</th><td class="num">${yen(e.net)}</td></tr>
          <tr><th colspan="4" class="right">消費税（10%）</th><td class="num">${yen(e.tax)}</td></tr>
          <tr><th colspan="4" class="right">合計（税込）</th><td class="num"><b>${yen(e.total)}</b></td></tr></tfoot></table>
      <p class="small"><b>備考</b><br>
        ・産業廃棄物は分別解体のうえ、許可業者にて適正に処理し、マニフェストで管理いたします。<br>
        ・アスベスト事前調査結果：${ASB[c.asbestos]}${c.asbestos === 'unknown' ? '（調査後に金額が変わる場合があります）' : ''}<br>
        ・地中埋設物（浄化槽・ガラ等）が発見された場合は別途お見積りとなります。<br>
        ${c.notes ? '・' + esc(c.notes).replace(/\n/g, '<br>・') : ''}</p>`;
  }

  function renderProfit(c, s) {
    const r = calcCost(c, s);
    const cls = r.margin >= r.target ? 'good' : r.margin >= r.target - 10 ? 'mid' : 'bad';
    const verdict = r.profit < 0 ? '✕ 赤字' : { good: '◎ 目標以上の利益', mid: '△ 利益が薄い', bad: '✕ 利益が少なすぎる' }[cls];
    const discount = r.sales - r.minPrice;
    const rows = r.rows.map((x) => `<tr><td>${esc(x.name)}<div class="sub">${esc(x.detail)}</div></td><td class="num ${x.amount < 0 ? 'minus' : ''}">${x.amount < 0 ? '−' : ''}${yen(Math.abs(x.amount))}</td></tr>`).join('');
    if (num(c.floorArea) <= 0) {
      const sales = salesOf(c, s), spent = Math.round(dispSummary(c).total + laborSummary(c).total + expenseSummary(c).total + leaseSummary(c).total);
      $('#profitOut').innerHTML = !hasContract(c) ? '<p class="hint">「現場の情報」で請負金額か延床面積を入れると、この現場の利益を計算します。</p>' : `
        <h2>この現場のお金（今日まで）</h2>
        <div class="kpis"><div class="kpi"><div class="k">請負金額（税抜）</div><div class="v">¥${yen(sales)}</div></div>
          <div class="kpi"><div class="k">かかった（処分代・人件費・経費・リース）</div><div class="v">¥${yen(spent)}</div></div>
          <div class="kpi ${sales - spent < 0 ? 'bad' : 'good'}"><div class="k">今の利益</div><div class="v">${sales - spent < 0 ? '−' : ''}¥${yen(Math.abs(sales - spent))}</div></div></div>
        <p class="hint">延床面積を入れると、見込みの原価（これからかかる分）も出ます。</p>`;
      return;
    }
    $('#profitOut').innerHTML = `
      <h2>この現場、いくら儲かる？</h2>
      <div class="kpis">
        <div class="kpi"><div class="k">${hasContract(c) ? '請負金額（税抜）' : '見積金額（税抜）'}</div><div class="v">¥${yen(r.sales)}</div></div>
        <div class="kpi"><div class="k">原価の見込み</div><div class="v">¥${yen(r.cost)}</div></div>
        <div class="kpi ${cls}"><div class="k">粗利（利益）</div><div class="v">¥${yen(r.profit)}</div><div class="k">粗利率 ${r.margin.toFixed(1)}%　<b>${verdict}</b></div></div>
      </div>
      <div class="callout ${discount >= 0 ? '' : 'bad'}">
        ${discount >= 0
          ? `<b>値引きできるのは ¥${yen(discount)} まで</b>（税抜 ¥${yen(r.minPrice)} を下回ると、目標の粗利率${r.target}%を割ります）`
          : `<b>今の見積だと目標の粗利率${r.target}%に届きません。</b>税抜 ¥${yen(r.minPrice)} 以上にするか、原価を見直してください。`}
        <br><span class="sub">赤字ライン（これ以下は赤字）：税抜 ¥${yen(r.cost)}</span>
      </div>
      <div class="facts">
        <span>作業日数 <b>${r.plan.days}日</b>${r.plan.auto ? '（自動）' : ''}</span>
        <span>ダンプ <b>${r.trucks}台</b></span>
        <span>廃棄物 <b>${(r.w.concrete + r.w.wood + r.w.asphalt + r.w.mixed).toFixed(1)}t</b>${r.w.estimated ? '（目安）' : ''}</span>
        <span>鉄スクラップ <b>約${r.w.iron.toFixed(2)}t</b></span>
      </div>
      <div class="table-wrap"><table class="cost"><thead><tr><th>原価の内訳</th><th class="num">金額</th></tr></thead><tbody>${rows}</tbody>
        <tfoot><tr><th>原価 合計</th><td class="num"><b>¥${yen(r.cost)}</b></td></tr></tfoot></table></div>
      <p class="hint">原価の単価は「設定」の「原価」で自社の値に変えられます。数字は目安です。</p>
      ${actualHtml(c, r)}`;
  }

  // 実績（マニフェストの処分代・経費）で見た利益
  function actualHtml(c, r) {
    const disp = dispSummary(c), exp = expenseSummary(c), ls = leaseSummary(c), lb = laborSummary(c);
    if (!disp.total && !exp.total && !ls.total && !lb.total) {
      return '<h2>実際の利益（実績）</h2><p class="hint">「処分」に数量、「お金 › 経費」に消耗品・高速代・燃料費、「お金 › 人件費」に出面、「お金 › リース」に借りた機械を入れると、見込みと実際の利益を比べられます。</p>';
    }
    const estMachine = r.rows.filter((x) => x.name.startsWith('重機') || x.name.startsWith('ダンプ運搬')).reduce((a, x) => a + x.amount, 0);
    const estDisp = r.rows.filter((x) => x.name.startsWith('処分費')).reduce((a, x) => a + x.amount, 0);
    const estSupply = r.rows.filter((x) => x.name.startsWith('養生シート')).reduce((a, x) => a + x.amount, 0);
    const estLabor = r.rows.filter((x) => /^(作業員|手元作業員|オペレーター|ガス工)/.test(x.name)).reduce((a, x) => a + x.amount, 0);
    const actCost = Math.round(r.cost - (disp.total ? estDisp : 0) + disp.total - (exp.total ? estSupply : 0) + exp.total - (ls.total ? estMachine : 0) + ls.total - (lb.total ? estLabor : 0) + lb.total);
    const still = [lb.total ? '' : '人工', ls.total ? '' : '重機・ダンプ', 'ガードマン'].filter(Boolean).join('・');
    const profit = r.sales - actCost, margin = r.sales > 0 ? profit / r.sales * 100 : 0;
    const row = (name, est, act, note = '') => `<tr><td>${name}${note ? `<div class="sub">${note}</div>` : ''}</td><td class="num">${est == null ? '—' : '¥' + yen(est)}</td><td class="num">${act == null ? '—' : '¥' + yen(act)}</td></tr>`;
    return `
      <h2>実際の利益（実績）</h2>
      <div class="table-wrap"><table class="cost"><thead><tr><th>項目</th><th class="num">見込み</th><th class="num">実績</th></tr></thead><tbody>
        ${row('処分代', estDisp, disp.total || null, disp.total ? `マニフェスト ${disp.count}枚分` : 'マニフェスト未入力（見込みのまま計算）')}
        ${row('人件費（人工）', estLabor, lb.total || null, lb.total ? `${nTxt(lb.mandays)}人工分（今日まで ${lb.count}日）` : '人件費未入力（見込みのまま計算）')}
        ${row('リース（重機・ダンプ）', estMachine, ls.total || null, ls.total ? `${ls.count}台分（回送費込み）` : 'リース未入力（見込みのまま計算）')}
        ${EXPENSE_CATS.map((k) => row(`経費：${k}`, k === '消耗品' ? estSupply : null, exp.byCat[k] || null)).join('')}
        ${row('原価 合計', r.cost, actCost, `${still}は見込みのまま`)}
        <tr><th>粗利（利益）</th><td class="num">¥${yen(r.profit)}（${r.margin.toFixed(1)}%）</td><td class="num"><b class="${profit < 0 ? 'neg' : ''}">¥${yen(profit)}（${margin.toFixed(1)}%）</b></td></tr>
      </tbody></table></div>
      <p class="hint">${ls.total ? 'リースを入れた場合、見込みの重機・ダンプ代（燃料込み）をリース代に置き換えて計算します。' : '燃料費・高速代は見込みでは重機・ダンプの費用に含めているため、実績の利益は少し低めに出ます。'}</p>`;
  }

  // 日曜を休工日として、実働日を日付に割り当てる
  function workDates(startIso, n) {
    const out = []; if (!startIso) return out;
    const d = new Date(startIso + 'T00:00:00');
    while (out.length < n) { if (d.getDay() !== 0) out.push(new Date(d)); d.setDate(d.getDate() + 1); }
    return out;
  }

  function renderProcess(c, s) {
    const plan = planOf(c);
    const dates = workDates(c.startDate, plan.days);
    let i = 0;
    const spans = plan.phases.map((p) => { const from = i; i += p.days; return { ...p, from, to: i - 1 }; });
    const md = (d) => (d ? `${d.getMonth() + 1}/${d.getDate()}` : '');
    const head = Array.from({ length: plan.days }, (_, k) => `<th class="d">${dates[k] ? `${dates[k].getMonth() + 1}/${dates[k].getDate()}` : k + 1}</th>`).join('');
    const body = spans.map((p) => `<tr><td class="ph">${esc(p.name)}</td><td class="num">${p.days}日</td><td class="num">${md(dates[p.from])}〜${md(dates[p.to])}</td>${Array.from({ length: plan.days }, (_, k) => `<td class="d ${k >= p.from && k <= p.to ? 'on' : ''}"></td>`).join('')}</tr>`).join('');
    $('#processOut').innerHTML = `
      <h1 style="letter-spacing:.3em">工程表</h1>
      <div class="two small"><div>工事名：${blank(c.clientName, '')}様邸 解体工事<br>工事場所：${blank(c.siteAddress)}<br>構造：${STRUCT[c.structure]}　${esc(c.floors)}階建　延床 ${num(c.floorArea) || '　'}㎡</div>
        <div class="right">${esc(s.name)}<br>実働 ${plan.days}日（日曜休工）<br>${dates.length ? `${fmtDate(dates[0])} 〜 ${fmtDate(dates[dates.length - 1])}` : '着工予定日を入力すると日付が入ります'}</div></div>
      <div class="table-wrap"><table class="gantt"><thead><tr><th>工程</th><th>日数</th><th>期間</th>${head}</tr></thead><tbody>${body}</tbody></table></div>
      <p class="small">・作業時間 8:30〜17:30。天候等により工程が前後する場合があります。<br>・建設リサイクル法に基づき、分別解体（内装材 → 屋根・外装 → 躯体 → 基礎の順）で施工します。</p>`;
    if (dates.length && c.endDate !== dates[dates.length - 1].toISOString().slice(0, 10)) {
      const last = dates[dates.length - 1];
      const iso = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
      $('#processOut').insertAdjacentHTML('beforeend', `<p class="small no-print">完了予定日（${fmtIso(c.endDate) || '未入力'}）を工程表の最終日 ${fmtDate(last)} に合わせますか？ <button class="btn ghost" data-set-end="${iso}">合わせる</button></p>`);
    }
  }

  // ---------- マニフェスト ----------
  const manifestsOf = (c) => (Array.isArray(c.manifests) ? c.manifests : (c.manifests = []));
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayIso = () => isoOf(new Date());
  const caseName = (c) => KJCore.caseName(c);

  const plus3BizDays = KJCore.plus3BizDays;
  // 返送・報告の期限と状態（計算は core.js）
  const manifestChecks = (m) => KJCore.manifestChecks(m, today());
  const chipsHtml = (m) => {
    const ch = manifestChecks(m);
    if (!ch.length) return '<span class="chip">交付日を入れると期限を計算します</span>';
    return ch.map((x) => `<span class="chip ${x.state}" title="${x.due ? '期限 ' + fmtDate(x.due) : ''}">${x.text}</span>`).join('');
  };

  // この案件で表示するゴミの種類：いつも出るもの＋アスベスト（調査結果による）＋登録済みのもの
  function typesShown(c) {
    const ids = new Set((state.settings.alwaysTypes || []).filter((id) => WT[id]));
    if (c.asbestos === 'level3') ids.add('asb');
    if (c.asbestos === 'level12') ids.add('asbsp');
    manifestsOf(c).forEach((m) => ids.add(m.type));
    (c.extraTypes || []).forEach((id) => ids.add(id));
    return WASTE_TYPES.filter((w) => ids.has(w.id)).map((w) => w.id);
  }
  const estimateFor = (c, type) => {
    const w = wasteOf(c);
    return { concrete: w.concrete, asphalt: w.asphalt, wood: w.wood, mixed: w.mixed }[type];
  };
  const estLabel = (type) => (type === 'concrete' ? '見込み（無筋・有筋の合計）' : '見込み');

  // ---------- 処分代 ----------
  const dispPrice = (type) => num((state.settings.dispPrices || {})[type]);
  const siteByName = (name) => (state.settings.sites || []).find((x) => x.name && x.name.trim() === String(name || '').trim());
  const sitePrice = (site, type) => { const v = site && site.prices ? site.prices[type] : ''; return v === '' || v == null ? null : num(v); };
  // 単価の出どころ（手入力していないとき）
  const PIECES = KJCore.PIECE_UNITS, isPiece = (u) => PIECES.includes(u);
  const stdUnitOf = (type) => (state.settings.priceUnits || {})[type] || (isPiece((WT[type] || {}).unit) ? WT[type].unit : (WT[type] || {}).unit === '㎥' ? '㎥' : 't');
  const siteUnitOf = (site, type) => (site && (site.units || {})[type]) || stdUnitOf(type);
  // その記録がどの現場のものか（元請で単価が変わる処分場があるため）
  const caseOfM = (m) => (m && m.caseId ? state.cases.find((c) => c.id === m.caseId) : state.cases.find((c) => (c.manifests || []).includes(m))) || null;
  function defaultPriceOf(m, c = caseOfM(m)) {
    const pi = KJCore.priceInfo(state, m.disposer, m.type, c, m.grade);
    if (!pi.site) return { price: pi.price, unit: pi.unit, label: '標準' };
    return { price: pi.price, unit: pi.unit, label: `${m.disposer}${pi.code ? `（元請${c.prime}）` : ''}${pi.grade ? `のランク${pi.grade}` : ''}の単価` };
  }
  const gradesOf = (m, c = caseOfM(m)) => KJCore.gradesFor(state, m.disposer, m.type, c);
  const gradeSel = (m) => { const gs = gradesOf(m); if (!gs.length && !m.grade) return '';
    return `<label>ランク<select data-f="grade"><option value="">いつもの</option>${[...new Set(gs.concat(m.grade ? [m.grade] : []))].map((g) => `<option value="${g}" ${m.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>`; };

  const unitPriceOf = (m) => (m.price !== '' && m.price != null ? num(m.price) : defaultPriceOf(m).price);
  // 数量の単位（記録は t か ㎥）と、単価の単位（円/t・円/kg・円/㎥）
  const qUnitOf = (m) => (m.unit === '㎥' || m.unit === 't' || isPiece(m.unit) ? m.unit : isPiece((WT[m.type] || {}).unit) ? WT[m.type].unit : ((WT[m.type] || {}).unit === '㎥' ? '㎥' : 't'));
  const pUnitOf = (m) => defaultPriceOf(m).unit;
  const costOf = KJCore.costOf;
  const unitMismatch = (m) => num(m.qty) > 0 && costOf(1, qUnitOf(m), 1, pUnitOf(m)) == null;
  const qtyText = (m) => { const q = num(m.qty); if (qUnitOf(m) === '㎥' || isPiece(qUnitOf(m))) return `${+q.toFixed(3)}${qUnitOf(m)}`; return pUnitOf(m) === 'kg' ? `${Math.round(q * 1000).toLocaleString('ja-JP')}kg` : `${+q.toFixed(3)}t`; };
  // 単価を比べるときは t あたりにそろえる（㎥ は ㎥ どうしだけ）
  const perBase = (p, u) => (u === 'kg' ? p * 1000 : p);
  // その種類で一番安い処分場
  function cheapestSite(type) {
    let best = null;
    const isVol = stdUnitOf(type) === '㎥';
    (state.settings.sites || []).forEach((st) => {
      const p = sitePrice(st, type), u = siteUnitOf(st, type); if (p == null || !st.name || (u === '㎥') !== isVol) return;
      if (!best || perBase(p, u) < perBase(best.price, best.unit)) best = { name: st.name, price: p, unit: u };
    });
    return best;
  }
  // 重さの入れ間違い（kg を t に入れた）と思われる記録は、直すまで金額に入れない
  const dispOf = (m) => (tooHeavy(m) ? 0 : costOf(num(m.qty), qUnitOf(m), unitPriceOf(m), pUnitOf(m)) || 0);
  // マニフェストが入る請求（処分場の締め日。登録のない処分場は末日締め）
  function billOf(m) {
    const site = siteByName(m.disposer);
    const close = site && site.close != null && site.close !== '' ? site.close : '末';
    if (!m.date) return { ym: '', close };
    const d = new Date(m.date + 'T00:00:00');
    let end = closeDate(d.getFullYear(), d.getMonth(), close);
    if (d > end) end = closeDate(d.getFullYear(), d.getMonth() + 1, close);
    const prev = closeDate(end.getFullYear(), end.getMonth() - 1, close);
    const from = new Date(prev); from.setDate(from.getDate() + 1);
    return { ym: isoOf(end).slice(0, 7), from, to: end, close, label: `${end.getMonth() + 1}月分`, registered: !!site };
  }
  // 1回の搬出で100t以上はまずない → kg で入れた可能性が高い
  const tooHeavy = (m) => qUnitOf(m) === 't' && num(m.qty) >= 100;
  const fixKgHtml = (m) => (tooHeavy(m) ? `<span class="chip late">⚠ ${m.qty}tは多すぎます</span><button type="button" class="btn small" data-fixkg="${m.id}">${Math.round(num(m.qty)) / 1000}tに直す（kgで入れた場合）</button>` : '');
  const mcostHtml = (m) => {
    if (!(num(m.qty) > 0)) return '';
    if (tooHeavy(m)) return fixKgHtml(m);
    if (unitMismatch(m)) return `<span class="chip late">単価は「円/${pUnitOf(m)}」です。数量を${pUnitOf(m) === '㎥' ? '㎥（立米）' : '重さ（t）'}で入れてください</span>`;
    const b = billOf(m);
    return `${m.via === 'line' ? '<span class="chip line">LINEから</span> ' : ''}処分代 <b>¥${yen(dispOf(m))}</b>${b.ym ? `<span class="billtag">${b.label}の請求（${closeLabel(b.close)}締め）</span>` : ''}`;
  };
  // 処分場ごとの請求（全現場・締めごと）
  let billMonth = null;
  function renderSiteInvoices() {
    const all = state.cases.flatMap((c) => manifestsOf(c).filter((m) => m.date && num(m.qty) > 0).map((m) => ({ c, m, b: billOf(m) })));
    const months = [...new Set(all.map((x) => x.b.ym))].sort().reverse();
    if (!months.length) { $('#siteInvoices').innerHTML = ''; return; }
    const mon = billMonth && months.includes(billMonth) ? billMonth : months[0];
    const bySite = {};
    all.filter((x) => x.b.ym === mon).forEach((x) => {
      const key = (x.m.disposer || '（処分業者 未入力）').trim();
      const g = bySite[key] || (bySite[key] = { b: x.b, n: 0, cost: 0, qty: {}, cases: {} });
      g.n++; g.cost += dispOf(x.m);
      const u = qUnitOf(x.m); g.qty[u] = (g.qty[u] || 0) + num(x.m.qty);
      const cc = g.cases[x.c.id] || (g.cases[x.c.id] = { name: caseName(x.c), n: 0, cost: 0 }); cc.n++; cc.cost += dispOf(x.m);
    });
    const now = today();
    const rows = Object.entries(bySite).sort().map(([name, g]) => `
      <tr><td><b>${esc(name)}</b><div class="sub">${closeLabel(g.b.close)}締め${g.b.registered ? '' : '（未登録のため末日締め）'}・${g.b.from.getMonth() + 1}/${g.b.from.getDate()}〜${g.b.to.getMonth() + 1}/${g.b.to.getDate()}</div>
        <div class="sub">${Object.values(g.cases).map((cc) => `${esc(cc.name)} ${cc.n}枚 ¥${yen(cc.cost)}`).join('／')}</div></td>
        <td class="num">${g.n}枚</td><td class="num">${Object.entries(g.qty).map(([u, q]) => `${q.toFixed(2)}${u}`).join('＋')}</td>
        <td class="num"><b>¥${yen(g.cost)}</b></td><td>${g.b.to < now ? '締め済み' : '締め前（途中）'}</td></tr>`).join('');
    const total = Object.values(bySite).reduce((a, g) => a + g.cost, 0);
    $('#siteInvoices').innerHTML = `
      <h2>処分場ごとの請求（全現場・締めごと）</h2>
      <label class="inline" for="billMonth">請求月 <select id="billMonth">${months.map((x) => `<option value="${x}" ${x === mon ? 'selected' : ''}>${x.replace('-', '年')}月分</option>`).join('')}</select></label>
      <div class="table-wrap"><table class="cost wide"><thead><tr><th>処分場（締め・期間・現場の内訳）</th><th class="num">枚数</th><th class="num">数量</th><th class="num">請求額（税抜）</th><th>状態</th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr><th colspan="3">合計</th><td class="num"><b>¥${yen(total)}</b></td><td></td></tr></tfoot></table></div>
      <p class="hint">処分場から届いた請求書と、枚数・金額を照らし合わせてください。締め日は「設定」の「処分場ごとの単価」で処分場ごとに変えられます。</p>`;
  }
  function gsumHtml(c, type) {
    const w = WT[type], list = manifestsOf(c).filter((m) => m.type === type);
    const totalTxt = sumText(list), cost = list.reduce((a, m) => a + dispOf(m), 0), est = estimateFor(c, type);
    const open = list.filter((m) => manifestChecks(m).some((x) => x.state === 'late')).length;
    const best = cheapestSite(type);
    return `${list.length}枚・合計 <b>${totalTxt}</b>・処分代 <b>¥${yen(cost)}</b>${est ? `（${estLabel(type)} ${est.toFixed(1)}t）` : ''}${best ? `<br><span class="best">一番安い処分場：${esc(best.name)} ¥${yen(best.price)}/${best.unit}</span>` : ''}${open ? `　<span class="chip late">期限超過 ${open}枚</span>` : ''}`;
  }
  // 数量の合計（t と ㎥ は分けて表示。単価がkgの種類はkgで表示）
  function sumText(list) {
    const t = list.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0), v = list.filter((m) => qUnitOf(m) === '㎥').reduce((a, m) => a + num(m.qty), 0);
    const kg = list.length && list.every((m) => qUnitOf(m) !== 't' || pUnitOf(m) === 'kg');
    const parts = [];
    if (t) parts.push(kg ? `${Math.round(t * 1000).toLocaleString('ja-JP')}kg` : `${+t.toFixed(2)}t`);
    if (v) parts.push(`${+v.toFixed(2)}㎥`);
    PIECES.forEach((u) => { const n = list.filter((m) => qUnitOf(m) === u).reduce((a, m) => a + num(m.qty), 0); if (n) parts.push(`${+n.toFixed(2)}${u}`); });
    return parts.join('＋') || '0';
  }
  function dispSummary(c) {
    const ms = manifestsOf(c).filter((m) => num(m.qty) > 0), by = {};
    ms.forEach((m) => { const g = by[m.type] || (by[m.type] = { n: 0, qty: 0, cost: 0, list: [] }); g.n++; g.qty += num(m.qty); g.cost += dispOf(m); g.list.push(m); });
    return { by, total: Math.round(ms.reduce((a, m) => a + dispOf(m), 0)), count: ms.length };
  }
  function renderManifestCost(c) {
    const d = dispSummary(c);
    const rows = WASTE_TYPES.filter((w) => d.by[w.id]).map((w) => {
      const g = d.by[w.id];
      return `<tr><td>${esc(w.name)}</td><td class="num">${g.n}</td><td class="num">${sumText(g.list)}</td><td class="num">${(() => { const u = pUnitOf(g.list[0]), q = g.list.reduce((a, m) => a + num(m.qty), 0) * (u === 'kg' ? 1000 : 1); return q ? '¥' + yen(g.cost / q) + '/' + u : '—'; })()}</td><td class="num">¥${yen(g.cost)}</td></tr>`;
    }).join('');
    $('#manifestCost').innerHTML = `
      <h2>処分代（ゴミの種類ごと）</h2>
      <div class="table-wrap"><table class="cost"><thead><tr><th>種類</th><th class="num">枚数</th><th class="num">数量</th><th class="num">平均単価</th><th class="num">処分代</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="empty">マニフェストに数量を入れると、ここに処分代が出ます</td></tr>'}</tbody>
        <tfoot><tr><th colspan="4">処分代 合計</th><td class="num"><b>¥${yen(d.total)}</b></td></tr></tfoot></table></div>`;
  }

  function manifestCard(m, i) {
    return `
      <div class="mcard" data-mid="${m.id}">
        <div class="mhead"><b>${i + 1}枚目</b><span class="mcost" id="mcost-${m.id}">${mcostHtml(m)}</span><span class="chips" id="chips-${m.id}">${chipsHtml(m)}</span>
          <button class="btn ghost small" data-mdel="${m.id}">削除</button></div>
        <div class="mgrid">
          <label>種類<select data-f="kind"><option value="paper" ${m.kind !== 'electronic' ? 'selected' : ''}>紙</option><option value="electronic" ${m.kind === 'electronic' ? 'selected' : ''}>電子（JWNET）</option></select></label>
          <label>交付番号<input data-f="no" value="${esc(m.no)}" placeholder="例 1234567890"></label>
          <label>交付日（搬出日）<input data-f="date" type="date" value="${esc(m.date)}"></label>
          <label>数量<span class="qty-unit"><input data-f="qty" type="number" min="0" step="0.001" inputmode="decimal" value="${esc(m.qty)}" placeholder="${esc(m.hint || '')}"><select data-f="unit" aria-label="数量の単位"><option value="t" ${qUnitOf(m) === 't' ? 'selected' : ''}>t</option><option value="㎥" ${qUnitOf(m) === '㎥' ? 'selected' : ''}>㎥</option>${PIECES.filter((u) => u === qUnitOf(m) || u === pUnitOf(m)).map((u) => `<option value="${u}" ${qUnitOf(m) === u ? 'selected' : ''}>${u}</option>`).join('')}</select></span></label>
          <label>処分単価（円/${pUnitOf(m)}）<input data-f="price" type="number" min="0" value="${esc(m.price ?? '')}" placeholder="${esc(defaultPriceOf(m).label)} ${yen(defaultPriceOf(m).price)}"></label>
          <label>収集運搬業者<input data-f="carrier" list="carrierList" value="${esc(m.carrier)}"></label>
          <label>処分業者<input data-f="disposer" list="disposerList" value="${esc(m.disposer)}"></label>
          ${gradeSel(m)}
          ${m.kind === 'electronic' ? `<label>JWNET登録日<input data-f="reg" type="date" value="${esc(m.reg)}"></label>` : ''}
          <label>${m.kind === 'electronic' ? '運搬終了報告日' : 'B2票 返送日'}<input data-f="b2" type="date" value="${esc(m.b2)}"></label>
          <label>${m.kind === 'electronic' ? '処分終了報告日' : 'D票 返送日'}<input data-f="d" type="date" value="${esc(m.d)}"></label>
          <label>${m.kind === 'electronic' ? '最終処分終了報告日' : 'E票 返送日'}<input data-f="e" type="date" value="${esc(m.e)}"></label>
        </div>
      </div>`;
  }

  function renderManifestList(c) {
    const ms = manifestsOf(c), always = new Set(state.settings.alwaysTypes || []);
    const shown = typesShown(c).filter((type) => ms.some((m) => m.type === type) || (type === 'asb' && c.asbestos === 'level3') || (type === 'asbsp' && c.asbestos === 'level12'));
    $('#manifestList').innerHTML = shown.map((type) => {
      const w = WT[type], list = ms.filter((m) => m.type === type);
      const total = list.reduce((a, m) => a + num(m.qty), 0), est = estimateFor(c, type);
      const open = list.filter((m) => manifestChecks(m).some((x) => x.state === 'late')).length;
      const tag = always.has(type) ? '' : type === 'asb' || type === 'asbsp' ? '<span class="tag2">アスベスト調査結果より</span>' : WT[type] && WT[type].custom ? '<span class="tag2">自分で足した種類</span>' : '<span class="tag2">追加したゴミ</span>';
      return `
      <section class="mgroup" data-type="${type}">
        <div class="ghead">
          <div class="gname">${esc(w.name)} <span class="legal">${esc(w.legal)}</span>${w.sp ? ' <span class="chip late">特別管理・期限60日</span>' : ''} ${tag}</div>
          <div class="gsum" id="gsum-${type}">${gsumHtml(c, type)}</div>
          <button class="btn small" data-addtype="${type}">＋ 1枚追加</button>
        </div>
        ${list.length ? list.map(manifestCard).join('') : '<p class="empty small-pad">まだありません。</p>'}
      </section>`;
    }).join('');
    if (!shown.length) $('#manifestList').innerHTML = '<p class="empty">まだ記録がありません。</p>';
    $('#rareType').innerHTML = WASTE_TYPES.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    const names = (k) => [...new Set((k === 'disposer' ? (state.settings.sites || []).map((x) => x.name) : []).concat(state.cases.flatMap((x) => manifestsOf(x).map((m) => m[k]))).concat(k === 'carrier' ? state.settings.defCarrier : state.settings.defDisposer).filter(Boolean))];
    $('#carrierList').innerHTML = names('carrier').map((n) => `<option value="${esc(n)}">`).join('');
    $('#disposerList').innerHTML = names('disposer').map((n) => `<option value="${esc(n)}">`).join('');
  }

  // 全案件の返送漏れ・期限間近
  function renderManifestAlerts() {
    const late = [], soon = [];
    state.cases.forEach((c) => manifestsOf(c).forEach((m, i) => manifestChecks(m).forEach((x) => {
      const row = { c, m, i, x };
      if (x.state === 'late') late.push(row); else if (x.state === 'soon') soon.push(row);
    })));
    const line = ({ c, m, x }) => `<li><button class="link" data-goto="${c.id}">${esc(caseName(c))}</button> ${esc(WT[m.type]?.name || '')}（${m.date ? fmtIso(m.date) + '搬出' : ''}${m.no ? '・' + esc(m.no) : ''}）— <b>${x.label}</b> ${x.state === 'late' ? `期限 ${fmtDate(x.due)} を過ぎています。返送されない場合は状況を確認し、<b>${fmtDate(x.report)}</b>までに都道府県等へ措置内容等報告書を提出` : `期限 ${fmtDate(x.due)}`}</li>`;
    $('#manifestAlerts').innerHTML = `
      <div class="alertbox ${late.length ? 'bad' : soon.length ? 'mid' : 'good'}">
        <b>全案件のマニフェスト：</b>${late.length ? `期限超過 ${late.length}件` : '期限超過なし'}${soon.length ? `／2週間以内に期限 ${soon.length}件` : ''}
        ${late.length || soon.length ? `<ul>${late.concat(soon).map(line).join('')}</ul>` : ''}
      </div>`;
  }

  // 見込み（見積時）と実績（マニフェスト）の比較
  function renderManifestCompare(c) {
    const w = wasteOf(c), ms = manifestsOf(c);
    const act = (ids) => ms.filter((m) => ids.includes(m.type) && qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
    const rows = [
      ['コンクリートガラ（無筋＋有筋）', w.concrete, act(['concrete', 'concreteR'])],
      ['アスファルトガラ', w.asphalt, act(['asphalt'])],
      ['木（シバ）', w.wood, act(['wood'])],
      ['ミンチ・廃プラ・瓦など', w.mixed, act(['mixed', 'plastic', 'glass', 'gypsum'])],
    ];
    const tr = rows.map(([n, e, a]) => {
      const diff = a - e;
      return `<tr><td>${n}</td><td class="num">${e.toFixed(1)}</td><td class="num">${a ? a.toFixed(1) : '—'}</td><td class="num ${a && diff > 0.05 ? 'over' : ''}">${a ? (diff >= 0 ? '+' : '') + diff.toFixed(1) : ''}</td></tr>`;
    }).join('');
    // 実績が入っている品目だけで処分費のずれを出す
    const price = [dispPrice('concrete'), dispPrice('asphalt'), dispPrice('wood'), dispPrice('mixed')];
    const extra = rows.reduce((a, [, e, act], i) => a + (act > 0 ? (act - e) * price[i] : 0), 0);
    const any = rows.some(([, , act]) => act > 0);
    $('#manifestCompare').innerHTML = `
      <h2>見込みと実績</h2>
      <div class="table-wrap"><table class="cost"><thead><tr><th>品目</th><th class="num">見込み（t）</th><th class="num">実績（t）</th><th class="num">差</th></tr></thead><tbody>${tr}</tbody></table></div>
      <p class="hint">${any ? `実績にもとづく処分費は（実績を入れた品目だけで比べると）、見込みより <b>${extra >= 0 ? '¥' + yen(extra) + ' 多い' : '¥' + yen(-extra) + ' 少ない'}</b> 計算です。差が大きい品目は、次の見積の係数や単価を見直しましょう。` : 'マニフェストに数量を入れると、見積のときの見込みとの差と、処分費のずれが分かります。'}</p>`;
  }

  // 交付等状況報告書（年1回・6月30日まで・紙マニフェスト分）の集計
  function fiscalYearOf(iso) { const d = new Date(iso + 'T00:00:00'); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; }
  const prefOf = (addr) => (String(addr || '').match(/^(東京都|北海道|京都府|大阪府|.{2,3}?県)/) || [, '（都道府県不明）'])[1];
  let reportFy = null;
  function renderManifestReport() {
    const t = today();
    const defFy = t.getMonth() < 6 ? t.getFullYear() - 1 : t.getFullYear(); // 4〜6月は前年度分の提出時期
    const all = state.cases.flatMap((c) => manifestsOf(c).filter((m) => m.date && m.kind !== 'electronic').map((m) => ({ c, m })));
    const years = [...new Set(all.map(({ m }) => fiscalYearOf(m.date)).concat(defFy))].sort((a, b) => b - a);
    const fy = reportFy ?? defFy;
    const groups = {};
    all.filter(({ m }) => fiscalYearOf(m.date) === fy).forEach(({ c, m }) => {
      const key = [prefOf(c.siteAddress), WT[m.type]?.legal || m.type, m.carrier || '（未入力）', m.disposer || '（未入力）'].join('\u0001');
      const g = groups[key] || (groups[key] = { n: 0, qty: 0, unit: qUnitOf(m) });
      g.n++; g.qty += num(m.qty);
    });
    const keys = Object.keys(groups).sort();
    const rows = keys.map((k) => { const [p, ty, ca, di] = k.split('\u0001'); const g = groups[k]; return `<tr><td>${esc(p)}</td><td>${esc(ty)}</td><td class="num">${g.n}</td><td class="num">${g.qty.toFixed(2)} ${g.unit}</td><td>${esc(ca)}</td><td>${esc(di)}</td></tr>`; }).join('');
    $('#manifestReport').innerHTML = `
      <h2>交付等状況報告書の集計</h2>
      <p class="hint">紙マニフェストを交付した排出事業者（解体工事では元請業者）は、毎年<b>6月30日</b>までに前年度（4月〜翌3月）の交付状況を、現場がある都道府県等へ報告します。電子マニフェスト分はJWNETが報告するので不要です。</p>
      <label class="inline">年度 <select id="reportFy">${years.map((y) => `<option value="${y}" ${y === fy ? 'selected' : ''}>${y}年度（${y + 1}年6月30日まで）</option>`).join('')}</select></label>
      <div class="table-wrap"><table class="cost"><thead><tr><th>現場の都道府県</th><th>廃棄物の種類</th><th class="num">交付枚数</th><th class="num">排出量</th><th>運搬業者</th><th>処分業者</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="empty">この年度の紙マニフェストはありません</td></tr>'}</tbody></table></div>
      <p class="hint">提出は各自治体の様式（様式第三号）で行ってください。この表は転記用の集計です。</p>`;
  }

  // ---------- 処分の状況（マニフェスト画面のいちばん上） ----------
  let dispView = 'simple'; // simple＝合計だけ / case＝この現場の種類ごと / month＝今月の全現場
  const tFmt = (q) => (Math.round(q * 100) / 100).toLocaleString('ja-JP');
  function renderDispTop(c) {
    const box = $('#dispTop'); if (!box) return;
    if (dispView === 'simple') {
      const d = dispSummary(c), tt = manifestsOf(c).filter((m) => num(m.qty) > 0 && !tooHeavy(m) && qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
      box.innerHTML = `<div class="total-card"><div><div class="lab">この現場の処分</div><div class="big">${Math.round(tt * 100) / 100}t</div></div><div class="r"><div class="lab">処分代</div><div class="big">¥${yen(d.total)}</div></div></div>
        <button type="button" class="link more" data-dview="case">種類ごと・今月の全現場を見る ›</button>`;
      return;
    }
    const tabs = `<div class="seg"><button type="button" data-dview="case" class="${dispView === 'case' ? 'on' : ''}">この現場</button><button type="button" data-dview="month" class="${dispView === 'month' ? 'on' : ''}">今月の全現場</button><button type="button" data-dview="simple">閉じる</button></div>`;
    if (dispView === 'month') {
      const ym = todayIso().slice(0, 7);
      const rows = state.cases.map((x) => {
        const ms = manifestsOf(x).filter((m) => num(m.qty) > 0 && String(m.date || '').slice(0, 7) === ym);
        const t = ms.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
        return { x, n: ms.length, t, cost: ms.reduce((a, m) => a + dispOf(m), 0) };
      }).filter((r) => r.n).sort((a, b) => b.cost - a.cost);
      const tt = rows.reduce((a, r) => a + r.t, 0), tc = rows.reduce((a, r) => a + r.cost, 0), tn = rows.reduce((a, r) => a + r.n, 0);
      const max = Math.max(1, ...rows.map((r) => r.cost));
      box.innerHTML = `<section class="disptop"><div class="dt-head"><h2>処分の状況</h2>${tabs}</div>
        <div class="dt-kpis"><div><span>重さ</span><b>${tFmt(tt)}<small>t</small></b></div><div><span>処分代</span><b><small>¥</small>${yen(tc)}</b></div><div><span>枚数</span><b>${tn}<small>枚</small></b></div></div>
        ${rows.length ? `<ul class="dt-rows">${rows.map((r) => `<li><div class="dt-line"><span class="dt-name">${esc(caseName(r.x))}</span><span class="dt-num">${tFmt(r.t)}t・<b>¥${yen(r.cost)}</b></span></div><div class="bar"><i style="width:${Math.round(r.cost / max * 100)}%"></i></div></li>`).join('')}</ul>`
          : '<p class="empty">今月の処分の記録はまだありません。</p>'}
        <p class="hint">${ym.replace('-', '年')}月に搬出した分（交付日の月）で数えています。</p></section>`;
      return;
    }
    const d = dispSummary(c), list = manifestsOf(c).filter((m) => num(m.qty) > 0);
    const tt = list.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
    const types = WASTE_TYPES.filter((w) => d.by[w.id]); // 捨てた種類だけ
    // 見込みは「コンクリートガラ」が無筋・有筋の合計なので、見込みとの比較はまとめて行う
    const est = (id) => (id === 'concreteR' ? 0 : estimateFor(c, id) || 0);
    const act = (id) => (id === 'concrete' ? ((d.by.concrete || {}).qty || 0) + ((d.by.concreteR || {}).qty || 0) : ((d.by[id] || {}).qty || 0));
    const rows = types.map((w) => {
      const g = d.by[w.id] || { qty: 0, cost: 0, n: 0 };
      const e = est(w.id), a = act(w.id);
      const pct = e ? Math.min(100, Math.round(a / e * 100)) : (g.qty ? 100 : 0);
      const over = e && a > e * 1.05;
      return `<li><div class="dt-line"><span class="dt-name">${esc(w.name)}</span><span class="dt-num"><b>${tFmt(g.qty)}</b>${w.unit}・¥${yen(g.cost)}</span></div>
        ${e ? `<div class="bar ${over ? 'over' : ''}"><i style="width:${pct}%"></i></div>` : ''}
        <div class="dt-sub">${e ? `見込み ${tFmt(e)}t${w.id === 'concrete' ? '（無筋・有筋の合計）' : ''}に対して ${tFmt(a)}t${over ? '：<b class="neg">見込みより多い</b>' : ''}` : (g.n ? `${g.n}枚` : '')}</div></li>`;
    }).join('');
    box.innerHTML = `<section class="disptop"><div class="dt-head"><h2>処分の状況</h2>${tabs}</div>
      <div class="dt-kpis"><div><span>重さ</span><b>${tFmt(tt)}<small>t</small></b></div><div><span>処分代</span><b><small>¥</small>${yen(d.total)}</b></div><div><span>枚数</span><b>${d.count}<small>枚</small></b></div></div>
      ${rows ? `<ul class="dt-rows">${rows}</ul>` : '<p class="empty">まだ処分の記録がありません。下の「＋ 1枚追加」か、公式LINEから記録すると、ここに出ます。</p>'}</section>`;
  }

  function renderManifest(c) { renderDispTop(c); renderManifestAlerts(); renderManifestList(c); renderManifestCost(c); renderSiteInvoices(); renderManifestCompare(c); renderManifestReport(); }
  function refreshManifestSummary(c) { renderDispTop(c); renderManifestAlerts(); renderManifestCost(c); renderSiteInvoices(); renderManifestCompare(c); renderManifestReport(); renderSchedule(c); renderProfit(c, state.settings); renderExpense(c); }

  // ---------- リース ----------
  const leasesOf = (c) => (Array.isArray(c.leases) ? c.leases : (c.leases = []));
  // リースの計算は core.js（毎朝の通知と同じ計算）
  const { LEASE_MODES, lastOfMonth, addMonthsClamp, closeLabel, closeDate, segEnd, dayCount, mLabel } = KJCore;
  const companyOf = (name) => KJCore.companyOf(state.settings, name);
  const closeOf = (l) => KJCore.closeOf(state.settings, l);
  const leaseCalc = (l, endOverride) => KJCore.leaseCalc(l, state.settings, endOverride, today());
  // 月ごとの請求額（回送費・その他は借りた月に計上）
  function leaseByMonth(l) {
    const r = leaseCalc(l); const out = {};
    (r.segs || []).forEach((g, i) => { out[g.ym] = (out[g.ym] || 0) + g.amount + (i === 0 ? num(l.transport) + num(l.other) : 0); });
    return out;
  }
  const DAY = 86400000;
  const dIso = (iso) => (iso ? new Date(iso + 'T00:00:00') : null);
  const dCount = (a, b) => Math.round((b - a) / DAY) + 1;
  const ownerOf = (l) => state.cases.find((c) => leasesOf(c).includes(l));
  // その機械がいた現場と期間（借りた現場 → 「この日から移した」ごと）
  function siteIntervals(l, owner) {
    if (!l.start || !owner) return [];
    const endD = l.end ? dIso(l.end) : today();
    const mv = (l.moves || []).filter((m) => m.date && m.caseId && m.date > l.start && (!l.end || m.date <= l.end) && state.cases.some((c) => c.id === m.caseId))
      .slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const pts = [{ caseId: owner.id, from: dIso(l.start) }].concat(mv.map((m) => ({ caseId: m.caseId, from: dIso(m.date), mid: m.id })));
    return pts.map((x, i) => ({ ...x, to: i < pts.length - 1 ? new Date(pts[i + 1].from.getTime() - DAY) : endD })).filter((x) => x.to >= x.from);
  }
  const overlap = (a1, a2, b1, b2) => { const st = a1 > b1 ? a1 : b1, en = a2 < b2 ? a2 : b2; return en < st ? 0 : dCount(st, en); };
  // 1台のリース代を現場ごとに分ける：締めごとの金額を、その区切りでいた日数で按分。回送費・その他は借りた現場
  function leaseAlloc(l, owner = ownerOf(l)) {
    const r = leaseCalc(l), iv = siteIntervals(l, owner), out = {};
    const get = (id) => out[id] || (out[id] = { cost: 0, days: 0, months: {} });
    const addM = (id, ym, v) => { const o = get(id); o.cost += v; if (ym) o.months[ym] = (o.months[ym] || 0) + v; };
    iv.forEach((x) => { get(x.caseId).days += dCount(x.from, x.to); });
    (r.segs || []).forEach((g, i) => {
      const per = iv.map((x) => overlap(g.from, g.to, x.from, x.to)), tot = per.reduce((a, b) => a + b, 0);
      if (!tot) addM(owner.id, g.ym, g.amount); else per.forEach((d, k) => { if (d) addM(iv[k].caseId, g.ym, g.amount * d / tot); });
      if (i === 0) addM(owner.id, g.ym, num(l.transport) + num(l.other));
    });
    if (owner && !out[owner.id]) get(owner.id);
    return { r, iv, out };
  }
  // この現場で使ったリース（ほかの現場から移ってきた機械も入る）
  function leaseShares(c) {
    const items = [];
    state.cases.forEach((o) => leasesOf(o).forEach((l) => {
      const a = leaseAlloc(l, o), mine = a.out[c.id]; if (!mine) return;
      const last = a.iv[a.iv.length - 1];
      items.push({ l, owner: o, ...mine, r: a.r, iv: a.iv, here: !!(a.r.ongoing && last && last.caseId === c.id) });
    }));
    return items;
  }
  function leaseSummary(c) {
    const it = leaseShares(c);
    return { total: Math.round(it.reduce((a, x) => a + x.cost, 0)), count: it.length, items: it };
  }
  function leaseCalcHtml(l, c = cur()) {
    const r = leaseCalc(l);
    if (!l.start) return '<span class="chip">借りた日を入れると金額を計算します</span>';
    if (r.state === 'bad') return '<span class="chip late">返した日が借りた日より前です</span>';
    const pct = Math.min(100, Math.round(r.rem / Math.max(1, num(l.th)) * 100));
    let note = '';
    if (r.toSwitch != null) note = `<span class="chip ${r.state === 'soon' ? 'soon' : 'wait'}">月極まで あと${r.toSwitch}日</span> <span class="sub">${!r.ongoing ? '日割りで計算' : r.tip ? `${fmtDate(addDays(isoOf(r.lastDaily), 1))}から月極` : `${fmtDate(r.lastDaily)}までに返せば日割りで済みます`}</span>`;
    else if (r.paidUntil) note = `<span class="chip done">月極に切替済み</span> <span class="sub">${r.ongoing ? `${fmtDate(r.paidUntil)}までは追加料金なし` : '月極で計算'}</span>`;
    else if (r.shortSeg) note = `<span class="chip">日割り</span> <span class="sub">${fmtDate(r.shortSeg.natEnd)}までは${r.shortSeg.len}日しかないため、この区切りは月極になりません</span>`;
    return `
      <div class="lsum"><span>使用 <b>${r.days}日</b>${r.ongoing ? '（借りている途中・今日まで）' : ''}</span><span>リース代 <b>¥${yen(r.cost)}</b></span><span class="sub">ルール：${r.mode === 'calendar' ? `${closeLabel(r.close)}締め${companyOf(l.company) ? '' : '（会社の登録なし）'}・` : ''}締めごとに${num(l.th)}日までは日割り、${num(l.th) + 1}日目から月極</span></div>
      <div class="lbar"><div style="width:${r.rem && r.rem <= num(l.th) ? pct : 100}%" class="${r.paidUntil ? 'm' : ''}"></div></div>
      <div>${note}</div>
      ${r.newMonth ? `<div class="sub monthline">📅 締め日を過ぎたので、${r.newMonth.cur.label}分は日割りに戻りました（${r.newMonth.cur.d}日目）。${r.newMonth.prev.label}分は¥${yen(r.newMonth.prev.amount)}で締め。</div>` : ''}
      ${r.tip ? `<div class="sub tipline">💡 ${r.tip}</div>` : ''}
      ${leaseMonthsHtml(l, r)}
      ${leaseForecastHtml(l, r, c)}`;
  }
  // 月ごと（リース会社の締めごと）の請求額
  function leaseMonthsHtml(l, r) {
    const now = today();
    const rows = r.segs.map((g, i) => {
      const status = !r.ongoing && i === r.segs.length - 1 ? '返却' : g.natEnd < now ? '締め済み' : '今回・途中';
      return `<tr><td>${g.label}分（${g.from.getMonth() + 1}/${g.from.getDate()}〜${g.to.getMonth() + 1}/${g.to.getDate()}）</td><td class="num">${g.d}日</td><td>${g.monthly ? '月極' : '日割り'}</td><td class="num">¥${yen(g.amount)}</td><td>${status}</td></tr>`;
    }).join('');
    const ex = num(l.transport) + num(l.other);
    return `<div class="table-wrap"><table class="cost wide mini"><thead><tr><th>請求（締めごと）</th><th class="num">日数</th><th>計算</th><th class="num">金額</th><th>状態</th></tr></thead><tbody>${rows}
      ${ex ? `<tr><td>回送費・その他</td><td></td><td></td><td class="num">¥${yen(ex)}</td><td></td></tr>` : ''}</tbody>
      <tfoot><tr><th colspan="3">${(l.moves || []).length ? 'この機械の合計（全部の現場' : 'この現場の合計（'}${(l.moves || []).length ? '・' : ''}${r.ongoing ? '今日まで' : '返却まで'}）</th><td class="num"><b>¥${yen(r.cost)}</b></td><td></td></tr></tfoot></table></div>`;
  }
  // 現場の完了予定日まで借り続けた場合の見込み
  function leaseForecastHtml(l, r, c0) {
    const iv = siteIntervals(l, ownerOf(l) || c0), at = iv.length ? state.cases.find((x) => x.id === iv[iv.length - 1].caseId) : null, c = at || c0;
    if (!r.ongoing || !c.endDate || c.endDate <= todayIso()) return '';
    const f = leaseCalc(l, c.endDate);
    const future = f.segs.filter((g) => g.to > today());
    const lastSeg = f.segs[f.segs.length - 1];
    let advice = '';
    if (!lastSeg.monthly && lastSeg.len > num(l.th)) advice = `最後の${lastSeg.label}は${lastSeg.d}日なので日割り（${num(l.th)}日以内に返せば日割りのまま）。`;
    else if (lastSeg.monthly) advice = `最後の${lastSeg.label}は${lastSeg.d}日使うので月極になります。`;
    return `<div class="forecast">🔮 <b>${c !== c0 ? `今いる${esc(caseName(c))}の` : ''}完了予定日（${fmtIso(c.endDate)}）まで借りた場合：合計 ¥${yen(f.cost)}</b>（今日から あと¥${yen(f.cost - r.cost)}）
      <div class="sub">${future.map((g) => `${g.label}：${g.d}日 ${g.monthly ? '月極' : '日割り'} ¥${yen(g.amount)}`).join('　')}</div>
      ${advice ? `<div class="sub">${advice}</div>` : ''}</div>`;
  }
  function renderLeaseList(c) {
    const ls = leasesOf(c);
    $('#leaseList').innerHTML = ls.length ? ls.map((l) => `
      <div class="mcard" data-lid="${l.id}">
        <div class="mhead"><b>${esc(l.name || '（名前なし）')}</b><span class="flex1"></span><button class="btn ghost small" data-ldel="${l.id}">削除</button></div>
        <div class="lcalc" id="lcalc-${l.id}">${leaseCalcHtml(l, c)}</div>
        ${movesHtml(l, c)}
        <div class="mgrid">
          <label>機械の名前<input data-lf="name" value="${esc(l.name)}"></label>
          <label>リース会社（締め日は設定で登録）<input data-lf="company" list="companyList" value="${esc(l.company)}" placeholder="〇〇リース"></label>
          <label>借りた日<input data-lf="start" type="date" value="${esc(l.start)}"></label>
          <label>返した日（借りている途中は空欄）<input data-lf="end" type="date" value="${esc(l.end)}"></label>
          <label>日額（円）<input data-lf="daily" type="number" min="0" value="${esc(l.daily)}"></label>
          <label>月極料金（円）<input data-lf="monthly" type="number" min="0" value="${esc(l.monthly)}"></label>
          <label class="thlabel">月極に切り替わる日数（この日数を超えたら月極）<input data-lf="th" type="number" min="1" value="${esc(l.th)}"></label>
          <label>回送費（円・往復）<input data-lf="transport" type="number" min="0" value="${esc(l.transport)}"></label>
          <label>その他（補償料など）<input data-lf="other" type="number" min="0" value="${esc(l.other ?? '')}"></label>
        </div>
      </div>`).join('') : '<p class="empty">この現場で借りた機械はまだありません。上の「借りた機械を追加」から選んでください。</p>';
    const incoming = leaseShares(c).filter((x) => x.owner.id !== c.id);
    if (incoming.length) $('#leaseList').innerHTML += `<h3 class="in-title">ほかの現場から移ってきた機械</h3>` + incoming.map((x) => `
      <div class="mcard incoming"><div class="mhead"><b>${esc(x.l.name || '（名前なし）')}</b><span class="flex1"></span><button type="button" class="link" data-openowner="${x.owner.id}">${esc(caseName(x.owner))}で直す ›</button></div>
        <div class="lsum"><span>この現場 <b>${x.days}日</b>${x.here ? '（今ここで使用中）' : ''}</span><span>この現場の分 <b>¥${yen(x.cost)}</b></span></div>${movesHtml(x.l, x.owner)}</div>`).join('');
    $('#companyList').innerHTML = (state.settings.leaseCompanies || []).filter((x) => x.name).map((x) => `<option value="${esc(x.name)}">${closeLabel(x.close)}締め</option>`).join('');
    const ps = state.settings.leasePresets || [];
    $('#leasePreset').innerHTML = ps.map((p, i) => `<option value="${i}">${esc(p.name)}（日額¥${yen(p.daily)}／月極¥${yen(p.monthly)}／${num(p.th) + 1}日目から月極）</option>`).join('') + '<option value="custom">その他（自分で入力）</option>';
  }
  // 使った現場（期間・日数・この現場の分）と、別の現場へ移す
  function movesHtml(l, c) {
    const a = leaseAlloc(l, c), others = sitesOnly().filter((x) => x.id !== c.id);
    const list = a.iv.map((x) => { const o = a.out[x.caseId] || {}; const cc = state.cases.find((y) => y.id === x.caseId);
      return `<li><span class="mv-site ${x.caseId === c.id ? 'me' : ''}">${esc(cc ? caseName(cc) : '？')}</span><span class="mv-when">${md(isoOf(x.from))}〜${x.to >= today() && !l.end ? '今' : md(isoOf(x.to))}（${dCount(x.from, x.to)}日）</span>${x.mid ? `<button type="button" class="mv-del" data-mvdel="${x.mid}" data-lid2="${l.id}" aria-label="この移動を取り消す">×</button>` : ''}</li>`; }).join('');
    const multi = a.iv.length > 1;
    return `<div class="moves">
      <div class="mv-title">使った現場${multi ? `<small>リース代は現場ごとにいた日数で分けます</small>` : ''}</div>
      ${l.start ? `<ul class="mv-list">${list}</ul>` : ''}
      ${multi ? `<div class="mv-split">${Object.entries(a.out).map(([id, o]) => { const cc = state.cases.find((y) => y.id === id); return `<span>${esc(cc ? caseName(cc) : '？')}：${o.days}日・¥${yen(o.cost)}</span>`; }).join('')}</div>` : ''}
      ${others.length && l.start ? `<details class="mv-add"><summary>別の現場へ移した</summary>
        <div class="mv-row"><label>移した現場<select data-mvcase>${others.map((x) => `<option value="${x.id}">${esc(caseName(x))}</option>`).join('')}</select></label>
        <label>移した日<input type="date" data-mvdate value="${todayIso()}" min="${esc(l.start)}"></label>
        <button type="button" class="btn go" data-mvadd="${l.id}">この日から移した</button></div></details>` : ''}
    </div>`;
  }
  function renderLeaseTotal(c) {
    const items = leaseShares(c), ls = items;
    const rows = items.map((x) => `<tr><td>${esc(x.l.name)}${x.owner.id !== c.id ? `<div class="sub">${esc(caseName(x.owner))}から移ってきた機械</div>` : ''}</td><td class="num">${x.days}日</td><td>${x.r.days ? (x.iv.length > 1 ? `全体${x.r.days}日のうち${x.days}日分` : x.r.summary) : '—'}</td><td class="num">¥${yen(x.cost)}</td></tr>`).join('');
    const total = leaseSummary(c).total;
    $('#leaseTotal').innerHTML = ls.length ? `
      <h2>この現場のリース代</h2>
      <div class="table-wrap"><table class="cost wide"><thead><tr><th>機械</th><th class="num">この現場の日数</th><th>計算</th><th class="num">リース代（回送費込み）</th></tr></thead><tbody>${rows}</tbody>
        <tfoot><tr><th colspan="3">合計</th><td class="num"><b>¥${yen(total)}</b></td></tr></tfoot></table></div>
      <p class="hint">月極の区切り：${LEASE_MODES[state.settings.leaseMode] || LEASE_MODES.calendar}（「設定」で変更できます）。締めごとに、使った日数が決めた日数を超えたら月極、超えなければ日割りで計算します。</p>` : '';
  }
  // 全案件の注意（月極が近い・月極になった）
  function renderLeaseAlerts() {
    const items = [];
    state.cases.forEach((c) => leasesOf(c).forEach((l) => {
      const r = leaseCalc(l);
      const who = `<button class="link" data-goto="${c.id}">${esc(caseName(c))}</button> ${esc(l.name)}`;
      if (r.state === 'soon' && r.tip) items.push({ o: 0, h: `<li>${who} — <b>あと${r.toSwitch}日で月極に切り替わります。</b>${r.tip}</li>` });
      else if (r.state === 'soon') items.push({ o: 0, h: `<li>${who} — <b>あと${r.toSwitch}日で月極に切り替わります。</b>返す予定なら${fmtDate(r.lastDaily)}までに返せば日割り（今の時点で¥${yen(r.rent)}）で済みます。</li>` });
      else if (r.state === 'monthly') items.push({ o: 1, h: `<li>${who} — 月極に切り替わりました（使用${r.days}日）。${fmtDate(r.paidUntil)}までは追加料金なしで使えます。</li>` });
      else if (r.tip && r.ongoing) items.push({ o: 2, h: `<li>${who} — ${r.tip}</li>` });
      if (r.newMonth) items.push({ o: 3, h: `<li>${who} — ${closeLabel(r.close)}の締め日を過ぎ、${r.newMonth.cur.label}分は日割りに戻りました（${r.newMonth.cur.d}日目）。現場は続いているので、次の締めまでに使った日数が${num(l.th)}日を超えると（${num(l.th) + 1}日目から）月極になります。</li>` });
    }));
    items.sort((a, b) => a.o - b.o);
    const soon = items.filter((x) => x.o === 0).length;
    $('#leaseAlerts').innerHTML = `
      <div class="alertbox ${soon ? 'mid' : 'good'}"><b>全案件のリース：</b>${soon ? `もうすぐ月極に切り替わる機械 ${soon}台` : '月極が近い機械はありません'}
        ${items.length ? `<ul>${items.map((x) => x.h).join('')}</ul>` : ''}</div>`;
  }
  function renderLease(c) { renderLeaseAlerts(); renderLeaseList(c); renderLeaseTotal(c); }

  // ---------- 経費 ----------
  const expensesOf = (c) => (Array.isArray(c.expenses) ? c.expenses : (c.expenses = []));
  function expenseSummary(c) {
    const byCat = {}; let total = 0;
    expensesOf(c).forEach((x) => { byCat[x.cat] = (byCat[x.cat] || 0) + num(x.amount); total += num(x.amount); });
    return { byCat, total };
  }
  let expMonth = null;
  function renderExpense(c) {
    if (!$('#expCat').options.length) $('#expCat').innerHTML = EXPENSE_CATS.map((k) => `<option>${k}</option>`).join('');
    if (!$('#expDate').value) $('#expDate').value = todayIso();
    const list = expensesOf(c).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    const sum = expenseSummary(c);
    $('#expenseList').innerHTML = `
      <div class="sumlist">${EXPENSE_CATS.map((k) => `<div><span>${k}</span><b>¥${yen(sum.byCat[k] || 0)}</b></div>`).join('')}
        <div class="total"><span>この現場の経費 合計</span><b>¥${yen(sum.total)}</b></div></div>
      <div class="table-wrap"><table class="cost wide"><thead><tr><th>日付</th><th>項目</th><th class="num">金額</th><th>メモ</th><th></th></tr></thead>
        <tbody>${list.map((x) => `<tr><td>${fmtIso(x.date)}</td><td>${esc(x.cat)}</td><td class="num">¥${yen(x.amount)}</td><td>${esc(x.memo)}</td><td class="num"><button class="btn ghost small" data-expdel="${x.id}">削除</button></td></tr>`).join('')
          || '<tr><td colspan="5" class="empty">まだ経費がありません</td></tr>'}</tbody></table></div>`;
    renderExpenseMonthly();
  }
  // 月ごとの全案件まとめ（経費＋処分代）
  function renderExpenseMonthly() {
    const ym = (iso) => String(iso || '').slice(0, 7);
    const withData = new Set();
    state.cases.forEach((c) => { expensesOf(c).forEach((x) => withData.add(ym(x.date))); laborDays(c).forEach((x) => withData.add(ym(x.date))); manifestsOf(c).forEach((m) => m.date && num(m.qty) && withData.add(billOf(m).ym)); leasesOf(c).forEach((l) => Object.keys(leaseByMonth(l)).forEach((k) => withData.add(k))); });
    const sorted = [...new Set([...withData, ym(todayIso())])].filter(Boolean).sort().reverse();
    const latest = [...withData].filter(Boolean).sort().reverse()[0] || ym(todayIso());
    const mon = expMonth && sorted.includes(expMonth) ? expMonth : latest;
    const tot = { disp: 0, lease: 0, labor: 0 }; EXPENSE_CATS.forEach((k) => { tot[k] = 0; });
    const rows = state.cases.map((c) => {
      const r = { disp: manifestsOf(c).filter((m) => m.date && billOf(m).ym === mon).reduce((a, m) => a + dispOf(m), 0),
        lease: leaseShares(c).reduce((a, x) => a + (x.months[mon] || 0), 0),
        labor: laborDays(c).filter((x) => ym(x.date) === mon).reduce((a, x) => a + x.amt, 0) };
      EXPENSE_CATS.forEach((k) => { r[k] = expensesOf(c).filter((x) => ym(x.date) === mon && x.cat === k).reduce((a, x) => a + num(x.amount), 0); });
      const all = r.disp + r.lease + r.labor + EXPENSE_CATS.reduce((a, k) => a + r[k], 0);
      if (!all) return '';
      tot.disp += r.disp; tot.lease += r.lease; tot.labor += r.labor; EXPENSE_CATS.forEach((k) => { tot[k] += r[k]; });
      return `<tr><td>${esc(caseName(c))}</td><td class="num">¥${yen(r.disp)}</td><td class="num">¥${yen(r.lease)}</td><td class="num">¥${yen(r.labor)}</td>${EXPENSE_CATS.map((k) => `<td class="num">¥${yen(r[k])}</td>`).join('')}<td class="num"><b>¥${yen(all)}</b></td></tr>`;
    }).join('');
    const grand = tot.disp + tot.lease + tot.labor + EXPENSE_CATS.reduce((a, k) => a + tot[k], 0);
    $('#expenseMonthly').innerHTML = `
      <h2>月ごとのまとめ（全案件）</h2>
      <label class="inline" for="expMonth">月 <select id="expMonth">${sorted.map((m) => `<option value="${m}" ${m === mon ? 'selected' : ''}>${m.replace('-', '年')}月</option>`).join('')}</select></label>
      <div class="table-wrap"><table class="cost wide"><thead><tr><th>現場</th><th class="num">処分代</th><th class="num">リース</th><th class="num">人件費</th>${EXPENSE_CATS.map((k) => `<th class="num">${k}</th>`).join('')}<th class="num">合計</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="${EXPENSE_CATS.length + 5}" class="empty">この月の処分代・リース・人件費・経費はありません</td></tr>`}</tbody>
        <tfoot><tr><th>合計</th><td class="num">¥${yen(tot.disp)}</td><td class="num">¥${yen(tot.lease)}</td><td class="num">¥${yen(tot.labor)}</td>${EXPENSE_CATS.map((k) => `<td class="num">¥${yen(tot[k])}</td>`).join('')}<td class="num"><b>¥${yen(grand)}</b></td></tr></tfoot></table></div>
      <p class="hint">処分代は処分場の締めごとの請求の月、リース代は締めごとの請求の月（回送費は借りた月）で数えています。借りている途中の機械は今日までの金額です。</p>`;
  }

  function newManifest(c, extra = {}) {
    const s = state.settings;
    return { id: uid(), kind: 'paper', no: '', date: c.startDate || todayIso(), type: 'concrete', qty: '', carrier: s.defCarrier || '', disposer: s.defDisposer || '', reg: '', b2: '', d: '', e: '', ...extra };
  }

  function renderRecycle(c, s) {
    const area = num(c.floorArea);
    const total = num(c.wConcrete) + num(c.wWood) + num(c.wAsphalt);
    $('#recycleOut').innerHTML = `
      <h1 style="letter-spacing:.1em">届出書（下書き）</h1>
      <p class="small">建設工事に係る資材の再資源化等に関する法律 第10条第1項に基づく届出（建築物に係る解体工事）</p>
      <p class="right small">届出日：${wareki(addDays(c.startDate, -10)) || '　年　月　日'}（提出期限：${wareki(addDays(c.startDate, -7)) || '着工7日前'}）</p>
      <table>
        <tr><th>発注者 氏名</th><td>${blank(c.clientName)}</td></tr>
        <tr><th>発注者 住所・電話</th><td>${blank(c.clientAddress)}　${esc(c.clientTel)}</td></tr>
        <tr><th>工事の名称</th><td>${blank(c.clientName, '')}様邸 解体工事</td></tr>
        <tr><th>工事の場所</th><td>${blank(c.siteAddress)}</td></tr>
        <tr><th>工事の種類</th><td>建築物に係る解体工事</td></tr>
        <tr><th>工事の規模（延床面積）</th><td>${area || '　'} ㎡　${area && area < 80 ? '<b>※80㎡未満のため届出対象外</b>' : ''}</td></tr>
        <tr><th>建築物の構造・用途・階数</th><td>${STRUCT[c.structure]}／${esc(c.use)}／${esc(c.floors)}階建　${c.builtYear ? `（${esc(c.builtYear)}年築）` : ''}</td></tr>
        <tr><th>工期</th><td>${wareki(c.startDate ? new Date(c.startDate + 'T00:00:00') : null) || '　'} 〜 ${wareki(c.endDate ? new Date(c.endDate + 'T00:00:00') : null) || '　'}</td></tr>
        <tr><th>元請業者（受注者）</th><td>${blank(s.name)}　${esc(s.rep)}<br>${esc(s.address)}　TEL ${esc(s.tel)}<br>${esc(s.permit)}</td></tr>
        <tr><th>分別解体等の方法</th><td>${c.noHeavy ? '手作業' : '手作業・機械作業の併用'}（建築設備・内装材等 → 屋根ふき材 → 外装材・上部構造部分 → 基礎の順で分別解体）</td></tr>
        <tr><th>特定建設資材廃棄物の量の見込み</th><td>コンクリート塊 ${num(c.wConcrete)} t ／ 木材 ${num(c.wWood)} t ／ アスファルト・コンクリート塊 ${num(c.wAsphalt)} t　（計 ${total.toFixed(1)} t）</td></tr>
        <tr><th>石綿（アスベスト）の有無</th><td>${ASB[c.asbestos]}${num(c.asbestosM2) ? `（${num(c.asbestosM2)}㎡）` : ''}</td></tr>
      </table>
      <p class="small">添付書類の目安：別表1（分別解体等の計画等）、案内図、設計図または現況写真、工程表、委任状（業者が代理で届け出る場合）</p>
      <h3>委任状</h3>
      <p>私は、${blank(s.name, '（受任者）')}に対し、上記工事に係る建設リサイクル法第10条第1項の届出に関する一切の権限を委任します。</p>
      <p class="right">${wareki(today())}<br>委任者 住所　${blank(c.clientAddress)}<br>氏名　${blank(c.clientName)}　印</p>`;
  }

  function renderGreeting(c, s) {
    $('#greetingOut').innerHTML = `
      <h1 style="letter-spacing:.2em">解体工事のお知らせ</h1>
      <p class="right">${wareki(addDays(c.startDate, -10)) || wareki(today())}</p>
      <p>近隣の皆様へ</p>
      <p>拝啓　時下ますますご清栄のこととお慶び申し上げます。<br>
      このたび、下記の通り ${blank(c.clientName, '　　')} 様邸の解体工事を行うこととなりました。
      工事期間中は騒音・振動・車両の出入り等により、皆様には大変ご迷惑をおかけいたしますが、
      安全には十分に配慮して作業いたしますので、何卒ご理解とご協力を賜りますようお願い申し上げます。</p>
      <p class="right">敬具</p>
      <p style="text-align:center">記</p>
      <table>
        <tr><th>工事場所</th><td>${blank(c.siteAddress)}</td></tr>
        <tr><th>工事期間</th><td>${fmtIso(c.startDate) || '　'} 〜 ${fmtIso(c.endDate) || '　'}（天候により変更の場合あり）</td></tr>
        <tr><th>作業時間</th><td>午前8時30分 〜 午後5時30分（日曜・祝日は休工）</td></tr>
        <tr><th>工事内容</th><td>${STRUCT[c.structure]}${esc(c.floors)}階建 建物の解体${num(c.blockM) ? '、ブロック塀撤去' : ''}${c.asbestos === 'level3' || c.asbestos === 'level12' ? '（アスベスト含有建材は法令に従い飛散防止措置のうえ除去します）' : ''}</td></tr>
        <tr><th>施工業者</th><td>${blank(s.name)}<br>${esc(s.address)}<br>連絡先 TEL ${blank(s.tel)}（担当：${blank(s.rep, '　　　')}）</td></tr>
      </table>
      <p>ご不明な点やお気づきの点がございましたら、お気軽に上記までご連絡ください。</p>
      <p class="right">以上</p>`;
  }

  function renderCertificate(c, s) {
    const end = c.endDate ? new Date(c.endDate + 'T00:00:00') : null;
    $('#certificateOut').innerHTML = `
      <h1>建物取毀証明書</h1>
      <table>
        <tr><th>所在</th><td>${blank(c.siteAddress)}</td></tr>
        <tr><th>家屋番号</th><td><span class="blank">（登記簿のとおり記入）</span></td></tr>
        <tr><th>種類</th><td>${esc(c.use.replace('専用', '') || '居宅')}</td></tr>
        <tr><th>構造</th><td>${STRUCT[c.structure]}　${esc(c.floors)}階建</td></tr>
        <tr><th>床面積</th><td>延床 ${num(c.floorArea) || '　'} ㎡　<span class="small">（各階の面積は登記簿のとおり）</span></td></tr>
        <tr><th>所有者 住所</th><td>${blank(c.clientAddress)}</td></tr>
        <tr><th>所有者 氏名</th><td>${blank(c.clientName)}</td></tr>
        <tr><th>取毀年月日</th><td>${wareki(end) || '　年　月　日'}</td></tr>
      </table>
      <p>上記の建物は、当社が取り毀したことに相違ないことを証明します。</p>
      <p class="right">${wareki(end) || '　年　月　日'}</p>
      <div class="right">${companyBlock(s)}</div>
      <p class="small">※ 印鑑証明書（または資格証明書）と合わせて施主様にお渡しください。</p>`;
  }

  // ---------- スマホ：表を「1行＝1枚のカード」で見せるため、各マスに列の名前をつける ----------
  function labelTables(root) {
    root.querySelectorAll('table.cost').forEach((t) => {
      const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim());
      t.querySelectorAll('tbody tr, tfoot tr').forEach((tr) => {
        let col = 0;
        [...tr.children].forEach((cell, i) => {
          if (i > 0 && !cell.dataset.label) cell.dataset.label = heads[col] || '';
          col += cell.colSpan || 1;
        });
      });
    });
  }
  let labelTimer = 0;
  new MutationObserver(() => { clearTimeout(labelTimer); labelTimer = setTimeout(() => labelTables(document), 30); })
    .observe(document.querySelector('main') || document.body, { childList: true, subtree: true });

  // ---------- 設定：見出しを押すと開く（最初は全部閉じる） ----------
  function foldSettings() {
    document.querySelectorAll('#tab-settings fieldset').forEach((fs) => {
      if (fs.dataset.fold) return; fs.dataset.fold = '1'; fs.classList.add('fold-fs', 'closed');
      const lg = fs.querySelector(':scope > legend'); if (!lg) return;
      lg.setAttribute('role', 'button'); lg.tabIndex = 0;
      const tog = () => fs.classList.toggle('closed');
      lg.addEventListener('click', tog); lg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
    });
  }
  window.KJOpenSetting = (id) => { const fs = document.getElementById(id); if (fs) fs.classList.remove('closed'); return fs; };

  function renderAll() {
    KJCore.setCustomTypes(state.settings.customTypes);
    const te = $('#typeEditor'); const ae = document.activeElement; if (te && !te.dataset.keep && !(te.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.type !== 'checkbox')) renderTypeEditor();
    const c = cur(), s = state.settings;
    renderCaseSelect(); renderSchedule(c); renderEstimate(c, s); renderProfit(c, s); renderProcess(c, s); renderManifest(c); renderExpense(c); renderLabor(c); renderLease(c); renderWasteLog(); syncChoices(); renderSummary(c); renderMonthly(); renderSales(); if (curSec === 'home') renderHome(); if (curSec === 'line') renderLineLog(); if (curSec === 'quote') renderQuotes(); renderSiteHead(); renderRecycle(c, s); renderGreeting(c, s); renderCertificate(c, s);
    if ($('#tab-photos').classList.contains('active')) renderPhotos(c, true);
  }

  // ---------- イベント ----------
  const caseForm = $('#caseForm'), settingsForm = $('#settingsForm');
  bindForm(caseForm, cur);
  bindForm(settingsForm, () => state.settings);

  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    $$('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
    const sec = secOf(b.dataset.tab);
    if (sec !== curSec) setSection(sec, false);
    lastTab[sec] = b.dataset.tab;
    try { localStorage.setItem('kaitai-jimu-nav', JSON.stringify({ sec, lastTab })); } catch (_) { /* noop */ }
    if (b.dataset.tab === 'home') renderHome();
    if (b.dataset.tab === 'linelog') renderLineLog(); if (b.dataset.tab === 'monthly') renderMonthly(); if (b.dataset.tab === 'sales') renderSales();
    if (b.dataset.tab === 'photos') renderPhotos(cur());
    renderSiteHead();
    window.scrollTo(0, 0);
  });

  // ---------- 画面の入口：ホーム（現場の一覧）→ 現場（処分・お金・書類・情報） ----------
  const GROUPS = {
    summary: { label: 'まとめ', tabs: ['summary'] },
    waste: { label: '処分', tabs: ['manifest'] },
    money: { label: 'お金', tabs: ['profit', 'expense', 'labor', 'lease'] },
    photo: { label: '写真', tabs: ['photos'] },
    docs: { label: '書類', tabs: ['process', 'recycle', 'greeting', 'certificate'] },
    est: { label: '見積', tabs: ['estimate'], hidden: true },
    info: { label: '情報', tabs: ['input', 'schedule'], hidden: true },
  };
  const SECTIONS = {
    home: ['home', 'monthly', 'sales'],
    quote: ['quotes'],
    site: [].concat(...Object.values(GROUPS).map((g) => g.tabs)),
    line: ['linelog'],
    settings: ['settings'],
  };
  const TAB_LABELS = { sales: '売上', photos: '写真', quotes: '見積', labor: '人件費', monthly: '月ごとのお金', summary: 'まとめ', input: '現場の情報', schedule: '期限', estimate: '見積書', process: '工程表', recycle: '届出', greeting: '挨拶文', certificate: '取毀証明', profit: '利益', expense: '経費', lease: 'リース', manifest: '処分', settings: '設定', home: 'ホーム', linelog: 'LINEの記録' };
  const secOf = (tab) => Object.keys(SECTIONS).find((k) => SECTIONS[k].includes(tab)) || 'home';
  const groupOf = (tab) => Object.keys(GROUPS).find((g) => GROUPS[g].tabs.includes(tab));
  let curSec = 'home';
  const lastTab = {};
  $$('#tabs button').forEach((b) => { if (TAB_LABELS[b.dataset.tab]) b.textContent = TAB_LABELS[b.dataset.tab]; });
  function setSection(sec, openTab = true) {
    curSec = sec;
    // 見積を開いたまま現場の画面へ行かないように、ほかの場所へ移ったら現場を選び直す
    if (sec !== 'site' && sec !== 'quote' && isQuote(cur()) && sitesOnly().length) { state.currentId = sitesOnly()[0].id; fillForm(caseForm, cur()); }
    $$('#mainNav button').forEach((b) => b.classList.toggle('active', b.dataset.sec === (sec === 'site' ? (isQuote(cur()) ? 'quote' : 'home') : sec)));
    if (sec === 'quote') renderQuotes();
    document.body.dataset.section = sec;
    if (openTab) { const tabs = SECTIONS[sec]; const t = sec === 'home' ? 'home' : lastTab[sec] && tabs.includes(lastTab[sec]) ? lastTab[sec] : tabs[0]; $(`#tabs button[data-tab="${t}"]`).click(); }
    renderSiteHead();
  }
  $('#mainNav').addEventListener('click', (e) => { const b = e.target.closest('[data-sec]'); if (b) setSection(b.dataset.sec); });
  const go = (tab) => { setSection(secOf(tab), false); $(`#tabs button[data-tab="${tab}"]`).click(); };
  const lastOfGroup = {};
  function openCase(id, group = 'summary') {
    if (id && id !== state.currentId) { state.currentId = id; save(); fillForm(caseForm, cur()); renderAll(); }
    const tabs = GROUPS[group].tabs;
    go(lastOfGroup[group] && tabs.includes(lastOfGroup[group]) ? lastOfGroup[group] : tabs[0]);
  }
  // 現場の見出し：戻る・名前・状態・（処分・お金・書類・情報）の切り替え
  function renderSiteHead() {
    const box = $('#siteHead'); if (!box) return;
    if (curSec !== 'site') { box.hidden = true; return; }
    const c = cur(), active = $('#tabs button.active'), tab = active ? active.dataset.tab : 'manifest', g = groupOf(tab) || 'waste';
    if (isQuote(c)) { box.hidden = false; box.innerHTML = quoteHeadHtml(c); return; }
    lastOfGroup[g] = tab;
    const [, st] = caseStatus(c);
    const sub = [c.siteAddress, st + (c.startDate ? `（${md(c.startDate)}〜${md(c.endDate)}）` : '')].filter(Boolean).join('・');
    const chips = GROUPS[g].tabs.length > 1 ? `<div class="chips-row">${GROUPS[g].tabs.map((t) => `<button type="button" data-go="${t}" class="${t === tab ? 'on' : ''}">${TAB_LABELS[t]}</button>`).join('')}</div>` : '';
    box.hidden = false;
    box.innerHTML = `<button type="button" class="back" data-back>‹ 現場の一覧</button>
      <h1 class="site-name">${esc((c.siteName || (c.clientName ? c.clientName + '様邸' : '名前未入力の現場')))}</h1>
      <p class="site-sub">${esc(sub)}</p>
      <div class="seg4 seg5">${Object.keys(GROUPS).filter((k) => !GROUPS[k].hidden).map((k) => `<button type="button" data-group="${k}" class="${k === g ? 'on' : ''}">${GROUPS[k].label}</button>`).join('')}</div>${chips}`;
  }
  $('#siteHead').addEventListener('click', (e) => {
    if (quoteHeadClick(e)) return;
    if (e.target.closest('[data-back]')) { setSection('home'); return; }
    const gb = e.target.closest('[data-group]'); if (gb) { openCase(null, gb.dataset.group); return; }
    const t = e.target.closest('[data-go]'); if (t) go(t.dataset.go);
  });

  // ---------- 現場の写真 ----------
  let phCat = 'near', phOpen = null, phDelArmed = null;
  const photosOf = (c) => (Array.isArray(c.photos) ? c.photos : (c.photos = []));
  const phReady = () => !!(window.KJPhotos && window.KJPhotos.ready());
  const phDay = (x) => md(String(x.at || '').slice(0, 10));
  let phSig = '';
  function renderPhotos(c, quiet) {
    if (!c || !$('#photoList')) return;
    const sig = [c.id, phReady(), phCat, ...photosOf(c).map((x) => x.id + x.cat)].join('|');
    if (quiet && sig === phSig) return; phSig = sig;
    $('#phCat').innerHTML = KJCore.PHOTO_CATS.map(([id, l]) => `<button type="button" data-v="${id}" class="${id === phCat ? 'on' : ''}">${l}</button>`).join('');
    const ok = phReady();
    $('#phAddBtn').classList.toggle('disabled', !ok); $('#phFile').disabled = !ok;
    if (!ok) $('#phMsg').textContent = 'ログインして、電波のあるところで使えます。';
    else if (/ログインして/.test($('#phMsg').textContent)) $('#phMsg').textContent = '';
    const list = photosOf(c).slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    $('#photoList').innerHTML = !list.length ? '<p class="empty">まだ写真はありません。</p>' : KJCore.PHOTO_CATS.map(([id, l]) => {
      const ps = list.filter((x) => (x.cat || 'other') === id); if (!ps.length) return '';
      return `<h3 class="ph-h">${l}<small>${ps.length}枚</small></h3><div class="ph-grid">${ps.map((x) => `<button type="button" class="ph-th" data-ph="${esc(x.id)}"><img data-path="${esc(x.path)}" alt="${esc(l)}の写真" loading="lazy"><span>${esc(phDay(x))}${x.via === 'line' ? '・LINE' : ''}</span></button>`).join('')}</div>`;
    }).join('');
    if (!ok || !list.length) return;
    window.KJPhotos.urls(list.map((x) => x.path)).then((map) => {
      $$('#photoList img[data-path]').forEach((im) => { const u = map[im.dataset.path]; if (u && im.src !== u) im.src = u; });
    }).catch(() => { $('#phMsg').textContent = '写真を読み込めませんでした。電波のあるところで開き直してください。'; });
  }
  // スマホの写真は大きいので、長い辺 1600px の JPEG に小さくしてから送る
  function shrink(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
        cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
        cv.toBlob((b) => (b ? res(b) : rej(new Error('変換できません'))), 'image/jpeg', 0.82);
      };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('読み込めません')); };
      im.src = url;
    });
  }
  $('#phCat').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (!b) return; phCat = b.dataset.v; $$('#phCat button').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#phFile').addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length || !phReady()) return;
    const c = cur(), cat = phCat; let done = 0, bad = 0;
    for (const f of files) {
      $('#phMsg').textContent = `送っています… ${done + bad + 1} / ${files.length}枚`;
      try { const blob = await shrink(f); const r = await window.KJPhotos.upload(c.id, blob); photosOf(c).push({ id: r.id, path: r.path, cat, at: new Date().toISOString(), by: '' }); save(); done++; } catch (err) { bad++; }
    }
    $('#phMsg').textContent = `${KJCore.photoCatName(cat)}の写真を${done}枚 入れました。${bad ? `${bad}枚は入れられませんでした。` : ''}`;
    renderPhotos(c);
  });
  const phCap = (x) => `${KJCore.photoCatName(x.cat)}・${phDay(x)}${x.by ? `・${x.by}` : ''}`;
  $('#photoList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ph]'); if (!b) return;
    const x = photosOf(cur()).find((p) => p.id === b.dataset.ph); if (!x) return;
    phOpen = x.id; const im = b.querySelector('img'), src = im && im.getAttribute('src');
    $('#phViewImg').src = src || ''; $('#phViewSave').href = src || '#';
    $('#phViewCap').textContent = phCap(x);
    $('#phViewCat').innerHTML = KJCore.PHOTO_CATS.map(([id, l]) => `<option value="${id}" ${id === (x.cat || 'other') ? 'selected' : ''}>${l}</option>`).join('');
    $('#phViewDel').textContent = '削除'; clearTimeout(phDelArmed); phDelArmed = null;
    $('#phView').hidden = false;
  });
  const closePh = () => { $('#phView').hidden = true; phOpen = null; };
  $('#phView').addEventListener('click', (e) => { if (e.target.closest('[data-phclose]') || e.target.id === 'phView') closePh(); });
  $('#phViewCat').addEventListener('change', (e) => {
    const x = photosOf(cur()).find((p) => p.id === phOpen); if (!x) return;
    x.cat = e.target.value; save(); renderPhotos(cur()); $('#phViewCap').textContent = phCap(x);
  });
  $('#phViewDel').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!phDelArmed) { btn.textContent = 'もう一度押すと削除'; phDelArmed = setTimeout(() => { btn.textContent = '削除'; phDelArmed = null; }, 3000); return; }
    clearTimeout(phDelArmed); phDelArmed = null;
    const c = cur(), x = photosOf(c).find((p) => p.id === phOpen); if (!x) return;
    try { if (phReady()) await window.KJPhotos.remove(x.path); } catch (_) { /* 置き場所に無くても一覧からは消す */ }
    c.photos = photosOf(c).filter((p) => p.id !== x.id); save(); closePh(); renderPhotos(c); toast('写真を削除しました');
  });

  // 押したら返事：画面の下に短く出す
  let toastTimer = null;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600); }

  // ---------- ホーム：現場の一覧 ----------
  const WCOLOR = { wood: '#b07a3c', concrete: '#7a8794', concreteR: '#556270', mixed: '#c2410c', plastic: '#2f80ed', glass: '#8e6bbf', gypsum: '#9aa5b1', asphalt: '#3b3b3b', metal: '#4b7f52', asb: '#e03131', asbsp: '#e03131' };
  const CUSTOM_COLORS = ['#2b8a7e', '#7a5af5', '#c2255c', '#5c7cfa', '#e8590c', '#2f9e44'];
  const colorOf = (type) => WCOLOR[type] || (WT[type] && WT[type].custom ? CUSTOM_COLORS[Math.abs([...type].reduce((a, ch) => a + ch.charCodeAt(0), 0)) % CUSTOM_COLORS.length] : '#888');
  const wchip = (type) => `<span class="wchip" style="--wc:${colorOf(type)}">${esc((WT[type] || {}).name || type)}</span>`;
  const md = (iso) => (iso ? iso.replace(/^\d+-0?(\d+)-0?(\d+)$/, '$1/$2') : '');
  function caseStatus(c) {
    const t = todayIso();
    if (c.status === 'done') return ['done', '完了'];
    if (c.status === 'live') return ['live', '工事中'];
    if (c.status === 'plan') return ['plan', c.startDate ? `${md(c.startDate)} 着工` : '着工前'];
    if (c.endDate && c.endDate < t) return ['done', '完了'];
    if (c.startDate && c.startDate > t) return ['plan', `${md(c.startDate)} 着工`];
    if (c.startDate) return ['live', '工事中'];
    return ['plan', '日程未定'];
  }
  const monthDisp = (c, ym) => {
    const ms = manifestsOf(c).filter((m) => num(m.qty) > 0 && !tooHeavy(m) && String(m.date || '').slice(0, 7) === ym);
    return { t: ms.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0), cost: ms.reduce((a, m) => a + dispOf(m), 0), n: ms.length };
  };
  const tTxt = (t) => `${Math.round(t * 10) / 10}t`;
  let alertsOpen = false;
  let homeFilter = 'live', homeFilterSet = false;
  try { const v = localStorage.getItem('kaitai-jimu-homefilter'); if (v) { homeFilter = v; homeFilterSet = true; } } catch (_) { /* noop */ }
  function renderHome() {
    const now = today(), ym = todayIso().slice(0, 7);
    const a = KJCore.collectAlerts(state, now);
    const heavy = state.cases.flatMap((c) => manifestsOf(c).filter(tooHeavy).map((m) => `${KJCore.caseLabel ? KJCore.caseLabel(c) : (c.clientName || '')}：${(WT[m.type] || {}).name || ''} ${m.qty}t は多すぎます（kgで入れた？ 現場を開いて直せます）`));
    const alerts = [].concat(heavy, a.lease, a.manifest, a.schedule);
    const wd = '日月火水木金土'[now.getDay()];
    const order = { live: 0, plan: 1, done: 2 };
    const cases = sitesOnly().sort((x, y) => order[caseStatus(x)[0]] - order[caseStatus(y)[0]]);
    const allT = cases.reduce((s2, c) => s2 + monthDisp(c, ym).t, 0);
    const cnt = { live: 0, plan: 0, done: 0 }; cases.forEach((c) => cnt[caseStatus(c)[0]]++);
    if (!cnt[homeFilter] && !homeFilterSet) homeFilter = cnt.live ? 'live' : cnt.plan ? 'plan' : 'live';
    const shown = cases.filter((c) => caseStatus(c)[0] === homeFilter);
    const homeTabs = () => `<div class="htabs">${[['live', '工事中'], ['plan', 'これから'], ['done', '完了']].map(([k, l]) => `<button type="button" data-hf="${k}" class="${k === homeFilter ? 'on' : ''}">${l}<em>${cnt[k]}</em></button>`).join('')}</div>`;
    const allY = cases.reduce((s2, c) => s2 + monthDisp(c, ym).cost, 0);
    const md0 = monthData(ym);
    const hr = now.getHours(), hello = hr < 10 ? 'おはようございます' : hr < 18 ? 'おつかれさまです' : 'おつかれさまでした';
    $('#homeOut').innerHTML = `
      <section class="hero">
        <div class="hero-top"><span class="hero-hello">${hello}</span><span class="hero-date">${now.getMonth() + 1}月${now.getDate()}日（${wd}）</span></div>
        <button type="button" class="hero-main" data-act="monthly"><span class="hero-lab">${now.getMonth() + 1}月の利益</span><b class="hero-big">${md0.profit < 0 ? '−' : ''}¥${yen(Math.abs(md0.profit))}</b><span class="hero-link">現場ごとに見る ›</span></button>
        <div class="hero-grid"><div><span>売上（税抜）</span><b>¥${yen(md0.sales)}</b></div><div><span>かかったお金</span><b>¥${yen(md0.total)}</b></div><div><span>処分代</span><b>¥${yen(allY)}</b><small>${tTxt(allT)}</small></div></div>
        <button type="button" class="hero-sales" data-act="sales"><span>📈 今年の売上をまとめて見る</span><span>›</span></button>
      </section>
      ${alerts.length ? `<button type="button" class="alert-pill" data-alerts><span>⚠ 注意が ${alerts.length}件 あります</span><span>${alertsOpen ? '閉じる' : '見る ›'}</span></button>
        ${alertsOpen ? `<ul class="alert-list">${alerts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}` : '<p class="ok-line">✓ 今日の注意はありません</p>'}
      ${homeTabs(cases)}
      <ul class="rows site-rows">${shown.length ? shown.map((c) => {
        const [k, label] = caseStatus(c), d = monthDisp(c, ym), pr = period(c), nx = nextTodo(c);
        return `<li><button type="button" class="row" data-open="${c.id}"><span class="dot ${k}"></span>
          <span class="r-main"><span class="r-title">${esc((c.siteName || (c.clientName ? c.clientName + '様邸' : '名前未入力の現場')))}</span><span class="r-sub">${esc([c.siteAddress !== c.siteName && c.siteAddress, label].filter(Boolean).join('・'))}</span>
          ${pr && k === 'live' ? `<span class="prog"><span class="pbar"><i style="width:${pr.pct}%"></i></span><span>${pr.day}日目／${pr.total}日</span></span>` : ''}
          <span class="rchips">${nx ? `<span class="rc ${nx.cls}">${esc(nx.title)} ${esc(nx.label)}</span>` : ''}${d.n ? `<span class="rc">処分 ${tTxt(d.t)}・¥${yen(d.cost)}</span>` : ''}${(() => { const l = laborSummary(c); return l.total ? `<span class="rc">人件費 ¥${yen(l.total)}${l.today ? `（今日${l.today.n}人）` : ''}</span>` : ''; })()}</span></span>
          <span class="chev">›</span></button></li>`;
      }).join('') : `<li class="empty-row">${{ live: '工事中の現場はありません。', plan: 'これからの現場はありません。', done: '完了した現場はまだありません。' }[homeFilter]}</li>`}</ul>
      <button type="button" class="btn ghost wide" data-act="newcase">＋ 新しい現場を作る</button>
      ${homeLeaseHtml()}
      <button type="button" class="fab" data-act="record">＋ 記録する</button>`;
  }
  // 借りている途中の機械を、今いる現場ごとに
  function homeLeaseHtml() {
    const groups = {};
    state.cases.forEach((o) => leasesOf(o).forEach((l) => {
      const a = leaseAlloc(l, o); if (!a.r.ongoing || !a.iv.length) return;
      const at = a.iv[a.iv.length - 1].caseId; (groups[at] = groups[at] || []).push({ l, a, at });
    }));
    const ids = Object.keys(groups); if (!ids.length) return '';
    let n = 0;
    const html = ids.map((id) => {
      const c = state.cases.find((x) => x.id === id), list = groups[id];
      const siteTotal = Math.round(leaseShares(c).reduce((s2, x) => s2 + x.cost, 0)); n += list.length;
      return `<li><button type="button" class="row" data-lease-open="${id}"><span class="r-main"><span class="r-title">${esc(caseName(c))}</span>
        <span class="r-sub">${list.map(({ l, a }) => `${esc(l.name || '機械')}（${a.r.state === 'soon' ? `月極まで${a.r.toSwitch}日` : a.r.paidUntil ? '月極' : `${a.r.days}日目`}）`).join('・')}</span></span>
        <span class="r-num"><b>¥${yen(siteTotal)}</b><span class="r-sub">この現場のリース代</span></span><span class="chev">›</span></button></li>`;
    }).join('');
    const soon = ids.reduce((a, id) => a + groups[id].filter((x) => x.a.r.state === 'soon').length, 0);
    return `<p class="sec-label">リース中の機械（${n}台）${soon ? `<span class="rc soon">月極が近い ${soon}台</span>` : ''}</p><ul class="rows">${html}</ul>`;
  }
  $('#homeOut').addEventListener('click', (e) => {
    if (e.target.closest('[data-alerts]')) { alertsOpen = !alertsOpen; renderHome(); return; }
    const lo = e.target.closest('[data-lease-open]'); if (lo) { openCase(lo.dataset.leaseOpen, 'money'); go('lease'); return; }
    const open = e.target.closest('[data-open]'); if (open) { openCase(open.dataset.open, 'summary'); return; }
    const hf = e.target.closest('[data-hf]'); if (hf) { homeFilter = hf.dataset.hf; homeFilterSet = true; try { localStorage.setItem('kaitai-jimu-homefilter', homeFilter); } catch (_) { /* noop */ } renderHome(); return; }
    const act = e.target.closest('[data-act]'); if (!act) return;
    if (act.dataset.act === 'newcase') openCaseSheet();
    if (act.dataset.act === 'monthly') { monthlyYm = todayIso().slice(0, 7); go('monthly'); }
    if (act.dataset.act === 'sales') { salesYear = Number(todayIso().slice(0, 4)); salesSel = todayIso().slice(0, 7); go('sales'); }
    if (act.dataset.act === 'record') {
      const live = sitesOnly().filter((c) => caseStatus(c)[0] === 'live');
      openRec((live.find((c) => c.id === state.currentId) || live[0] || cur()).id);
    }
  });

  // ---------- LINEの記録（全現場） ----------
  function renderLineLog() {
    const list = state.cases.flatMap((c) => manifestsOf(c).filter((m) => m.via === 'line').map((m) => ({ c, m })))
      .sort((x, y) => String(y.m.lineAt || y.m.date).localeCompare(String(x.m.lineAt || x.m.date)));
    $('#lineLogOut').innerHTML = `<h1 class="h-date">LINEの記録</h1>
      <p class="h-sub">公式LINEに送られた記録です（全部の現場）。押すとその現場が開きます。</p>
      <ul class="rows">${list.map(({ c, m }) => `<li><button type="button" class="row" data-open="${c.id}"><span class="r-main"><span class="r-title">${wchip(m.type)}${m.grade ? ` <b class="gr">${m.grade}</b>` : ""} ${qtyText(m)}</span><span class="r-sub">${md(m.date)}・${esc((c.siteName || (c.clientName ? c.clientName + '様邸' : '名前未入力の現場')))}・${esc(m.disposer || '処分場未入力')}</span></span><span class="r-num"><b>¥${yen(dispOf(m))}</b></span></button></li>`).join('')
        || '<li class="empty-row">まだありません。運転手さんが公式LINEに「ヒラヤマ 伏見 シバ 3t」のように送ると、ここに入ります。</li>'}</ul>
      <button type="button" class="btn ghost wide" data-tolink>LINEの連携・運転手さんの追加 ›</button>`;
  }
  $('#lineLogOut').addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]'); if (open) { openCase(open.dataset.open, 'waste'); return; }
    if (e.target.closest('[data-tolink]')) { setSection('settings'); setTimeout(() => KJOpenSetting('lineInBox')?.scrollIntoView({ block: 'start' }), 50); }
  });

  // ---------- 処分：1行で記録 ----------
  // 前回の選び方（この端末だけ）を覚えておき、次は最初から選んだ状態にする
  const REC_KEY = 'kaitai-jimu-rec';
  const recMem = () => { try { return JSON.parse(localStorage.getItem(REC_KEY)) || {}; } catch (_) { return {}; } };
  const recRemember = (o) => { try { localStorage.setItem(REC_KEY, JSON.stringify({ ...recMem(), ...o })); } catch (_) { /* noop */ } };
  let R = null; // 入力中の記録
  const allMs = () => state.cases.flatMap((c) => manifestsOf(c).map((m) => ({ ...m, _c: c.id })));
  const ymdShift = (d) => { const x = today(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  function recTypes() {
    const cnt = {}; allMs().forEach((m) => { cnt[m.type] = (cnt[m.type] || 0) + 1; });
    const base = [...new Set([...(state.settings.alwaysTypes || []), ...Object.keys(cnt)])].filter((t) => WT[t]);
    const order = (state.settings.alwaysTypes || []);
    // 種類は設定の順番のまま（処分場の単価表と同じ並び）。設定にない種類は、よく使う順に後ろへ
    const at = (x) => (order.includes(x) ? order.indexOf(x) : 1000);
    base.sort((a, b) => at(a) - at(b) || (cnt[b] || 0) - (cnt[a] || 0));
    return { main: base, rest: WASTE_TYPES.map((w) => w.id).filter((t) => !base.includes(t)) };
  }
  function recDisposers() {
    const out = [];
    allMs().slice().reverse().forEach((m) => { if (m.disposer && !out.includes(m.disposer)) out.push(m.disposer); });
    (state.settings.sites || []).forEach((s) => { if (s.name && !out.includes(s.name)) out.push(s.name); });
    if (state.settings.defDisposer && !out.includes(state.settings.defDisposer)) out.push(state.settings.defDisposer);
    return out.slice(0, 8);
  }
  function recQtys(type, unit) {
    const out = [], vol = unit === '㎥' || isPiece(unit);
    allMs().slice().reverse().forEach((m) => {
      if (m.type !== type || (vol ? qUnitOf(m) !== unit : qUnitOf(m) !== 't')) return;
      let q = num(m.qty); if (!(q > 0) || (!vol && q >= 100)) return;
      if (unit === 'kg') q = Math.round(q * 1000); if (!out.includes(q)) out.push(q);
    });
    (unit === 'kg' ? [100, 200, 300, 500] : isPiece(unit) ? [1, 2, 4, 10] : [2, 3, 4, 1]).forEach((q) => { if (out.length < 4 && !out.includes(q)) out.push(q); });
    return out.slice(0, 4).sort((a, b) => a - b);
  }
  function openRec(caseId) {
    const mem = recMem(), types = recTypes();
    const type = (mem.type && WT[mem.type]) ? mem.type : types.main[0] || 'concrete';
    const disp = recDisposers();
    R = { caseId: caseId || cur().id, type, qty: '', unit: 't', unitAuto: true, disposer: mem.disposer && disp.includes(mem.disposer) ? mem.disposer : (disp[0] || ''), date: todayIso(), more: false, typing: false };
    $('#recForm').hidden = false; $('#recDone').hidden = true; $('#recSheet').hidden = false;
    document.body.classList.add('sheet-open');
    renderRec();
  }
  function closeRec() { $('#recSheet').hidden = true; document.body.classList.remove('sheet-open'); R = null; }
  const chipBtn = (attr, v, label, on, extra = '') => `<button type="button" class="cbtn ${on ? 'on' : ''}" data-${attr}="${esc(String(v))}" ${extra}>${label}</button>`;
  function renderRec() {
    if (!R) return;
    const cases = sitesOnly().filter((c) => caseStatus(c)[0] !== 'done');
    const list = cases.length ? cases : sitesOnly();
    if (!list.some((c) => c.id === R.caseId)) list.unshift(state.cases.find((c) => c.id === R.caseId) || cur());
    const t = recTypes(), types = R.more ? [...t.main, ...t.rest] : t.main;
    const disp = recDisposers();
    // 単位：その種類（処分場）の単価が kg なら kg、㎥ なら ㎥ で入れる
    const pu = defaultPriceOf({ type: R.type, disposer: R.disposer, caseId: R.caseId, grade: R.grade }).unit;
    const units = pu === '㎥' || isPiece(pu) ? [pu] : ['t', 'kg'];
    if (R.unitAuto || !units.includes(R.unit)) R.unit = pu === '㎥' || isPiece(pu) ? pu : pu === 'kg' ? 'kg' : 't';
    const qtys = recQtys(R.type, R.unit);
    const dateIs = R.date === todayIso() ? 'today' : R.date === ymdShift(-1) ? 'yday' : 'other';
    $('#recBody').innerHTML = `
      <div class="field"><div class="flabel"><i>1</i>どの現場？</div>
        <div class="choice scroll">${list.map((c) => chipBtn('rcase', c.id, esc(caseName(c)), c.id === R.caseId)).join('')}</div></div>
      <div class="field"><div class="flabel"><i>2</i>なにを捨てた？</div>
        <div class="choice types">${types.map((id) => chipBtn('rtype', id, `<span class="sw" style="--wc:${colorOf(id)}"></span>${esc(WT[id].name)}`, id === R.type)).join('')}
        ${t.rest.length ? `<button type="button" class="cbtn more" data-rmore>${R.more ? '少なく表示' : '＋ ほかの種類'}</button>` : ''}</div>
        ${(() => { const gs = gradesOf({ type: R.type, disposer: R.disposer, caseId: R.caseId });
          if (gs.length > 1 && !gs.includes(R.grade)) { const c0 = state.cases.find((x) => x.id === R.caseId), b0 = KJCore.priceInfo(state, R.disposer, R.type, c0); R.grade = gs.find((g) => { const pi = KJCore.priceInfo(state, R.disposer, R.type, c0, g); return pi.price === b0.price && pi.unit === b0.unit; }) || gs[0]; }
          if (gs.length < 2) R.grade = '';
          const c = state.cases.find((x) => x.id === R.caseId), pr = (g) => { const pi = KJCore.priceInfo(state, R.disposer, R.type, c, g); return pi.price ? `<small>¥${yen(pi.price)}/${esc(pi.unit)}</small>` : ''; };
          return gs.length > 1 ? `<div class="grade-row"><div class="flabel sm">${esc((WT[R.type] || {}).name || '')}のランク・種類<small>（${esc(R.disposer)}の単価）</small></div><div class="choice grades">${gs.map((g) => chipBtn('rgrade', g, `<b>${esc(g)}</b>${pr(g)}`, R.grade === g)).join('')}</div></div>` : ''; })()}</div>
      <div class="field"><div class="flabel"><i>3</i>${R.unit === '㎥' ? '量（立米）は？' : isPiece(R.unit) ? '数は？' : '重さは？'}<small class="unit-note">単価 ¥${yen(defaultPriceOf({ type: R.type, disposer: R.disposer, caseId: R.caseId, grade: R.grade }).price)}/${pu}</small></div>
        <div class="qty-row"><input id="recQty" class="qty-in" type="number" inputmode="decimal" min="0" step="0.001" placeholder="0" value="${esc(R.qty)}" aria-label="数量">
          <div class="unit ${units.length === 1 ? 'one' : ''}">${units.map((u) => `<button type="button" data-runit="${u}" class="${R.unit === u ? 'on' : ''}">${u}</button>`).join('')}</div></div>
        <div class="choice">${qtys.map((q) => chipBtn('rqty', q, `${q.toLocaleString('ja-JP')}${R.unit}`, String(q) === String(R.qty))).join('')}</div></div>
      <div class="field"><div class="flabel"><i>4</i>どこに捨てた？</div>
        <div class="choice">${disp.map((d) => chipBtn('rdisp', d, esc(d), d === R.disposer && !R.typing)).join('')}
          <button type="button" class="cbtn more ${R.typing ? 'on' : ''}" data-rtype-disp>${disp.length ? '＋ ほかの処分場' : '処分場を入れる'}</button></div>
        ${R.typing ? `<input id="recDisp" list="disposerList" placeholder="処分場の名前" value="${esc(R.disposer)}" autocomplete="off">` : ''}</div>
      <div class="field"><div class="flabel"><i>5</i>いつ？</div>
        <div class="choice">${chipBtn('rdate', 'today', '今日', dateIs === 'today')}${chipBtn('rdate', 'yday', '昨日', dateIs === 'yday')}
          <label class="cbtn date ${dateIs === 'other' ? 'on' : ''}">${dateIs === 'other' ? md(R.date) : '日付を選ぶ'}<input type="date" id="recDate" value="${R.date}"></label></div></div>`;
    recUpdate();
  }
  // 入れた数量 → 記録する数量（t か ㎥）
  function recQty() { const q = num(R.qty); return R.unit === '㎥' || isPiece(R.unit) ? { q, qu: R.unit } : { q: R.unit === 'kg' ? q / 1000 : q, qu: 't' }; }
  function recUpdate() {
    const { q, qu } = recQty(), w = WT[R.type] || {};
    const d = defaultPriceOf({ type: R.type, disposer: R.disposer, caseId: R.caseId, grade: R.grade }), cost = costOf(q, qu, d.price, d.unit);
    $('#recPreview').innerHTML = q > 0 ? `${esc(caseName(state.cases.find((c) => c.id === R.caseId) || cur()))}・${esc(R.disposer || '処分場なし')}${d.price && cost != null ? `<span>処分代の目安 <b>¥${yen(Math.round(cost))}</b></span>` : ''}` : `<span class="mut">${R.unit === '㎥' ? '量' : '重さ'}を入れると、処分代の目安が出ます</span>`;
    const b = $('#recSubmit'); b.disabled = !(q > 0);
    b.textContent = q > 0 ? `${w.name || ''}${R.grade ? ' ' + R.grade : ''} ${num(R.qty).toLocaleString('ja-JP')}${R.unit} を記録する` : `${R.unit === '㎥' ? '量' : isPiece(R.unit) ? '数' : '重さ'}を入れてください`;
  }
  $('#recSheet').addEventListener('click', (e) => {
    if (e.target.id === 'recSheet' || e.target.closest('[data-close]')) { closeRec(); return; }
    if (!R) return;
    const g = (k) => e.target.closest(`[data-${k}]`);
    let b;
    if ((b = g('rcase'))) R.caseId = b.dataset.rcase;
    else if ((b = g('rtype'))) { if (R.type !== b.dataset.rtype) { R.type = b.dataset.rtype; R.unitAuto = true; R.qty = ''; } }
    else if ((b = g('rgrade'))) { R.grade = b.dataset.rgrade === '-' ? '' : b.dataset.rgrade; R.unitAuto = true; }
    else if (g('rmore')) R.more = !R.more;
    else if ((b = g('runit'))) { R.unit = b.dataset.runit; R.unitAuto = false; }
    else if ((b = g('rqty'))) { R.qty = b.dataset.rqty; }
    else if ((b = g('rdisp'))) { R.disposer = b.dataset.rdisp; R.typing = false; R.unitAuto = true; }
    else if (g('rtype-disp')) { R.typing = true; R.disposer = ''; renderRec(); $('#recDisp')?.focus(); return; }
    else if ((b = g('rdate'))) R.date = b.dataset.rdate === 'today' ? todayIso() : ymdShift(-1);
    else return;
    renderRec();
  });
  $('#recSheet').addEventListener('input', (e) => {
    if (!R) return;
    if (e.target.id === 'recQty') { R.qty = e.target.value; document.querySelectorAll('#recBody [data-rqty]').forEach((x) => x.classList.toggle('on', x.dataset.rqty === R.qty)); recUpdate(); }
    if (e.target.id === 'recDisp') { R.disposer = e.target.value.trim(); recUpdate(); }
    if (e.target.id === 'recDate' && e.target.value) { R.date = e.target.value; renderRec(); }
  });
  $('#recForm').addEventListener('submit', (e) => {
    e.preventDefault(); if (!R) return;
    let { q, qu } = recQty(); if (!(q > 0)) { $('#recQty')?.focus(); return; }
    let kgNote = '';
    if (R.unit === 't' && q >= 100) { kgNote = `（${q}kg として ${q / 1000}t で記録しました）`; q = q / 1000; }
    q = Math.round(q * 1000) / 1000;
    const c = state.cases.find((x) => x.id === R.caseId) || cur();
    const m = newManifest(c, { type: R.type, qty: String(q), unit: qu, disposer: R.disposer, date: R.date || todayIso(), grade: R.grade || '' });
    manifestsOf(c).push(m);
    recRemember({ type: R.type, disposer: R.disposer });
    save(); renderAll();
    try { navigator.vibrate && navigator.vibrate(18); } catch (_) { /* noop */ }
    $('#recDoneText').innerHTML = `<b>${esc(caseName(c))}</b><br>${esc((WT[R.type] || {}).name || '')}${m.grade ? ` ${m.grade}` : ''} ${qtyText(m)}${dispOf(m) ? `・処分代 ¥${yen(dispOf(m))}` : ''}${kgNote ? `<br><span class="sub">${esc(kgNote)}</span>` : ''}`;
    $('#recForm').hidden = true; $('#recDone').hidden = false;
  });
  $('#recAgain').addEventListener('click', () => { if (!R) return; R.qty = ''; $('#recDone').hidden = true; $('#recForm').hidden = false; renderRec(); setTimeout(() => $('#recQty')?.focus(), 50); });
  $('#qwOpen').addEventListener('click', () => openRec(cur().id));

  // ---------- 新しい現場（最低限だけ入れて始める） ----------
  function openCaseSheet() {
    $('#caseQuick').reset(); $('#cqStart').value = todayIso();
    document.querySelectorAll('#cqStruct button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'wood'));
    document.querySelectorAll('#cqTax button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'ex'));
    document.querySelectorAll('#cqPrimeQuick button').forEach((b) => b.classList.toggle('on', b.dataset.v === ''));
    $('#cqPrime').hidden = true; $('#cqPrime').value = ''; fillPrimeList();
    $('#caseSheet').hidden = false; document.body.classList.add('sheet-open');
    setTimeout(() => $('#cqName').focus(), 60);
  }
  const closeCaseSheet = () => { $('#caseSheet').hidden = true; document.body.classList.remove('sheet-open'); };
  // 税抜／税込の切り替え（ボタンに直接つける）
  document.querySelectorAll('#cqTax button').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('#cqTax button').forEach((x) => x.classList.toggle('on', x === t));
  }));
  // 元請：自社・ヒラヤマ・ほか（ほかは名前を入れる）
  function fillPrimeList() {
    const names = new Set(['株式会社HIRAYAMA']); state.cases.forEach((c) => { if (c.prime) names.add(c.prime); });
    $('#primeList').innerHTML = [...names].map((n) => `<option value="${esc(n)}">`).join('');
  }
  document.querySelectorAll('#cqPrimeQuick button').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('#cqPrimeQuick button').forEach((x) => x.classList.toggle('on', x === t));
    const other = t.dataset.v === 'other'; $('#cqPrime').hidden = !other; $('#cqPrime').value = other ? '' : t.dataset.v;
    if (other) $('#cqPrime').focus();
  }));
  $('#caseSheet').addEventListener('click', (e) => {
    if (e.target.id === 'caseSheet' || e.target.closest('[data-close]')) { closeCaseSheet(); return; }
    const b = e.target.closest('#cqStruct button'); if (b) document.querySelectorAll('#cqStruct button').forEach((x) => x.classList.toggle('on', x === b));
  });
  $('#caseQuick').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = newCase();
    Object.assign(c, {
      siteName: $('#cqSite').value.trim(), clientName: $('#cqName').value.trim().replace(/様邸$|様$/, ''), siteAddress: $('#cqAddr').value.trim(),
      structure: (document.querySelector('#cqStruct button.on') || {}).dataset?.v || 'wood',
      floorArea: $('#cqArea').value, startDate: $('#cqStart').value, endDate: $('#cqEnd').value,
      contractAmount: $('#cqAmount').value, contractTax: (document.querySelector('#cqTax button.on') || {}).dataset?.v || 'ex',
      prime: $('#cqPrime').value.trim(),
    });
    state.cases.unshift(c); state.currentId = c.id; save(); fillForm(caseForm, c); renderAll();
    closeCaseSheet(); openCase(c.id, 'summary');
    toast(`「${caseName(c)}」を作りました`);
  });


  // ---------- 月ごとのお金（現場ごと） ----------
  let monthlyYm = null, monthlyKey = 'profit';
  // 売上（請負金額・税抜）は、現場が終わる月に数える。終わる日が未入力なら始まる月で数える
  const salesMonth = (c) => (hasContract(c) && !c.quote ? String(c.endDate || c.startDate || '').slice(0, 7) : '');
  function monthData(ym) {
    const rows = state.cases.map((c) => {
      const ms = manifestsOf(c).filter((m) => num(m.qty) > 0 && !tooHeavy(m) && String(m.date || '').slice(0, 7) === ym);
      const disp = ms.reduce((a, m) => a + dispOf(m), 0), t = ms.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
      const exp = expensesOf(c).filter((x) => String(x.date || '').slice(0, 7) === ym).reduce((a, x) => a + num(x.amount), 0);
      const lease = leaseShares(c).reduce((a, x) => a + (x.months[ym] || 0), 0);
      const labor = Math.round(laborDays(c).filter((x) => x.date.slice(0, 7) === ym).reduce((a, x) => a + x.amt, 0));
      // 今月まで（今月をふくむ）の売上は、着工した現場（工事中・完了）だけ。まだ「これから」の現場は先の月の予定としてだけ数える
      const started = caseStatus(c)[0] !== 'plan' || ym > todayIso().slice(0, 7);
      const total = Math.round(disp + labor + exp + lease), sales = salesMonth(c) === ym && started ? salesOf(c) : 0;
      return { c, disp: Math.round(disp), labor, exp: Math.round(exp), lease: Math.round(lease), t, n: ms.length, total, sales, profit: sales - total };
    }).filter((r) => r.total > 0 || r.n > 0 || r.sales > 0);
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    return { rows, disp: sum('disp'), labor: sum('labor'), exp: sum('exp'), lease: sum('lease'), total: sum('total'), t: sum('t'), sales: sum('sales'), profit: sum('profit') };
  }
  function monthsWithData() {
    const set = new Set([todayIso().slice(0, 7)]);
    state.cases.forEach((c) => {
      manifestsOf(c).forEach((m) => m.date && set.add(m.date.slice(0, 7)));
      expensesOf(c).forEach((x) => x.date && set.add(x.date.slice(0, 7)));
      laborDays(c).forEach((x) => set.add(x.date.slice(0, 7)));
      leaseShares(c).forEach((x) => Object.keys(x.months).forEach((k) => set.add(k)));
      if (salesMonth(c) && salesMonth(c) <= todayIso().slice(0, 7)) set.add(salesMonth(c));
    });
    return [...set].sort();
  }
  function renderMonthly() {
    const box = $('#monthlyOut'); if (!box || curSec !== 'home') return;
    const months = monthsWithData(); if (!monthlyYm || !months.includes(monthlyYm)) monthlyYm = months[months.length - 1];
    const i = months.indexOf(monthlyYm), d = monthData(monthlyYm);
    const [y, mo] = monthlyYm.split('-').map(Number);
    const KEYS = [['profit', '利益'], ['sales', '売上'], ['total', 'かかった'], ['disp', '処分代'], ['labor', '人件費'], ['exp', '経費']];
    if (!KEYS.some((k) => k[0] === monthlyKey)) monthlyKey = 'profit';
    const rows = d.rows.slice().sort((a, b) => b[monthlyKey] - a[monthlyKey] || b.total - a.total);
    const max = Math.max(1, ...rows.map((r) => Math.abs(r[monthlyKey])));
    const sy = (v) => `${v < 0 ? '−' : ''}¥${yen(Math.abs(v))}`;
    box.innerHTML = `
      <div class="mon-top"><button type="button" class="back" data-mgo="home">‹ ホーム</button><button type="button" class="link-btn" data-mgo="sales">1年の売上 ›</button></div>
      <div class="mon-nav">
        <button type="button" class="mon-arrow" data-mym="${months[i - 1] || ''}" ${i > 0 ? '' : 'disabled'} aria-label="前の月">‹</button>
        <h1 class="mon-title">${y}年${mo}月<small>の利益（現場ごと）</small></h1>
        <button type="button" class="mon-arrow" data-mym="${months[i + 1] || ''}" ${i < months.length - 1 ? '' : 'disabled'} aria-label="次の月">›</button>
      </div>
      <section class="mon-sum">
        <div class="ms-total"><span>この月の利益</span><b class="${d.profit < 0 ? 'minus' : ''}">${sy(d.profit)}</b></div>
        <div class="ms-pl"><span>売上（税抜）<b>¥${yen(d.sales)}</b></span><span>−</span><span>かかったお金<b>¥${yen(d.total)}</b></span></div>
        <div class="ms-grid"><div><span>処分代</span><b>¥${yen(d.disp)}</b><small>${tTxt(d.t)}</small></div><div><span>人件費</span><b>¥${yen(d.labor)}</b></div><div><span>経費</span><b>¥${yen(d.exp)}</b></div><div><span>リース</span><b>¥${yen(d.lease)}</b></div></div>
      </section>
      <div class="seg4 mon-seg seg6">${KEYS.map(([k, l]) => `<button type="button" data-mkey="${k}" class="${k === monthlyKey ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="sec-label">${KEYS.find((x) => x[0] === monthlyKey)[1]}が多い順</p>
      ${rows.length ? `<ul class="rows mon-rows">${rows.map((r) => `<li><button type="button" class="mrow" data-mopen="${r.c.id}">
        <span class="mr-top"><span class="mr-name">${esc(caseName(r.c))}<small>${esc(r.c.siteAddress !== r.c.siteName ? r.c.siteAddress || '' : '')}</small></span><b class="${r[monthlyKey] < 0 ? 'minus' : ''}">${sy(r[monthlyKey])}</b><span class="chev">›</span></span>
        <span class="pbar ${r[monthlyKey] < 0 ? 'neg' : ''}"><i style="width:${Math.round(Math.abs(r[monthlyKey]) / max * 100)}%"></i></span>
        <span class="mon-break">${r.sales ? `<span class="${monthlyKey === 'sales' ? 'on' : ''}">売上 ¥${yen(r.sales)}</span>` : ''}<span class="${monthlyKey === 'disp' ? 'on' : ''}">処分 ¥${yen(r.disp)}${r.t ? `（${tTxt(r.t)}）` : ''}</span><span class="${monthlyKey === 'labor' ? 'on' : ''}">人件費 ¥${yen(r.labor)}</span><span class="${monthlyKey === 'exp' ? 'on' : ''}">経費 ¥${yen(r.exp)}</span><span class="${monthlyKey === 'lease' ? 'on' : ''}">リース ¥${yen(r.lease)}</span><span class="mr-total ${monthlyKey === 'total' ? 'on' : ''}">かかった ¥${yen(r.total)}</span>${monthlyKey !== 'profit' && r.sales ? `<span class="mr-total">利益 ${sy(r.profit)}</span>` : ''}</span>
      </button></li>`).join('')}</ul>`
        : '<p class="empty-row card">この月の記録はまだありません。</p>'}
      ${(() => { const nd = state.cases.filter((c) => hasContract(c) && !c.quote && !c.endDate && !c.startDate); return nd.length ? `<p class="callout">始まる日も終わる日も未入力の現場が<b>${nd.length}件</b>あります（請負 税抜 ¥${yen(nd.reduce((a, c) => a + salesOf(c), 0))}）。日にちを入れると、その月の売上に入ります。</p>` : ''; })()}
      <p class="hint">売上は請負金額（税抜）を現場が終わる月に数えます（終わる日が未入力なら始まる月）。今月の売上は、着工した現場（工事中・完了）だけです。処分代は捨てた日、人件費は入った日、経費は使った日、リースはリース会社の締めの月で数えています。現場を押すと、その現場のまとめが開きます。</p>`;
  }
  $('#monthlyOut').addEventListener('click', (e) => {
    let b;
    if ((b = e.target.closest('[data-mym]'))) { if (b.dataset.mym) { monthlyYm = b.dataset.mym; renderMonthly(); } return; }
    if ((b = e.target.closest('[data-mkey]'))) { monthlyKey = b.dataset.mkey; renderMonthly(); return; }
    if ((b = e.target.closest('[data-mopen]'))) { openCase(b.dataset.mopen, 'summary'); return; }
    if ((b = e.target.closest('[data-mgo]'))) { if (b.dataset.mgo === 'sales') { salesYear = Number(monthlyYm.slice(0, 4)); salesSel = monthlyYm; } go(b.dataset.mgo); }
  });

  // ---------- 売上（1年を一目で） ----------
  let salesYear = null, salesSel = null;
  function renderSales() {
    const box = $('#salesOut'); if (!box || curSec !== 'home' || !$('#tab-sales').classList.contains('active')) return;
    const thisY = Number(todayIso().slice(0, 4)), nowYm = todayIso().slice(0, 7);
    const years = new Set([thisY]);
    monthsWithData().forEach((m) => years.add(Number(m.slice(0, 4))));
    state.cases.forEach((c) => { const m = salesMonth(c); if (m) years.add(Number(m.slice(0, 4))); });
    const ys = [...years].sort(); if (!salesYear || !ys.includes(salesYear)) salesYear = thisY;
    const yi = ys.indexOf(salesYear);
    const months = Array.from({ length: 12 }, (_, i) => `${salesYear}-${String(i + 1).padStart(2, '0')}`);
    const md = months.map((ym) => { const d = monthData(ym); return { ym, sales: d.sales, cost: d.total, profit: d.profit, future: ym > nowYm, n: d.rows.filter((r) => r.sales).length }; });
    if (!salesSel || !months.includes(salesSel)) salesSel = months.includes(nowYm) ? nowYm : months[11];
    const sum = (k, f = () => true) => md.filter(f).reduce((a, x) => a + x[k], 0);
    const ySales = sum('sales'), yCost = sum('cost'), yProfit = sum('profit');
    const doneSales = sum('sales', (x) => !x.future), planSales = ySales - doneSales;
    const rate = ySales ? Math.round(yProfit / ySales * 1000) / 10 : null;
    const sy = (v) => `${v < 0 ? '−' : ''}¥${yen(Math.abs(v))}`;
    const man = (v) => (Math.abs(v) >= 10000 ? `${(v / 10000).toLocaleString('ja-JP', { maximumFractionDigits: v >= 1e6 ? 0 : 1, useGrouping: false })}万` : yen(v));
    // 棒グラフ（売上だけ・1色）。目盛りは0からキリのいい数まで
    const maxV = Math.max(...md.map((x) => x.sales), 0);
    const step = (() => { if (!maxV) return 1; const raw = maxV / 3, p10 = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * p10).find((k) => k >= raw); })();
    const top = maxV ? step * Math.ceil(maxV / step) : 1;
    const ticks = maxV ? [0, 1, 2, 3].map((i) => i * step).filter((v) => v <= top) : [0];
    const maxM = md.reduce((a, x) => (x.sales > a.sales ? x : a), md[0]);
    const sel = md.find((x) => x.ym === salesSel);
    // これから入る売上：まだ終わっていない（終わる日が今日より後 or 未入力）の請負
    const open = state.cases.filter((c) => hasContract(c) && !c.quote && (!c.endDate || c.endDate >= todayIso()));
    const openSum = open.reduce((a, c) => a + salesOf(c), 0);
    const byPrime = {}; open.forEach((c) => { const k = (c.prime || '').trim() || '元請なし（直接）'; (byPrime[k] = byPrime[k] || { n: 0, v: 0 }); byPrime[k].n++; byPrime[k].v += salesOf(c); });
    const primes = Object.entries(byPrime).sort((a, b) => b[1].v - a[1].v);
    const pMax = Math.max(1, ...primes.map(([, x]) => x.v));
    const noEnd = open.filter((c) => !c.endDate).length;
    box.innerHTML = `
      <button type="button" class="back" data-sgo="home">‹ ホーム</button>
      <div class="mon-nav">
        <button type="button" class="mon-arrow" data-sy="${ys[yi - 1] || ''}" ${yi > 0 ? '' : 'disabled'} aria-label="前の年">‹</button>
        <h1 class="mon-title">${salesYear}年<small>の売上</small></h1>
        <button type="button" class="mon-arrow" data-sy="${ys[yi + 1] || ''}" ${yi < ys.length - 1 ? '' : 'disabled'} aria-label="次の年">›</button>
      </div>
      <section class="mon-sum">
        <div class="ms-total"><span>1年の売上（税抜）</span><b>¥${yen(ySales)}</b></div>
        <div class="ms-grid"><div><span>利益</span><b>${sy(yProfit)}</b><small>${rate === null ? '' : `利益率 ${rate}%`}</small></div><div><span>かかったお金</span><b>¥${yen(yCost)}</b></div>${planSales ? `<div><span>うち、これから終わる現場</span><b>¥${yen(planSales)}</b></div>` : ''}</div>
      </section>
      <section class="card sales-chart">
        <div class="sc-head"><h2>月ごとの売上</h2><span class="sc-unit">税抜・円</span></div>
        <div class="sc-plot" role="img" aria-label="${salesYear}年の月ごとの売上。いちばん多いのは${Number(maxM.ym.slice(5))}月の${yen(maxM.sales)}円">
          <div class="sc-grid">${ticks.slice().reverse().map((v) => `<div class="sc-tick" style="bottom:${v / top * 100}%"><span>${v ? man(v) : '0'}</span></div>`).join('')}</div>
          <div class="sc-bars">${md.map((x) => `<button type="button" class="sc-col ${x.ym === salesSel ? 'on' : ''} ${x.future ? 'future' : ''}" data-sm="${x.ym}" aria-label="${Number(x.ym.slice(5))}月 売上${yen(x.sales)}円">
            ${x.sales && (x === maxM || x.ym === salesSel) ? `<em style="bottom:calc(${x.sales / top * 100}% + 4px)">${man(x.sales)}</em>` : ''}
            <i style="height:${x.sales ? Math.max(2, x.sales / top * 100) : 0}%"></i></button>`).join('')}</div>
        </div>
        <div class="sc-axis">${md.map((x) => `<span class="${x.ym === nowYm ? 'now' : ''}">${Number(x.ym.slice(5))}</span>`).join('')}</div>
        <p class="sc-note">${md.some((x) => x.future && x.sales) ? '薄い棒はこれから終わる現場（予定）。' : ''}棒を押すとその月が出ます。</p>
        <div class="sc-sel">
          <b>${Number(sel.ym.slice(5))}月</b>
          <span>売上 <b>¥${yen(sel.sales)}</b></span><span>かかった <b>¥${yen(sel.cost)}</b></span><span>利益 <b class="${sel.profit < 0 ? 'minus' : ''}">${sy(sel.profit)}</b></span>
          <button type="button" class="link-btn" data-smopen="${sel.ym}">この月の現場を見る ›</button>
        </div>
      </section>
      <section class="card">
        <h2>月ごとの表</h2>
        <table class="sheet-t sales-t"><thead><tr><th>月</th><th>売上</th><th>かかった</th><th>利益</th></tr></thead><tbody>
          ${md.map((x) => `<tr class="${x.future ? 'future' : ''} ${x.ym === salesSel ? 'on' : ''}" data-sm="${x.ym}"><td>${Number(x.ym.slice(5))}月</td><td class="num">${x.sales ? yen(x.sales) : '−'}</td><td class="num">${x.cost ? yen(x.cost) : '−'}</td><td class="num ${x.profit < 0 ? 'minus' : ''}">${x.sales || x.cost ? sy(x.profit).replace('¥', '') : '−'}</td></tr>`).join('')}
          <tr class="sum"><td>合計</td><td class="num">${yen(ySales)}</td><td class="num">${yen(yCost)}</td><td class="num ${yProfit < 0 ? 'minus' : ''}">${sy(yProfit).replace('¥', '')}</td></tr>
        </tbody></table>
      </section>
      <section class="card">
        <h2>これから入る売上<small>（まだ終わっていない現場）</small></h2>
        <p class="sales-open"><b>¥${yen(openSum)}</b><span>${open.length}件・税抜</span></p>
        ${primes.length ? `<p class="sec-label">元請ごと</p><ul class="prime-bars">${primes.map(([k, x]) => `<li><span class="pb-name">${esc(k)}<small>${x.n}件</small></span><b>¥${yen(x.v)}</b><span class="pbar"><i style="width:${Math.round(x.v / pMax * 100)}%"></i></span></li>`).join('')}</ul>` : '<p class="hint">まだ終わっていない現場はありません。</p>'}
        ${noEnd ? `<p class="callout">このうち<b>${noEnd}件</b>は終わる日が未入力なので、始まる月の売上で数えています。終わる日を入れると、その月に移ります。</p>` : ''}
      </section>
      <p class="hint">売上は請負金額（税抜）を、現場が終わる月に数えています（終わる日が未入力なら始まる月）。かかったお金は処分代・人件費・経費・リースです。</p>`;
  }
  $('#salesOut').addEventListener('click', (e) => {
    let b;
    if ((b = e.target.closest('[data-sy]'))) { if (b.dataset.sy) { salesYear = Number(b.dataset.sy); salesSel = null; renderSales(); } return; }
    if ((b = e.target.closest('[data-smopen]'))) { monthlyYm = b.dataset.smopen; go('monthly'); return; }
    if ((b = e.target.closest('[data-sm]'))) { salesSel = b.dataset.sm; renderSales(); return; }
    if (e.target.closest('[data-sgo]')) go('home');
  });

  // ---------- 現場の「まとめ」 ----------
  const dayMs = 86400000;
  const isoDate = (iso) => (iso ? new Date(iso + 'T00:00:00') : null);
  function period(c) {
    const s0 = isoDate(c.startDate), e0 = isoDate(c.endDate); if (!s0 || !e0 || e0 < s0) return null;
    const total = Math.round((e0 - s0) / dayMs) + 1, day = Math.min(total, Math.max(0, Math.round((today() - s0) / dayMs) + 1));
    return { total, day, left: Math.max(0, Math.round((e0 - today()) / dayMs)), pct: Math.round(day / total * 100), started: today() >= s0 };
  }
  function todos(c) {
    const area = num(c.floorArea), st = c.startDate, out = [];
    const add = (key, need, title, due, doc, note) => { if (need) out.push({ key, title, due, doc, note, done: !!(c.todos || {})[key] }); };
    add('recycle', area >= 80, '建設リサイクル法の届出', addDays(st, -7), 'recycle', '延床80㎡以上。着工7日前まで');
    add('asbSurvey', c.asbestos === 'unknown', 'アスベストの事前調査', addDays(st, -14), null, '調査結果が「未調査」です');
    add('asbReport', area >= 80, 'アスベスト調査結果の報告', addDays(st, -1), null, '石綿事前調査結果報告システムで電子報告');
    add('asbNotice', c.asbestos === 'level12', '特定粉じん排出等作業の届出', addDays(st, -14), null, 'レベル1・2の除去。作業14日前まで');
    add('greeting', true, '近隣挨拶', addDays(st, -7), 'greeting', '着工1週間〜10日前が目安');
    add('road', !!c.narrowRoad, '道路使用許可の申請', addDays(st, -7), null, '所轄の警察署へ。早めに');
    add('certificate', true, '取毀証明書を施主へ渡す', c.endDate ? addDays(c.endDate, 0) : null, 'certificate', '施主が1か月以内に滅失登記');
    return out;
  }
  function dueInfo(due) {
    if (!due) return { cls: '', label: '日付未定', diff: 9999 };
    const diff = Math.round((due - today()) / dayMs);
    if (diff < 0) return { cls: 'late', label: `${-diff}日超過`, diff };
    if (diff === 0) return { cls: 'late', label: '今日まで', diff };
    if (diff <= 7) return { cls: 'soon', label: `あと${diff}日`, diff };
    return { cls: '', label: `${due.getMonth() + 1}/${due.getDate()}まで`, diff };
  }
  function nextTodo(c) {
    const open = todos(c).filter((x) => !x.done && x.due).map((x) => ({ ...x, ...dueInfo(x.due) })).sort((a, b) => a.diff - b.diff);
    return open[0] && open[0].diff <= 14 ? open[0] : null;
  }
  const STRUCT_S = { wood: '木造', steel: '鉄骨造', rc: 'RC造', src: 'SRC造' };
  const ASB_S = { none: '含有なし', level3: 'あり（レベル3）', level12: 'あり（レベル1・2）', unknown: '未調査' };
  const INFO_PARTS = [
    ['client', '現場名・施主', (c) => [c.siteName && `現場名 ${c.siteName}`, c.clientName && c.clientName + ' 様', c.clientTel, c.clientAddress].filter(Boolean).join('・'), (c) => !c.clientName && !c.siteName],
    ['building', '解体する建物', (c) => [c.siteAddress, STRUCT_S[c.structure], c.floors && c.floors + '階', num(c.floorArea) ? c.floorArea + '㎡' : '', c.builtYear && c.builtYear + '年築'].filter(Boolean).join('・'), (c) => !c.siteAddress || !num(c.floorArea)],
    ['site', '現場の条件', (c) => [c.noHeavy && '重機が入れない', c.narrowRoad && '道路が狭い', num(c.debrisM3) && `残置物${c.debrisM3}㎥`, num(c.blockM) && `ブロック塀${c.blockM}m`, num(c.concreteM2) && `土間${c.concreteM2}㎡`, num(c.trees) && `庭木${c.trees}本`].filter(Boolean).join('・') || 'とくになし', () => false],
    ['asbestos', 'アスベスト', (c) => ASB_S[c.asbestos] + (num(c.asbestosM2) ? `・${c.asbestosM2}㎡` : ''), (c) => c.asbestos === 'unknown'],
    ['contract', '請負金額・元請', (c) => [hasContract(c) ? `¥${yen(c.contractAmount)}（${c.contractTax === 'in' ? '税込' : '税抜'}）` : '', c.prime && `元請 ${c.prime}`].filter(Boolean).join('・'), (c) => !hasContract(c)],
    ['period', '工期', (c) => (c.startDate ? `${md(c.startDate)}〜${md(c.endDate) || '？'}` : '') + (c.workDays ? `・${c.workDays}日` : ''), (c) => !c.startDate || !c.endDate],
    ['waste', '廃棄物の量の見込み', (c) => [num(c.wConcrete) && `コンクリ${c.wConcrete}t`, num(c.wWood) && `木${c.wWood}t`, num(c.wAsphalt) && `アスファルト${c.wAsphalt}t`, num(c.wMixed) && `混合${c.wMixed}t`].filter(Boolean).join('・'), () => false],
    ['notes', 'メモ', (c) => String(c.notes || '').slice(0, 40), () => false],
  ];
  function renderSummary(c) {
    const box = $('#summaryOut'); if (!box) return;
    const [k] = caseStatus(c), pr = period(c), td = todos(c), done = td.filter((x) => x.done).length;
    const est = salesOf(c), disp = dispSummary(c).total, ex = expenseSummary(c).total, ls = leaseSummary(c).total, lb = laborSummary(c).total;
    const spent = Math.round(disp + ex + ls + lb), remain = est - spent, pct = est ? Math.min(100, Math.round(spent / est * 100)) : 0;
    const ms = manifestsOf(c).filter((m) => num(m.qty) > 0 && !tooHeavy(m)), last = ms.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const tt = ms.filter((m) => qUnitOf(m) === 't').reduce((a, m) => a + num(m.qty), 0);
    const map = c.siteAddress ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.siteAddress)}` : '';
    box.innerHTML = `
      <div class="stat3">${[['plan', 'これから'], ['live', '工事中'], ['done', '完了']].map(([v, l]) => `<button type="button" data-st="${v}" class="${k === v ? 'on ' + v : ''}">${l}</button>`).join('')}</div>
      <section class="card pcard" data-info="period">
        ${pr ? `<div class="pc-row"><span class="lab">工期 ${md(c.startDate)}〜${md(c.endDate)}</span><b>${pr.started ? `${pr.day}日目／${pr.total}日` : `${pr.total}日間`}</b></div>
          <div class="pbar big"><i style="width:${pr.started ? pr.pct : 0}%"></i></div>
          <div class="pc-row lab"><span>${pr.started ? '着工' : `着工まで あと${Math.round((isoDate(c.startDate) - today()) / dayMs)}日`}</span><span>${k === 'done' ? '完了' : `完了まで あと${pr.left}日`}</span></div>`
          : '<div class="pc-row"><b>工期が未定です</b><span class="lnk">入れる ›</span></div>'}
      </section>
      <div class="acts4">
        <button type="button" class="go" data-act="rec"><b>＋</b>捨てた記録</button>
        <button type="button" data-act="exp"><b>¥</b>経費</button>
        <button type="button" data-act="lab"><b>人</b>人件費</button>
        <button type="button" data-info="contract"><b>請</b>請負金額</button>
        ${map ? `<a href="${map}" target="_blank" rel="noopener"><b>地</b>地図</a>` : '<button type="button" data-info="building"><b>地</b>地図</button>'}
      </div>
      <section class="card">
        <div class="ct">やること<small>${done}／${td.length} 済み</small></div>
        <ul class="todo">${td.map((x) => { const d = dueInfo(x.due); return `<li class="${x.done ? 'done' : ''}">
          <button type="button" class="cb ${x.done ? 'on' : ''}" data-todo="${x.key}" aria-label="${esc(x.title)}を${x.done ? '未完了に戻す' : '済みにする'}"></button>
          <span class="t">${esc(x.title)}<small>${esc(x.note)}</small></span>
          ${x.done ? '<span class="bd">済み</span>' : `<span class="bd ${d.cls}">${d.label}</span>`}
          ${x.doc && !x.done ? `<button type="button" class="lnk" data-go="${x.doc}">作る ›</button>` : ''}</li>`; }).join('')}</ul>
        ${c.startDate ? '' : '<p class="hint small">工期を入れると、それぞれの期限が出ます。</p>'}
      </section>
      <section class="card tap" data-go="profit">
        <div class="ct">お金<small>今日まで ›</small></div>
        <div class="m3"><div><span>${hasContract(c) ? '請負（税抜）' : '見積（税抜）'}</span><b>¥${yen(est)}</b></div><div><span>かかった</span><b>¥${yen(spent)}</b></div><div><span>残り（見込み）</span><b class="${remain < 0 ? 'neg' : 'pos'}">${remain < 0 ? '−' : ''}¥${yen(Math.abs(remain))}</b></div></div>
        ${est ? `<div class="pbar"><i class="${pct >= 90 ? 'bad' : pct >= 70 ? 'mid' : ''}" style="width:${pct}%"></i></div><p class="lab">${hasContract(c) ? '請負金額' : '見積'}の${pct}%を使っています（処分代 ¥${yen(disp)}・人件費 ¥${yen(lb)}・経費 ¥${yen(ex)}・リース ¥${yen(ls)}）</p>` : `<p class="lab"><button type="button" class="lnk" data-info="contract">請負金額を入れる ›</button></p>`}${c.wonAt ? `<p class="lab"><button type="button" class="lnk" data-go="estimate">受注した見積書を見る ›</button></p>` : ''}
      </section>
      ${leaseCardHtml(c)}
      <section class="card tap" data-go="manifest">
        <div class="ct">処分<small>${last ? `最後：${md(last.date)} ${esc((WT[last.type] || {}).name || '')} ${qtyText(last)} ›` : 'まだ記録がありません ›'}</small></div>
        <div class="pc-row"><span class="big">${Math.round(tt * 100) / 100}t</span><span class="big">¥${yen(dispSummary(c).total)}</span></div>
      </section>
      <section class="card">
        <div class="ct">現場の情報<small>押すと直せます</small></div>
        ${c.clientTel ? `<a class="quick-call" href="tel:${esc(String(c.clientTel).replace(/[^0-9+]/g, ''))}">施主に電話する（${esc(c.clientTel)}）</a>` : ''}
        <ul class="info-list">${INFO_PARTS.map(([key, title, sum, missing]) => { const v = sum(c); const miss = missing(c); return `<li><button type="button" data-info="${key}">
          <span class="il-t">${title}${miss ? '<em>未入力あり</em>' : ''}</span><span class="il-v">${esc(v) || '<span class="mut">まだ入っていません</span>'}</span><span class="chev">›</span></button></li>`; }).join('')}</ul>
      </section>
      <div class="danger-zone"><button type="button" class="btn ghost" data-act="del">この現場を削除する</button></div>`;
  }
  function leaseCardHtml(c) {
    const it = leaseShares(c), total = Math.round(it.reduce((a, x) => a + x.cost, 0));
    const badge = (x) => { const r = x.r; if (!x.here) return x.l.end ? '<span class="bd">返却済み</span>' : '<span class="bd">ほかの現場へ移動</span>';
      if (r.state === 'soon') return `<span class="bd soon">月極まで あと${r.toSwitch}日</span>`; if (r.paidUntil) return '<span class="bd ok">月極</span>'; return '<span class="bd">日割り</span>'; };
    return `<section class="card tap" data-go="lease">
      <div class="ct">リース<small>${it.length ? `${it.filter((x) => x.here).length}台 使用中・今日まで ›` : '›'}</small></div>
      ${it.length ? `<ul class="lease-mini">${it.map((x) => `<li><span class="lm-n">${esc(x.l.name || '（名前なし）')}<small>${x.days}日${x.owner.id !== c.id ? '・移ってきた機械' : x.iv.length > 1 ? '・途中で移動' : ''}</small></span>${badge(x)}<b>¥${yen(x.cost)}</b></li>`).join('')}</ul>
        <div class="pc-row lm-total"><span>この現場のリース代</span><b>¥${yen(total)}</b></div>` : '<p class="lab">この現場で借りている機械はありません。</p>'}
      <button type="button" class="btn ghost wide lm-add" data-act="lease">＋ 借りた機械を足す</button>
    </section>`;
  }
  $('#summaryOut').addEventListener('click', (e) => {
    const c = cur(); let b;
    if ((b = e.target.closest('[data-st]'))) { c.status = b.dataset.st; if (c.status === 'done') c.doneAt = c.doneAt || todayIso(); else delete c.doneAt; save(); renderAll(); toast(`「${b.textContent}」にしました`); return; }
    if ((b = e.target.closest('[data-todo]'))) {
      c.todos = c.todos || {}; const k = b.dataset.todo;
      if (c.todos[k]) delete c.todos[k]; else c.todos[k] = todayIso();
      save(); renderAll(); try { navigator.vibrate && navigator.vibrate(10); } catch (_) { /* noop */ } return;
    }
    if ((b = e.target.closest('[data-info]'))) { editInfo(b.dataset.info); return; }
    if ((b = e.target.closest('[data-act]'))) {
      const a = b.dataset.act;
      if (a === 'rec') openRec(c.id);
      if (a === 'exp') openExp();
      if (a === 'lab') openLab();
      if (a === 'est') { go('estimate'); if (!num(c.floorArea)) openQE(); }
      if (a === 'del') $('#deleteCase').click();
      if (a === 'lease') { go('lease'); setTimeout(() => { $('#leasePreset')?.scrollIntoView({ block: 'center' }); $('#leasePreset')?.focus(); }, 80); }
      return;
    }
    if ((b = e.target.closest('[data-go]'))) { go(b.dataset.go); }
  });

  // ---------- 現場の情報：区切りごとに下から出す ----------
  let infoIdx = 0;
  function editInfo(part) {
    infoIdx = Math.max(0, INFO_PARTS.findIndex((p) => p[0] === part));
    const body = $('#infoBody'); if (caseForm.parentElement !== body) body.appendChild(caseForm);
    fillForm(caseForm, cur()); fillPrimeList(); syncChoices(); showInfo();
    $('#infoSheet').hidden = false; document.body.classList.add('sheet-open');
  }
  function showInfo() {
    const key = INFO_PARTS[infoIdx][0];
    $$('#caseForm fieldset').forEach((f) => { f.hidden = f.dataset.part !== key; });
    $('#infoTitle').textContent = INFO_PARTS[infoIdx][1];
    $('#infoStep').textContent = `現場の情報 ${infoIdx + 1}／${INFO_PARTS.length}`;
    $('#infoPrev').style.visibility = infoIdx ? 'visible' : 'hidden';
    $('#infoNext').textContent = infoIdx < INFO_PARTS.length - 1 ? `次へ：${INFO_PARTS[infoIdx + 1][1]} ›` : '完了';
    $('#infoBody').scrollTop = 0;
  }
  const closeInfo = () => { $('#infoSheet').hidden = true; document.body.classList.remove('sheet-open'); renderAll(); };
  $('#infoSheet').addEventListener('click', (e) => { if (e.target.id === 'infoSheet' || e.target.closest('[data-close]')) closeInfo(); });
  $('#infoPrev').addEventListener('click', () => { if (infoIdx > 0) { infoIdx--; showInfo(); } });
  $('#infoNext').addEventListener('click', () => { if (infoIdx < INFO_PARTS.length - 1) { infoIdx++; showInfo(); } else closeInfo(); });

  // ---------- 経費：下から出す ----------
  function openExp() {
    $('#expAmount').value = ''; $('#expMemo').value = ''; $('#expDate').value = todayIso(); expDaySync();
    $('#expSheet').hidden = false; document.body.classList.add('sheet-open'); syncChoices();
    setTimeout(() => $('#expAmount').focus(), 80);
  }
  const closeExp = () => { $('#expSheet').hidden = true; document.body.classList.remove('sheet-open'); };
  function expDaySync() {
    const v = $('#expDate').value, y = (() => { const x = today(); x.setDate(x.getDate() - 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })();
    $$('#expDay [data-d]').forEach((b) => b.classList.toggle('on', (b.dataset.d === '0' && v === todayIso()) || (b.dataset.d === '-1' && v === y)));
    const lab = $('#expDay .date'); const other = v && v !== todayIso() && v !== y;
    lab.classList.toggle('on', other); lab.firstChild.textContent = other ? md(v) : '日付を選ぶ';
  }
  $('#expSheet').addEventListener('click', (e) => {
    if (e.target.id === 'expSheet' || e.target.closest('[data-close]')) { closeExp(); return; }
    const b = e.target.closest('[data-d]'); if (!b) return;
    const x = today(); x.setDate(x.getDate() + Number(b.dataset.d));
    $('#expDate').value = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; expDaySync();
  });
  $('#expDate').addEventListener('change', expDaySync);
  $('#expOpen').addEventListener('click', openExp);


  // ---------- 人件費（現場ごとの人・1人ずつの日当・出面） ----------
  const membersOf = (c) => (Array.isArray(c.members) ? c.members : (c.members = []));
  const attendOf = (c) => (Array.isArray(c.attend) ? c.attend : (c.attend = []));
  const memberMap = (c) => new Map(membersOf(c).map((m) => [m.id, m]));
  const attAmt = (c, x, mm = memberMap(c)) => Math.round(Object.entries(x.who || {}).reduce((a, [id, f]) => a + (mm.has(id) ? num(mm.get(id).rate) * num(f) : 0), 0));
  // 出面は「変えるまで毎日くり越し」。記録は変えた日だけ持ち、日ごとの人は計算で出す。
  //  only:true の記録はその日だけ（休工・欠勤など）。日曜は休み。全員休みで「この日から」なら、そこで止まる。完了の現場は工期の終わり（なければ今日）まで。
  const addDayIso = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoOfDate(d); };
  // 人件費を数える最後の日：完了なら「完了にした日」か工期の終わり（早いほう）、それもなければ最後の出面の日
  function laborEnd(c) {
    const t = todayIso();
    if (caseStatus(c)[0] !== 'done') return t;
    const cand = [c.doneAt, c.endDate].filter((x) => x && x <= t).sort();
    if (cand.length) return cand[0];
    // 前から完了の現場（完了日なし）：最後に動きがあった日（出面・処分・経費）
    const last = [...attendOf(c), ...manifestsOf(c), ...expensesOf(c)].map((x) => x.date).filter(Boolean).sort().pop();
    return last && last < t ? last : t;
  }
  function laborDays(c) {
    const recs = attendOf(c).filter((x) => x.date).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.only ? 1 : -1)));
    if (!recs.length) return [];
    const mm = memberMap(c), end = laborEnd(c), byDate = new Map();
    recs.forEach((r) => { const l = byDate.get(r.date) || []; l.push(r); byDate.set(r.date, l); });
    const out = []; let carry = null, guard = 0;
    for (let d = recs[0].date; d <= end && guard < 3700; d = addDayIso(d, 1), guard++) {
      const rs = byDate.get(d) || [], from = rs.filter((r) => !r.only).pop(), only = rs.filter((r) => r.only).pop();
      if (from) carry = from;
      let src = only || (from ? from : null);
      if (!src) { if (!carry || new Date(d + 'T00:00:00').getDay() === 0) continue; src = carry; }
      const who = Object.entries(src.who || {}).filter(([id, f]) => mm.has(id) && num(f) > 0);
      if (!who.length) continue;
      const amt = who.reduce((a, [id, f]) => a + num(mm.get(id).rate) * num(f), 0);
      out.push({ date: d, src: src.id, auto: src.date !== d, who: Object.fromEntries(who), amt, md: who.reduce((a, [, f]) => a + num(f), 0) });
    }
    return out;
  }
  // その日の人（記録がなければ、くり越しの人）
  function crewOn(c, date) {
    const recs = attendOf(c).filter((x) => x.date && x.date <= date && !x.only).sort((a, b) => (a.date < b.date ? 1 : -1));
    return recs[0] ? { ...recs[0].who } : null;
  }
  function laborSummary(c) {
    const mm = memberMap(c), byPerson = {}; let total = 0, mandays = 0;
    const days = laborDays(c);
    days.forEach((x) => Object.entries(x.who).forEach(([id, f]) => {
      const a = num(mm.get(id).rate) * num(f);
      byPerson[id] = byPerson[id] || { days: 0, amt: 0 }; byPerson[id].days += num(f); byPerson[id].amt += a; total += a; mandays += num(f);
    }));
    const t = days.find((x) => x.date === todayIso());
    return { byPerson, total: Math.round(total), mandays, count: days.length, days, today: t ? { n: Object.keys(t.who).length, amt: Math.round(t.amt), who: t.who } : null };
  }
  const nTxt = (v) => String(Math.round(num(v) * 10) / 10);
  const fTxt = (f) => (num(f) === 0.5 ? '半日' : `${nTxt(f)}日`);
  // ほかの現場に入ったことがある人（名前ごとに一番新しい日当）
  function otherPeople(c) {
    const have = new Set(membersOf(c).map((m) => m.name.trim())), out = new Map();
    state.cases.forEach((x) => { if (x.id !== c.id) membersOf(x).forEach((m) => { const n = String(m.name || '').trim(); if (n && !have.has(n)) out.set(n, m.rate); }); });
    return [...out.entries()];
  }
  function addMember(c, name, rate) {
    const m = { id: uid(), name: String(name || '').trim(), rate: rate === '' || rate == null ? num(state.settings.cLabor) : num(rate) };
    membersOf(c).push(m); return m;
  }
  function memberHtml(c, sum) {
    const ms = membersOf(c), others = otherPeople(c);
    return `<ul class="mem-list">${ms.map((m) => { const p = sum.byPerson[m.id]; return `<li data-pid="${m.id}">
        <input class="mem-name" data-mf="name" value="${esc(m.name)}" placeholder="名前" aria-label="名前">
        <label class="mem-rate"><span>日当</span><input type="number" inputmode="numeric" min="0" data-mf="rate" value="${esc(m.rate)}" aria-label="${esc(m.name)}の日当"><span>円</span></label>
        <span class="mem-sum">${p ? `${nTxt(p.days)}日・¥${yen(p.amt)}` : 'まだ0日'}</span>
        <button type="button" class="x small-x" data-pdel="${m.id}" aria-label="${esc(m.name)}を外す"></button></li>`; }).join('') || '<li class="empty-row">まだ人が入っていません。下の「＋ 人を足す」から名前と日当を入れてください。</li>'}</ul>
      <div class="mem-add"><input id="memName" placeholder="名前（例 田中）" aria-label="足す人の名前"><label class="mem-rate"><span>日当</span><input id="memRate" type="number" inputmode="numeric" min="0" placeholder="${esc(state.settings.cLabor)}" aria-label="足す人の日当"><span>円</span></label><button type="button" class="btn ghost" data-padd>＋ 人を足す</button></div>
      ${others.length ? `<div class="sec-label">ほかの現場に入った人（押すと足す）</div><div class="choice">${others.map(([n, r]) => `<button type="button" class="cbtn" data-pcopy="${esc(n)}" data-rate="${esc(r)}">${esc(n)}<small>¥${yen(r)}</small></button>`).join('')}</div>` : ''}`;
  }
  function renderLabor(c) {
    const box = $('#laborList'); if (!box) return;
    const sum = laborSummary(c), mm = memberMap(c), names = (who) => Object.entries(who || {}).filter(([id, f]) => mm.has(id) && num(f)).map(([id, f]) => `${esc(mm.get(id).name || '（名前なし）')}${num(f) === 1 ? '' : `（${fTxt(f)}）`}`).join('・');
    const now = crewOn(c, todayIso()), nowAmt = now ? attAmt(c, { who: now }, mm) : 0, stopped = now && !Object.values(now).some((f) => num(f) > 0);
    const done = caseStatus(c)[0] === 'done';
    // 記録ごとに、その記録で数えた日をまとめる
    const groups = attendOf(c).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).map((r) => {
      const ds = sum.days.filter((x) => x.src === r.id), amt = ds.reduce((a, x) => a + x.amt, 0);
      const last = ds.length ? ds[ds.length - 1].date : r.date;
      return { r, ds, amt, last };
    });
    box.innerHTML = `
      <section class="card lab-now ${now && !stopped && !done ? 'on' : ''}">
        <div class="ct">今の人<small>${now && !stopped && !done ? '変えるまで毎日自動で足します（日曜は休み）' : done ? '完了した現場なので止まっています' : stopped ? '止まっています' : 'まだ出面がありません'}</small></div>
        ${now && !stopped && !done && c.endDate && c.endDate < todayIso() ? `<p class="ln-warn">工期の終わり（${md(c.endDate)}）を過ぎても毎日足しています。工事が終わっていたら「出面をつける」で全員休み（この日から）にするか、現場を完了にしてください。</p>` : ''}
        ${now && !stopped && !done ? `<p class="ln-who">${names(now)}</p><p class="ln-amt">1日あたり <b>¥${yen(nowAmt)}</b>${sum.today ? `<span>今日の分も入っています</span>` : ''}</p>` : '<p class="hint">「＋ 出面をつける」で入る人を選ぶと、その日から毎日自動で人件費を足していきます。</p>'}
        <div class="ln-total"><span>今日までの人件費（${nTxt(sum.mandays)}人工・${sum.count}日）</span><b>¥${yen(sum.total)}</b></div>
      </section>
      <section class="card"><div class="ct">この現場の人<small>${membersOf(c).length}人・日当を直すとすぐ計算し直します</small></div>${memberHtml(c, sum)}</section>
      <h2>出面の記録</h2>
      <ul class="rows lab-rows">${groups.map(({ r, ds, amt, last }) => `<li class="lab-row">
        <div class="lr-main"><b>${r.only ? `${md(r.date)}だけ` : ds.length > 1 ? `${md(r.date)}〜${last === todayIso() ? '今日' : md(last)}` : md(r.date)}</b>
          <small>${names(r.who) || (r.only ? '休み（この日だけ）' : 'ここから止める（全員休み）')}${!r.only && ds.length ? `・${ds.length}日` : ''}</small></div>
        <b class="lr-amt">¥${yen(amt)}</b>
        <span class="lr-btns"><button type="button" class="btn ghost small" data-attedit="${r.id}">直す</button><button type="button" class="btn ghost small" data-attdel="${r.id}">削除</button></span></li>`).join('') || '<li class="empty-row">まだ出面がありません。</li>'}</ul>`;
  }
  // 出面のシート（日付を選ぶと、その日の出面があれば直す）
  let att = null;
  const isoOfDate = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  function loadAtt(date) {
    const c = cur(), ex = attendOf(c).filter((x) => x.date === date).sort((a, b) => (a.only ? -1 : 1))[0];
    if (ex) { att = { id: ex.id, date, who: { ...ex.who }, only: !!ex.only }; return; }
    const carry = crewOn(c, date), who = {};
    membersOf(c).forEach((m) => { who[m.id] = carry ? num(carry[m.id]) : 1; });
    att = { id: null, date, who, only: false };
  }
  function openLab(date) {
    loadAtt(date || todayIso());
    $('#labSheet').hidden = false; document.body.classList.add('sheet-open'); renderLabSheet();
  }
  const closeLab = () => { $('#labSheet').hidden = true; document.body.classList.remove('sheet-open'); };
  function renderLabSheet() {
    const c = cur(), y = (() => { const x = today(); x.setDate(x.getDate() - 1); return isoOfDate(x); })(), other = att.date !== todayIso() && att.date !== y;
    $('#labBody').innerHTML = `
      <div class="field"><div class="flabel"><i>1</i>いつ？${att.id ? '<small>（この日の出面を直します）</small>' : ''}</div><div class="choice">
        <button type="button" class="cbtn ${att.date === todayIso() ? 'on' : ''}" data-lday="0">今日</button><button type="button" class="cbtn ${att.date === y ? 'on' : ''}" data-lday="-1">昨日</button>
        <label class="cbtn date ${other ? 'on' : ''}">${other ? md(att.date) : '日付を選ぶ'}<input type="date" id="labDate" value="${esc(att.date)}"></label></div></div>
      <div class="field"><div class="flabel"><i>2</i>いつまで？</div><div class="choice">
        <button type="button" class="cbtn ${att.only ? '' : 'on'}" data-aonly="0">この日から毎日<small>変えるまで自動で足す</small></button>
        <button type="button" class="cbtn ${att.only ? 'on' : ''}" data-aonly="1">この日だけ<small>休み・欠勤・応援など</small></button></div></div>
      <div class="field"><div class="flabel"><i>3</i>だれが入る？<small>押すたびに 1日 → 半日 → 休み</small></div>
        ${membersOf(c).length ? `<div class="att-grid">${membersOf(c).map((m) => { const f = num(att.who[m.id]); return `<button type="button" class="att ${f === 1 ? 'on' : f ? 'half' : ''}" data-aw="${m.id}"><b>${esc(m.name || '（名前なし）')}</b><small>${f ? fTxt(f) : '休み'}・¥${yen(m.rate)}</small></button>`; }).join('')}</div>
          <div class="att-quick"><button type="button" class="link" data-aall="1">全員 1日</button><button type="button" class="link" data-aall="0">全員 休み</button></div>` : '<p class="hint">まだこの現場の人がいません。下で名前と日当を入れて足してください。</p>'}
        <div class="mem-add"><input id="labNewName" placeholder="人を足す（名前）" aria-label="足す人の名前"><label class="mem-rate"><span>日当</span><input id="labNewRate" type="number" inputmode="numeric" min="0" placeholder="${esc(state.settings.cLabor)}" aria-label="足す人の日当"><span>円</span></label><button type="button" class="btn ghost" data-anew>＋</button></div>
      </div>`;
    labCalc();
  }
  function labCalc() {
    const c = cur(), ppl = Object.values(att.who).filter((f) => num(f) > 0).length, md2 = Object.values(att.who).reduce((a, f) => a + num(f), 0);
    $('#labCalc').innerHTML = `${ppl}人（${nTxt(md2)}人工）<b>¥${yen(attAmt(c, att))}</b>`;
  }
  $('#labSheet').addEventListener('click', (e) => {
    if (e.target.id === 'labSheet' || e.target.closest('[data-close]')) { closeLab(); return; }
    const c = cur(); let b;
    if ((b = e.target.closest('[data-aw]'))) { const id = b.dataset.aw, f = num(att.who[id]); att.who[id] = f === 1 ? 0.5 : f === 0.5 ? 0 : 1; }
    else if ((b = e.target.closest('[data-aonly]'))) att.only = b.dataset.aonly === '1';
    else if ((b = e.target.closest('[data-aall]'))) membersOf(c).forEach((m) => { att.who[m.id] = num(b.dataset.aall); });
    else if ((b = e.target.closest('[data-lday]'))) { const x = today(); x.setDate(x.getDate() + Number(b.dataset.lday)); const w = att; loadAtt(isoOfDate(x)); if (!att.id && !w.id) { att.who = w.who; att.only = w.only; } }
    else if (e.target.closest('[data-anew]')) {
      const n = $('#labNewName').value.trim(); if (!n) { $('#labNewName').focus(); return; }
      const m = addMember(c, n, $('#labNewRate').value); att.who[m.id] = 1; save(); renderLabor(c);
    } else return;
    renderLabSheet();
  });
  $('#labSheet').addEventListener('change', (e) => { if (e.target.id === 'labDate' && e.target.value) { const w = att; loadAtt(e.target.value); if (!att.id && !w.id) { att.who = w.who; att.only = w.only; } renderLabSheet(); } });
  $('#labSubmit').addEventListener('click', () => {
    const c = cur(), who = {}; Object.entries(att.who).forEach(([id, f]) => { if (num(f) > 0) who[id] = num(f); });
    const n = Object.keys(who).length;
    if (!n && !attendOf(c).some((x) => x.date <= att.date && !x.only)) { toast('入る人を選んでください'); return; }
    const ex = att.id ? attendOf(c).find((x) => x.id === att.id) : attendOf(c).find((x) => x.date === att.date && !!x.only === att.only);
    if (ex) Object.assign(ex, { who, date: att.date, only: att.only }); else attendOf(c).push({ id: uid(), date: att.date, who, only: att.only });
    save(); renderAll(); closeLab();
    const amt = attAmt(c, { who });
    toast(!n ? (att.only ? `${md(att.date)}は休みにしました` : `${md(att.date)}から人件費を止めました`)
      : att.only ? `${md(att.date)}だけ ${n}人 ¥${yen(amt)}` : `${md(att.date)}から毎日 ${n}人 ¥${yen(amt)}/日 で足していきます`);
  });
  $('#labOpen').addEventListener('click', () => openLab());
  const labDelArmed = {};
  $('#laborList').addEventListener('click', (e) => {
    const c = cur(); let b;
    if ((b = e.target.closest('[data-attedit]'))) { const x = attendOf(c).find((y) => y.id === b.dataset.attedit); if (x) { openLab(x.date); att = { id: x.id, date: x.date, who: { ...x.who }, only: !!x.only }; renderLabSheet(); } return; }
    if ((b = e.target.closest('[data-padd]'))) { const n = $('#memName').value.trim(); if (!n) { $('#memName').focus(); return; } addMember(c, n, $('#memRate').value); save(); renderAll(); toast(`${n}さんを足しました`); return; }
    if ((b = e.target.closest('[data-pcopy]'))) { addMember(c, b.dataset.pcopy, b.dataset.rate); save(); renderAll(); toast(`${b.dataset.pcopy}さんを足しました`); return; }
    const del = (key, id, fn) => {
      if (!labDelArmed[key]) { b.textContent !== '' && (b.dataset.old = b.textContent); b.classList.add('armed'); if (b.textContent) b.textContent = 'もう一度'; labDelArmed[key] = setTimeout(() => { b.classList.remove('armed'); if (b.dataset.old) b.textContent = b.dataset.old; delete labDelArmed[key]; }, 3000); toast('もう一度押すと消します'); return; }
      clearTimeout(labDelArmed[key]); delete labDelArmed[key]; fn(); save(); renderAll();
    };
    if ((b = e.target.closest('[data-attdel]'))) { const id = b.dataset.attdel; del('a' + id, id, () => { c.attend = attendOf(c).filter((x) => x.id !== id); }); return; }
    if ((b = e.target.closest('[data-pdel]'))) {
      const id = b.dataset.pdel, p = laborSummary(c).byPerson[id];
      if (p) { toast(`出面に${nTxt(p.days)}日入っているので外せません。先に出面から外してください`); return; }
      del('p' + id, id, () => { c.members = membersOf(c).filter((m) => m.id !== id); });
    }
  });
  // 名前・日当はいつでも直せる（日当を変えると、その人の今までの出面も新しい日当で計算）
  $('#laborList').addEventListener('change', (e) => {
    const f = e.target.dataset.mf; if (!f) return; const c = cur(), m = membersOf(c).find((x) => x.id === e.target.closest('[data-pid]').dataset.pid); if (!m) return;
    m[f] = f === 'rate' ? Math.max(0, num(e.target.value)) : e.target.value.trim(); save(); renderAll();
    if (f === 'rate') toast(`${m.name || 'この人'}の日当を¥${yen(m.rate)}にしました（今までの出面も計算し直し）`);
  });

  // ---------- 見積（現場とは別の一覧） ----------
  let quoteFilter = 'open', qPricesOpen = false;
  const UNIT_KEYS = [['pWood', '木造'], ['pSteel', '鉄骨造'], ['pRc', 'RC造'], ['pSrc', 'SRC造']];
  const qArmed = {};
  const armTwice = (key, b, label) => {
    if (qArmed[key]) { clearTimeout(qArmed[key]); delete qArmed[key]; return true; }
    const old = b.textContent; b.textContent = label; qArmed[key] = setTimeout(() => { b.textContent = old; delete qArmed[key]; }, 3000); return false;
  };
  const qName = (c) => (c.clientName ? c.clientName + '様邸' : 'お客さん未入力の見積');
  const qBuilding = (c) => [c.siteAddress, STRUCT_S[c.structure], c.floors && c.floors + '階', num(c.floorArea) ? c.floorArea + '㎡' : ''].filter(Boolean).join('・');
  function renderQuotes() {
    const box = $('#quotesOut'); if (!box) return;
    const qs = state.cases.filter(isQuote), won = state.cases.filter((c) => !c.quote && c.wonAt);
    const open = qs.filter((c) => c.quote !== 'lost'), lost = qs.filter((c) => c.quote === 'lost');
    const pick = { open, won, lost }[quoteFilter] || open;
    const tot = (c) => (num(c.floorArea) ? calcEstimate(c, state.settings).total : 0);
    const list = pick.slice().sort((a, b) => String(b.wonAt || b.createdAt || '').localeCompare(String(a.wonAt || a.createdAt || '')));
    box.innerHTML = `
      <h1 class="q-title">見積</h1>
      <p class="hint">現場を作らずに見積だけ作れます。決まったら「受注 → 現場にする」で現場の一覧へ移ります。</p>
      <button type="button" class="btn go big wide" data-qnew>＋ 新しい見積を作る</button>
      <details class="card fold q-prices" ${qPricesOpen ? 'open' : ''}><summary>坪単価（見積の基本）<small>${UNIT_KEYS.map(([k, l]) => `${l} ¥${yen(state.settings[k])}`).join('・')}</small></summary>
        <div class="disp-grid">${UNIT_KEYS.map(([k, l]) => `<label>${l}（円/坪）<input type="number" min="0" inputmode="numeric" data-pp="${k}" value="${esc(state.settings[k] ?? '')}"></label>`).join('')}</div>
        <p class="hint">ここを変えると、これから作る見積と、坪単価を変えていない見積の金額が変わります。1件だけ変えたいときは、その見積の「かんたん見積もり入力」で変えてください。</p></details>
      <div class="htabs">${[['open', '見積中', open.length], ['won', '受注', won.length], ['lost', '失注', lost.length]].map(([k, l, n]) => `<button type="button" data-qf="${k}" class="${k === quoteFilter ? 'on' : ''}">${l}<em>${n}</em></button>`).join('')}</div>
      ${quoteFilter === 'open' && open.length ? `<p class="sec-label">見積中 ${open.length}件・合計 ¥${yen(open.reduce((a, c) => a + tot(c), 0))}（税込）</p>` : ''}
      <ul class="rows site-rows">${list.map((c) => { const t = tot(c); return `<li><button type="button" class="row" data-qopen="${c.id}"><span class="dot ${c.quote === 'lost' ? 'done' : c.quote ? 'plan' : 'live'}"></span>
        <span class="r-main"><span class="r-title">${esc(qName(c))}</span><span class="r-sub">${esc(qBuilding(c) || '建物はまだ')}</span>
        <span class="rchips"><span class="rc ${t ? '' : 'soon'}">${t ? `¥${yen(t)}（税込）` : '金額まだ'}</span><span class="rc">${md(String(c.createdAt || '').slice(0, 10))} 作成</span>${c.wonAt ? `<span class="rc">${md(c.wonAt)} 受注</span>` : ''}</span></span>
        <span class="chev">›</span></button></li>`; }).join('') || `<li class="empty-row">${{ open: '見積中のものはありません。「＋ 新しい見積を作る」から作れます。', won: '受注した見積はまだありません。', lost: '失注した見積はありません。' }[quoteFilter]}</li>`}</ul>`;
  }
  $('#quotesOut').addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('q-prices')) qPricesOpen = e.target.open; }, true);
  $('#quotesOut').addEventListener('change', (e) => {
    const k = e.target.dataset.pp; if (!k) return;
    state.settings[k] = Math.max(0, num(e.target.value)); save(); fillForm(settingsForm, state.settings); renderAll();
    toast(`${UNIT_KEYS.find((x) => x[0] === k)[1]}の坪単価を¥${yen(state.settings[k])}にしました`);
  });
  function openQuote(id) {
    state.currentId = id; save(); fillForm(caseForm, cur()); renderAll(); go('estimate');
  }
  $('#quotesOut').addEventListener('click', (e) => {
    let b;
    if ((b = e.target.closest('[data-qf]'))) { quoteFilter = b.dataset.qf; renderQuotes(); return; }
    if (e.target.closest('[data-qnew]')) {
      const c = Object.assign(newCase(), { quote: 'open' }); state.cases.unshift(c);
      openQuote(c.id); editInfo('client'); toast('新しい見積を作りました。お客さんの名前から入れてください'); return;
    }
    if ((b = e.target.closest('[data-qopen]'))) { const c = state.cases.find((x) => x.id === b.dataset.qopen); if (!c) return; if (c.quote) openQuote(c.id); else openCase(c.id, 'summary'); }
  });
  function quoteHeadHtml(c) {
    const lost = c.quote === 'lost';
    return `<button type="button" class="back" data-qback>‹ 見積の一覧</button>
      <h1 class="site-name">${esc(qName(c))} <span class="chip ${lost ? 'late' : 'soon'}">${lost ? '失注' : '見積中'}</span></h1>
      <div class="q-info">
        <button type="button" data-qinfo="client"><span>お客さん</span><b>${esc([c.clientName && c.clientName + ' 様', c.clientTel].filter(Boolean).join('・') || '入れる ›')}</b></button>
        <button type="button" data-qinfo="building"><span>建物</span><b>${esc(qBuilding(c) || '入れる ›')}</b></button>
      </div>
      <div class="q-acts">
        ${lost ? '' : '<button type="button" class="btn go" data-qwin>受注 → 現場にする</button>'}
        <button type="button" class="btn ghost" data-qlost>${lost ? '見積中に戻す' : '失注にする'}</button>
        <button type="button" class="btn ghost" data-qdel>削除</button>
      </div>`;
  }
  function quoteHeadClick(e) {
    const c = cur(); if (!isQuote(c)) return false; let b;
    if (e.target.closest('[data-qback]')) { setSection('quote'); return true; }
    if ((b = e.target.closest('[data-qinfo]'))) { editInfo(b.dataset.qinfo); return true; }
    if ((b = e.target.closest('[data-qwin]'))) {
      if (!armTwice('win' + c.id, b, 'もう一度押すと現場にします')) return true;
      delete c.quote; c.wonAt = todayIso(); delete c.status; delete c.doneAt;
      if (!hasContract(c) && num(c.floorArea)) { c.contractAmount = String(calcEstimate(c, state.settings).net); c.contractTax = 'ex'; }
      save(); renderAll(); openCase(c.id, 'summary'); toast(`「${caseName(c)}」を現場にしました。工期を入れてください`); return true;
    }
    if (e.target.closest('[data-qlost]')) { c.quote = c.quote === 'lost' ? 'open' : 'lost'; save(); renderAll(); toast(c.quote === 'lost' ? '失注にしました' : '見積中に戻しました'); return true; }
    if ((b = e.target.closest('[data-qdel]'))) {
      if (!armTwice('del' + c.id, b, 'もう一度押すと削除')) return true;
      trashAdd(c); state.cases = state.cases.filter((x) => x.id !== c.id);
      if (!state.cases.length) state.cases.push(newCase());
      state.currentId = (sitesOnly()[0] || state.cases[0]).id; save(); fillForm(caseForm, cur()); renderAll(); setSection('quote'); toast('見積を削除しました（設定の「消した現場」から30日間戻せます）'); return true;
    }
    return false;
  }
  // ---------- 見積：原価と提案単価を分けて見る・直す（履歴つき） ----------
  function renderEstPanel(c, s, e) {
    const box = $('#estPanel'); if (!box) return;
    if (!num(c.floorArea)) { box.innerHTML = '<div class="card est-empty"><b>まず「かんたん見積もり入力」で建物と面積を入れてください。</b></div>'; return; }
    const r = calcCost(c, s), profit = e.net - r.cost, mg = e.net ? profit / e.net * 100 : 0;
    const cls = mg >= r.target ? 'good' : mg >= r.target - 10 ? 'mid' : 'bad';
    const hist = (c.estHistory || []).slice(-8).reverse();
    box.innerHTML = `
      <div class="est-sum ${cls}"><div><span>見積（税抜）</span><b>¥${yen(e.net)}</b></div><div><span>原価</span><b>¥${yen(r.cost)}</b></div><div><span>粗利</span><b>${profit < 0 ? '−' : ''}¥${yen(Math.abs(profit))}<small>（${mg.toFixed(1)}%）</small></b></div></div>
      <details class="card fold est-adj" ${e.lines.some((l) => l.adjusted) ? 'open' : ''}>
        <summary>明細の単価を変える（提案単価）${e.lines.some((l) => l.adjusted) ? '<span class="chip soon">変更あり</span>' : ''}</summary>
        <p class="hint">空欄なら自動の単価です。数字を入れるとその単価で見積書を作ります（原価は変わりません）。</p>
        <ul class="adj-list">${e.lines.map((l) => `<li><div class="adj-name">${esc(l.name)}<small>${l.u === '式' ? '一式' : `${l.qty.toLocaleString('ja-JP')}${l.u}`}・自動 ¥${yen(l.auto)}${l.u === '式' ? '' : `/${l.u}`}</small></div>
          <label class="adj-in"><span>¥</span><input type="number" inputmode="numeric" min="0" data-adj="${l.key}" value="${l.adjusted ? esc(c.estAdj[l.key]) : ''}" placeholder="${yen(l.auto)}" aria-label="${esc(l.name)}の提案単価"></label>
          ${l.adjusted ? `<button type="button" class="link" data-adjreset="${l.key}">自動に戻す</button>` : ''}</li>`).join('')}</ul>
        ${hist.length ? `<div class="adj-hist"><div class="sec-label">変更の履歴</div><ul>${hist.map((h) => `<li>${md(h.at.slice(0, 10))} ${esc(h.name)}：${h.from == null ? '自動' : '¥' + yen(h.from)} → ${h.to == null ? '自動' : '¥' + yen(h.to)}</li>`).join('')}</ul></div>` : ''}
      </details>`;
  }
  function setAdj(key, val) {
    const c = cur(), e = calcEstimate(c, state.settings), line = e.lines.find((l) => l.key === key) || { name: key };
    c.estAdj = c.estAdj || {}; const before = c.estAdj[key] === undefined || c.estAdj[key] === '' ? null : num(c.estAdj[key]);
    const after = val === '' || val == null ? null : Math.max(0, num(val));
    if (before === after) return;
    if (after == null) delete c.estAdj[key]; else c.estAdj[key] = after;
    c.estHistory = (c.estHistory || []).concat({ id: uid(), at: new Date().toISOString(), key, name: line.name.replace(/（.*$/, ''), from: before, to: after }).slice(-50);
    save(); renderAll();
  }
  $('#estPanel').addEventListener('change', (e) => { const k = e.target.dataset.adj; if (k) setAdj(k, e.target.value.trim()); });
  $('#estPanel').addEventListener('click', (e) => { const b = e.target.closest('[data-adjreset]'); if (b) setAdj(b.dataset.adjreset, ''); });

  // ---------- 見積書を Excel で ----------
  function estimateXlsx(c, s) {
    const e = calcEstimate(c, s), r = calcCost(c, s), issued = new Date(c.createdAt || Date.now());
    const valid = new Date(issued); valid.setDate(valid.getDate() + num(s.validDays || 30));
    const d = (x) => `${x.getFullYear()}年${x.getMonth() + 1}月${x.getDate()}日`;
    const T = (v, st) => ({ v, s: st });
    const rows = [
      [T('御見積書', 1)], [],
      [T(`${c.clientName || ''} 様`, 8), null, null, T(`No. ${c.estimateNo || ''}`, 0)],
      [T('下記の通りお見積り申し上げます。', 7), null, null, T(d(issued), 0)],
      [T('御見積金額（税込）', 8), T(e.total, 10)], [],
      [T('工事名', 6), T(`${c.clientName || ''}様邸 解体工事`, 3), null, T(s.name || '', 8)],
      [T('工事場所', 6), T(c.siteAddress || '', 3), null, T(s.address || '', 0)],
      [T('工期', 6), T(`${fmtIso(c.startDate) || '別途協議'} 〜 ${fmtIso(c.endDate) || ''}`, 3), null, T(s.tel ? `TEL ${s.tel}` : '', 0)],
      [T('有効期限', 6), T(d(valid), 3)], [],
      [T('項目', 2), T('数量', 2), T('単位', 2), T('単価', 2), T('金額', 2)],
      ...e.lines.map((l) => [T(l.name + (l.note ? `（${l.note}）` : ''), 3), T(l.u === '式' ? 1 : l.qty, 11), T(l.u, 3), T(l.u === '式' ? '' : Math.round(l.price), 4), T(Math.round(l.amount), 4)]),
      [T('', 3), T('', 3), T('', 3), T('小計（税抜）', 6), T(e.net, 5)],
      [T('', 3), T('', 3), T('', 3), T('消費税（10%）', 6), T(e.tax, 5)],
      [T('', 3), T('', 3), T('', 3), T('合計（税込）', 6), T(e.total, 5)], [],
      [T('備考', 8)],
      [T('・産業廃棄物は分別解体のうえ、許可業者にて適正に処理し、マニフェストで管理いたします。', 7)],
      [T(`・アスベスト事前調査結果：${ASB[c.asbestos] || ''}`, 7)],
      [T('・地中埋設物（浄化槽・ガラ等）が発見された場合は別途お見積りとなります。', 7)],
      ...String(c.notes || '').split('\n').filter(Boolean).map((x) => [T('・' + x, 7)]),
    ];
    const n = rows.length;
    const merges = ['A1:E1', 'B5:D5', 'B7:C7', 'B8:C8', 'B9:C9', 'B10:C10', 'D7:E7', 'D8:E8', 'D9:E9'];
    for (let i = n - 4 - String(c.notes || '').split('\n').filter(Boolean).length; i <= n; i++) merges.push(`A${i}:E${i}`);
    const cost = [
      [T('原価の内訳（社内用）', 1)], [],
      [T('項目', 2), T('内訳', 2), T('金額', 2)],
      ...r.rows.map((x) => [T(x.name, 3), T(x.detail, 3), T(Math.round(x.amount), 4)]),
      [T('原価 合計', 6), T('', 3), T(r.cost, 5)],
      [T('見積（税抜）', 6), T('', 3), T(e.net, 5)],
      [T('粗利', 6), T(`${(e.net ? (e.net - r.cost) / e.net * 100 : 0).toFixed(1)}%`, 3), T(e.net - r.cost, 5)],
    ];
    return KJXlsx.build([{ name: '御見積書', cols: [44, 10, 8, 14, 16], rows, merges: merges.filter((m, i, a) => a.indexOf(m) === i), heights: { 0: 32 } }, { name: '原価（社内用）', cols: [34, 52, 16], rows: cost, merges: ['A1:C1'], heights: { 0: 32 } }]);
  }
  if (!window.KJXlsx) $('#xlsxBtn').hidden = true;
  $('#xlsxBtn').addEventListener('click', () => {
    if (!window.KJXlsx) { toast('この画面ではExcelを作れません'); return; }
    const c = cur(); if (!num(c.floorArea)) { toast('先に延床面積を入れてください'); return; }
    const blob = estimateXlsx(c, state.settings), name = `見積書_${(c.clientName || '現場').replace(/[\\/:*?"<>|\s]/g, '')}様邸.xlsx`;
    const file = typeof File === 'function' ? new File([blob], name, { type: blob.type }) : null;
    const dl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast('Excelを保存しました（2枚目は社内用の原価）'); };
    // スマホは共有（LINE・メール・ファイルに保存）、パソコンはダウンロード
    if (file && navigator.maxTouchPoints > 1 && navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: name }).catch((err) => { if (err && err.name !== 'AbortError') dl(); });
    else dl();
  });

  // ---------- かんたん見積もり入力（押して選ぶ） ----------
  const qeChip = (attr, v, label, on) => `<button type="button" class="cbtn ${on ? 'on' : ''}" data-${attr}="${esc(String(v))}">${label}</button>`;
  const stepper = (attr, v, unit, min = 0) => `<span class="stepper"><button type="button" data-${attr}="-1" data-min="${min}" aria-label="減らす">−</button><b>${v}<small>${unit}</small></b><button type="button" data-${attr}="1" aria-label="増やす">＋</button></span>`;
  const QE_MODS = [['debrisM3', '残置物', '㎥'], ['blockM', 'ブロック塀', 'm'], ['concreteM2', '土間コンクリート', '㎡'], ['trees', '庭木', '本']];
  function openQE() { const c = cur(); c.qeOn = c.qeOn || {}; QE_MODS.forEach(([k]) => { if (num(c[k]) > 0) c.qeOn[k] = true; }); $('#qeSheet').hidden = false; document.body.classList.add('sheet-open'); renderQE(); }
  const closeQE = () => { $('#qeSheet').hidden = true; document.body.classList.remove('sheet-open'); renderAll(); };
  function renderQE() {
    const c = cur(), area = num(c.floorArea), tsubo = area * 0.3025, crew = c.crew || {}, on = c.qeOn || {};
    const plan = planOf(c);
    const handAuto = handAutoOf(c, state.settings);
    $('#qeBody').innerHTML = `
      <div class="field"><div class="flabel"><i>1</i>建物</div>
        <div class="qe-lab">構造</div><div class="choice">${Object.entries({ wood: '木造', steel: '鉄骨造（S造）', rc: 'RC造', src: 'SRC造' }).map(([k, l]) => qeChip('qstruct', k, l, c.structure === k)).join('')}</div>
        ${(() => { const base = num(state.settings[{ wood: 'pWood', steel: 'pSteel', rc: 'pRc', src: 'pSrc' }[c.structure]]), adj = c.estAdj && c.estAdj.body !== undefined && c.estAdj.body !== '' && c.estAdj.body !== null;
          return `<div class="qe-lab">坪単価 <small>（${STRUCT_S[c.structure]}の基本 ¥${yen(base)}）</small>${adj ? ' <button type="button" class="link" data-qunitreset>基本に戻す</button>' : ''}</div>
          <label class="qe-unit"><input type="number" inputmode="numeric" min="0" data-qunit value="${adj ? esc(c.estAdj.body) : ''}" placeholder="${base}" aria-label="この見積の坪単価"><span>円/坪</span></label>`; })()}
        <div class="qe-lab">用途</div><div class="choice">${USES.map((u) => qeChip('quse', u, u, (c.use || '') === u || (u === '専用住宅' && c.use === '住宅'))).join('')}</div>
        <div class="qe-row"><div><div class="qe-lab">階数</div>${stepper('qfloors', num(c.floors) || 1, '階', 1)}</div>
          <div><div class="qe-lab">高さ（なくてもOK）</div><label class="qe-unit"><input type="number" inputmode="decimal" min="0" step="0.1" data-qf="height" value="${esc(c.height || '')}" placeholder="0"><span>m</span></label></div></div>
        <div class="qe-lab">延床面積 <b id="qeArea" class="qe-area">${area ? `${(Math.round(tsubo * 10) / 10)}坪（${area}㎡）` : '未入力'}</b></div>
        <input type="range" class="qe-range" min="1" max="300" step="1" data-qf="tsubo" value="${Math.max(1, Math.round(tsubo) || 30)}" aria-label="延床面積（坪）">
        <label class="qe-unit"><input type="number" inputmode="decimal" min="0" step="0.01" data-qf="floorArea" value="${esc(c.floorArea || '')}" placeholder="例 99"><span>㎡</span></label>
      </div>
      <div class="field"><div class="flabel"><i>2</i>重機（1日あたり）</div>
        ${c.noHeavy ? '<p class="hint">「手壊し」がONなので、重機は使わない計算です。</p>' : `${(c.machines || []).map((m) => `<div class="mrow-q" data-mid="${m.id}">
          <div class="mq-top"><b>重機</b><button type="button" class="x small-x" data-mdel="${m.id}" aria-label="この重機を消す"></button></div>
          <div class="qe-lab">機種（バケット容量）</div><div class="choice">${M_SIZES.map((z) => qeChip('msize', z, `${z}㎥`, m.size === z)).join('')}</div>
          <div class="qe-lab">アタッチメント</div><div class="choice">${Object.entries(ATTACH).map(([k, l]) => qeChip('mattach', k, l, m.attach === k)).join('')}</div>
          <div class="qe-row"><div><div class="qe-lab">台数</div>${stepper('mcount', num(m.count), '台', 1)}</div><div><div class="qe-lab">オペレーター</div>${stepper('mops', num(m.ops), '人')}</div></div>
        </div>`).join('')}
        <button type="button" class="btn ghost wide" data-madd>＋ 重機を追加</button>
        ${(c.machines || []).length ? '' : '<p class="hint small">重機を入れないときは、設定の標準の重機費で計算します。</p>'}`}
      </div>
      <div class="field"><div class="flabel"><i>3</i>職人（1日あたり）</div>
        <div class="qe-row"><div><div class="qe-lab">手元作業員${crew.hand === undefined || crew.hand === '' ? `<small>（今は標準の${handAuto}人）</small>` : ''}</div>${stepper('qhand', crew.hand === undefined || crew.hand === '' ? handAuto : num(crew.hand), '人')}</div>
          <div><div class="qe-lab">ガス工</div>${stepper('qgas', num(crew.gas), '人')}</div></div>
        <div class="qe-lab">作業日数 ${plan.auto ? `<small>（自動で${plan.days}日）</small>` : `<button type="button" class="link" data-qdaysauto>自動に戻す</button>`}</div>
        ${stepper('qdays', plan.days, '日', 1)}
      </div>
      <div class="field"><div class="flabel"><i>4</i>付帯工事（あるものだけON）</div>
        ${QE_MODS.map(([k, l, u]) => `<div class="mod ${on[k] ? 'on' : ''}"><button type="button" class="mod-t" data-mod="${k}"><span class="sw-t"></span>${l}</button>${on[k] ? `<label class="qe-unit"><input type="number" inputmode="decimal" min="0" step="0.5" data-qf="${k}" value="${esc(c[k] || '')}" placeholder="0"><span>${u}</span></label>` : ''}</div>`).join('')}
        <div class="mod ${c.asbestos === 'level3' || c.asbestos === 'level12' ? 'on' : ''}"><button type="button" class="mod-t" data-mod="asb"><span class="sw-t"></span>アスベスト除去</button>
          ${c.asbestos === 'level3' || c.asbestos === 'level12' ? `<div class="choice">${qeChip('qasb', 'level3', 'レベル3（成形板など）', c.asbestos === 'level3')}${qeChip('qasb', 'level12', 'レベル1・2（吹付けなど）', c.asbestos === 'level12')}</div><label class="qe-unit"><input type="number" inputmode="decimal" min="0" step="0.5" data-qf="asbestosM2" value="${esc(c.asbestosM2 || '')}" placeholder="0"><span>㎡</span></label>` : ''}</div>
        <div class="mod ${c.noHeavy ? 'on' : ''}"><button type="button" class="mod-t" data-mod="noHeavy"><span class="sw-t"></span>手壊し（重機が入れない）</button></div>
        <div class="mod ${c.narrowRoad ? 'on' : ''}"><button type="button" class="mod-t" data-mod="narrowRoad"><span class="sw-t"></span>狭小道路（小運搬・ガードマン）</button></div>
      </div>`;
    qeFoot();
  }
  function qeFoot() {
    const c = cur(), s = state.settings;
    if (!num(c.floorArea)) { $('#qeSum').innerHTML = '<span class="mut">延床面積を入れると、見積と原価がここに出ます</span>'; return; }
    const e = calcEstimate(c, s), r = calcCost(c, s), p = e.net - r.cost, mg = e.net ? p / e.net * 100 : 0;
    const cls = mg >= r.target ? 'good' : mg >= r.target - 10 ? 'mid' : 'bad';
    $('#qeSum').innerHTML = `<div><span>見積（税抜）</span><b>¥${yen(e.net)}</b></div><div><span>原価</span><b>¥${yen(r.cost)}</b></div><div class="${cls}"><span>粗利</span><b>${mg.toFixed(1)}%</b></div>`;
    const a = $('#qeArea'); if (a) { const t = num(c.floorArea) * 0.3025; a.textContent = `${Math.round(t * 10) / 10}坪（${num(c.floorArea)}㎡）`; }
  }
  $('#qeSheet').addEventListener('click', (e) => {
    if (e.target.id === 'qeSheet' || e.target.closest('[data-close]')) { closeQE(); return; }
    const c = cur(); let b;
    const g = (k) => e.target.closest(`[data-${k}]`);
    const mOf = (el) => (c.machines || []).find((m) => m.id === el.closest('[data-mid]')?.dataset.mid);
    const step = (el, v, min) => Math.max(num(el.dataset.min ?? min ?? 0), v + num(el.getAttribute(`data-${Object.keys(el.dataset).find((x) => x !== 'min')}`)));
    if ((b = g('qstruct'))) c.structure = b.dataset.qstruct;
    else if ((b = g('quse'))) c.use = b.dataset.quse;
    else if ((b = g('qfloors'))) c.floors = step(b, num(c.floors) || 1, 1);
    else if ((b = g('msize'))) { const m = mOf(b); if (m) m.size = b.dataset.msize; }
    else if ((b = g('mattach'))) { const m = mOf(b); if (m) m.attach = b.dataset.mattach; }
    else if ((b = g('mcount'))) { const m = mOf(b); if (m) m.count = step(b, num(m.count), 1); }
    else if ((b = g('mops'))) { const m = mOf(b); if (m) m.ops = step(b, num(m.ops), 0); }
    else if ((b = g('mdel'))) c.machines = (c.machines || []).filter((m) => m.id !== b.dataset.mdel);
    else if (g('madd')) { const last = (c.machines || []).slice(-1)[0]; c.machines = (c.machines || []).concat({ id: uid(), size: last ? last.size : '0.25', attach: 'bucket', count: 1, ops: 1 }); }
    else if ((b = g('qhand'))) { c.crew = c.crew || {}; const now = c.crew.hand === undefined || c.crew.hand === '' ? handAutoOf(c, state.settings) : num(c.crew.hand); c.crew.hand = step(b, now, 0); }
    else if ((b = g('qgas'))) { c.crew = c.crew || {}; c.crew.gas = step(b, num(c.crew.gas), 0); }
    else if ((b = g('qdays'))) c.workDays = step(b, planOf(c).days, 1);
    else if (g('qdaysauto')) c.workDays = '';
    else if ((b = g('qasb'))) c.asbestos = b.dataset.qasb;
    else if (g('qunitreset')) { setAdj('body', ''); renderQE(); return; }
    else if ((b = g('mod'))) {
      const k = b.dataset.mod; c.qeOn = c.qeOn || {};
      if (k === 'asb') { const onA = c.asbestos === 'level3' || c.asbestos === 'level12'; if (!onA) c.asbPrev = c.asbestos || 'none'; c.asbestos = onA ? (c.asbPrev || 'none') : 'level3'; }
      else if (k === 'noHeavy' || k === 'narrowRoad') c[k] = !c[k];
      else { c.qeOn[k] = !c.qeOn[k]; if (!c.qeOn[k]) c[k] = 0; }
    } else return;
    save(); fillForm(caseForm, c); renderQE();
  });
  $('#qeSheet').addEventListener('input', (e) => {
    const f = e.target.dataset.qf; if (!f) return; const c = cur();
    if (f === 'tsubo') { c.floorArea = String(Math.round(num(e.target.value) / 0.3025 * 100) / 100); const fa = $('#qeSheet [data-qf=floorArea]'); if (fa) fa.value = c.floorArea; }
    else if (f === 'floorArea') { c.floorArea = e.target.value; const rg = $('#qeSheet [data-qf=tsubo]'); if (rg) rg.value = Math.round(num(c.floorArea) * 0.3025); }
    else c[f] = e.target.value;
    save(); fillForm(caseForm, c); qeFoot();
  });
  $('#qeSheet').addEventListener('change', (e) => { if (e.target.matches('[data-qunit]')) { setAdj('body', e.target.value.trim()); renderQE(); } });
  $('#qeDone').addEventListener('click', () => { closeQE(); go('estimate'); });
  $('#qeOpen').addEventListener('click', openQE);

  // 設定：重機の単価（機種ごと）
  function renderMRates() {
    const s = state.settings, box = $('#mRates'); if (!box) return;
    box.innerHTML = `<div class="sec-label">重機（1台あたり・機種ごと）</div>
      <table class="cost mini"><thead><tr><th>機種</th><th class="num">損料・燃料（円/日）</th><th class="num">回送（円/片道）</th></tr></thead><tbody>
      ${M_SIZES.map((z) => `<tr><td>${z}㎥</td><td class="num"><input type="number" min="0" data-mr="mDaily:${z}" value="${esc((s.mDaily || {})[z] ?? '')}"></td><td class="num"><input type="number" min="0" data-mr="mMove:${z}" value="${esc((s.mMove || {})[z] ?? '')}"></td></tr>`).join('')}</tbody></table>
      <div class="sec-label">アタッチメント（円/日・追加）</div>
      <div class="disp-grid">${Object.entries(ATTACH).map(([k, l]) => `<label>${l}<input type="number" min="0" data-mr="mAttach:${k}" value="${esc((s.mAttach || {})[k] ?? '')}"></label>`).join('')}</div>`;
  }
  $('#mRates').addEventListener('input', (e) => {
    const k = e.target.dataset.mr; if (!k) return; const [grp, key] = k.split(':');
    state.settings[grp] = { ...(state.settings[grp] || {}), [key]: e.target.value }; save(); renderAllKeep();
  });
  renderMRates();
  // ---------- 少ない選択肢は「押すだけ」のボタンにする ----------
  const CHOICE_SELECTS = ['#caseForm select[name=structure]', '#caseForm select[name=asbestos]', '#expCat'];
  function syncChoices() {
    CHOICE_SELECTS.forEach((q) => {
      const sel = document.querySelector(q); if (!sel || !sel.options.length) return;
      let box = sel.nextElementSibling;
      if (!box || !box.classList.contains('choice')) { box = document.createElement('div'); box.className = 'choice for-select'; sel.after(box); sel.classList.add('sr-only'); sel.tabIndex = -1;
        box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; sel.value = b.dataset.v; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); syncChoices(); }); }
      const short = [...sel.options].map((o) => o.textContent.replace(/（.*?）/, '')), uniq = new Set(short).size === short.length;
      box.innerHTML = [...sel.options].map((o, i) => `<button type="button" class="cbtn ${o.value === sel.value ? 'on' : ''}" data-v="${esc(o.value)}">${esc(uniq ? short[i] : o.textContent)}</button>`).join('');
    });
  }
  // 捨てた記録の一覧（この現場・新しい順）
  function renderWasteLog() {
    const c = cur();
    const list = manifestsOf(c).filter((m) => num(m.qty) > 0 || m.date).slice()
      .sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(y.lineAt || '').localeCompare(String(x.lineAt || '')));
    $('#wasteLog').innerHTML = list.length ? list.map((m) => {
      const late = manifestChecks(m).some((x) => x.state === 'late');
      return `<li><button type="button" class="row" data-edit="${m.id}"><span class="r-main"><span class="r-title">${wchip(m.type)}${m.grade ? ` <b class="gr">${m.grade}</b>` : ""} ${num(m.qty) ? qtyText(m) : '数量未入力'}${unitMismatch(m) ? ' <span class="chip late">単位を確認</span>' : ''}</span>
        <span class="r-sub">${md(m.date)}・${esc(m.disposer || '処分場未入力')}${m.via === 'line' ? '・<span class="line-t">LINE</span>' : ''}${late ? '・<span class="neg">返送期限切れ</span>' : ''}</span></span>
        <span class="r-num"><b>${tooHeavy(m) ? '要確認' : '¥' + yen(dispOf(m))}</b></span></button>${tooHeavy(m) ? `<div class="fixrow">${fixKgHtml(m)}</div>` : ''}</li>`;
    }).join('') : '<li class="empty-row">まだ記録がありません。上の「＋ 捨てた記録をつける」か、公式LINEから記録できます。</li>';
  }
  // 「○tに直す」：kg で入れた重さを t に直す（処分の一覧・詳しい入力のどちらからでも）
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fixkg]'); if (!b) return;
    const c = cur(), m = manifestsOf(c).find((x) => x.id === b.dataset.fixkg); if (!m) return;
    m.qty = String(Math.round(num(m.qty)) / 1000); save(); renderAll();
    toast(`${m.qty}tに直しました`);
  });
  $('#wasteLog').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]'); if (!b) return;
    $('#manifestDetail').open = true;
    const card = document.querySelector(`.mcard[data-mid="${b.dataset.edit}"]`);
    if (card) { card.scrollIntoView({ block: 'center' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1600); }
  });
  document.addEventListener('click', (e) => { if (e.target.closest('.print')) window.print(); });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set-end]'); if (!b) return;
    cur().endDate = b.dataset.setEnd; save(); fillForm(caseForm, cur()); renderAll();
  });
  $('#dispTop').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dview]'); if (!b) return;
    dispView = b.dataset.dview; renderDispTop(cur());
  });
  // マニフェストの入力（入力中のカードは描き直さず、期限表示と集計だけ更新）
  $('#manifestList').addEventListener('input', (e) => {
    const el = e.target, card = el.closest('[data-mid]'); if (!card || !el.dataset.f) return;
    const m = manifestsOf(cur()).find((x) => x.id === card.dataset.mid); if (!m) return;
    m[el.dataset.f] = el.value; save();
    if (el.dataset.f === 'kind' || el.dataset.f === 'type' || el.dataset.f === 'unit' || el.dataset.f === 'grade') { renderManifestList(cur()); renderWasteLog(); }
    else {
      const ch = $('#chips-' + m.id); if (ch) ch.innerHTML = chipsHtml(m);
      const mc = $('#mcost-' + m.id); if (mc) mc.innerHTML = mcostHtml(m);
      const pi = card.querySelector('[data-f=price]'); if (pi) { const d = defaultPriceOf(m); pi.placeholder = `${d.label} ${yen(d.price)}`; }
      const gs = $('#gsum-' + m.type); if (gs) gs.innerHTML = gsumHtml(cur(), m.type);
    }
    refreshManifestSummary(cur());
  });
  const mdelArmed = {};
  $('#manifestList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mdel]'); if (!b) return;
    const id = b.dataset.mdel;
    if (!mdelArmed[id]) { b.textContent = 'もう一度押すと削除'; mdelArmed[id] = setTimeout(() => { b.textContent = '削除'; delete mdelArmed[id]; }, 3000); return; }
    clearTimeout(mdelArmed[id]); delete mdelArmed[id];
    const c = cur(); c.manifests = manifestsOf(c).filter((m) => m.id !== id); save(); renderAll();
  });
  // 種類ごとの「＋ 1枚追加」：同じ種類の直前の1枚から、紙/電子・業者・日付を引き継ぐ
  $('#manifestList').addEventListener('click', (e) => {
    const add = e.target.closest('[data-addtype]'), rm = e.target.closest('[data-rmtype]');
    const c = cur(), ms = manifestsOf(c);
    if (add) {
      const type = add.dataset.addtype, same = ms.filter((m) => m.type === type), last = same[same.length - 1] || ms[ms.length - 1];
      const m = newManifest(c, { type, ...(last ? { kind: last.kind, carrier: last.carrier, disposer: last.disposer, date: last.date } : {}) });
      ms.push(m); save(); renderAll();
      const card = document.querySelector(`[data-mid="${m.id}"]`); if (card) { card.scrollIntoView({ block: 'center' }); card.querySelector('[data-f=no]')?.focus(); }
    }
    if (rm) { c.extraTypes = (c.extraTypes || []).filter((t) => t !== rm.dataset.rmtype); save(); renderAll(); }
  });
  $('#addRare').addEventListener('click', () => {
    const type = $('#rareType').value; if (!type) return;
    const c = cur(), ms = manifestsOf(c), same = ms.filter((m) => m.type === type), last = same[same.length - 1] || ms[ms.length - 1];
    const m = newManifest(c, { type, ...(last ? { kind: last.kind, carrier: last.carrier, disposer: last.disposer } : {}) });
    ms.push(m); save(); renderAll();
    const card = document.querySelector(`.mcard[data-mid="${m.id}"]`); if (card) { card.scrollIntoView({ block: 'center' }); card.querySelector('[data-f=qty]')?.focus(); }
  });
  // リースの追加・入力・削除
  $('#addLease').addEventListener('click', () => {
    const c = cur(), v = $('#leasePreset').value, p = v === 'custom' ? null : (state.settings.leasePresets || [])[+v];
    const l = { id: uid(), name: p ? p.name : '', company: '', start: c.startDate && c.startDate <= todayIso() ? c.startDate : todayIso(), end: '',
      daily: p ? p.daily : '', monthly: p ? p.monthly : '', th: p ? p.th : 20, transport: p ? p.transport : '', other: p && p.other ? p.other : '' };
    leasesOf(c).push(l); save(); renderAll();
    document.querySelector(`[data-lid="${l.id}"]`)?.scrollIntoView({ block: 'center' });
  });
  $('#leaseList').addEventListener('input', (e) => {
    const el = e.target, card = el.closest('[data-lid]'); if (!card || !el.dataset.lf) return;
    const l = leasesOf(cur()).find((x) => x.id === card.dataset.lid); if (!l) return;
    l[el.dataset.lf] = el.value; save();
    const box = $('#lcalc-' + l.id); if (box) box.innerHTML = leaseCalcHtml(l);
    if (el.dataset.lf === 'name') card.querySelector('.mhead b').textContent = l.name || '（名前なし）';
    renderLeaseAlerts(); renderLeaseTotal(cur()); renderProfit(cur(), state.settings); renderExpenseMonthly();
  });
  const leaseDelArmed = {};
  $('#leaseList').addEventListener('click', (e) => {
    const ow = e.target.closest('[data-openowner]'); if (ow) { openCase(ow.dataset.openowner, 'money'); go('lease'); return; }
    const add = e.target.closest('[data-mvadd]');
    if (add) {
      const box = add.closest('.mv-add'), to = box.querySelector('[data-mvcase]').value, date = box.querySelector('[data-mvdate]').value;
      const all = state.cases.flatMap((x) => leasesOf(x)), l = all.find((x) => x.id === add.dataset.mvadd); if (!l || !to || !date) return;
      if (date <= l.start) { toast('借りた日より後の日を選んでください'); return; }
      if (l.end && date > l.end) { toast('返した日より前の日を選んでください'); return; }
      l.moves = (l.moves || []).filter((m) => m.date !== date).concat({ id: uid(), date, caseId: to }); save(); renderAll();
      toast(`${md(date)}から「${caseName(state.cases.find((x) => x.id === to))}」へ移しました`); return;
    }
    const del = e.target.closest('[data-mvdel]');
    if (del) { const l = state.cases.flatMap((x) => leasesOf(x)).find((x) => x.id === del.dataset.lid2); if (l) { l.moves = (l.moves || []).filter((m) => m.id !== del.dataset.mvdel); save(); renderAll(); } return; }
    const b = e.target.closest('[data-ldel]'); if (!b) return;
    const id = b.dataset.ldel;
    if (!leaseDelArmed[id]) { b.textContent = 'もう一度押すと削除'; leaseDelArmed[id] = setTimeout(() => { b.textContent = '削除'; delete leaseDelArmed[id]; }, 3000); return; }
    clearTimeout(leaseDelArmed[id]); delete leaseDelArmed[id];
    const c = cur(); c.leases = leasesOf(c).filter((x) => x.id !== id); save(); renderAll();
  });
  $('#leaseAlerts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]'); if (!b) return;
    state.currentId = b.dataset.goto; save(); fillForm(caseForm, cur()); renderAll();
  });
  // 設定：処分場ごとの単価
  function renderSites() {
    const sites = state.settings.sites || [];
    $('#sites').innerHTML = sites.map((st) => `
      <div class="site" data-sid="${st.id}">
        <div class="site-head"><label class="pname">処分場の名前<input data-sf="name" value="${esc(st.name)}" placeholder="〇〇リサイクルセンター"></label>
          <label class="pname">LINEでの呼び方（カンマ区切り）<input data-sf="alias" value="${esc(st.alias || '')}" placeholder="例：ヒラヤマ, 平山"></label>
          <label>締め日<select data-sf="close">${['末'].concat(Array.from({ length: 28 }, (_, i) => String(i + 1))).map((x) => `<option value="${x}" ${String(st.close ?? '末') === x ? 'selected' : ''}>${closeLabel(x)}締め</option>`).join('')}</select></label>
          <button type="button" class="btn ghost small" data-sdel="${st.id}">削除</button></div>
        <div class="disp-grid">${WASTE_TYPES.map((w) => `<label>${esc(w.name)}<span class="qty-unit"><input type="number" min="0" inputmode="decimal" data-sp="${w.id}" value="${esc(st.prices?.[w.id] ?? '')}" placeholder="標準 ${yen(dispPrice(w.id))}/${stdUnitOf(w.id)}"><select data-su="${w.id}" aria-label="単位">${KJCore.PRICE_UNITS.map((u) => `<option value="${u}" ${siteUnitOf(st, w.id) === u ? 'selected' : ''}>円/${u}</option>`).join('')}</select></span></label>`).join('')}</div>
        ${sheetHtml(st, '')}${codeHtml(st)}
      </div>`).join('') || '<p class="empty">登録された処分場はありません。</p>';
    renderSiteCompare();
  }
  // 処分場の単価表（紙の単価表をそのまま入れたもの）。ランクを選んで「使う」で、その種類の単価にする
  const sheetOpen = new Set();
  const sheetType = KJCore.sheetType;
  // 元請が決まった会社のときの単価（例：元請ヒラヤマ → 解体コードの単価）
  function codeHtml(st) {
    if (!st.code) return '';
    const list = WASTE_TYPES.filter((w) => sitePrice(st.code, w.id) != null).map((w) => `${esc(w.name)} ¥${yen(sitePrice(st.code, w.id))}/${esc((st.code.units || {})[w.id] || siteUnitOf(st, w.id))}`).join('・');
    return `<div class="code-box"><b>元請が${esc(String(st.code.when || 'ヒラヤマ').split(/[,、，]/)[0])}の現場は、自動でこちらの単価${st.code.label ? `（${esc(st.code.label)}）` : ''}</b><p class="hint">${list || '（未登録）'}</p>${sheetHtml(st, 'code')}</div>`;
  }
  function sheetHtml(st, set) {
    const src = set === 'code' ? st.code : st;
    const rows = (src && src.sheet) || []; if (!rows.length) return '';
    const uOf = (t) => (set === 'code' ? (src.units || {})[t] || siteUnitOf(st, t) : siteUnitOf(st, t));
    const key = st.id + (set ? ':' + set : '');
    const body = rows.map((r, i) => {
      const t = sheetType(r), ok = t && WT[t] && KJCore.PRICE_UNITS.includes(r.u);
      const inUse = ok && sitePrice(src, t) === num(r.p) && uOf(t) === r.u;
      const btn = !ok ? '' : inUse ? '<span class="chip ok">使用中</span>' : `<button type="button" class="btn ghost small" data-suse="${set}:${i}" aria-label="${esc(WT[t].name)}の単価に使う">使う</button>`;
      return `<tr class="${inUse ? 'sh-use' : ''}"><td>${esc(r.n)}${r.s ? ` <b class="sh-s">${esc(r.s)}</b>` : ''}</td><td class="num">¥${yen(r.p)}<small>/${esc(r.u)}</small></td><td>${btn}</td></tr>`;
    }).join('');
    const date = src.sheetDate || st.sheetDate;
    return `<details class="site-sheet" data-sheet="${key}" ${sheetOpen.has(key) ? 'open' : ''}><summary>${set === 'code' ? 'この単価表を見る' : st.code ? `ふだんの単価表を見る${st.sheetLabel ? `（${esc(st.sheetLabel)}）` : ''}` : '単価表を見る'}（${rows.length}品目${date ? `・${date.replace(/-/g, '/')}時点` : ''}）</summary>
      <p class="hint">ランク（A・B・Z など）で単価が変わる物は、「使う」を押すと、その単価で処分代を計算します（緑が今の単価）。消費税は別です。</p>
      <div class="table-wrap"><table class="sheet-t"><thead><tr><th>品目・状態</th><th class="num">単価</th><th></th></tr></thead><tbody>${body}</tbody></table></div></details>`;
  }
  $('#sites').addEventListener('toggle', (e) => {
    const d = e.target.closest && e.target.closest('[data-sheet]'); if (!d) return;
    if (d.open) sheetOpen.add(d.dataset.sheet); else sheetOpen.delete(d.dataset.sheet);
  }, true);
  function renderSiteCompare() {
    const sites = (state.settings.sites || []).filter((x) => x.name);
    if (sites.length < 2) { $('#siteCompare').innerHTML = sites.length ? '<p class="hint">処分場を2つ以上登録すると、種類ごとに一番安い処分場が分かります。</p>' : ''; return; }
    const rows = WASTE_TYPES.map((w) => {
      const ps = sites.map((st) => sitePrice(st, w.id)); if (ps.every((p) => p == null)) return '';
      const min = Math.min(...ps.filter((p) => p != null));
      return `<tr><td>${esc(w.name)}</td>${ps.map((p) => `<td class="num ${p === min ? 'cheap' : ''}">${p == null ? '—' : '¥' + yen(p)}</td>`).join('')}</tr>`;
    }).join('');
    $('#siteCompare').innerHTML = `<h3 class="sc-title">処分場の単価くらべ（緑が一番安い）</h3>
      <div class="table-wrap"><table class="cost wide"><thead><tr><th>種類</th>${sites.map((st) => `<th class="num">${esc(st.name)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  $('#sites').addEventListener('input', (e) => {
    const box = e.target.closest('[data-sid]'); if (!box) return;
    const sites = (state.settings.sites || []).map((x) => ({ ...x, prices: { ...(x.prices || {}) } }));
    const st = sites.find((x) => x.id === box.dataset.sid); if (!st) return;
    if (e.target.dataset.sf === 'name') st.name = e.target.value;
    if (e.target.dataset.sf === 'close') st.close = e.target.value;
    if (e.target.dataset.sf === 'alias') st.alias = e.target.value;
    if (e.target.dataset.sp) st.prices[e.target.dataset.sp] = e.target.value;
    if (e.target.dataset.su) st.units = { ...(st.units || {}), [e.target.dataset.su]: e.target.value };
    state.settings.sites = sites; save(); renderSiteCompare(); renderAll();
  });
  $('#sites').addEventListener('click', (e) => {
    const u = e.target.closest('[data-suse]');
    if (u) {
      const box = u.closest('[data-sid]'); const sites = (state.settings.sites || []).map((x) => ({ ...x, prices: { ...(x.prices || {}) }, units: { ...(x.units || {}) } }));
      const [set, idx] = u.dataset.suse.split(':');
      const st0 = sites.find((x) => x.id === box.dataset.sid); if (!st0) return;
      const st = set === 'code' ? (st0.code = { ...st0.code, prices: { ...((st0.code || {}).prices || {}) }, units: { ...((st0.code || {}).units || {}) } }) : st0;
      const r = (st.sheet || [])[+idx]; const t = r && sheetType(r);
      if (!t) return;
      st.prices[t] = r.p; st.units[t] = r.u; state.settings.sites = sites; save(); renderSites(); renderAll();
      toast(`${st0.name}${set === 'code' ? '（元請ヒラヤマ）' : ''}の${WT[t].name}を¥${yen(r.p)}/${r.u}（${r.n}${r.s ? ' ' + r.s : ''}）にしました`);
      return;
    }
    const b = e.target.closest('[data-sdel]'); if (!b) return;
    state.settings.sites = (state.settings.sites || []).filter((x) => x.id !== b.dataset.sdel); save(); renderSites(); renderAll();
  });
  $('#addSite').addEventListener('click', () => {
    state.settings.sites = [...(state.settings.sites || []), { id: uid(), name: '', prices: {} }]; save(); renderSites();
    $('#sites .site:last-child [data-sf=name]')?.focus();
  });
  renderSites();

  // 設定：よく借りる機械
  function renderLeaseCompanies() {
    const cs = state.settings.leaseCompanies || [];
    const opts = (v) => ['末'].concat(Array.from({ length: 28 }, (_, i) => String(i + 1))).map((x) => `<option value="${x}" ${String(v ?? '末') === x ? 'selected' : ''}>${closeLabel(x)}締め</option>`).join('');
    $('#leaseCompanies').innerHTML = cs.map((co) => `
      <div class="company" data-cid="${co.id}">
        <label class="pname">リース会社の名前<input data-cf="name" value="${esc(co.name)}" placeholder="〇〇リース"></label>
        <label>締め日<select data-cf="close">${opts(co.close)}</select></label>
        <button type="button" class="btn ghost small" data-cdel="${co.id}">削除</button>
      </div>`).join('') || '<p class="empty">登録されたリース会社はありません（すべて末日締めで計算します）。</p>';
  }
  function updateCompanies(fn) {
    state.settings.leaseCompanies = fn((state.settings.leaseCompanies || []).map((x) => ({ ...x }))); save(); renderAll();
  }
  $('#leaseCompanies').addEventListener('input', (e) => {
    const row = e.target.closest('[data-cid]'), f = e.target.dataset.cf; if (!row || !f) return;
    updateCompanies((cs) => { const co = cs.find((x) => x.id === row.dataset.cid); if (co) co[f] = e.target.value; return cs; });
  });
  $('#leaseCompanies').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cdel]'); if (!b) return;
    updateCompanies((cs) => cs.filter((x) => x.id !== b.dataset.cdel)); renderLeaseCompanies();
  });
  $('#addCompany').addEventListener('click', () => {
    updateCompanies((cs) => [...cs, { id: uid(), name: '', close: '20' }]); renderLeaseCompanies();
    $('#leaseCompanies .company:last-child [data-cf=name]')?.focus();
  });
  renderLeaseCompanies();

  function renderLeasePresets() {
    const ps = state.settings.leasePresets || [];
    $('#leasePresets').innerHTML = ps.map((p, i) => `
      <div class="preset" data-pi="${i}">
        <label class="pname">機械の名前<input data-pf="name" value="${esc(p.name)}"></label>
        <label>日額<input data-pf="daily" type="number" min="0" value="${esc(p.daily)}"></label>
        <label>月極<input data-pf="monthly" type="number" min="0" value="${esc(p.monthly)}"></label>
        <label>月極に切り替わる日数<input data-pf="th" type="number" min="1" value="${esc(p.th)}"></label>
        <label>回送費（往復）<input data-pf="transport" type="number" min="0" value="${esc(p.transport)}"></label>
        <button type="button" class="btn ghost small" data-pdel="${i}">削除</button>
      </div>`).join('') || '<p class="empty">登録された機械はありません</p>';
  }
  $('#leasePresets').addEventListener('input', (e) => {
    const row = e.target.closest('[data-pi]'), f = e.target.dataset.pf; if (!row || !f) return;
    const ps = (state.settings.leasePresets || []).map((p) => ({ ...p }));
    ps[+row.dataset.pi][f] = f === 'name' ? e.target.value : e.target.value === '' ? '' : num(e.target.value);
    state.settings.leasePresets = ps; save(); renderLeaseList(cur());
  });
  $('#leasePresets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pdel]'); if (!b) return;
    state.settings.leasePresets = (state.settings.leasePresets || []).filter((_, i) => i !== +b.dataset.pdel); save(); renderLeasePresets(); renderLeaseList(cur());
  });
  $('#addPreset').addEventListener('click', () => {
    state.settings.leasePresets = [...(state.settings.leasePresets || []), { name: '', daily: '', monthly: '', th: 20, transport: '' }];
    save(); renderLeasePresets(); renderLeaseList(cur());
    $('#leasePresets .preset:last-child [data-pf=name]')?.focus();
  });
  renderLeasePresets();

  // 経費の追加・削除
  $('#expenseForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = num($('#expAmount').value); if (!(amount > 0)) { $('#expAmount').focus(); return; }
    expensesOf(cur()).push({ id: uid(), date: $('#expDate').value || todayIso(), cat: $('#expCat').value, amount, memo: $('#expMemo').value.trim() });
    const cat = $('#expCat').value; $('#expAmount').value = ''; $('#expMemo').value = ''; save(); renderAll(); closeExp(); toast(`経費を記録しました：${cat} ¥${yen(amount)}`);
  });
  const expDelArmed = {};
  $('#expenseList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-expdel]'); if (!b) return;
    const id = b.dataset.expdel;
    if (!expDelArmed[id]) { b.textContent = 'もう一度'; expDelArmed[id] = setTimeout(() => { b.textContent = '削除'; delete expDelArmed[id]; }, 3000); return; }
    clearTimeout(expDelArmed[id]); delete expDelArmed[id];
    const c = cur(); c.expenses = expensesOf(c).filter((x) => x.id !== id); save(); renderAll();
  });
  $('#expenseMonthly').addEventListener('change', (e) => { if (e.target.id === 'expMonth') { expMonth = e.target.value; renderExpenseMonthly(); } });
  // 設定：ゴミの種類と単価（いつも出す・単価・自分で足す種類）
  const LEGALS = ['がれき類', '木くず', '廃プラスチック類', 'ガラスくず・コンクリートくず及び陶磁器くず', '金属くず', '紙くず', '繊維くず', '混合廃棄物', 'その他（種類を確認）'];
  let typeAddOpen = false, typeAddUnit = 't', renameT = 0;
  function renderTypeEditor() {
    KJCore.setCustomTypes(state.settings.customTypes);
    const dp = state.settings.dispPrices || {}, on = new Set(state.settings.alwaysTypes || []);
    const used = new Set(state.cases.flatMap((c) => manifestsOf(c).map((m) => m.type)));
    const row = (w) => {
      const asb = w.id === 'asb' || w.id === 'asbsp';
      return `<li class="trow ${w.custom ? 'custom' : ''}">
        <div class="tr-top">
          ${asb ? '<span class="tr-auto" title="アスベストは事前調査の結果で自動で出ます">自動</span>' : `<label class="tr-on"><input type="checkbox" data-always="${w.id}" ${on.has(w.id) ? 'checked' : ''} aria-label="${esc(w.name)}をいつも出す"></label>`}
          ${w.custom ? `<input class="tr-name" data-cname="${w.id}" value="${esc(w.name)}" aria-label="名前">` : `<span class="tr-name">${esc(w.name)}</span>`}
          ${w.custom ? `<button type="button" class="tr-del" data-cdel="${w.id}" aria-label="${esc(w.name)}を消す" ${used.has(w.id) ? 'data-used="1"' : ''}>×</button>` : ''}
        </div>
        <div class="tr-bot">
          <span class="legal">${esc(w.legal)}</span>
          <label class="tr-price"><span>¥</span><input type="number" min="0" inputmode="decimal" data-disp="${w.id}" value="${esc(dp[w.id] ?? '')}" placeholder="単価"><span>/</span><select data-punit="${w.id}" aria-label="${esc(w.name)}の単価の単位">${KJCore.PRICE_UNITS.map((u) => `<option value="${u}" ${stdUnitOf(w.id) === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
        </div>
        ${w.custom ? `<label class="tr-alias">LINEでの呼び方<input data-calias="${w.id}" value="${esc(w.alias || '')}" placeholder="例 タイヤ、古タイヤ（なくてもOK）"></label>` : ''}
      </li>`;
    };
    const html = `
      <p class="hint">チェックした種類が、どの現場でも最初から出ます。単価は「円/t」「円/kg」「円/㎥（立米）」から選べます。処分場ごとに違うときは、設定の「処分場ごとの単価」で処分場ごとに単価と単位を入れられます（そちらが優先）。</p>
      <ul class="tlist">${WASTE_TYPES.filter((w) => !w.custom).map(row).join('')}</ul>
      <div class="sec-label">自分で足した種類</div>
      <ul class="tlist">${WASTE_TYPES.filter((w) => w.custom).map(row).join('') || '<li class="empty-row">まだありません。下の「＋ ゴミの種類を足す」から追加できます。</li>'}</ul>
      ${typeAddOpen ? `<div class="tadd card">
        <label>名前<input id="taName" placeholder="例 タイヤ、畳、家電" autocomplete="off"></label>
        <div class="field"><div class="flabel">数え方</div><div class="choice"><button type="button" class="cbtn ${typeAddUnit === 't' ? 'on' : ''}" data-tunit="t">トン（t）</button><button type="button" class="cbtn ${typeAddUnit === '㎥' ? 'on' : ''}" data-tunit="㎥">立米（㎥）</button></div></div>
        <label>単価（円/${typeAddUnit}）<input id="taPrice" type="number" min="0" inputmode="numeric" placeholder="例 20000"></label>
        <label>法律上の種類（報告書の集計用・分からなければそのまま）<select id="taLegal">${LEGALS.map((l) => `<option ${l.startsWith('その他') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>LINEでの呼び方（なくてもOK）<input id="taAlias" placeholder="例 古タイヤ、タイヤ" autocomplete="off"></label>
        <div class="tadd-btns"><button type="button" class="btn go" data-tadd>この種類を足す</button><button type="button" class="btn ghost" data-tcancel>やめる</button></div>
      </div>` : '<button type="button" class="btn ghost wide" data-topen>＋ ゴミの種類を足す</button>'}`;
    $('#typeEditor').innerHTML = html;
  }
  const renderDispPrices = renderTypeEditor, renderAlwaysTypes = () => {};
  $('#typeEditor').addEventListener('input', (e) => {
    const t = e.target, S = state.settings;
    if (t.dataset.disp) { S.dispPrices = { ...S.dispPrices, [t.dataset.disp]: t.value }; save(); renderAllKeep(); return; }
    const cu = (id) => (S.customTypes || []).find((x) => x.id === id);
    if (t.dataset.cname) { const u = cu(t.dataset.cname); if (u) { u.name = t.value; save(); renderAllKeep(); clearTimeout(renameT); renameT = setTimeout(renderSites, 600); } return; }
    if (t.dataset.calias) { const u = cu(t.dataset.calias); if (u) { u.alias = t.value; save(); } }
  });
  // 入力中の欄を作り直さないように、ほかの画面だけ描き直す
  function renderAllKeep() { const box = $('#typeEditor'); box.dataset.keep = '1'; renderAll(); delete box.dataset.keep; }
  $('#typeEditor').addEventListener('change', (e) => {
    if (e.target.dataset.punit) {
      const S = state.settings; S.priceUnits = { ...(S.priceUnits || {}), [e.target.dataset.punit]: e.target.value }; save(); renderAll(); renderSites();
      toast(`${(WT[e.target.dataset.punit] || {}).name}：単価を「円/${e.target.value}」にしました。単価の数字も確認してください`); return;
    }
    const id = e.target.dataset.always; if (!id) return;
    const set = new Set(state.settings.alwaysTypes || []);
    if (e.target.checked) set.add(id); else set.delete(id);
    state.settings.alwaysTypes = WASTE_TYPES.map((w) => w.id).filter((x) => set.has(x)); save(); renderAll();
  });
  $('#typeEditor').addEventListener('click', (e) => {
    const S = state.settings; let b;
    if (e.target.closest('[data-topen]')) { typeAddOpen = true; typeAddUnit = 't'; renderTypeEditor(); setTimeout(() => $('#taName')?.focus(), 50); return; }
    if (e.target.closest('[data-tcancel]')) { typeAddOpen = false; renderTypeEditor(); return; }
    if ((b = e.target.closest('[data-tunit]'))) { const keep = { n: $('#taName').value, p: $('#taPrice').value, l: $('#taLegal').value, a: $('#taAlias').value }; typeAddUnit = b.dataset.tunit; renderTypeEditor(); $('#taName').value = keep.n; $('#taPrice').value = keep.p; $('#taLegal').value = keep.l; $('#taAlias').value = keep.a; return; }
    if (e.target.closest('[data-tadd]')) {
      const name = $('#taName').value.trim(); if (!name) { $('#taName').focus(); toast('名前を入れてください'); return; }
      if (WASTE_TYPES.some((w) => w.name === name)) { toast('同じ名前の種類があります'); return; }
      const id = 'u_' + uid();
      S.customTypes = [...(S.customTypes || []), { id, name, unit: typeAddUnit, legal: $('#taLegal').value, alias: $('#taAlias').value.trim() }];
      if ($('#taPrice').value !== '') S.dispPrices = { ...S.dispPrices, [id]: $('#taPrice').value };
      S.alwaysTypes = [...(S.alwaysTypes || []), id];
      typeAddOpen = false; save(); renderAll(); renderSites(); toast(`「${name}」を足しました（いつも出す種類に入れました）`); return;
    }
    if ((b = e.target.closest('[data-cdel]'))) {
      if (b.dataset.used) { toast('この種類の記録があるので消せません。チェックを外すと最初の一覧から消えます'); return; }
      const u = (S.customTypes || []).find((x) => x.id === b.dataset.cdel); if (!u || !confirm(`「${u.name}」を消しますか？`)) return;
      S.customTypes = S.customTypes.filter((x) => x.id !== u.id); S.alwaysTypes = (S.alwaysTypes || []).filter((x) => x !== u.id);
      const dp = { ...S.dispPrices }; delete dp[u.id]; S.dispPrices = dp; save(); renderAll(); renderSites();
    }
  });
  // 処分の画面からも開ける（同じものを下から出す）
  $('#typeOpen').addEventListener('click', () => { $('#typeSheetBody').appendChild($('#typeEditor')); renderTypeEditor(); $('#typeSheet').hidden = false; document.body.classList.add('sheet-open'); });
  $('#typeSheet').addEventListener('click', (e) => {
    if (e.target.id !== 'typeSheet' && !e.target.closest('[data-close]')) return;
    $('#typeHome').appendChild($('#typeEditor')); $('#typeSheet').hidden = true; document.body.classList.remove('sheet-open'); renderAll();
  });
  renderTypeEditor();
  $('#manifestAlerts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]'); if (!b) return;
    state.currentId = b.dataset.goto; save(); fillForm(caseForm, cur()); renderAll();
  });
  $('#siteInvoices').addEventListener('change', (e) => { if (e.target.id === 'billMonth') { billMonth = e.target.value; renderSiteInvoices(); } });
  $('#manifestReport').addEventListener('change', (e) => {
    if (e.target.id === 'reportFy') { reportFy = parseInt(e.target.value, 10); renderManifestReport(); }
  });
  let resetArmed = null;
  $('#resetAll').addEventListener('click', (ev) => {
    const btn = ev.currentTarget;
    if (!resetArmed) { btn.textContent = 'もう一度押すと全データを消します'; resetArmed = setTimeout(() => { btn.textContent = 'すべてのデータを消して最初の状態に戻す'; resetArmed = null; }, 4000); return; }
    clearTimeout(resetArmed); resetArmed = null; btn.textContent = 'すべてのデータを消して最初の状態に戻す';
    try { localStorage.removeItem(STORE_KEY); } catch (_) { /* noop */ }
    state = load(); save(); fillForm(caseForm, cur()); fillForm(settingsForm, state.settings); renderAlwaysTypes(); renderDispPrices(); renderLeasePresets(); renderLeaseCompanies(); renderSites(); renderAll();
    $('#tabs button[data-tab=input]').click();
  });
  $('#caseSelect').addEventListener('change', (e) => { state.currentId = e.target.value; save(); fillForm(caseForm, cur()); renderAll(); });
  $('#newCase').addEventListener('click', () => {
    const c = newCase(); state.cases.unshift(c); state.currentId = c.id; save(); fillForm(caseForm, c); renderAll();
    $('#tabs button[data-tab=input]').click();
  });
  $('#deleteCase').addEventListener('click', () => {
    if (!confirm('この現場を削除しますか？\n（30日間は、設定の「消した現場・バックアップ」から戻せます）')) return;
    const gone = state.cases.find((c) => c.id === state.currentId);
    if (gone) trashAdd(gone);
    state.cases = state.cases.filter((c) => c.id !== state.currentId);
    if (!state.cases.length) state.cases.push(newCase());
    state.currentId = state.cases[0].id; save(); fillForm(caseForm, cur()); renderAll();
  });
  $('#autoWaste').addEventListener('click', () => {
    const c = cur(), f = WASTE_FACTOR[c.structure], a = num(c.floorArea);
    c.wConcrete = +(a * f.c + num(c.concreteM2) * 0.15 + num(c.blockM) * 0.2).toFixed(1);
    c.wWood = +(a * f.w + num(c.trees) * 0.1).toFixed(1);
    c.wAsphalt = +(a * f.a).toFixed(1);
    c.wMixed = +(a * f.m).toFixed(1);
    save(); fillForm(caseForm, c); renderAll();
  });
  $('#exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'kaitai-jimu-backup.json'; a.click();
  });
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.cases) || !d.cases.length) throw new Error('bad');
      state = { settings: { ...DEFAULT_SETTINGS, ...d.settings }, cases: d.cases, currentId: d.cases[0].id };
      save(); fillForm(caseForm, cur()); fillForm(settingsForm, state.settings); renderAll();
    } catch (_) { alert('読み込めないファイルです'); }
  });

  // ---------- 消した現場（30日間戻せる）・バックアップ ----------
  const TRASH_KEY = 'kaitai-jimu-trash', KEEP_DAYS = 30;
  const trashRead = () => { try { return (JSON.parse(localStorage.getItem(TRASH_KEY)) || []).filter((x) => x && x.data && Date.now() - new Date(x.at).getTime() < KEEP_DAYS * 864e5); } catch (_) { return []; } };
  const trashWrite = (list) => { try { localStorage.setItem(TRASH_KEY, JSON.stringify(list)); } catch (_) { /* noop */ } };
  function trashAdd(c) { trashWrite([{ at: new Date().toISOString(), data: JSON.parse(JSON.stringify(c)) }].concat(trashRead().filter((x) => x.data.id !== c.id)).slice(0, 50)); }
  let serverTrash = [], backups = null; // ログインしているときは、会社の分も（cloud.js が入れる）
  function renderTrash() {
    const map = new Map();
    serverTrash.concat(trashRead()).forEach((x) => { if (!state.cases.some((c) => c.id === x.data.id)) map.set(x.data.id, x); });
    const list = [...map.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
    const left = (at) => Math.max(0, KEEP_DAYS - Math.floor((Date.now() - new Date(at).getTime()) / 864e5));
    $('#trashBox').innerHTML = `<div class="sec-label">消した現場（${KEEP_DAYS}日間は戻せます）</div>
      ${list.length ? `<ul class="tlist">${list.map((x) => `<li class="trow"><div class="tr-top"><span class="tr-name">${esc(caseName(x.data))}<small class="mut">　${esc(x.data.siteAddress || '')}</small></span>
        <button type="button" class="btn small" data-restore="${esc(x.data.id)}">戻す</button></div>
        <div class="tr-bot"><span class="legal">${md(isoOf(new Date(x.at)))}に削除・あと${left(x.at)}日で完全に消えます</span></div></li>`).join('')}</ul>` : '<p class="hint">消した現場はありません。</p>'}`;
    $('#backupBox').innerHTML = backups === null ? '<p class="hint">ログインして使うと、毎日3時に会社のデータが自動でバックアップされます（30日分）。</p>'
      : `<div class="sec-label">自動バックアップ（毎日3時・30日分）</div>
        ${backups.length ? `<ul class="tlist">${backups.map((b) => `<li class="trow"><div class="tr-top"><span class="tr-name">${esc(b.day.replace(/^\d+-0?(\d+)-0?(\d+)$/, '$1月$2日'))}の3時<small class="mut">　現場 ${b.n}件</small></span>
          <button type="button" class="btn ghost small" data-bkdl="${b.day}">書き出す</button><button type="button" class="btn ghost small danger-t" data-bkrestore="${b.day}">この日に戻す</button></div></li>`).join('')}</ul>` : '<p class="hint">まだバックアップはありません（今夜3時に最初のバックアップを取ります）。</p>'}`;
    return list;
  }
  $('#trashFs').addEventListener('click', async (e) => {
    const r = e.target.closest('[data-restore]');
    if (r) {
      const x = [...serverTrash, ...trashRead()].find((y) => y.data.id === r.dataset.restore); if (!x) return;
      if (state.cases.some((c) => c.id === x.data.id)) return;
      state.cases.unshift(JSON.parse(JSON.stringify(x.data))); trashWrite(trashRead().filter((y) => y.data.id !== x.data.id));
      serverTrash = serverTrash.filter((y) => y.data.id !== x.data.id);
      save(); renderAll(); toast(`「${caseName(x.data)}」を戻しました`); return;
    }
    const dl = e.target.closest('[data-bkdl]'), rs = e.target.closest('[data-bkrestore]');
    if ((dl || rs) && window.KJCloud && KJCloud.backup) {
      const day = (dl || rs).dataset.bkdl || (dl || rs).dataset.bkrestore;
      const d = await KJCloud.backup(day); if (!d) { toast('バックアップを読めませんでした'); return; }
      if (dl) {
        const blob = new Blob([JSON.stringify({ settings: d.settings, cases: d.cases }, null, 2)], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `kaitai-jimu-backup-${day}.json`; a.click(); return;
      }
      if (!confirm(`${day.replace(/^\d+-0?(\d+)-0?(\d+)$/, '$1月$2日')}の3時の状態に戻しますか？\n会社のみんなのデータが、その時の内容に戻ります（今の状態は、念のため先にファイルで書き出します）。`)) return;
      $('#exportBtn').click();
      state = { settings: normalizeSettings({ ...DEFAULT_SETTINGS, ...(d.settings || {}) }), cases: d.cases && d.cases.length ? d.cases : [newCase()], currentId: (d.cases[0] || {}).id };
      save(); fillForm(caseForm, cur()); fillForm(settingsForm, state.settings); renderAll(); toast('バックアップの状態に戻しました');
    }
  });
  window.KJTrash = { setServer: (items, bk) => { serverTrash = items || []; backups = bk === undefined ? backups : bk; renderTrash(); }, render: renderTrash };

  fillForm(caseForm, cur()); fillForm(settingsForm, state.settings); renderAll(); renderTrash();

  (function startNav() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('kaitai-jimu-nav')); } catch (_) { /* noop */ }
    if (saved && saved.lastTab) Object.assign(lastTab, saved.lastTab);
    setSection(saved && SECTIONS[saved.sec] ? saved.sec : 'home');
    foldSettings(); labelTables(document);
    // オープニング動画の設定（この端末だけ）
    if (window.KJIntro && $('#introOn')) {
      $('#introOn').checked = !KJIntro.isOff();
      $('#introOn').addEventListener('change', (e) => { KJIntro.setOff(!e.target.checked); toast(e.target.checked ? '次に開いたときから流れます（1日1回）' : 'オープニング動画を止めました'); });
      $('#introPlay').addEventListener('click', () => KJIntro.play());
    }
    window.KJNav = { go: (t) => (t === 'input' ? (openCase(cur().id, 'summary'), editInfo('client')) : go(t)), openCase, setSection, editInfo }; // テスト・他の部品から画面を開くため
  })();

  // クラウド同期（cloud.js）から使う窓口
  window.KJApp = {
    getState: () => state,
    replaceState(next) {
      next.settings = normalizeSettings(next.settings);
      if (!Array.isArray(next.cases) || !next.cases.length) next.cases = [newCase()];
      next.cases.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      if (!next.cases.some((c) => c.id === next.currentId)) next.currentId = next.cases[0].id;
      state = next;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) { /* noop */ }
      fillForm(caseForm, cur()); fillForm(settingsForm, state.settings);
      renderAlwaysTypes(); renderDispPrices(); renderLeasePresets(); renderLeaseCompanies(); renderSites(); renderAll();
    },
  };

  // 日付が変わったら描き直す（開いたままでも、借りている途中のリースや期限が今日の日付で計算される）
  let shownDay = todayIso();
  function refreshIfNewDay() {
    if (todayIso() === shownDay) return;
    shownDay = todayIso();
    renderAll();
  }
  setInterval(refreshIfNewDay, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshIfNewDay(); });
  window.addEventListener('focus', refreshIfNewDay);
  $('#tabs').addEventListener('click', refreshIfNewDay);
})();
