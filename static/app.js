/* =====================================================================
   Longevity — Rafta ne var?   (vanilla JS, hash router, PWA-ready)
   ===================================================================== */
(() => {
  "use strict";

  /* ------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const view = $("#view");
  const topbar = $("#topbar");
  const topbarContext = $("#topbarContext");

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isNum = (v) => v !== null && v !== undefined && v !== "" && isFinite(Number(v));
  const fmt = (v, d = 1) => (isNum(v) ? Number(v).toLocaleString("tr-TR", { maximumFractionDigits: d }) : "—");
  const fmtPrice = (v) =>
    isNum(v) ? Number(v).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₺" : "";
  const icon = (id, cls = "") => `<svg class="ic ${cls}"><use href="#i-${id}"/></svg>`;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  }

  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  /* ------------------------------------------------------------------
     Score bands
     ------------------------------------------------------------------ */
  const BANDS = {
    5: { label: "Öncelikli tercih", short: "Öncelikli", range: "85–100", desc: "Besin değeri yüksek, içeriği temiz. Gönül rahatlığıyla seçebilirsin." },
    4: { label: "Düzenli tüketilebilir", short: "Düzenli", range: "65–84", desc: "Dengeli bir seçim; günlük beslenmede yer alabilir." },
    3: { label: "Ölçülü tüket", short: "Ölçülü", range: "45–64", desc: "Bazı zayıf yönleri var; porsiyona dikkat et." },
    2: { label: "Ara sıra tüket", short: "Ara sıra", range: "25–44", desc: "Keyif ürünü; arada bir ve az miktarda." },
    1: { label: "Mümkün olduğunca kaçın", short: "Kaçın", range: "0–24", desc: "Rafta daha iyi bir alternatif aramak en doğrusu." },
    0: { label: "Henüz puanlanmadı", short: "Puansız", range: "", desc: "" },
  };
  const bandOf = (n) => {
    if (!isNum(n)) return 0;
    n = Number(n);
    return n >= 85 ? 5 : n >= 65 ? 4 : n >= 45 ? 3 : n >= 25 ? 2 : 1;
  };
  const scoreOf = (p) => (p && isNum(p.ai_quality_score) ? Math.round(Number(p.ai_quality_score)) : null);

  const NS_OK = (g) => /^[A-E]$/.test(String(g || "").toUpperCase());
  function badge(score, cls = "", ns = null) {
    const b = bandOf(score);
    if (!b && NS_OK(ns)) {
      const g = String(ns).toUpperCase();
      return `<span class="badge is-ns ${cls}" data-ns="${g}" title="Henüz puanlanmadı · Nutri-Score ${g}"><small>NS</small>${g}</span>`;
    }
    if (!b) return `<span class="score badge is-none ${cls}" data-band="0" title="Henüz puanlanmadı">—</span>`;
    return `<span class="score badge ${cls}" data-band="${b}" title="${esc(BANDS[b].label)}">${score}</span>`;
  }

  /* ------------------------------------------------------------------
     API (supports both live backend and static GitHub Pages mode)
     ------------------------------------------------------------------ */
  const IS_STATIC = !!window.LONGEVITY_STATIC;

  const TR_FOLD_MAP = {
    "ç": "c", "ğ": "g", "ı": "i", "ö": "o", "ş": "s", "ü": "u",
    "â": "a", "î": "i", "û": "u",
  };
  function trFold(text) {
    if (text === null || text === undefined) return "";
    return String(text)
      .replace(/İ/g, "i")
      .replace(/I/g, "ı")
      .toLowerCase()
      .replace(/\u0307/g, "")
      .replace(/[çğıöşüâîû]/g, (ch) => TR_FOLD_MAP[ch] || ch);
  }

  const _utf8Enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  function skuShard(sku, n = 128) {
    let h = 0x811c9dc5;
    const s = String(sku);
    const bytes = _utf8Enc ? _utf8Enc.encode(s) : Array.from(s, (c) => c.charCodeAt(0));
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return (h % n).toString(16).padStart(2, "0");
  }

  const LEADERBOARD_SORTS_STATIC = new Set([
    "ai_quality_desc", "protein_desc", "protein_density_desc",
    "fiber_desc", "kcal_asc", "sugar_asc", "fat_asc", "sat_fat_asc", "salt_asc",
  ]);
  const SIZE_TOKEN_RE = /^\d+([.,]\d+)?(g|gr|kg|ml|l|lt|cl|adet|li|lu|lü|'li|'lu)?$/;
  const NAME_STOPWORDS = new Set(["g", "gr", "kg", "ml", "l", "lt", "x", "adet", "ve", "ile", "paket"]);
  const NET_G_RE = /(\d+(?:[.,]\d+)?)\s*(?:g|gr|gram)\b/gi;

  function parseNetGrams(name) {
    if (!name) return null;
    let last = null;
    let m;
    NET_G_RE.lastIndex = 0;
    while ((m = NET_G_RE.exec(name)) !== null) last = m[1];
    if (!last) return null;
    const v = Number(String(last).replace(",", "."));
    return isFinite(v) && v > 0 ? v : null;
  }

  function nameTokens(text) {
    const folded = trFold(text).replace(/[^a-z0-9%]+/g, " ");
    const out = new Set();
    for (const t of folded.split(/\s+/)) {
      if (t && !NAME_STOPWORDS.has(t) && !SIZE_TOKEN_RE.test(t) && t.length > 1) out.add(t);
    }
    return out;
  }

  let catalogPromise = null;
  let barcodesPromise = null;
  const shardCache = new Map();
  let shardCount = 128;

  async function fetchJson(url, opts = {}) {
    const res = await fetch(url, { signal: opts.signal, headers: { Accept: "application/json" } });
    if (!res.ok) {
      const err = new Error("HTTP " + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function getCatalog() {
    if (catalogPromise) return catalogPromise;
    catalogPromise = fetchJson("./data/catalog.json")
      .then((data) => {
        const rows = data.rows || [];
        return rows.map((r) => {
          const sku = r[0];
          const name = r[1] || "";
          const brand = r[2] || "";
          const top_category = r[3] || "";
          const category_name = r[4] || "";
          const category_path = r[5] || "";
          const ing = r[24] || "";
          const nameFold = trFold(name);
          const nbFold = nameFold + " " + trFold(brand);
          return {
            sku,
            name,
            brand,
            top_category,
            category_name,
            _catPath: category_path,
            shown_price_tl: r[6],
            image_url: r[7] || "",
            energy_kcal: r[8],
            protein_g: r[9],
            carbohydrate_g: r[10],
            sugar_g: r[11],
            fat_g: r[12],
            saturated_fat_g: r[13],
            fiber_g: r[14],
            salt_g: r[15],
            protein_per_100kcal: r[16],
            ai_quality_score: r[17],
            nutriscore_grade: r[18],
            nutriscore_points: r[19],
            nova_group: r[20],
            is_missing_data_estimate: !!r[21],
            has_error_anomaly: !!r[22],
            traffic_lights: r[23] || {},
            _nameFold: nameFold,
            _nbFold: nbFold,
            _fold: nbFold + " " + trFold(category_name) + " " + ing + " " + trFold(sku),
          };
        });
      })
      .catch((e) => { catalogPromise = null; throw e; });
    return catalogPromise;
  }

  function cmpNullLast(a, b, dir = 1) {
    const aNil = a === null || a === undefined || a === "";
    const bNil = b === null || b === undefined || b === "";
    if (aNil && bNil) return 0;
    if (aNil) return 1;
    if (bNil) return -1;
    if (a < b) return -1 * dir;
    if (a > b) return 1 * dir;
    return 0;
  }

  function cmpStr(a, b, dir = 1) {
    return String(a || "").localeCompare(String(b || ""), "tr-TR", { sensitivity: "base" }) * dir;
  }

  async function queryProductsStatic(params) {
    const catalog = await getCatalog();
    const qRaw = String(params.get("q") || "").trim();
    const qTokens = qRaw ? trFold(qRaw).split(/\s+/).filter(Boolean) : [];
    const topCat = String(params.get("top_category") || "").trim();
    const catName = String(params.get("category_name") || "").trim();
    const catPrefix = String(params.get("category_path_prefix") || "").trim();
    const onlyQuality = ["1", "true", "yes", "on"].includes(String(params.get("only_quality") || "").trim().toLowerCase());
    const includeErr = ["1", "true", "yes", "on"].includes(String(params.get("include_error_anomalies") || "").trim().toLowerCase());
    const sortKey = String(params.get("sort") || "default").trim();
    const isLeaderboard = LEADERBOARD_SORTS_STATIC.has(sortKey);

    const filtered = [];
    for (let i = 0; i < catalog.length; i++) {
      const it = catalog[i];
      if (topCat && it.top_category !== topCat) continue;
      if (catName && it.category_name !== catName) continue;
      if (catPrefix && it._catPath !== catPrefix && !it._catPath.startsWith(catPrefix + " > ")) continue;
      if (onlyQuality && !isNum(it.ai_quality_score)) continue;
      if (isLeaderboard && !includeErr && it.has_error_anomaly) continue;
      if (qTokens.length) {
        let ok = true;
        for (let j = 0; j < qTokens.length; j++) {
          if (!it._fold.includes(qTokens[j])) { ok = false; break; }
        }
        if (!ok) continue;
      }
      filtered.push(it);
    }

    const numSort = (field, dir) => (a, b) => cmpNullLast(a[field], b[field], dir) || cmpStr(a.name, b.name, 1);
    const sorters = {
      default: (a, b) => cmpStr(a.top_category, b.top_category, 1) || cmpStr(a.category_name, b.category_name, 1) || cmpStr(a.name, b.name, 1),
      ai_quality_desc: numSort("ai_quality_score", -1),
      ai_quality_asc: numSort("ai_quality_score", 1),
      name_asc: (a, b) => cmpStr(a.name, b.name, 1),
      name_desc: (a, b) => cmpStr(a.name, b.name, -1),
      price_asc: numSort("shown_price_tl", 1),
      price_desc: numSort("shown_price_tl", -1),
      kcal_asc: numSort("energy_kcal", 1),
      kcal_desc: numSort("energy_kcal", -1),
      protein_asc: numSort("protein_g", 1),
      protein_desc: numSort("protein_g", -1),
      protein_density_desc: (a, b) => {
        const av = isNum(a.energy_kcal) && a.energy_kcal >= 15 && isNum(a.protein_g) ? a.protein_g * 100 / a.energy_kcal : null;
        const bv = isNum(b.energy_kcal) && b.energy_kcal >= 15 && isNum(b.protein_g) ? b.protein_g * 100 / b.energy_kcal : null;
        return cmpNullLast(av, bv, -1) || cmpNullLast(a.protein_g, b.protein_g, -1) || cmpStr(a.name, b.name, 1);
      },
      carb_asc: numSort("carbohydrate_g", 1),
      carb_desc: numSort("carbohydrate_g", -1),
      sugar_asc: numSort("sugar_g", 1),
      sugar_desc: numSort("sugar_g", -1),
      fat_asc: numSort("fat_g", 1),
      fat_desc: numSort("fat_g", -1),
      sat_fat_asc: numSort("saturated_fat_g", 1),
      sat_fat_desc: numSort("saturated_fat_g", -1),
      fiber_asc: numSort("fiber_g", 1),
      fiber_desc: numSort("fiber_g", -1),
      salt_asc: numSort("salt_g", 1),
      salt_desc: numSort("salt_g", -1),
      relevance: (a, b) => {
        if (!qTokens.length) {
          return cmpNullLast(a.ai_quality_score, b.ai_quality_score, -1) || cmpNullLast(a.energy_kcal, b.energy_kcal, 1) || cmpStr(a.name, b.name, 1);
        }
        let ha = 0, hb = 0;
        for (let j = 0; j < qTokens.length; j++) {
          if (a._nbFold.includes(qTokens[j])) ha++;
          if (b._nbFold.includes(qTokens[j])) hb++;
        }
        if (ha !== hb) return hb - ha;
        const sa = a._nameFold.includes(qTokens[0]) ? 0 : 1;
        const sb = b._nameFold.includes(qTokens[0]) ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return (
          cmpNullLast(a.ai_quality_score, b.ai_quality_score, -1) ||
          cmpNullLast(a.energy_kcal, b.energy_kcal, 1) ||
          (a.name.length - b.name.length)
        );
      },
    };

    const effectiveSort = sorters[sortKey] ? sortKey : "default";
    filtered.sort(sorters[effectiveSort]);

    let page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    let pageSize = parseInt(params.get("page_size") || "48", 10) || 48;
    pageSize = Math.max(12, Math.min(100, pageSize));
    const total = filtered.length;
    const totalPages = total > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
    if (page > totalPages) page = totalPages;
    const offset = (page - 1) * pageSize;

    return {
      items: filtered.slice(offset, offset + pageSize),
      total,
      page,
      page_size: pageSize,
      total_pages: totalPages,
      sort: effectiveSort,
    };
  }

  async function getProductStatic(sku) {
    if (detailCache.has(sku)) return detailCache.get(sku);
    const shardKey = skuShard(sku, shardCount);
    if (!shardCache.has(shardKey)) {
      shardCache.set(
        shardKey,
        fetchJson(`./data/p/${shardKey}.json`).catch((e) => {
          shardCache.delete(shardKey);
          throw e;
        })
      );
    }
    const [shard, catalog] = await Promise.all([shardCache.get(shardKey), getCatalog()]);
    const raw = shard && shard[sku];
    if (!raw) {
      const err = new Error("HTTP 404");
      err.status = 404;
      throw err;
    }

    const d = { ...raw };
    const catName = d.category_name || "";
    const currQ = isNum(d.ai_quality_score) ? Number(d.ai_quality_score) : null;
    const currPrice = isNum(d.shown_price_tl) ? Number(d.shown_price_tl) : null;

    if (catName) {
      const peersScored = [];
      let higher = 0;
      let totalScored = 0;
      for (let i = 0; i < catalog.length; i++) {
        const it = catalog[i];
        if (it.category_name !== catName || !isNum(it.ai_quality_score)) continue;
        const iq = Number(it.ai_quality_score);
        totalScored++;
        if (currQ !== null && iq > currQ) higher++;
        if (it.sku === sku || it.has_error_anomaly) continue;
        if (currQ !== null && iq <= currQ) continue;
        peersScored.push(it);
      }
      peersScored.sort((a, b) => cmpNullLast(a.ai_quality_score, b.ai_quality_score, -1) || cmpNullLast(a.shown_price_tl, b.shown_price_tl, 1));
      d.better_alternatives = peersScored.slice(0, 6).map((ar) => ({
        ...ar,
        score_diff: currQ !== null ? Math.round(Number(ar.ai_quality_score) - currQ) : null,
        price_diff_tl: currPrice !== null && isNum(ar.shown_price_tl) ? Math.round((Number(ar.shown_price_tl) - currPrice) * 100) / 100 : null,
      }));
      d.aisle_rank = currQ !== null ? { rank: higher + 1, total: totalScored, category: catName } : null;
    } else {
      d.better_alternatives = [];
      d.aisle_rank = null;
    }

    detailCache.set(sku, d);
    return d;
  }

  async function lookupBarcodeStatic(codeRaw) {
    const code = String(codeRaw || "").replace(/\D/g, "");
    const result = { code, sku: null, matched_by: null, source_name: null, source: null, candidates: [] };
    if (code.length < 6) return result;

    if (!barcodesPromise) {
      barcodesPromise = fetchJson("./data/barcodes.json").catch((e) => { barcodesPromise = null; throw e; });
    }
    const [bc, catalog] = await Promise.all([barcodesPromise, getCatalog()]);
    if (bc.direct && bc.direct[code]) {
      return { ...result, sku: bc.direct[code], matched_by: "barcode" };
    }
    const entry = bc.bridge && bc.bridge[code];
    if (!entry) return result;

    const [source, bname, bbrand] = entry;
    result.source = source;
    result.source_name = bname;
    const target = nameTokens(bname);
    if (!target.size) return result;

    const brandFold = trFold(bbrand).trim();
    let pool = brandFold ? catalog.filter((it) => trFold(it.brand) === brandFold) : [];
    if (!pool.length) {
      const longest = Array.from(target).sort((a, b) => b.length - a.length).slice(0, 2);
      pool = catalog.filter((it) => longest.every((t) => it._nameFold.includes(t))).slice(0, 200);
    }

    const bsize = parseNetGrams(bname);
    const scored = [];
    for (let i = 0; i < pool.length; i++) {
      const it = pool[i];
      const toks = nameTokens(it.name);
      if (!toks.size) continue;
      let inter = 0;
      for (const t of target) if (toks.has(t)) inter++;
      let sim = inter / (target.size + toks.size - inter);
      const rsize = parseNetGrams(it.name);
      if (bsize && rsize && Math.abs(bsize - rsize) < 0.5) sim += 0.15;
      scored.push([sim, it]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const top = scored.filter(([s]) => s >= 0.3).slice(0, 5);
    result.candidates = top.map(([s, it]) => ({ ...it, similarity: Math.round(s * 100) / 100 }));
    if (top.length && top[0][0] >= 0.75) {
      result.sku = top[0][1].sku;
      result.matched_by = "name";
    }
    return result;
  }

  const detailCache = new Map();
  async function api(path, opts = {}) {
    if (IS_STATIC) {
      if (path === "/api/meta") {
        const m = await fetchJson("./data/meta.json", opts);
        if (m && isNum(m.shard_count)) shardCount = Number(m.shard_count);
        return m;
      }
      if (path.startsWith("/api/products?")) {
        return queryProductsStatic(new URLSearchParams(path.slice("/api/products?".length)));
      }
      if (path.startsWith("/api/products/")) {
        return getProductStatic(decodeURIComponent(path.slice("/api/products/".length)));
      }
      if (path.startsWith("/api/barcode/")) {
        return lookupBarcodeStatic(decodeURIComponent(path.slice("/api/barcode/".length)));
      }
    }
    const res = await fetch(path, { signal: opts.signal, headers: { Accept: "application/json" } });
    if (!res.ok) {
      const err = new Error("HTTP " + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }
  let metaPromise = null;
  const getMeta = () => (metaPromise ||= api("/api/meta").catch(() => (metaPromise = null, null)));

  async function getProduct(sku) {
    if (IS_STATIC) return getProductStatic(sku);
    if (detailCache.has(sku)) return detailCache.get(sku);
    const d = await api("/api/products/" + encodeURIComponent(sku));
    detailCache.set(sku, d);
    return d;
  }

  /* ------------------------------------------------------------------
     Local data: history + list
     ------------------------------------------------------------------ */
  const compact = (p) => ({
    sku: p.sku, name: p.name, brand: p.brand, image_url: p.image_url,
    ai_quality_score: p.ai_quality_score ?? null, category_name: p.category_name || "",
    shown_price_tl: p.shown_price_tl ?? null, ts: Date.now(),
  });
  const History = {
    all: () => store.get("lg_history", []),
    add(p) {
      const list = History.all().filter((x) => x.sku !== p.sku);
      list.unshift(compact(p));
      store.set("lg_history", list.slice(0, 60));
    },
    remove(sku) { store.set("lg_history", History.all().filter((x) => x.sku !== sku)); },
    clear() { store.set("lg_history", []); },
  };
  const MyList = {
    all: () => store.get("lg_list", []),
    has: (sku) => MyList.all().some((x) => x.sku === sku),
    toggle(p) {
      const list = MyList.all();
      const i = list.findIndex((x) => x.sku === p.sku);
      if (i >= 0) { list.splice(i, 1); store.set("lg_list", list); return false; }
      list.unshift(compact(p));
      store.set("lg_list", list);
      return true;
    },
    remove(sku) { store.set("lg_list", MyList.all().filter((x) => x.sku !== sku)); },
  };

  /* ------------------------------------------------------------------
     Shared components
     ------------------------------------------------------------------ */
  const PLACEHOLDER = `<svg class="ic ph"><use href="#i-leaf"/></svg>`;
  const img = (url, alt = "") =>
    url ? `<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async" data-img />` : PLACEHOLDER;

  const estBadge = (p) =>
    p && p.is_missing_data_estimate
      ? `<span class="tag tag-est" title="İçindekiler ve 100 g besin tablosu paylaşılmadığı için puan ürün adından tahmin edilmiştir">Veri eksik / Tahmini</span>`
      : "";

  function productRow(p, opts = {}) {
    const s = scoreOf(p);
    const b = bandOf(s);
    const meta = [];
    if (!b && NS_OK(p.nutriscore_grade)) meta.push(`<span class="ns-text">Nutri-Score ${esc(String(p.nutriscore_grade).toUpperCase())}</span>`);
    else meta.push(`<span class="score band-text" data-band="${b}">${esc(BANDS[b].short)}</span>`);
    if (p.category_name) meta.push(`<span class="sep"></span><span>${esc(p.category_name)}</span>`);
    if (p.is_missing_data_estimate) meta.push(estBadge(p));
    const remove = opts.removable
      ? `<button class="row-remove" type="button" data-remove="${esc(p.sku)}" aria-label="Kaldır">${icon("x", "ic-sm")}</button>`
      : "";
    return `
      <a class="prow" href="#/urun/${encodeURIComponent(p.sku)}">
        <span class="thumb">${img(p.image_url, p.name)}</span>
        <span class="prow-main">
          ${p.brand ? `<span class="prow-brand">${esc(p.brand)}</span>` : ""}
          <span class="prow-name">${esc(p.name)}</span>
          <span class="prow-meta">${meta.join("")}</span>
        </span>
        <span class="prow-aside">${badge(s, "", p.nutriscore_grade)}</span>
        ${remove}
      </a>`;
  }

  function productCard(p, extra = "") {
    const s = scoreOf(p);
    return `
      <a class="pcard" href="#/urun/${encodeURIComponent(p.sku)}">
        <span class="pcard-img">${img(p.image_url, p.name)}</span>
        ${badge(s, "badge-sm", p.nutriscore_grade)}
        <span class="pcard-body">
          ${p.brand ? `<span class="pcard-brand">${esc(p.brand)}</span>` : ""}
          <span class="pcard-name">${esc(p.name)}</span>
          ${p.is_missing_data_estimate ? `<div class="pcard-est">${estBadge(p)}</div>` : ""}
          <span class="pcard-foot">
            <span class="pcard-price">${fmtPrice(p.shown_price_tl)}</span>
            ${extra}
          </span>
        </span>
      </a>`;
  }

  const skeletonRows = (n = 6) =>
    `<div class="plist">${Array.from({ length: n }, () => `<div class="skel skel-row"></div>`).join("")}</div>`;

  function emptyState({ ic = "compass", title, text, action = "" }) {
    return `<div class="empty"><div class="empty-icon">${icon(ic)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
  }

  function legendHtml() {
    return `
      <div class="scale-bar">
        <span style="background:var(--s1)"></span><span style="background:var(--s2)"></span>
        <span style="background:var(--s3)"></span><span style="background:var(--s4)"></span><span style="background:var(--s5)"></span>
      </div>
      <div class="legend">
        ${[5, 4, 3, 2, 1].map((b) => `
          <div class="legend-row score" data-band="${b}">
            <span class="legend-swatch"></span>
            <span class="legend-range">${BANDS[b].range}</span>
            <span><span class="legend-label">${BANDS[b].label}</span><br><span class="legend-desc">${BANDS[b].desc}</span></span>
          </div>`).join("")}
      </div>`;
  }

  const footerNote = () => `
    <p class="footer-note">
      Veriler satıcı/üretici beyanından alınmıştır; güncel bilgi için ambalajı kontrol edin.<br>
      <b>Tıbbi tavsiye değildir.</b> Değerlendirmeler EFSA, DSÖ, NOVA ve Türk Gıda Kodeksi ilkelerine dayanır.
    </p>`;

  /* ------------------------------------------------------------------
     Top bar context (mobile product page)
     ------------------------------------------------------------------ */
  function setContext(html) {
    if (html) {
      topbarContext.innerHTML = html;
      document.body.classList.add("has-context");
    } else {
      topbarContext.innerHTML = "";
      document.body.classList.remove("has-context");
    }
  }

  function updateNav(name) {
    $$("[data-nav]").forEach((a) => a.classList.toggle("is-active", a.dataset.nav === name));
  }

  /* ------------------------------------------------------------------
     Router
     ------------------------------------------------------------------ */
  let navDepth = 0;
  let currentRoute = "";

  function parseHash() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, qs] = raw.split("?");
    return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(qs || "") };
  }

  function goBack() {
    if (navDepth > 1) history.back();
    else location.hash = "#/";
  }

  async function router() {
    Scanner.close();
    const { parts, params } = parseHash();
    const name = parts[0] || "home";
    const routeKey = location.hash;
    const prevExplore = currentRoute.startsWith("#/kesfet");
    currentRoute = routeKey;
    navDepth++;

    setContext(null);
    topbar.classList.remove("show-title");
    updateCompareBar(name);
    view.classList.toggle("is-wide", name === "tablo");

    switch (name) {
      case "kesfet": updateNav("kesfet"); return renderExplore(params);
      case "tablo": updateNav("tablo"); return renderTablo(params);
      case "karsilastir": updateNav(""); return renderCompare();
      case "urun": updateNav(""); return renderProduct(parts[1], params);
      case "gecmis": updateNav("gecmis"); return renderHistory();
      case "listem": updateNav("listem"); return renderList();
      case "hakkinda": updateNav("hakkinda"); return renderAbout();
      default: updateNav("home"); return renderHome();
    }
  }

  /* ------------------------------------------------------------------
     HOME
     ------------------------------------------------------------------ */
  const CAT_EMOJI = {
    "Meyve, Sebze": "🥦", "Et, Tavuk, Balık": "🐟", "Süt, Kahvaltılık": "🥛", "Temel Gıda": "🫘",
    "İçecek": "🥤", "Atıştırmalık": "🥨", "Fırın, Pastane": "🥖", "Dondurulmuş Gıda": "❄️",
    "Hazır Yemek, Meze": "🥗", "Dondurma": "🍦",
  };
  const HIDDEN_CATS = new Set(["Seçkin Lezzetler!", "Gurmepack Yemek"]);

  async function renderHome() {
    window.scrollTo(0, 0);
    const recent = History.all().slice(0, 12);

    view.innerHTML = `
      <div class="hero-wrap">
        <section class="hero">
          <span class="hero-eyebrow"><span class="dot"></span>Market rafında cebindeki beslenme uzmanı</span>
          <h1 class="hero-title">Rafta ne var?<br><em>Okut, anla, seç.</em></h1>
          <p class="hero-sub">Barkodu okut ya da ürünü ara; saniyeler içinde sağlık puanını, artı ve eksilerini ve rafta seni bekleyen daha iyi alternatifleri gör.</p>
          <div class="hero-search">
            <a class="searchbox" href="#/kesfet?focus=1" aria-label="Ürün ara">
              ${icon("compass")}
              <span class="searchbox-fake">Ürün veya marka ara…</span>
              <span class="sb-btn sb-scan" data-action="scan" role="button" aria-label="Barkod tara">${icon("scan", "ic-sm")}</span>
            </a>
          </div>
          <button class="scan-cta is-mobile" type="button" data-action="scan">
            <span class="scan-cta-icon">${icon("scan")}</span>
            <span>
              <span class="scan-cta-title">Barkod tara</span><br>
              <span class="scan-cta-sub">Kamerayı ürünün barkoduna tut, gerisini bize bırak.</span>
            </span>
            ${icon("chev", "ic-chev")}
            <span class="scan-cta-deco"></span>
          </button>
          <div class="hero-points">
            <span>${icon("check")}0–100 arası net puan</span>
            <span>${icon("check")}Sade, jargonsuz açıklama</span>
            <span>${icon("check")}Reyondaki daha iyi seçenek</span>
          </div>
        </section>
        <aside class="hero-visual" id="heroVisual" aria-hidden="true"></aside>
      </div>

      ${installBanner()}

      ${recent.length ? `
        <section class="section">
          <div class="section-head">
            <div><h2 class="section-title">Son baktıkların</h2></div>
            <a class="link-more" href="#/gecmis">Tümü${icon("chev")}</a>
          </div>
          <div class="hscroll">${recent.map((p) => productCard(p)).join("")}</div>
        </section>` : ""}

      <section class="section">
        <div class="section-head">
          <div>
            <h2 class="section-title">Rafın yıldızları</h2>
            <p class="section-sub">En yüksek puanlı ürünler</p>
          </div>
          <a class="link-more" href="#/kesfet?sort=ai_quality_desc&scored=1">Tümü${icon("chev")}</a>
        </div>
        <div class="hscroll" id="topList">${Array.from({ length: 6 }, () => `<div class="pcard skel" style="height:250px"></div>`).join("")}</div>
      </section>

      <div class="home-cols">
        <section class="section">
          <div class="section-head"><div><h2 class="section-title">Reyonlara göz at</h2><p class="section-sub">Kategoriye göre ara, en iyiyi bul</p></div></div>
          <div class="cat-grid" id="catGrid">${Array.from({ length: 6 }, () => `<div class="skel" style="height:68px;border-radius:18px"></div>`).join("")}</div>
        </section>
        <aside class="section side">
          <div class="card pad">
            <h3 class="section-title" style="font-size:18px">Puan rehberi</h3>
            <p class="section-sub">Renkler ne anlama geliyor?</p>
            ${legendHtml()}
          </div>
        </aside>
      </div>
      ${footerNote()}
    `;

    // Top products
    api("/api/products?only_quality=1&sort=ai_quality_desc&page_size=12")
      .then((data) => {
        const el = $("#topList");
        if (!el) return;
        const items = data.items || [];
        el.innerHTML = items.map((p) => productCard(p)).join("") || `<p class="section-sub">Henüz puanlanmış ürün yok.</p>`;
        renderHeroVisual(items);
      })
      .catch(() => { const el = $("#topList"); if (el) el.innerHTML = `<p class="section-sub">Ürünler yüklenemedi.</p>`; });

    // Categories
    getMeta().then((meta) => {
      const el = $("#catGrid");
      if (!el || !meta) return;
      el.innerHTML = meta.categories
        .filter((c) => !HIDDEN_CATS.has(c.top_category))
        .map((c) => `
          <a class="cat-tile" href="#/kesfet?cat=${encodeURIComponent(c.top_category)}">
            <span class="cat-emoji">${CAT_EMOJI[c.top_category] || "🛒"}</span>
            <span><span class="cat-name">${esc(c.top_category)}</span><br><span class="cat-count">${fmt(c.count, 0)} ürün</span></span>
          </a>`).join("");
    });
  }

  function renderHeroVisual(items) {
    const el = $("#heroVisual");
    if (!el || !items.length) return;
    const p = items.find((x) => x.ai_quality_summary) || items[0];
    const low = items[items.length - 1];
    const mid = items[Math.floor(items.length / 2)];
    const s = scoreOf(p);
    const b = bandOf(s);
    el.innerHTML = `
      <div class="hv-blob"></div>
      <div class="hv-card">
        <div class="pd-head" style="flex-direction:row;align-items:center">
          <span class="pd-img" style="width:76px;height:76px;border-radius:18px">${img(p.image_url, p.name)}</span>
          <div style="min-width:0">
            <div class="pd-brand">${esc(p.brand)}</div>
            <div class="pd-name" style="font-size:17px">${esc(p.name)}</div>
          </div>
        </div>
        ${verdictHtml(s, p.ai_quality_band, p.ai_quality_summary, null, true)}
      </div>
      ${mid || (low && low !== p) ? `<div class="hv-chips-row">
        ${mid ? `<div class="hv-chip c1">${badge(scoreOf(mid))}<span>${esc(truncate(mid.name, 26))}</span></div>` : ""}
        ${low && low !== p ? `<div class="hv-chip c2">${badge(scoreOf(low))}<span>${esc(truncate(low.name, 26))}</span></div>` : ""}
      </div>` : ""}
    `;
  }
  const truncate = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");

  /* ------------------------------------------------------------------
     EXPLORE / SEARCH
     ------------------------------------------------------------------ */
  const SORTS = [
    ["relevance", "En alakalı"],
    ["ai_quality_desc", "En yüksek puan"],
    ["sugar_asc", "En az şeker"],
    ["salt_asc", "En az tuz"],
    ["protein_density_desc", "En çok protein"],
    ["fiber_desc", "En çok lif"],
    ["kcal_asc", "En düşük kalori"],
    ["price_asc", "En uygun fiyat"],
  ];

  const explore = { q: "", cat: "", sub: "", sort: "", scored: false, page: 1, items: [], total: 0, totalPages: 1, ctrl: null, key: "", scrollY: 0 };

  function exploreUrl() {
    const p = new URLSearchParams();
    if (explore.q) p.set("q", explore.q);
    if (explore.cat) p.set("cat", explore.cat);
    if (explore.sub) p.set("sub", explore.sub);
    if (explore.sort && explore.sort !== defaultSort()) p.set("sort", explore.sort);
    if (explore.scored) p.set("scored", "1");
    const s = p.toString();
    return "#/kesfet" + (s ? "?" + s : "");
  }
  const defaultSort = () => (explore.q ? "relevance" : "ai_quality_desc");

  function syncExploreUrl() {
    const url = exploreUrl();
    if (location.hash !== url) history.replaceState(null, "", url);
    currentRoute = url;
  }

  async function renderExplore(params) {
    const prevKey = explore.key;
    explore.q = params.get("q") || "";
    explore.cat = params.get("cat") || "";
    explore.sub = params.get("sub") || "";
    explore.sort = params.get("sort") || defaultSort();
    explore.scored = params.get("scored") === "1";
    const key = exploreUrl();
    const restore = key === prevKey && explore.items.length > 0;
    if (!restore) window.scrollTo(0, 0);

    view.innerHTML = `
      <div class="explore-head">
        <form class="searchbox" id="searchForm" role="search" autocomplete="off">
          ${icon("compass")}
          <input id="q" type="search" enterkeyhint="search" placeholder="Ürün, marka veya içerik ara…" value="${esc(explore.q)}" aria-label="Ara" />
          <button type="button" class="sb-btn" id="qClear" aria-label="Temizle" ${explore.q ? "" : "hidden"}>${icon("x", "ic-sm")}</button>
          <button type="button" class="sb-btn sb-scan" data-action="scan" aria-label="Barkod tara">${icon("scan", "ic-sm")}</button>
        </form>
        <div class="chips" id="catChips"></div>
        <div class="chips" id="subChips" hidden></div>
      </div>
      <div class="toolbar">
        <span class="result-count" id="resultCount">&nbsp;</span>
        <div class="toolbar-right">
          <label class="toggle"><input type="checkbox" id="scoredToggle" ${explore.scored ? "checked" : ""}/><span class="track"></span><span>Puanlı</span></label>
          <select class="select" id="sortSelect" aria-label="Sırala"></select>
        </div>
      </div>
      <div id="results">${restore ? "" : skeletonRows()}</div>
      <div class="load-more" id="loadMore"></div>
    `;

    const input = $("#q");
    renderSortOptions();
    renderCatChips();

    input.addEventListener("input", debounce(() => {
      const v = input.value.trim();
      $("#qClear").hidden = !v;
      const hadQ = !!explore.q;
      explore.q = v;
      if (!!v !== hadQ) { explore.sort = defaultSort(); renderSortOptions(); }
      runSearch();
    }, 220));
    $("#searchForm").addEventListener("submit", (e) => { e.preventDefault(); input.blur(); });
    $("#qClear").addEventListener("click", () => { input.value = ""; input.dispatchEvent(new Event("input")); input.focus(); });
    $("#scoredToggle").addEventListener("change", (e) => { explore.scored = e.target.checked; runSearch(); });
    $("#sortSelect").addEventListener("change", (e) => { explore.sort = e.target.value; runSearch(); });

    if (params.get("focus") === "1") {
      history.replaceState(null, "", exploreUrl());
      setTimeout(() => input.focus(), 60);
    }

    if (restore) {
      paintResults(false);
      requestAnimationFrame(() => window.scrollTo(0, explore.scrollY));
    } else {
      runSearch();
    }
  }

  function renderSortOptions() {
    const sel = $("#sortSelect");
    if (!sel) return;
    sel.innerHTML = SORTS.filter(([v]) => v !== "relevance" || explore.q)
      .map(([v, l]) => `<option value="${v}" ${v === explore.sort ? "selected" : ""}>${l}</option>`).join("");
  }

  async function renderCatChips() {
    const meta = await getMeta();
    const el = $("#catChips");
    if (!el || !meta) return;
    const cats = meta.categories.filter((c) => !HIDDEN_CATS.has(c.top_category));
    el.innerHTML =
      `<button class="chip ${!explore.cat ? "is-on" : ""}" data-cat="">Tümü</button>` +
      cats.map((c) => `<button class="chip ${explore.cat === c.top_category ? "is-on" : ""}" data-cat="${esc(c.top_category)}">${CAT_EMOJI[c.top_category] || ""} ${esc(c.top_category)}</button>`).join("");
    el.onclick = (e) => {
      const b = e.target.closest("[data-cat]");
      if (!b) return;
      explore.cat = b.dataset.cat;
      explore.sub = "";
      renderCatChips();
      runSearch();
    };
    const active = el.querySelector(".is-on");
    if (active && explore.cat) active.scrollIntoView({ inline: "center", block: "nearest" });

    const subEl = $("#subChips");
    const cat = cats.find((c) => c.top_category === explore.cat);
    if (!cat) { subEl.hidden = true; return; }
    subEl.hidden = false;
    subEl.innerHTML =
      `<button class="chip chip-sub ${!explore.sub ? "is-on" : ""}" data-sub="">Tüm ${esc(cat.top_category)}</button>` +
      cat.subcategories.map((s) => `<button class="chip chip-sub ${explore.sub === s.name ? "is-on" : ""}" data-sub="${esc(s.name)}">${esc(s.name)} <span class="count">${s.count}</span></button>`).join("");
    subEl.onclick = (e) => {
      const b = e.target.closest("[data-sub]");
      if (!b) return;
      explore.sub = b.dataset.sub;
      $$(".chip-sub", subEl).forEach((x) => x.classList.toggle("is-on", x === b));
      runSearch();
    };
  }

  async function runSearch(append = false) {
    if (!append) explore.page = 1;
    syncExploreUrl();
    explore.key = exploreUrl();
    if (explore.ctrl) explore.ctrl.abort();
    const ctrl = (explore.ctrl = new AbortController());

    const p = new URLSearchParams({ page: explore.page, page_size: 24, sort: explore.sort });
    if (explore.q) p.set("q", explore.q);
    if (explore.cat) p.set("top_category", explore.cat);
    if (explore.sub) p.set("category_name", explore.sub);
    if (explore.scored) p.set("only_quality", "1");

    if (!append) { const r = $("#results"); if (r && !r.querySelector(".prow")) r.innerHTML = skeletonRows(); }
    try {
      const data = await api("/api/products?" + p.toString(), { signal: ctrl.signal });
      explore.items = append ? explore.items.concat(data.items) : data.items;
      explore.total = data.total;
      explore.totalPages = data.total_pages;
      paintResults(append);
    } catch (e) {
      if (e.name === "AbortError") return;
      const r = $("#results");
      if (r) r.innerHTML = emptyState({ ic: "alert", title: "Bağlantı sorunu", text: "Sonuçlar yüklenemedi. İnternet bağlantını kontrol edip tekrar dene." });
    }
  }

  function paintResults() {
    const r = $("#results");
    if (!r) return;
    $("#resultCount").innerHTML = `<b>${fmt(explore.total, 0)}</b> ürün`;
    if (!explore.items.length) {
      r.innerHTML = emptyState({
        ic: "compass",
        title: "Sonuç bulunamadı",
        text: explore.q ? `“${explore.q}” için eşleşen ürün yok. Farklı bir kelime dene ya da barkodu okut.` : "Bu filtrelerle ürün bulunamadı.",
        action: `<button class="btn btn-primary" data-action="scan">${icon("scan", "ic-sm")}Barkod tara</button>`,
      });
      $("#loadMore").innerHTML = "";
      return;
    }
    r.innerHTML = `<div class="plist is-grid">${explore.items.map((p) => productRow(p)).join("")}</div>`;
    const lm = $("#loadMore");
    if (explore.page < explore.totalPages) {
      lm.innerHTML = `<button class="btn btn-ghost" id="moreBtn">Daha fazla göster</button>`;
      $("#moreBtn").onclick = (e) => { e.target.disabled = true; e.target.textContent = "Yükleniyor…"; explore.page++; runSearch(true); };
    } else lm.innerHTML = "";
  }

  /* ------------------------------------------------------------------
     TABLO (Amazon-style branching category tree + sortable table)
     ------------------------------------------------------------------ */
  const TABLO_COLS = [
    { key: "name", label: "Ürün", asc: "name_asc", desc: "name_desc", def: "asc" },
    { key: "score", label: "Puan", asc: "ai_quality_asc", desc: "ai_quality_desc", def: "desc", cls: "col-score" },
    { key: "kcal", label: "Kalori", asc: "kcal_asc", desc: "kcal_desc", def: "asc" },
    { key: "protein", label: "Protein", asc: "protein_asc", desc: "protein_desc", def: "desc" },
    { key: "carb", label: "Karb", asc: "carb_asc", desc: "carb_desc", def: "asc" },
    { key: "sugar", label: "Şeker", asc: "sugar_asc", desc: "sugar_desc", def: "asc" },
    { key: "fat", label: "Yağ", asc: "fat_asc", desc: "fat_desc", def: "asc" },
    { key: "fiber", label: "Lif", asc: "fiber_asc", desc: "fiber_desc", def: "desc" },
    { key: "salt", label: "Tuz", asc: "salt_asc", desc: "salt_desc", def: "asc" },
    { key: "price", label: "Fiyat", asc: "price_asc", desc: "price_desc", def: "asc" },
  ];

  const tablo = {
    path: "",
    q: "",
    sort: "ai_quality_desc",
    scored: false,
    page: 1,
    total: 0,
    totalPages: 1,
    expanded: new Set(),
    treeFilter: "",
    ctrl: null,
  };

  function tabloUrl() {
    const p = new URLSearchParams();
    if (tablo.path) p.set("path", tablo.path);
    if (tablo.q) p.set("q", tablo.q);
    if (tablo.sort && tablo.sort !== "ai_quality_desc") p.set("sort", tablo.sort);
    if (tablo.scored) p.set("scored", "1");
    if (tablo.page > 1) p.set("page", String(tablo.page));
    const s = p.toString();
    return "#/tablo" + (s ? "?" + s : "");
  }

  function syncTabloUrl() {
    const url = tabloUrl();
    if (location.hash !== url) history.replaceState(null, "", url);
    currentRoute = url;
  }

  function expandAncestors(path) {
    if (!path) return;
    const parts = path.split(" > ");
    let cur = "";
    for (let i = 0; i < parts.length; i++) {
      cur = cur ? cur + " > " + parts[i] : parts[i];
      tablo.expanded.add(cur);
    }
  }

  function filterCategoryTree(nodes, qLow) {
    if (!qLow) return nodes;
    const out = [];
    for (const n of nodes) {
      const selfHit = n.name.toLocaleLowerCase("tr-TR").includes(qLow);
      const children = filterCategoryTree(n.children || [], qLow);
      if (selfHit || children.length) {
        out.push({ ...n, children: selfHit && !children.length ? n.children || [] : children });
      }
    }
    return out;
  }

  function renderTreeNodes(nodes, forceExpand) {
    return nodes.map((n) => {
      const hasKids = n.children && n.children.length > 0;
      const isOpen = hasKids && (forceExpand || tablo.expanded.has(n.path));
      const isActive = tablo.path === n.path;
      return `
        <div class="tree-node">
          <div class="tree-row ${isActive ? "is-active" : ""}">
            ${hasKids
              ? `<button class="tree-toggle ${isOpen ? "is-open" : ""}" type="button" data-tree-toggle="${esc(n.path)}" aria-label="${esc(n.name)} alt kategorileri" aria-expanded="${isOpen}">${icon("chev", "ic-xs")}</button>`
              : `<span class="tree-spacer" aria-hidden="true"></span>`}
            <button class="tree-btn" type="button" data-tree-path="${esc(n.path)}" title="${esc(n.path)}">${esc(n.name)}</button>
            <span class="tree-cnt">${fmt(n.count, 0)}</span>
          </div>
          ${hasKids && isOpen ? `<div class="tree-children">${renderTreeNodes(n.children, forceExpand)}</div>` : ""}
        </div>`;
    }).join("");
  }

  async function paintTabloTree() {
    const body = $("#treeBody");
    if (!body) return;
    const meta = await getMeta();
    if (!meta || !body.isConnected) return;
    const rawTree = meta.category_tree || [];
    const qLow = tablo.treeFilter.trim().toLocaleLowerCase("tr-TR");
    const filtered = filterCategoryTree(rawTree, qLow);
    const totalCount = meta.total_products || 0;
    const allRow = qLow ? "" : `
      <div class="tree-row ${!tablo.path ? "is-active" : ""}">
        <span class="tree-spacer" aria-hidden="true"></span>
        <button class="tree-btn" type="button" data-tree-path="">Tüm Kategoriler</button>
        <span class="tree-cnt">${fmt(totalCount, 0)}</span>
      </div>`;
    body.innerHTML = allRow + (filtered.length
      ? renderTreeNodes(filtered, !!qLow)
      : `<div class="tree-empty">Eşleşen kategori yok</div>`);
  }

  function paintTabloCrumbs() {
    const el = $("#tabloCrumbs");
    if (!el) return;
    const parts = tablo.path ? tablo.path.split(" > ") : [];
    const html = [`<button type="button" data-crumb="">Tümü</button>`];
    let cur = "";
    parts.forEach((p, i) => {
      cur = cur ? cur + " > " + p : p;
      html.push(`<span class="crumb-sep">›</span>`);
      if (i === parts.length - 1) html.push(`<span class="crumb-cur">${esc(p)}</span>`);
      else html.push(`<button type="button" data-crumb="${esc(cur)}">${esc(p)}</button>`);
    });
    el.innerHTML = html.join("");
  }

  function closeCatDrawer() {
    const sb = $("#catSidebar");
    const bd = $("#catBackdrop");
    if (sb) sb.classList.remove("is-open");
    if (bd) bd.hidden = true;
    document.body.style.overflow = "";
  }

  function openCatDrawer() {
    const sb = $("#catSidebar");
    const bd = $("#catBackdrop");
    if (sb) sb.classList.add("is-open");
    if (bd) bd.hidden = false;
    document.body.style.overflow = "hidden";
  }

  async function renderTablo(params) {
    window.scrollTo(0, 0);
    tablo.path = params.get("path") || "";
    tablo.q = params.get("q") || "";
    tablo.sort = params.get("sort") || "ai_quality_desc";
    tablo.scored = params.get("scored") === "1";
    tablo.page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    tablo.treeFilter = "";
    if (tablo.path) expandAncestors(tablo.path);

    view.innerHTML = `
      <div class="tablo-layout">
        <div class="cat-backdrop" id="catBackdrop" hidden></div>
        <aside class="cat-sidebar" id="catSidebar" aria-label="Kategori ağacı">
          <div class="cat-sidebar-head">
            <span class="cat-sidebar-title">Kategoriler</span>
            <button class="icon-btn cat-close-btn" type="button" id="catCloseBtn" aria-label="Kategorileri kapat">${icon("x", "ic-sm")}</button>
          </div>
          <div class="tree-search-wrap">
            <input class="tree-search" id="treeSearch" type="search" placeholder="Kategori ara…" autocomplete="off" aria-label="Kategori ara" />
          </div>
          <div class="tree-body" id="treeBody"><div class="skel" style="height:260px;margin:8px"></div></div>
        </aside>

        <section class="tablo-main">
          <nav class="crumbs" id="tabloCrumbs" aria-label="Kategori yolu"></nav>
          <div class="tablo-bar">
            <button class="btn-cats-mobile" type="button" id="catOpenBtn">${icon("sliders", "ic-sm")}<span>Kategoriler</span></button>
            <form class="searchbox tablo-search" id="tabloSearchForm" autocomplete="off">
              ${icon("compass", "ic-sm")}
              <input id="tabloQ" type="search" enterkeyhint="search" placeholder="Bu kategoride ara…" value="${esc(tablo.q)}" aria-label="Tabloda ara" />
              <button type="button" class="sb-btn" id="tabloQClear" aria-label="Temizle" ${tablo.q ? "" : "hidden"}>${icon("x", "ic-sm")}</button>
            </form>
            <div class="tablo-bar-meta">
              <label class="toggle"><input type="checkbox" id="tabloScored" ${tablo.scored ? "checked" : ""}/><span class="track"></span><span>Puanlı</span></label>
              <span class="result-count" id="tabloCount">&nbsp;</span>
            </div>
          </div>
          <div class="card tbl-wrap" id="tabloWrap"></div>
          <div class="pager" id="tabloPager"></div>
        </section>
      </div>`;

    paintTabloCrumbs();
    paintTabloTree();
    runTabloQuery();

    const treeBody = $("#treeBody");
    treeBody.addEventListener("click", (e) => {
      const tog = e.target.closest("[data-tree-toggle]");
      if (tog) {
        const p = tog.dataset.treeToggle;
        if (tablo.expanded.has(p)) tablo.expanded.delete(p);
        else tablo.expanded.add(p);
        paintTabloTree();
        return;
      }
      const btn = e.target.closest("[data-tree-path]");
      if (btn) {
        const p = btn.dataset.treePath;
        tablo.path = p;
        tablo.page = 1;
        if (p) tablo.expanded.add(p);
        closeCatDrawer();
        paintTabloCrumbs();
        paintTabloTree();
        runTabloQuery();
      }
    });

    $("#treeSearch").addEventListener("input", debounce((e) => {
      tablo.treeFilter = e.target.value;
      paintTabloTree();
    }, 120));

    $("#tabloCrumbs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-crumb]");
      if (!b) return;
      tablo.path = b.dataset.crumb;
      tablo.page = 1;
      if (tablo.path) expandAncestors(tablo.path);
      paintTabloCrumbs();
      paintTabloTree();
      runTabloQuery();
    });

    const tq = $("#tabloQ");
    tq.addEventListener("input", debounce(() => {
      const v = tq.value.trim();
      $("#tabloQClear").hidden = !v;
      tablo.q = v;
      tablo.page = 1;
      runTabloQuery();
    }, 220));
    $("#tabloSearchForm").addEventListener("submit", (e) => { e.preventDefault(); tq.blur(); });
    $("#tabloQClear").addEventListener("click", () => { tq.value = ""; tq.dispatchEvent(new Event("input")); tq.focus(); });
    $("#tabloScored").addEventListener("change", (e) => { tablo.scored = e.target.checked; tablo.page = 1; runTabloQuery(); });

    $("#catOpenBtn").addEventListener("click", openCatDrawer);
    $("#catCloseBtn").addEventListener("click", closeCatDrawer);
    $("#catBackdrop").addEventListener("click", closeCatDrawer);
  }

  async function runTabloQuery() {
    syncTabloUrl();
    if (tablo.ctrl) tablo.ctrl.abort();
    const ctrl = (tablo.ctrl = new AbortController());

    const p = new URLSearchParams({
      page: String(tablo.page),
      page_size: "36",
      sort: tablo.sort,
    });
    if (tablo.path) p.set("category_path_prefix", tablo.path);
    if (tablo.q) p.set("q", tablo.q);
    if (tablo.scored) p.set("only_quality", "1");

    const wrap = $("#tabloWrap");
    if (wrap && !wrap.querySelector("table")) {
      wrap.innerHTML = `<div style="padding:18px">${skeletonRows(6)}</div>`;
    }

    try {
      const data = await api("/api/products?" + p.toString(), { signal: ctrl.signal });
      if (!$("#tabloWrap")) return;
      tablo.total = data.total;
      tablo.totalPages = data.total_pages;
      tablo.page = data.page;
      paintTabloTable(data.items || []);
    } catch (e) {
      if (e.name === "AbortError") return;
      const w = $("#tabloWrap");
      if (w) w.innerHTML = emptyState({ ic: "alert", title: "Bağlantı sorunu", text: "Tablo yüklenemedi. Tekrar deneyebilirsin." });
    }
  }

  function tlCell(val, level, unit) {
    if (!isNum(val)) return `<td class="num-muted">—</td>`;
    const dot = level ? `<span class="tl-dot ${esc(level)}"></span>` : "";
    return `<td>${dot}${fmt(val, 1)}${unit ? " " + unit : ""}</td>`;
  }

  function numCell(val, d = 1) {
    if (!isNum(val)) return `<td class="num-muted">—</td>`;
    return `<td>${fmt(val, d)}</td>`;
  }

  function paintTabloTable(items) {
    const wrap = $("#tabloWrap");
    const countEl = $("#tabloCount");
    const pager = $("#tabloPager");
    if (!wrap) return;
    if (countEl) countEl.innerHTML = `<b>${fmt(tablo.total, 0)}</b> ürün`;

    if (!items.length) {
      wrap.innerHTML = emptyState({
        ic: "compass",
        title: "Ürün bulunamadı",
        text: "Bu kategori veya filtrelerle eşleşen ürün yok.",
      });
      if (pager) pager.innerHTML = "";
      return;
    }

    const thead = TABLO_COLS.map((c) => {
      const isAsc = tablo.sort === c.asc;
      const isDesc = tablo.sort === c.desc;
      const active = isAsc || isDesc;
      const ind = isAsc ? "↑" : isDesc ? "↓" : "";
      return `<th class="${c.cls || ""}"><button class="th-sort ${active ? "is-active" : ""}" type="button" data-sort-key="${c.key}">${c.label}<span class="sort-ind">${ind}</span></button></th>`;
    }).join("");

    const tbody = items.map((p) => {
      const tl = p.traffic_lights || {};
      const s = scoreOf(p);
      return `
        <tr data-sku="${esc(p.sku)}">
          <td>
            <div class="tprod">
              <span class="tprod-thumb">${img(p.image_url, p.name)}</span>
              <span class="tprod-info">
                ${p.brand ? `<span class="tprod-brand">${esc(p.brand)}</span>` : ""}
                <a class="tprod-name" href="#/urun/${encodeURIComponent(p.sku)}">${esc(p.name)}</a>
                ${p.is_missing_data_estimate ? `<span class="tprod-tags">${estBadge(p)}</span>` : ""}
              </span>
            </div>
          </td>
          <td class="col-score">${badge(s, "badge-sm", p.nutriscore_grade)}</td>
          ${numCell(p.energy_kcal, 0)}
          ${numCell(p.protein_g, 1)}
          ${numCell(p.carbohydrate_g, 1)}
          ${tlCell(p.sugar_g, tl.sugar, "")}
          ${numCell(p.fat_g, 1)}
          ${numCell(p.fiber_g, 1)}
          ${tlCell(p.salt_g, tl.salt, "")}
          <td>${isNum(p.shown_price_tl) ? fmtPrice(p.shown_price_tl) : `<span class="num-muted">—</span>`}</td>
        </tr>`;
    }).join("");

    wrap.innerHTML = `<table class="ptable"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;

    wrap.querySelectorAll("[data-sort-key]").forEach((b) => {
      b.addEventListener("click", () => {
        const col = TABLO_COLS.find((c) => c.key === b.dataset.sortKey);
        if (!col) return;
        if (tablo.sort === col.asc) tablo.sort = col.desc;
        else if (tablo.sort === col.desc) tablo.sort = col.asc;
        else tablo.sort = col.def === "desc" ? col.desc : col.asc;
        tablo.page = 1;
        runTabloQuery();
      });
    });

    wrap.querySelectorAll("tbody tr[data-sku]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        location.hash = "#/urun/" + encodeURIComponent(tr.dataset.sku);
      });
    });

    if (pager) {
      if (tablo.totalPages <= 1) {
        pager.innerHTML = "";
      } else {
        pager.innerHTML = `
          <button class="btn btn-ghost btn-sm" type="button" id="pgPrev" ${tablo.page <= 1 ? "disabled" : ""}>Önceki</button>
          <span class="pager-info">Sayfa ${tablo.page} / ${tablo.totalPages}</span>
          <button class="btn btn-ghost btn-sm" type="button" id="pgNext" ${tablo.page >= tablo.totalPages ? "disabled" : ""}>Sonraki</button>`;
        const prev = $("#pgPrev");
        const next = $("#pgNext");
        if (prev) prev.onclick = () => { if (tablo.page > 1) { tablo.page--; runTabloQuery(); window.scrollTo(0, 0); } };
        if (next) next.onclick = () => { if (tablo.page < tablo.totalPages) { tablo.page++; runTabloQuery(); window.scrollTo(0, 0); } };
      }
    }
  }

  /* ------------------------------------------------------------------
     PRODUCT
     ------------------------------------------------------------------ */
  const NOVA = {
    1: { title: "Doğal / az işlenmiş", desc: "Doğal haline oldukça yakın." },
    2: { title: "Mutfak malzemesi", desc: "Yağ, tuz, un gibi temel bir malzeme." },
    3: { title: "İşlenmiş", desc: "Konserve, tuzlama ya da fermantasyon gibi geleneksel yöntemlerle hazırlanmış." },
    4: { title: "Ultra işlenmiş", desc: "Evde kullanılmayan endüstriyel bileşenler ve katkılar içeriyor." },
  };
  const LVL = { low: "Düşük", medium: "Orta", high: "Yüksek" };

  function verdictHtml(score, apiBand, summary, rank, compactMode = false, ns = null, nova = null) {
    const b = bandOf(score);
    if (!b) {
      const g = NS_OK(ns) ? String(ns).toUpperCase() : "";
      const strip = g ? `
          <div class="ns-strip" role="img" aria-label="Nutri-Score ${g}">
            ${"ABCDE".split("").map((x) => `<span data-ns="${x}" class="${x === g ? "on" : ""}">${x}</span>`).join("")}
          </div>` : "";
      const novaTxt = NOVA[nova] ? ` İşlenme düzeyi: <b>${esc(NOVA[nova].title.toLocaleLowerCase("tr-TR"))}</b>.` : "";
      return `
        <div class="verdict score is-none" data-band="0">
          <div class="verdict-kicker" style="color:var(--ink-3)">Etiket ön bakışı</div>
          <div class="verdict-label">Sağlık puanı hazırlanıyor</div>
          ${strip}
          <p class="verdict-summary" style="color:var(--ink-2);font-size:14.5px">${g ? `Avrupa’da kullanılan Nutri-Score’a göre <b>${g}</b> sınıfında.` : ""}${novaTxt} Detaylı puan gelene kadar aşağıdaki şeker, tuz ve yağ göstergelerine bakabilirsin.</p>
        </div>`;
    }
    const C = 2 * Math.PI * 52;
    const off = C * (1 - Math.max(0, Math.min(100, score)) / 100);
    const label = apiBand || BANDS[b].label;
    const segs = [1, 2, 3, 4, 5].map((i) => `<span class="${i === b ? "on" : ""}" style="background:var(--s${i})"></span>`).join("");
    return `
      <div class="verdict score" data-band="${b}">
        <div class="verdict-top">
          <div class="dial" role="img" aria-label="Sağlık puanı ${score} / 100">
            <svg viewBox="0 0 120 120">
              <circle class="trk" cx="60" cy="60" r="52" fill="none" stroke-width="11"/>
              <circle class="val" cx="60" cy="60" r="52" fill="none" stroke-width="11" stroke-linecap="round"
                stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${compactMode ? off.toFixed(1) : C.toFixed(1)}" data-off="${off.toFixed(1)}"/>
            </svg>
            <div class="dial-num"><b>${score}</b><small>/ 100</small></div>
          </div>
          <div style="min-width:0">
            <div class="verdict-kicker">Sağlık puanı</div>
            <div class="verdict-label">${esc(label)}</div>
            ${rank && rank.total > 1 ? `<div class="verdict-rank">${icon("list", "ic-xs")}Reyonunda <b>#${rank.rank}</b> / ${rank.total}</div>` : ""}
          </div>
        </div>
        ${summary ? `<p class="verdict-summary">${esc(summary)}</p>` : ""}
        <div class="verdict-scale" aria-hidden="true">${segs}<span class="pin" style="left:${score}%"></span></div>
      </div>`;
  }

  function glanceItem(label, value, unit, level, max) {
    const lv = level && LVL[level] ? level : "na";
    const pct = isNum(value) ? Math.min(100, (Number(value) / max) * 100) : 0;
    return `
      <div class="g-item">
        <span class="g-label">${label}<span class="lvl lvl-${lv}">${LVL[level] || "—"}</span></span>
        <span class="g-val">${fmt(value)}<small>${isNum(value) ? unit : ""}</small></span>
        <span class="g-bar lvl-${lv}"><i style="width:${pct}%"></i></span>
      </div>`;
  }

  async function renderProduct(sku, params) {
    window.scrollTo(0, 0);
    view.innerHTML = `
      <div class="pd">
        <div class="pd-grid">
          <div class="pd-left">
            <div class="pd-head"><div class="skel pd-img"></div><div style="flex:1"><div class="skel" style="height:14px;width:40%"></div><div class="skel" style="height:22px;margin-top:8px"></div></div></div>
            <div class="skel" style="height:220px;border-radius:24px"></div>
          </div>
          <div class="pd-right"><div class="skel" style="height:140px;border-radius:18px"></div><div class="skel" style="height:220px;border-radius:18px;margin-top:16px"></div></div>
        </div>
      </div>`;

    setContext(`
      <button class="icon-btn" type="button" data-action="back" aria-label="Geri">${icon("back")}</button>
      <span class="ctx-title"></span>
    `);

    let d;
    try {
      d = await getProduct(sku);
    } catch (e) {
      view.innerHTML = emptyState({
        ic: "alert",
        title: e.status === 404 ? "Ürün bulunamadı" : "Bağlantı sorunu",
        text: e.status === 404 ? "Bu ürün veritabanımızda yok ya da kaldırılmış olabilir." : "Ürün bilgisi yüklenemedi. Bağlantını kontrol edip tekrar dene.",
        action: `<a class="btn btn-primary" href="#/kesfet?focus=1">Ürün ara</a>`,
      });
      return;
    }
    if (location.hash.indexOf("#/urun/") !== 0) return; // navigated away

    History.add(d);
    const score = scoreOf(d);
    const aq = d.ai_quality || {};
    const ar = d.ai_report || {};
    const saved = MyList.has(d.sku);
    const tl = d.traffic_lights || {};
    const per = tl.per === "100ml" ? "100 ml" : "100 g";
    const nova = NOVA[d.nova_group];

    setContext(`
      <button class="icon-btn" type="button" data-action="back" aria-label="Geri">${icon("back")}</button>
      <span class="ctx-title">${esc(d.name)}</span>
      <button class="icon-btn ${saved ? "is-on" : ""}" type="button" data-action="save" aria-label="Listeme ekle">${icon("bookmark")}</button>
      <button class="icon-btn" type="button" data-action="share" aria-label="Paylaş">${icon("share")}</button>
    `);

    const pros = (aq.olumlu_yonler && aq.olumlu_yonler.length ? aq.olumlu_yonler : ar.pros_tr) || [];
    const cons = (aq.olumsuz_yonler && aq.olumsuz_yonler.length ? aq.olumsuz_yonler : ar.cons_tr) || [];
    const summary = aq.kisa_degerlendirme || ar.verdict_tr || "";

    const tips = [];
    if (aq.tuketim_onerisi) tips.push(["plate", "Nasıl tüketmeli?", aq.tuketim_onerisi]);
    if (ar.smart_pairing_tr) tips.push(["sparkle", "Yanına ne yakışır?", ar.smart_pairing_tr]);
    const natural = ar.whole_food_alternative_tr || aq.alternatif;
    if (natural) tips.push(["leaf", "Daha doğal seçenek", natural]);
    if (ar.label_check_tr) tips.push(["flask", "Etiket kontrolü", ar.label_check_tr]);

    const alts = d.better_alternatives || [];
    const rank = d.aisle_rank;
    let altsHtml = "";
    if (alts.length) {
      altsHtml = `
        <section class="section">
          <div class="section-head"><div>
            <h2 class="section-title">${score !== null ? "Daha iyi seçenekler" : "Bu reyonda öne çıkanlar"}</h2>
            <p class="section-sub">Aynı reyondan, daha yüksek puanlı ürünler</p>
          </div></div>
          <div class="hscroll">${alts.map((a) => productCard(a, isNum(a.score_diff) && a.score_diff > 0 ? `<span class="diff-up">+${a.score_diff}</span>` : "")).join("")}</div>
        </section>`;
    } else if (score !== null && rank && rank.rank === 1 && rank.total > 1) {
      altsHtml = `
        <section class="section">
          <div class="tip"><span class="tip-icon">${icon("check")}</span><div>
            <div class="tip-title">Reyonunun en iyisi</div>
            <div class="tip-body">${esc(d.category_name)} reyonunda puanlanan ${rank.total} ürün arasında en yüksek puan bu üründe.</div>
          </div></div>
        </section>`;
    }

    const anomalies = d.anomaly_flags || [];
    const nutrRows = [
      ["Enerji", d.energy_kcal, "kcal", false],
      ["Yağ", d.fat_g, "g", false],
      ["Doymuş yağ", d.saturated_fat_g, "g", true],
      ["Karbonhidrat", d.carbohydrate_g, "g", false],
      ["Şeker", d.sugar_g, "g", true],
      ["Lif", d.fiber_g, "g", false],
      ["Protein", d.protein_g, "g", false],
      ["Tuz", d.salt_g, "g", false],
    ];
    const extra = Object.entries(d.extra_nutrition || {}).filter(([, v]) => isNum(v) && Number(v) > 0);
    const hasNutrition = nutrRows.some(([, v]) => isNum(v));

    const info = [
      ["Alerjenler", d.allergens], ["Menşei", d.origin], ["Saklama", d.storage_conditions],
      ["Üretici / Tedarikçi", d.supplier], ["Net miktar", d.net_amount ? d.net_amount + (/\D/.test(d.net_amount) ? "" : " g/ml") : ""],
      ["Reyon", d.category_path],
    ].filter(([, v]) => v && String(v).trim());

    const discount = d.discount_rate > 0 && d.regular_price_tl > d.shown_price_tl;

    view.innerHTML = `
      <article class="pd">
        <div class="pd-grid">
          <div class="pd-left">
            <div class="pd-head">
              <div class="pd-img">${img(d.image_url, d.name)}</div>
              <div style="min-width:0">
                ${d.brand ? `<div class="pd-brand">${esc(d.brand)}</div>` : ""}
                <h1 class="pd-name">${esc(d.name)}</h1>
                <div class="pd-sub">
                  ${isNum(d.shown_price_tl) ? `<span class="pd-price">${fmtPrice(d.shown_price_tl)}${discount ? `<s>${fmtPrice(d.regular_price_tl)}</s>` : ""}</span>` : ""}
                  ${estBadge(d)}
                  ${(d.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("")}
                </div>
              </div>
            </div>
            ${verdictHtml(score, aq.seviye || d.ai_quality_band, summary, rank, false, d.nutriscore_grade, d.nova_group)}
            <div class="pd-actions">
              <button class="btn ${saved ? "btn-primary" : "btn-ghost"}" type="button" data-action="save" id="saveBtn">${icon(saved ? "check" : "bookmark", "ic-sm")}<span>${saved ? "Listende" : "Listeme ekle"}</span></button>
              <button class="btn ${Compare.has(d.sku) ? "btn-primary" : "btn-ghost"}" type="button" data-action="compare" id="cmpBtn">${icon("swap", "ic-sm")}<span>${Compare.has(d.sku) ? "Karşılaştırmada" : "Karşılaştır"}</span></button>
              <button class="btn btn-ghost btn-icon" type="button" data-action="share" aria-label="Paylaş">${icon("share", "ic-sm")}</button>
            </div>
          </div>

          <div class="pd-right">
            ${anomalies.length || d.is_ai_estimated || d.is_missing_data_estimate ? `
              <section class="section">
                ${d.is_missing_data_estimate ? `<div class="notice info">${icon("info")}<span>Bu ürün için içindekiler ve 100 g besin tablosu paylaşılmamış; gösterilen puan ürünün genel bileşimine göre <b>tahmini</b> olarak hesaplanmıştır.</span></div>` : ""}
                ${d.is_ai_estimated ? `<div class="notice info" ${d.is_missing_data_estimate ? 'style="margin-top:8px"' : ""}>${icon("info")}<span>Etiketteki besin değerlerinde tutarsızlık olduğu için gösterilen değerler <b>AI tahminidir</b>.</span></div>` : ""}
                ${anomalies.slice(0, 2).map((a) => `<div class="notice ${a.severity === "error" ? "err" : ""}" style="margin-top:8px">${icon("alert")}<span><b>Etiket uyarısı:</b> ${esc(a.reason)}</span></div>`).join("")}
              </section>` : ""}

            <section class="section">
              <div class="section-head"><div>
                <h2 class="section-title">Bir bakışta</h2>
                <p class="section-sub">${per} başına${isNum(d.energy_kcal) ? ` · ${fmt(d.energy_kcal, 0)} kcal` : ""}${isNum(d.protein_g) ? ` · ${fmt(d.protein_g)} g protein` : ""}${isNum(d.fiber_g) ? ` · ${fmt(d.fiber_g)} g lif` : ""}</p>
              </div></div>
              ${hasNutrition ? `
              <div class="glance">
                ${glanceItem("Şeker", d.sugar_g, "g", tl.sugar, 30)}
                ${glanceItem("Tuz", d.salt_g, "g", tl.salt, 3)}
                ${glanceItem("Yağ", d.fat_g, "g", tl.fat, 35)}
                ${glanceItem("Doymuş yağ", d.saturated_fat_g, "g", tl.saturated_fat, 10)}
              </div>` : `<div class="notice info">${icon("info")}<span>Bu ürün için besin değeri bilgisi paylaşılmamış.</span></div>`}
              ${nova ? `
              <div class="proc" style="margin-top:10px">
                <div class="proc-steps" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i style="${i <= d.nova_group ? `background:var(--s${[0, 5, 4, 3, 1][d.nova_group]})` : ""}"></i>`).join("")}</div>
                <div style="min-width:0">
                  <div class="proc-title">İşlenme düzeyi: ${esc(nova.title)}</div>
                  <div class="proc-desc">${esc(nova.desc)}</div>
                </div>
              </div>` : ""}
            </section>

            ${pros.length || cons.length ? `
            <section class="section">
              <div class="section-head"><h2 class="section-title">Neden bu puan?</h2></div>
              <div class="pc-grid">
                ${pros.length ? `<div class="pc-box pc-good"><div class="pc-title"><span class="dotic">${icon("check")}</span>Olumlu yönler</div><ul class="pc-list">${pros.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
                ${cons.length ? `<div class="pc-box pc-bad"><div class="pc-title"><span class="dotic">${icon("alert")}</span>Dikkat edilecekler</div><ul class="pc-list">${cons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
              </div>
            </section>` : ""}

            ${tips.length ? `
            <section class="section">
              <div class="section-head"><h2 class="section-title">Akıllı öneriler</h2></div>
              <div class="tips">${tips.map(([ic, t, b]) => `<div class="tip"><span class="tip-icon">${icon(ic)}</span><div><div class="tip-title">${t}</div><div class="tip-body">${esc(b)}</div></div></div>`).join("")}</div>
            </section>` : ""}

            ${altsHtml}

            <section class="section">
              ${hasNutrition ? `
              <details class="fold">
                <summary>Besin değerleri <span class="meta">${per}</span>${icon("chev", "ic-chev")}</summary>
                <div class="fold-body">
                  <table class="ntable">
                    ${nutrRows.map(([l, v, u, sub]) => `<tr class="${sub ? "sub" : ""}"><td>${l}</td><td>${isNum(v) ? fmt(v, 2) + " " + u : "—"}</td></tr>`).join("")}
                    ${extra.map(([k, v]) => `<tr class="sub"><td>${esc(k.replace(/\s*\(.*\)/, ""))}</td><td>${fmt(v, 2)} ${esc((k.match(/\((.*)\)/) || [])[1] || "")}</td></tr>`).join("")}
                  </table>
                </div>
              </details>` : ""}
              ${d.ingredients ? `
              <details class="fold" ${score === null ? "open" : ""}>
                <summary>İçindekiler${icon("chev", "ic-chev")}</summary>
                <div class="fold-body">
                  <p class="ingredients">${esc(d.ingredients)}</p>
                </div>
              </details>` : ""}
              ${info.length ? `
              <details class="fold">
                <summary>Ürün bilgileri${icon("chev", "ic-chev")}</summary>
                <div class="fold-body"><dl class="kv">${info.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl></div>
              </details>` : ""}
              ${aq.belirsizlik ? `
              <details class="fold">
                <summary>Değerlendirmenin sınırları${icon("chev", "ic-chev")}</summary>
                <div class="fold-body"><p class="prose" style="font-size:14px">${esc(aq.belirsizlik)}</p></div>
              </details>` : ""}
            </section>

            <p class="provenance">
              Veriler satıcı/üretici beyanından ${d.scraped_at ? `<b>${fmtDate(d.scraped_at)}</b> tarihinde ` : ""}alınmıştır, güncel bilgi için ambalajı kontrol edin.
              <b>Tıbbi tavsiye değildir.</b> Veri kaynağı: ${esc(d.data_source || "—")}.
            </p>
          </div>
        </div>
      </article>`;

    // Animate the dial
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const v = $(".dial .val", view);
      if (v) v.style.strokeDashoffset = v.dataset.off;
    }));

    view._product = d;
    if (params && params.get("via") === "scan") history.replaceState(null, "", "#/urun/" + encodeURIComponent(d.sku));
  }

  /* ------------------------------------------------------------------
     COMPARE (up to 3 products side by side)
     ------------------------------------------------------------------ */
  const CMP_MAX = 3;
  const Compare = {
    all: () => store.get("lg_compare", []),
    has: (sku) => Compare.all().some((x) => x.sku === sku),
    add(p) {
      const list = Compare.all().filter((x) => x.sku !== p.sku);
      if (list.length >= CMP_MAX) return false;
      list.push(compact(p));
      store.set("lg_compare", list);
      return true;
    },
    remove(sku) { store.set("lg_compare", Compare.all().filter((x) => x.sku !== sku)); },
    clear() { store.set("lg_compare", []); },
  };

  function toggleCompare() {
    const d = view._product;
    if (!d) return;
    let on;
    if (Compare.has(d.sku)) { Compare.remove(d.sku); on = false; toast("Karşılaştırmadan çıkarıldı"); }
    else if (Compare.add(d)) { on = true; toast(Compare.all().length > 1 ? "Karşılaştırmaya eklendi" : "Karşılaştırmak için bir ürün daha ekle"); }
    else { toast(`En fazla ${CMP_MAX} ürün karşılaştırabilirsin`); return; }
    const b = $("#cmpBtn");
    if (b) {
      b.className = "btn " + (on ? "btn-primary" : "btn-ghost");
      b.innerHTML = `${icon("swap", "ic-sm")}<span>${on ? "Karşılaştırmada" : "Karşılaştır"}</span>`;
    }
    updateCompareBar();
  }

  function updateCompareBar(routeName) {
    let bar = $("#cmpBar");
    const items = Compare.all();
    const onCmp = (routeName || (location.hash.startsWith("#/karsilastir") ? "karsilastir" : "")) === "karsilastir";
    if (!items.length || onCmp) { if (bar) bar.remove(); document.body.classList.remove("has-cmpbar"); return; }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cmpBar";
      bar.className = "cmp-bar";
      document.body.appendChild(bar);
    }
    document.body.classList.add("has-cmpbar");
    const slots = Array.from({ length: CMP_MAX }, (_, i) => {
      const p = items[i];
      return p
        ? `<span class="cmp-slot">${img(p.image_url, p.name)}<button type="button" class="cmp-x" data-action="compare-remove" data-sku="${esc(p.sku)}" aria-label="Çıkar">${icon("x", "ic-xs")}</button></span>`
        : `<span class="cmp-slot is-empty">+</span>`;
    }).join("");
    bar.innerHTML = `
      <div class="cmp-slots">${slots}</div>
      <div class="cmp-bar-text"><b>${items.length} / ${CMP_MAX}</b><span>${items.length < 2 ? "Bir ürün daha ekle" : "Karşılaştırmaya hazır"}</span></div>
      <a class="btn btn-primary btn-sm" href="#/karsilastir" ${items.length < 2 ? 'aria-disabled="true" tabindex="-1"' : ""}>${icon("swap", "ic-sm")}Karşılaştır</a>`;
  }

  const CMP_ROWS = [
    { label: "Sağlık puanı", get: (d) => scoreOf(d), fmt: (v) => (v === null ? "—" : v + " / 100"), best: "max" },
    { label: "Nutri-Score", get: (d) => (NS_OK(d.nutriscore_grade) ? String(d.nutriscore_grade).toUpperCase() : null), fmt: (v) => v || "—", best: "min", ns: true },
    { label: "İşlenme düzeyi", get: (d) => (isNum(d.nova_group) ? Number(d.nova_group) : null), fmt: (v) => (v && NOVA[v] ? NOVA[v].title : "—"), best: "min" },
    { label: "Kalori", get: (d) => d.energy_kcal, fmt: (v) => (isNum(v) ? fmt(v, 0) + " kcal" : "—"), best: null },
    { label: "Protein", get: (d) => d.protein_g, fmt: (v) => (isNum(v) ? fmt(v) + " g" : "—"), best: "max" },
    { label: "Şeker", get: (d) => d.sugar_g, fmt: (v) => (isNum(v) ? fmt(v) + " g" : "—"), best: "min", tl: "sugar" },
    { label: "Tuz", get: (d) => d.salt_g, fmt: (v) => (isNum(v) ? fmt(v, 2) + " g" : "—"), best: "min", tl: "salt" },
    { label: "Yağ", get: (d) => d.fat_g, fmt: (v) => (isNum(v) ? fmt(v) + " g" : "—"), best: null, tl: "fat" },
    { label: "Doymuş yağ", get: (d) => d.saturated_fat_g, fmt: (v) => (isNum(v) ? fmt(v) + " g" : "—"), best: "min", tl: "saturated_fat" },
    { label: "Lif", get: (d) => d.fiber_g, fmt: (v) => (isNum(v) ? fmt(v) + " g" : "—"), best: "max" },
    { label: "Fiyat", get: (d) => d.shown_price_tl, fmt: (v) => (isNum(v) ? fmtPrice(v) : "—"), best: null, sub: (d) => d.unit_price || "" },
  ];

  async function renderCompare() {
    window.scrollTo(0, 0);
    const items = Compare.all();
    const head = `<div class="page-head" style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px">
        <div><h1 class="page-title">Karşılaştır</h1><p class="page-sub">Raftaki seçenekleri yan yana koy, en iyisini seç.</p></div>
        ${items.length ? `<button class="btn btn-ghost btn-sm" type="button" data-action="compare-clear">${icon("trash", "ic-sm")}Temizle</button>` : ""}
      </div>`;
    if (items.length < 2) {
      view.innerHTML = head + emptyState({
        ic: "swap",
        title: items.length ? "Bir ürün daha ekle" : "Karşılaştırma boş",
        text: "Ürün sayfasındaki “Karşılaştır” butonuyla en fazla 3 ürünü yan yana koyabilirsin.",
        action: `<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center"><button class="btn btn-primary" data-action="scan">${icon("scan", "ic-sm")}Barkod tara</button><a class="btn btn-ghost" href="#/kesfet?focus=1">${icon("compass", "ic-sm")}Ürün ara</a></div>`,
      }) + (items.length ? `<div class="plist" style="max-width:520px;margin:0 auto">${items.map((p) => productRow(p)).join("")}</div>` : "");
      return;
    }

    view.innerHTML = head + skeletonRows(4);
    const ds = (await Promise.all(items.map((p) => getProduct(p.sku).catch(() => null)))).filter(Boolean);
    if (!location.hash.startsWith("#/karsilastir")) return;
    const n = ds.length;

    // Best cells per row + simple win count
    const wins = new Array(n).fill(0);
    const rowsHtml = CMP_ROWS.map((r) => {
      const vals = ds.map(r.get);
      let bestIdx = [];
      const present = vals.map((v, i) => [v, i]).filter(([v]) => v !== null && v !== undefined && v !== "");
      if (r.best && present.length >= 2) {
        const cmp = (a, b) => (typeof a === "string" ? a.localeCompare(b) : Number(a) - Number(b));
        const sorted = present.slice().sort((a, b) => cmp(a[0], b[0]));
        const target = r.best === "min" ? sorted[0][0] : sorted[sorted.length - 1][0];
        const allSame = present.every(([v]) => cmp(v, target) === 0);
        if (!allSame) bestIdx = present.filter(([v]) => cmp(v, target) === 0).map(([, i]) => i);
      }
      bestIdx.forEach((i) => wins[i]++);
      const cells = ds.map((d, i) => {
        const v = vals[i];
        const lvl = r.tl && d.traffic_lights ? d.traffic_lights[r.tl] : "";
        const inner = r.ns && v
          ? `<span class="badge is-ns badge-sm" data-ns="${v}">${v}</span>`
          : `${lvl ? `<span class="tl-dot ${esc(lvl)}"></span>` : ""}${esc(r.fmt(v))}`;
        const sub = r.sub ? r.sub(d) : "";
        return `<div class="cmp-cell ${bestIdx.includes(i) ? "is-best" : ""}">${inner}${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
      }).join("");
      return `<div class="cmp-row"><div class="cmp-label">${r.label}</div><div class="cmp-cells">${cells}</div></div>`;
    }).join("");

    // Winner: highest health score if all scored, else most row wins
    const scores = ds.map(scoreOf);
    let winner = -1, reason = "";
    if (scores.every((s) => s !== null)) {
      const mx = Math.max(...scores);
      if (scores.filter((s) => s === mx).length === 1) { winner = scores.indexOf(mx); reason = `${mx}/100 ile karşılaştırdığın ürünler arasında en yüksek sağlık puanına sahip.`; }
    } else {
      const mx = Math.max(...wins);
      if (mx > 0 && wins.filter((w) => w === mx).length === 1) { winner = wins.indexOf(mx); reason = `Etiket verilerine göre ${mx} kriterde öne çıkıyor (tüm ürünlerin sağlık puanı henüz yok).`; }
    }

    const cols = ds.map((d, i) => {
      const s = scoreOf(d);
      const b = bandOf(s);
      return `
        <div class="cmp-col ${i === winner ? "is-winner" : ""}">
          ${i === winner ? `<span class="cmp-crown">${icon("check", "ic-xs")}En iyi seçim</span>` : ""}
          <button type="button" class="cmp-remove" data-action="compare-remove" data-sku="${esc(d.sku)}" aria-label="Çıkar">${icon("x", "ic-xs")}</button>
          <a href="#/urun/${encodeURIComponent(d.sku)}" class="cmp-prod">
            <span class="cmp-img">${img(d.image_url, d.name)}</span>
            ${d.brand ? `<span class="pcard-brand">${esc(d.brand)}</span>` : ""}
            <span class="cmp-name">${esc(d.name)}</span>
          </a>
          <div class="cmp-score">${badge(s, "", d.nutriscore_grade)}<span class="score band-text" data-band="${b}">${b ? esc(BANDS[b].short) : "Puansız"}</span></div>
        </div>`;
    }).join("");
    const addCol = n < CMP_MAX ? `
        <div class="cmp-col cmp-add">
          <button type="button" class="cmp-add-btn" data-action="scan">${icon("scan")}<span>Tara</span></button>
          <a class="cmp-add-btn" href="#/kesfet?focus=1">${icon("compass")}<span>Ara</span></a>
        </div>` : "";
    const colCount = n + (addCol ? 1 : 0);

    view.innerHTML = head + `
      ${winner >= 0 ? `<div class="cmp-winner score" data-band="${bandOf(scores[winner]) || 4}">${icon("check")}<div><b>${esc(ds[winner].name)}</b><span>${esc(reason)}</span></div></div>` : ""}
      <div class="cmp" style="--cols:${colCount};--n:${n}">
        <div class="cmp-head">${cols}${addCol}</div>
        <div class="cmp-body">${rowsHtml}</div>
      </div>
      <p class="provenance">Değerler 100 g / 100 ml başınadır. Yeşil hücreler o satırdaki en iyi değeri gösterir. <b>Tıbbi tavsiye değildir.</b></p>`;
  }

  function toggleSave() {
    const d = view._product;
    if (!d) return;
    const on = MyList.toggle(d);
    toast(on ? "Listene eklendi" : "Listenden çıkarıldı");
    $$('[data-action="save"]').forEach((b) => {
      if (b.id === "saveBtn") {
        b.className = "btn " + (on ? "btn-primary" : "btn-ghost");
        b.innerHTML = `${icon(on ? "check" : "bookmark", "ic-sm")}<span>${on ? "Listende" : "Listeme ekle"}</span>`;
      } else {
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-label", on ? "Listemden çıkar" : "Listeme ekle");
      }
    });
  }

  async function share() {
    const d = view._product;
    if (!d) return;
    const s = scoreOf(d);
    const text = s !== null ? `${d.name}: sağlık puanı ${s}/100 (${BANDS[bandOf(s)].label})` : d.name;
    const url = location.origin + location.pathname + "#/urun/" + encodeURIComponent(d.sku);
    if (navigator.share) {
      try { await navigator.share({ title: d.name, text, url }); } catch (e) { /* cancelled */ }
    } else {
      try { await navigator.clipboard.writeText(text + " — " + url); toast("Bağlantı kopyalandı"); } catch (e) { toast("Kopyalanamadı"); }
    }
  }

  /* ------------------------------------------------------------------
     HISTORY
     ------------------------------------------------------------------ */
  function dayLabel(ts) {
    const d = new Date(ts);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    if (diff === 0) return "Bugün";
    if (diff === 1) return "Dün";
    return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long" });
  }

  function renderHistory() {
    window.scrollTo(0, 0);
    const items = History.all();
    let body;
    if (!items.length) {
      body = emptyState({
        ic: "clock", title: "Henüz bir şeye bakmadın",
        text: "Okuttuğun ve incelediğin ürünler burada birikir; markette tekrar karşılaştırmak kolaylaşır.",
        action: `<button class="btn btn-primary" data-action="scan">${icon("scan", "ic-sm")}İlk ürünü okut</button>`,
      });
    } else {
      const groups = [];
      for (const p of items) {
        const l = dayLabel(p.ts);
        let g = groups[groups.length - 1];
        if (!g || g.label !== l) groups.push((g = { label: l, items: [] }));
        g.items.push(p);
      }
      body = groups.map((g) => `<div class="day-label">${g.label}</div><div class="plist is-grid">${g.items.map((p) => productRow(p, { removable: true })).join("")}</div>`).join("");
    }
    view.innerHTML = `
      <div class="page-head" style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px">
        <div><h1 class="page-title">Geçmiş</h1><p class="page-sub">Son baktığın ürünler, bu cihazda saklanır.</p></div>
        ${items.length ? `<button class="btn btn-ghost btn-sm" id="clearHistory">${icon("trash", "ic-sm")}Temizle</button>` : ""}
      </div>
      ${body}`;
    const c = $("#clearHistory");
    if (c) c.onclick = () => { if (confirm("Geçmiş silinsin mi?")) { History.clear(); renderHistory(); } };
    bindRemove((sku) => { History.remove(sku); renderHistory(); });
  }

  /* ------------------------------------------------------------------
     MY LIST
     ------------------------------------------------------------------ */
  function renderList() {
    window.scrollTo(0, 0);
    const items = MyList.all();
    let body;
    if (!items.length) {
      body = emptyState({
        ic: "bookmark", title: "Listen boş",
        text: "Beğendiğin ürünleri ürün sayfasındaki “Listeme ekle” ile kaydet; bir dahaki alışverişte rafta kolayca bul.",
        action: `<a class="btn btn-primary" href="#/kesfet?sort=ai_quality_desc&scored=1">En iyi ürünleri keşfet</a>`,
      });
    } else {
      const scored = items.filter((p) => scoreOf(p) !== null);
      const avg = scored.length ? Math.round(scored.reduce((a, p) => a + scoreOf(p), 0) / scored.length) : null;
      const counts = [5, 4, 3, 2, 1].map((b) => [b, scored.filter((p) => bandOf(scoreOf(p)) === b).length]);
      body = `
        <div class="list-summary">
          ${badge(avg)}
          <div>
            <div style="font-weight:700">Listenin ortalama puanı</div>
            <div class="section-sub">${items.length} ürün${scored.length < items.length ? ` · ${items.length - scored.length} puansız` : ""}</div>
            ${scored.length ? `<div class="stack-bar">${counts.filter(([, n]) => n).map(([b, n]) => `<i style="flex:${n};background:var(--s${b})" title="${BANDS[b].label}: ${n}"></i>`).join("")}</div>` : ""}
          </div>
        </div>
        <div class="plist is-grid" style="margin-top:14px">${items.map((p) => productRow(p, { removable: true })).join("")}</div>`;
    }
    view.innerHTML = `
      <div class="page-head"><h1 class="page-title">Listem</h1><p class="page-sub">Kaydettiğin ürünler — alışveriş listen gibi düşün.</p></div>
      ${body}`;
    bindRemove((sku) => { MyList.remove(sku); renderList(); toast("Listenden çıkarıldı"); });
  }

  function bindRemove(fn) {
    $$("[data-remove]", view).forEach((b) => b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation(); fn(b.dataset.remove);
    }));
  }

  /* ------------------------------------------------------------------
     ABOUT
     ------------------------------------------------------------------ */
  function renderAbout() {
    window.scrollTo(0, 0);
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    view.innerHTML = `
      <div class="page-head"><h1 class="page-title">Nasıl çalışır?</h1><p class="page-sub">Üç adımda daha bilinçli alışveriş.</p></div>
      <section class="section" style="margin-top:16px">
        <div class="steps">
          <div class="step"><div><h4>Okut ya da ara</h4><p>Ürünün barkodunu kameraya tut ya da adını yaz.</p></div></div>
          <div class="step"><div><h4>Puanı ve nedenini gör</h4><p>0–100 arası sağlık puanı, olumlu yönler ve dikkat edilecekler sade bir dille.</p></div></div>
          <div class="step"><div><h4>Daha iyisini seç</h4><p>Aynı reyondan daha yüksek puanlı ürünleri ve akıllı tüketim önerilerini incele.</p></div></div>
        </div>
      </section>

      <div class="home-cols">
        <section class="section">
          <div class="section-head"><h2 class="section-title">Puan neye bakar?</h2></div>
          <div class="card pad prose">
            <p><b>İşlenme düzeyi:</b> Ürün doğal haline ne kadar yakın? Endüstriyel katkılar, şuruplar, hidrojene ve palm yağları puanı düşürür.</p>
            <p><b>Besin dengesi:</b> Şeker, tuz ve doymuş yağ yükü; protein ve lif katkısı birlikte değerlendirilir.</p>
            <p><b>Yağ kalitesi:</b> Sızma zeytinyağı, kuruyemiş ve balık yağları gibi kaliteli yağlar artı yazar.</p>
            <p><b>Bağlam:</b> Her ürün kendi reyonundaki diğer ürünlerle de karşılaştırılır; böylece rafta en iyi seçeneği hemen görürsün.</p>
            <p style="color:var(--ink-3);font-size:13.5px">Değerlendirmeler EFSA, DSÖ, NOVA sınıflandırması ve Türk Gıda Kodeksi ilkelerine dayanır. Herhangi bir marka hakkında yargı değil, etiket verisinin yorumudur.</p>
          </div>

          <div class="section-head" style="margin-top:28px"><h2 class="section-title">Uygulama gibi kullan</h2></div>
          ${standalone ? `<div class="notice info">${icon("check")}<span>Longevity bu cihazda uygulama olarak yüklü.</span></div>` :
            deferredInstall ? installBanner(true) :
            `<div class="card pad prose">${isIOS
              ? `<p>Safari’de alttaki <b>Paylaş</b> simgesine dokun, ardından <b>“Ana Ekrana Ekle”</b>yi seç.</p>`
              : `<p>Tarayıcı menüsünden <b>“Uygulamayı yükle”</b> ya da <b>“Ana ekrana ekle”</b>yi seç. Böylece markette tek dokunuşla açılır.</p>`}</div>`}

          <div class="section-head" style="margin-top:28px"><h2 class="section-title">Görünüm</h2></div>
          <div class="card pad" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
            <span style="font-weight:600">Koyu tema</span>
            <label class="toggle"><input type="checkbox" id="darkToggle" ${document.documentElement.dataset.theme === "dark" ? "checked" : ""}/><span class="track"></span></label>
          </div>
        </section>
        <aside class="section side">
          <div class="card pad"><h3 class="section-title" style="font-size:18px">Puan rehberi</h3><p class="section-sub">Renkler ne anlama geliyor?</p>${legendHtml()}</div>
        </aside>
      </div>
      ${footerNote()}`;
    $("#darkToggle").addEventListener("change", (e) => setTheme(e.target.checked ? "dark" : "light"));
  }

  /* ------------------------------------------------------------------
     Install (PWA)
     ------------------------------------------------------------------ */
  let deferredInstall = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstall = e;
    const slot = $("#installSlot");
    if (slot) slot.outerHTML = installBanner();
  });
  window.addEventListener("appinstalled", () => { deferredInstall = null; toast("Uygulama yüklendi"); $$(".install-card").forEach((x) => x.remove()); });

  function installBanner(force = false) {
    if (!deferredInstall || (!force && store.get("lg_install_dismissed", false))) return `<div id="installSlot"></div>`;
    return `
      <section class="section">
        <div class="install-card">
          <span class="brand-mark">${icon("logo")}</span>
          <div><b>Uygulamayı telefonuna ekle</b><small>Markette tek dokunuşla aç, hızlıca okut.</small></div>
          <button class="btn btn-sm" type="button" data-action="install">${icon("download", "ic-sm")}Yükle</button>
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------ */
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("lg_theme", t); } catch (e) { /* ignore */ }
    $$('[data-action="theme"] use').forEach((u) => u.setAttribute("href", t === "dark" ? "#i-sun" : "#i-moon"));
  }

  /* ------------------------------------------------------------------
     SCANNER
     ------------------------------------------------------------------ */
  const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"];
  const Scanner = {
    el: $("#scanner"), video: $("#scanVideo"), status: $("#scanStatus"), sheet: $("#scanSheet"), torchBtn: $("#torchBtn"),
    stream: null, detector: null, running: false, last: "", hits: 0, torch: false, busy: false,

    async open() {
      this.el.hidden = false;
      document.body.style.overflow = "hidden";
      this.sheet.hidden = true;
      this.el.classList.remove("is-found");
      this.setStatus("Kamera açılıyor…");
      $("#manualCode").value = "";

      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.setStatus("Kamera için güvenli bağlantı (HTTPS) gerekiyor. Barkod numarasını aşağıya yazabilirsin.", true);
        return;
      }
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
      } catch (e) {
        const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
        this.setStatus(denied ? "Kamera izni verilmedi. Tarayıcı ayarlarından izin verebilir ya da barkodu aşağıya yazabilirsin." : "Kamera bulunamadı. Barkod numarasını aşağıya yazabilirsin.", true);
        return;
      }
      if (this.el.hidden) return this.stop();
      this.video.srcObject = this.stream;
      try { await this.video.play(); } catch (e) { /* autoplay */ }

      const track = this.stream.getVideoTracks()[0];
      const caps = track && track.getCapabilities ? track.getCapabilities() : {};
      this.torchBtn.hidden = !caps.torch;
      try {
        if (caps.focusMode && caps.focusMode.includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
      } catch (e) { /* ignore */ }

      try {
        this.detector = this.detector || (await this.createDetector());
      } catch (e) {
        this.setStatus("Bu tarayıcı barkod okumayı desteklemiyor. Barkod numarasını aşağıya yazabilirsin.", true);
        return;
      }
      this.setStatus("");
      this.running = true;
      this.loop();
    },

    async createDetector() {
      if ("BarcodeDetector" in window) {
        try {
          const supported = await window.BarcodeDetector.getSupportedFormats();
          if (supported.includes("ean_13")) return new window.BarcodeDetector({ formats: FORMATS.filter((f) => supported.includes(f)) });
        } catch (e) { /* fall through */ }
      }
      const mod = await import("https://fastly.jsdelivr.net/npm/barcode-detector@2/dist/es/pure.min.js");
      return new mod.BarcodeDetector({ formats: FORMATS });
    },

    async loop() {
      if (!this.running) return;
      if (this.video.readyState >= 2 && !this.busy) {
        this.busy = true;
        try {
          const codes = await this.detector.detect(this.video);
          if (codes && codes.length) {
            const raw = String(codes[0].rawValue || "").trim();
            if (raw === this.last) this.hits++; else { this.last = raw; this.hits = 1; }
            if (raw && (validEan(raw) || this.hits >= 2)) { this.busy = false; return this.found(raw); }
          }
        } catch (e) { /* frame errors are fine */ }
        this.busy = false;
      }
      setTimeout(() => this.loop(), 110);
    },

    async found(code) {
      this.running = false;
      this.el.classList.add("is-found");
      if (navigator.vibrate) navigator.vibrate(60);
      this.sheet.hidden = false;
      this.sheet.innerHTML = `<div class="sheet-grab"></div><div class="sheet-loading"><span class="spinner"></span>Ürün aranıyor…</div><div class="sheet-code">${esc(code)}</div>`;
      let res;
      try {
        res = await api("/api/barcode/" + encodeURIComponent(code));
      } catch (e) {
        this.sheet.innerHTML = `<div class="sheet-grab"></div><h3 class="sheet-title">Bağlantı sorunu</h3><p class="sheet-sub">Ürün aranamadı. İnternet bağlantını kontrol et.</p>
          <div class="sheet-actions"><button class="btn btn-ghost" data-action="scan-retry">Tekrar dene</button><button class="btn btn-primary" data-action="scan-close">Kapat</button></div>`;
        return;
      }
      if (res.sku) {
        this.close();
        location.hash = "#/urun/" + encodeURIComponent(res.sku) + "?via=scan";
        return;
      }
      const cands = res.candidates || [];
      const q = res.source_name || "";
      this.sheet.innerHTML = `
        <div class="sheet-grab"></div>
        <h3 class="sheet-title">${cands.length ? "Bunu mu arıyorsun?" : "Bu ürünü henüz tanımıyoruz"}</h3>
        <p class="sheet-sub">${q ? `Barkod “${esc(q)}” ürününe ait. ` : ""}${cands.length ? "Benzer ürünleri bulduk:" : "Veritabanımız her gün büyüyor. Şimdilik ürünü adıyla arayabilirsin."}</p>
        <div class="sheet-code">Barkod: ${esc(code)}</div>
        ${cands.length ? `<div class="plist" style="margin-top:14px">${cands.map((p) => productRow(p)).join("")}</div>` : ""}
        <div class="sheet-actions">
          <button class="btn btn-ghost" type="button" data-action="scan-retry">${icon("scan", "ic-sm")}Tekrar tara</button>
          <a class="btn btn-primary" href="#/kesfet?${q ? "q=" + encodeURIComponent(q) : "focus=1"}">${icon("compass", "ic-sm")}İsimle ara</a>
        </div>`;
    },

    retry() {
      this.sheet.hidden = true;
      this.el.classList.remove("is-found");
      this.last = ""; this.hits = 0;
      if (this.stream && this.detector) { this.running = true; this.loop(); }
    },

    async toggleTorch() {
      const track = this.stream && this.stream.getVideoTracks()[0];
      if (!track) return;
      this.torch = !this.torch;
      try { await track.applyConstraints({ advanced: [{ torch: this.torch }] }); } catch (e) { this.torch = false; }
      this.torchBtn.classList.toggle("is-on", this.torch);
    },

    setStatus(msg, isErr = false) {
      this.status.innerHTML = msg ? (isErr ? `<span class="err">${esc(msg)}</span>` : esc(msg)) : "";
    },

    stop() {
      this.running = false;
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.video.srcObject = null;
      this.torch = false;
      this.torchBtn.classList.remove("is-on");
    },

    close() {
      if (this.el.hidden) return;
      this.stop();
      this.el.hidden = true;
      document.body.style.overflow = "";
    },
  };

  function validEan(code) {
    if (!/^\d{8}$|^\d{12,13}$/.test(code)) return false;
    const digits = code.padStart(13, "0").split("").map(Number);
    const check = digits.pop();
    const sum = digits.reduce((a, d, i) => a + d * (i % 2 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === check;
  }

  $("#manualForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("#manualCode").value.replace(/\D/g, "");
    if (v.length < 6) { toast("Geçerli bir barkod numarası yaz"); return; }
    $("#manualCode").blur();
    Scanner.running = false;
    Scanner.found(v);
  });
  Scanner.torchBtn.addEventListener("click", () => Scanner.toggleTorch());

  /* ------------------------------------------------------------------
     Global events
     ------------------------------------------------------------------ */
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-action]");
    if (!a) return;
    const act = a.dataset.action;
    if (act === "scan") { e.preventDefault(); e.stopPropagation(); Scanner.open(); }
    else if (act === "scan-close") Scanner.close();
    else if (act === "scan-retry") Scanner.retry();
    else if (act === "back") goBack();
    else if (act === "save") toggleSave();
    else if (act === "compare") toggleCompare();
    else if (act === "compare-remove") { e.preventDefault(); Compare.remove(a.dataset.sku); location.hash.startsWith("#/karsilastir") ? renderCompare() : updateCompareBar(); }
    else if (act === "compare-clear") { Compare.clear(); location.hash.startsWith("#/karsilastir") ? renderCompare() : updateCompareBar(); }
    else if (act === "share") share();
    else if (act === "theme") setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    else if (act === "install" && deferredInstall) {
      deferredInstall.prompt();
      deferredInstall.userChoice.finally(() => { deferredInstall = null; store.set("lg_install_dismissed", true); $$(".install-card").forEach((x) => x.closest(".section").remove()); });
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !Scanner.el.hidden) Scanner.close();
    if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) {
      e.preventDefault();
      const q = $("#q");
      if (q) q.focus(); else location.hash = "#/kesfet?focus=1";
    }
  });

  // Image fallback
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (t && t.tagName === "IMG" && t.hasAttribute("data-img")) {
      const ph = document.createElement("span");
      ph.innerHTML = PLACEHOLDER;
      t.replaceWith(ph.firstChild);
    }
  }, true);

  // Remember explore scroll + topbar states
  window.addEventListener("scroll", () => {
    const y = window.scrollY;
    topbar.classList.toggle("is-scrolled", y > 4);
    if (document.body.classList.contains("has-context")) topbar.classList.toggle("show-title", y > 180);
    if (location.hash.startsWith("#/kesfet")) explore.scrollY = y;
  }, { passive: true });

  window.addEventListener("hashchange", router);

  // Init
  setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  router();

  if (new URLSearchParams(location.search).get("action") === "scan") {
    history.replaceState(null, "", location.pathname + location.hash);
    Scanner.open();
  }

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();
