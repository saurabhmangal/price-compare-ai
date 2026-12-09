/*
 * Rule-based relevance matcher (no ML / no LLM).
 * Decides whether a search-result listing is the product the user searched for.
 *
 *  score = weighted share of query tokens found in the listing
 *          - penalties (accessory listing, different variant, gender clash)
 *  A listing counts as a match when every model/spec token (anything with a digit,
 *  e.g. "15", "141", "128gb", "5l") is present and score >= MATCH_THRESHOLD.
 */
(function (root) {
  'use strict';

  const MATCH_THRESHOLD = 0.72;

  const UNIT = {
    gb: 'gb', tb: 'tb', mb: 'mb', kg: 'kg', kgs: 'kg', g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
    ml: 'ml', l: 'l', lt: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
    w: 'w', watt: 'w', watts: 'w', mah: 'mah', inch: 'inch', inches: 'inch', cm: 'cm', mm: 'mm',
    pcs: 'pc', pc: 'pc', piece: 'pc', pieces: 'pc', ton: 'ton', tons: 'ton', mp: 'mp', hz: 'hz', v: 'v'
  };
  const UNIT_RE = new RegExp('(?<![a-z0-9.])(\\d+(?:\\.\\d+)?)\\s*(' +
    Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|') + ')(?![a-z0-9])', 'g');

  const PHRASES = [
    ['t shirt', 'tshirt'], ['tee shirt', 'tshirt'], ['ear buds', 'earbuds'], ['ear phones', 'earphones'],
    ['head phones', 'headphones'], ['smart watch', 'smartwatch'], ['power bank', 'powerbank'],
    ['one plus', 'oneplus'], ['pen drive', 'pendrive'], ['sun glasses', 'sunglasses'], ['back pack', 'backpack'],
    ['track pants', 'trackpants'], ['track pant', 'trackpants'], ['air fryer', 'airfryer'], ['lip stick', 'lipstick'],
    ['face wash', 'facewash'], ['wi fi', 'wifi'], ['bed sheets', 'bedsheets'], ['bed sheet', 'bedsheet'],
    ['foot ball', 'football'], ['shuttle cock', 'shuttlecock'], ['tooth brush', 'toothbrush'],
    ['hair dryer', 'hairdryer'], ['lunch box', 'lunchbox'], ['ray ban', 'rayban'], ['tee shirts', 'tshirt'],
    ['wall clock', 'wallclock'], ['yoga mat', 'yogamat'], ['note book', 'notebook'],
    ['ultra portable', 'ultraportable'], ['ultra slim', 'ultraslim'], ['ultra thin', 'ultrathin'],
    ['ultra light', 'ultralight'], ['ultra soft', 'ultrasoft'], ['max protection', 'maxprotection'],
    ['travel adapter', 'charger'], ['travel adaptor', 'charger'], ['wall charger', 'charger'],
    ['power adapter', 'charger'], ['power adaptor', 'charger'], ['flip flop', 'flipflop']
  ].map(([a, b]) => [new RegExp('\\b' + a + '(?:s|es)?\\b', 'g'), b]);

  const EQUIV = {
    colour: 'color', grey: 'gray', ladies: 'women', lady: 'women', woman: 'women', female: 'women',
    gents: 'men', man: 'men', male: 'men', tee: 'tshirt', mobile: 'phone', smartphone: 'phone',
    cellphone: 'phone', sneaker: 'shoe', trainer: 'shoe', footwear: 'shoe', earphone: 'earbud', earbuds: 'earbud',
    jogger: 'trackpant', specs: 'eyewear', kurti: 'kurta'
  };
  // brand aliases found in titles -> brand name users type
  const BRAND_ALIAS = { mi: 'xiaomi', redmi: 'xiaomi' };
  const LANGS = new Set(['hindi', 'bengali', 'bangla', 'tamil', 'telugu', 'marathi', 'gujarati', 'kannada',
    'malayalam', 'urdu', 'punjabi', 'odia', 'assamese']);
  const PACK_WORDS = new Set(['pack', 'combo', 'set', 'pc', 'pair', 'kit']);
  // distinct product types: a shampoo is not a hair oil even if the title mentions "onion oil"
  const TYPES = new Set(['shampoo', 'conditioner', 'serum', 'cream', 'lotion', 'oil', 'facewash', 'soap', 'mask',
    'scrub', 'toner', 'lipstick', 'foundation', 'perfume', 'deodorant', 'cleanser']);
  const UNIT_TOKEN = /^\d+(?:\.\d+)?(gb|tb|mb|kg|g|ml|l|w|mah|inch|cm|mm|pc|ton|mp|hz|v)$/;

  const STOP = new Set(['for', 'with', 'and', 'or', 'the', 'of', 'a', 'an', 'in', 'on', 'to', 'by', 'from', 'at',
    'new', 'latest', 'buy', 'online', 'india', 'best', 'top', 'cheap', 'price', 'under', 'x']);
  const SOFT = new Set(['book', 'novel', 'paperback', 'hardcover', 'hardback', 'edition', 'phone', 'device',
    'original', 'genuine', 'brand', 'product', 'item', 'model', 'color', 'english', 'fit']);
  const GENDER = new Set(['men', 'women', 'boy', 'girl', 'kid', 'unisex', 'baby']);
  const ACCESSORY = new Set(['case', 'cover', 'screenguard', 'guard', 'protector', 'tempered', 'sticker',
    'charger', 'cable', 'adapter', 'adaptor', 'strap', 'stand', 'holder', 'mount', 'pouch', 'sleeve', 'film',
    'accessory', 'replacement', 'refill', 'spare', 'keychain', 'keyring', 'decal', 'dummy', 'housing']);
  // "Full Sleeve Denim Jacket" describes the garment; only a bare "sleeve" is an accessory (laptop sleeve)
  const SLEEVE_STYLE = new Set(['full', 'half', 'long', 'short', 'cap', 'puff', 'raglan', 'roll', 'rolled', 'bell',
    'flared', 'flutter', 'kimono', 'three', 'quarter', '3', '4', 'elbow', 'balloon', 'bishop']);
  // "Wiofy PG-47 Cartridge Compatible with Canon": the brand named after these words is not the seller's brand
  const PANEL_SIDE = new Set(['back', 'front', 'rear', 'full', 'middle', 'side']);
  const COMPAT_WORDS = new Set(['compatible', 'compatibility', 'suitable', 'fits']);
  // footwear kinds: sliders are not sneakers. "shoe" is also a generic word, so it clashes only for shoe searches
  const FOOTWEAR = new Set(['shoe', 'slider', 'slipper', 'sandal', 'flipflop', 'floater', 'clog', 'boot', 'chappal',
    'mule', 'heel']);
  const INCLUDE_WORDS = new Set(['with', 'plus', 'and', 'include', 'includes', 'including', 'incl', 'free']);
  const MODIFIERS = { pro: 0.3, max: 0.3, ultra: 0.3, plus: 0.3, mini: 0.3, lite: 0.3, fe: 0.3, neo: 0.25,
    prime: 0.2, gen: 0.12, elite: 0.3 };

  function stem(t) {
    if (t.length <= 3 || /\d/.test(t)) return t;
    if (/(ches|shes|sses|xes|zzes)$/.test(t)) return t.slice(0, -2);
    if (t.length > 4 && /ies$/.test(t)) return t.slice(0, -3) + 'y';
    if (/s$/.test(t) && !/ss$/.test(t) && !/us$/.test(t)) return t.slice(0, -1);
    return t;
  }

  /** true when a and b differ by one insertion, deletion, substitution or swap of neighbours */
  function oneEdit(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) {
      return a.slice(i + 1) === b.slice(i + 1) ||
        (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    }
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }

  /** Normalise text into comparable tokens (keeps stop words; callers filter). */
  function tokenize(text) {
    let s = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    s = s.replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/\+/g, ' plus ');
    s = s.replace(/[^a-z0-9.]+/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ');
    s = s.replace(/(\d+)\.0+(?!\d)/g, '$1');
    s = s.replace(/\b(\d+)(?:st|nd|rd|th) (?:gen|generation)\b/g, '$1');   // "(2nd generation)" -> "2"
    s = s.replace(UNIT_RE, (m, n, u) => {
      let v = parseFloat(n), unit = UNIT[u];
      if ((unit === 'ml' || unit === 'g') && v >= 1000 && v % 100 === 0) { v = v / 1000; unit = unit === 'ml' ? 'l' : 'kg'; }
      return String(v) + unit;
    });
    for (const [re, rep] of PHRASES) s = s.replace(re, rep);
    const raw = s.split(/\s+/).filter(Boolean);
    const merged = [];
    for (let i = 0; i < raw.length; i++) {                     // "U.S. Polo" -> "us polo", "H.P." -> "hp"
      if (/^[a-z]$/.test(raw[i]) && /^[a-z]$/.test(raw[i + 1] || '')) {
        let w = raw[i];
        while (/^[a-z]$/.test(raw[i + 1] || '')) w += raw[++i];
        merged.push(w);
      } else merged.push(raw[i]);
    }
    return merged.map((t) => {
      const st = stem(t);
      return EQUIV[st] || EQUIV[t] || st;
    });
  }

  function analyzeQuery(query) {
    const toks = [];
    for (const t of tokenize(query)) {
      if (STOP.has(t) || t.length < 1 || toks.some((x) => x.t === t)) continue;
      toks.push({ t });
    }
    const plain = (q) => !q.num && !GENDER.has(q.t) && !SOFT.has(q.t);
    toks.forEach((q, i) => {
      q.num = /\d/.test(q.t);
      q.pureNum = /^\d+(\.\d+)?$/.test(q.t);
      q.code = q.num && /[a-z]/.test(q.t) && !UNIT_TOKEN.test(q.t);     // model code: m331, hd9252, bt3221
      q.prev = i > 0 ? toks[i - 1].t : null;
    });
    // roles: lead (usually the brand) must be present; the last plain word is the category (may be phrased
    // differently); other plain words are the product line and are expected to be present.
    const lead = toks.find(plain);
    const plains = toks.filter(plain);
    let cat = plains.length > 1 ? plains[plains.length - 1] : null;
    // a word followed by a bare number is part of the model name ("Pulse 4", "Size 5"), not the category
    if (cat) { const nx = toks[toks.indexOf(cat) + 1]; if (nx && nx.pureNum) cat = null; }
    toks.forEach((q) => {
      q.role = q === lead ? 'lead' : q === cat ? 'cat' : q.num ? 'num' : GENDER.has(q.t) ? 'gender' : SOFT.has(q.t) ? 'soft' : 'mid';
      q.w = { lead: 1.5, cat: 0.7, num: 2.5, gender: 0.5, soft: 0.15, mid: 1 }[q.role];
    });
    return { query, toks, set: new Set(toks.map((q) => q.t)), hasCode: toks.some((q) => q.code) };
  }

  function adjacent(arr, a, b, gap) {
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] !== a) continue;
      for (let k = 1; k <= gap + 1 && i + k < arr.length; k++) if (arr[i + k] === b) return true;
    }
    return false;
  }

  /** Score one listing {title, brand?, context?} against an analysed query. */
  function scoreItem(qa, item) {
    const head = item.brand && !String(item.title || '').toLowerCase().includes(String(item.brand).toLowerCase())
      ? item.brand + ' ' + item.title : String(item.title || '');
    const tt = tokenize(head);                 // title tokens (ordered, stop words kept)
    const ct = tokenize(item.context || '');   // URL slug / category path tokens
    const all = new Set(tt.concat(ct));
    for (const t of tt.concat(ct)) if (BRAND_ALIAS[t]) all.add(BRAND_ALIAS[t]);
    const joined = (arr, t) => arr.some((x, i) => x + (arr[i + 1] || '') === t || x + (arr[i + 1] || '') + (arr[i + 2] || '') === t);
    // "Mavis 350" written as "M350" / "M350GY"
    const abbr = new Set();
    for (const q of qa.toks) {
      if (!q.pureNum || !q.prev || q.prev.length < 3 || /\d/.test(q.prev)) continue;
      const head2 = q.prev[0] + q.t;
      if (tt.concat(ct).some((x) => x.startsWith(head2) && /^[a-z]{0,3}$/.test(x.slice(head2.length)))) { abbr.add(q.t); abbr.add(q.prev); }
    }
    const found = (q) => {
      let ok = all.has(q.t) || abbr.has(q.t) || ((q.t === 'men' || q.t === 'women') && all.has('unisex'));
      if (!ok && q.t.length >= 3) ok = joined(tt, q.t) || joined(ct, q.t);                   // "one plus" / "m 331"
      // seller typos in long words ("Instense Repair", "Ink Catridge"); never for the brand or numbers
      if (!ok && (q.role === 'mid' || q.role === 'cat') && q.t.length >= 6 && !/\d/.test(q.t)) {
        for (const x of all) if (x.length >= 5 && x[0] === q.t[0] && !/\d/.test(x) && oneEdit(x, q.t)) { ok = true; break; }
      }
      if (ok && q.pureNum && !abbr.has(q.t) && q.prev && (tt.includes(q.prev) || ct.includes(q.prev))) {
        // a bare number must follow the word before it in the query ("go 4", "iphone 15")
        ok = adjacent(tt, q.prev, q.t, 2) || adjacent(ct, q.prev, q.t, 2);
      }
      return ok;
    };
    let tot = 0, got = 0, critical = false;
    const missing = [], hit = new Set();
    for (const q of qa.toks) if (found(q)) hit.add(q.t);
    // "PG-47" searched, "PG47" listed: two neighbouring query tokens written as one
    qa.toks.forEach((q, i) => {
      const n = qa.toks[i + 1];
      if (n && /\d/.test(q.t + n.t) && all.has(q.t + n.t)) { hit.add(q.t); hit.add(n.t); }
    });
    // "bed" is covered when "bedsheet" (also in the query) is present
    for (const q of qa.toks) {
      if (!hit.has(q.t) && q.t.length >= 3 && qa.toks.some((u) => u !== q && u.t.startsWith(q.t) && hit.has(u.t))) hit.add(q.t);
    }
    // Brand found only deep inside a URL slug ("1000ml vacuum flask ... thermosteel bottle ... milton") is
    // keyword stuffing, not the brand — for model/size searches the brand must be in the title or lead the slug.
    const leadQ = qa.toks.find((q) => q.role === 'lead');
    if (leadQ && qa.toks.some((q) => q.num) && hit.has(leadQ.t) && !tt.includes(leadQ.t) &&
        !tt.some((t) => BRAND_ALIAS[t] === leadQ.t) && !joined(tt, leadQ.t) && ct.indexOf(leadQ.t) > 3) {
      hit.delete(leadQ.t);
    }
    let missingMid = 0;
    for (const q of qa.toks) {
      tot += q.w;
      if (hit.has(q.t)) { got += q.w; continue; }
      missing.push(q.t);
      if (q.num || q.role === 'lead') critical = true;
      if (q.role === 'mid') missingMid++;
    }
    const codesOk = qa.hasCode && qa.toks.filter((q) => q.code).every((q) => hit.has(q.t));

    const coverage = tot ? got / tot : 0;
    const penalties = [];

    // 1) accessory listings ("Back cover for iPhone 15") when the query isn't for an accessory
    const queryHasAcc = qa.toks.some((q) => ACCESSORY.has(q.t));
    if (!queryHasAcc) {
      // "... with Type C cable" means the cable is included, not that the listing is a cable.
      // Accessory words count only before / just after the searched words: "Back Cover for iPhone 15",
      // "Galaxy M35 5G Back Cover" — but not "SanDisk Ultra Dual Drive ... 400MB/s ... metal case".
      const accAt = (arr) => {
        let last = -1;
        arr.forEach((t, i) => { if (qa.set.has(t) || BRAND_ALIAS[t] && qa.set.has(BRAND_ALIAS[t])) last = i; });
        return arr.findIndex((t, i) => ACCESSORY.has(t) && (last < 0 || i <= last + 3) &&
          !(t === 'sleeve' && SLEEVE_STYLE.has(arr[i - 1])) &&
          !arr.slice(Math.max(0, i - 3), i).some((x) => INCLUDE_WORDS.has(x)));
      };
      const ia = accAt(tt);
      let ic = ia < 0 ? accAt(ct) : -1;
      // the slug drops "with": "AirPods Pro with MagSafe Case" -> "airpods-pro-magsafe-case"; trust the title
      if (ic >= 0 && tt.some((t, i) => t === ct[ic] && tt.slice(Math.max(0, i - 3), i).some((x) => INCLUDE_WORDS.has(x)))) ic = -1;
      // a device part ("... 5G With Camera Glass Back Panel") is never the device, wherever it is named
      const part = (arr) => arr.findIndex((t, i) => t === 'panel' && PANEL_SIDE.has(arr[i - 1]));
      const ip = ia < 0 && ic < 0 ? (part(tt) >= 0 ? part(tt) : part(ct)) : -1;
      if (ia >= 0 || ic >= 0) penalties.push(['accessory:' + (ia >= 0 ? tt[ia] : ct[ic]), 0.5]);
      else if (ip >= 0) penalties.push(['accessory:panel', 0.5]);
      else if (!qa.set.has('for') && qa.toks.some((q) => q.num)) {
        const key = qa.toks.filter((q) => !GENDER.has(q.t) && !SOFT.has(q.t)).slice(0, 1).map((q) => q.t)
          .concat(qa.toks.filter((q) => q.num).map((q) => q.t));
        const fi = tt.findIndex((t, i) => t === 'for' && tt.slice(i + 1, i + 4).some((x) => key.includes(x)));
        if (fi >= 0) penalties.push(['compatible-with', 0.4]);
      }
    }

    // brand named only after "compatible with" (third-party cartridge, strap, charger ...)
    if (leadQ && !penalties.some((p) => p[0] === 'compatible-with')) {
      const arr = tt.includes(leadQ.t) ? tt : ct;
      const li = arr.indexOf(leadQ.t);
      if (li > 0 && arr.slice(Math.max(0, li - 3), li).some((x) => COMPAT_WORDS.has(x))) penalties.push(['compatible-with', 0.4]);
    }

    // 2) a different variant: a modifier right after a matched model token ("iPhone 15 Plus", "Buds 3 Pro")
    variant: for (const q of qa.toks) {
      if (!q.num) continue;
      for (let i = 0; i < tt.length; i++) {
        if (tt[i] === q.t) {                                     // "... 15 Plus", "Buds 3 Pro"
          const m = tt[i + 1];
          if (MODIFIERS[m] && !qa.set.has(m)) { penalties.push(['variant:' + m, MODIFIERS[m]]); break variant; }
        }
        if (q.pureNum && q.prev && tt[i] === q.prev) {           // "Rockerz Plus 450" for "Rockerz 450"
          for (let k = 1; k <= 2 && i + k < tt.length && tt[i + k] !== q.t; k++) {
            const m = tt[i + k];
            if (MODIFIERS[m] && !qa.set.has(m) && tt.slice(i + k + 1, i + k + 2).includes(q.t)) {
              penalties.push(['variant:' + m, MODIFIERS[m]]); break variant;
            }
          }
        }
      }
    }

    // 3) product-line words missing (waived when the exact model code matched, e.g. "M331")
    if (missingMid && !codesOk) penalties.push(['missing-line-word', Math.min(0.5, 0.25 * missingMid)]);

    // 4) a different language edition, a pack/combo, or a multi-size listing
    const both = tt.concat(ct);
    const lang = both.find((t) => LANGS.has(t) && !qa.set.has(t));
    if (lang) penalties.push(['language:' + lang, 0.2]);
    if (!qa.toks.some((q) => PACK_WORDS.has(q.t))) {
      const isPack = (arr) => arr.findIndex((t, i) => t === 'combo' ||
        ((t === 'pack' || t === 'set') && arr[i + 1] === 'of' && parseFloat(arr[i + 2]) >= 2) ||
        (/^\d+pc$/.test(t) && parseFloat(t) >= 2) ||
        (/^\d+$/.test(t) && parseFloat(t) >= 2 && (arr[i + 1] === 'book' || arr[i + 1] === 'novel'))) >= 0;
      if (isPack(tt) || isPack(ct)) penalties.push(['pack', 0.15]);
    }
    for (const q of qa.toks) {
      const m = /^\d+(?:\.\d+)?(l|ml|kg|g)$/.exec(q.t);
      if (!m) continue;
      const vals = new Set(tt.filter((t) => new RegExp('^\\d+(?:\\.\\d+)?' + m[1] + '$').test(t)));
      if (vals.size >= 2) { penalties.push(['multi-size', 0.15]); break; }
    }

    // product type clash ("... Shampoo ... with Onion Oil" for an oil search; "Sliders" for a sneaker search).
    // Meesho titles are catalogue names, so the URL slug gets the final say when it names the type.
    const typeClash = (group, generic) => {
      const qType = qa.toks.find((q) => group.has(q.t));
      if (!qType) return;
      const isOther = (t) => group.has(t) && !qa.set.has(t) && !(generic && t === generic && qType.t !== generic);
      const clash = (arr) => {
        const own = arr.indexOf(qType.t);
        const other = arr.findIndex(isOther);
        return other >= 0 && (own < 0 || other < own) ? arr[other] : '';
      };
      const ctHasType = ct.some((t) => t === qType.t || isOther(t));
      const c1 = clash(tt);
      if (c1 && (!ctHasType || clash(ct))) penalties.push(['type:' + c1, 0.35]);
      else if (!c1 && ctHasType && clash(ct) && !tt.includes(qType.t)) penalties.push(['type:' + clash(ct), 0.35]);
    };
    typeClash(TYPES);
    typeClash(FOOTWEAR, 'shoe');

    // 5) gender clash
    const qMen = qa.set.has('men'), qWomen = qa.set.has('women');
    const tMen = all.has('men'), tWomen = all.has('women'), uni = all.has('unisex');
    if (!uni && ((qMen && !qWomen && tWomen && !tMen) || (qWomen && !qMen && tMen && !tWomen))) {
      penalties.push(['gender', 0.4]);
    }

    // 6) tiny nudges so organic, in-stock listings win ties
    if (item.sponsored) penalties.push(['sponsored', 0.01]);
    if (item.available === false) penalties.push(['unavailable', 0.3]);

    const pen = penalties.reduce((s, p) => s + p[1], 0);
    const score = Math.max(0, Math.min(1, coverage - pen));
    const isMatch = !critical && score >= MATCH_THRESHOLD && item.price > 0;
    return { score: Math.round(score * 100) / 100, coverage: Math.round(coverage * 100) / 100,
      critical, missing, penalties, isMatch };
  }

  /** Pick the best matching listing for a query among extracted items. */
  function pick(query, items) {
    const qa = analyzeQuery(query);
    const scored = (items || []).map((it, i) => Object.assign({}, it, { rank: i }, scoreItem(qa, it)));
    const matches = scored.filter((s) => s.isMatch).sort((a, b) => b.score - a.score || a.rank - b.rank);
    const best = matches[0] || null;
    const closest = best ? null : scored.slice().sort((a, b) =>
      (a.critical - b.critical) || (b.score - a.score) || (a.rank - b.rank))[0] || null;
    const prices = matches.map((m) => m.price).filter((p) => p > 0);
    return {
      query, best, closest, matches, total: scored.length,
      minPrice: prices.length ? Math.min(...prices) : null,
      maxPrice: prices.length ? Math.max(...prices) : null
    };
  }


  /**
   * Is the searched brand (the query's lead word) named in the listing's own title, or only in the
   * seller-written product name / URL slug? Meesho titles are generic ("Voguish Men Backpacks") and the
   * brand often appears only in the slug, which the marketplace does not check.
   * Returns { verified, brand }: verified=false only when the brand is in the slug but not the title.
   */
  function brandCheck(query, item) {
    const qa = analyzeQuery(query);
    const lead = qa.toks.find((q) => q.role === 'lead');
    if (!lead || !item) return { verified: true, brand: null };
    const head = item.brand && !String(item.title || '').toLowerCase().includes(String(item.brand).toLowerCase())
      ? item.brand + ' ' + item.title : String(item.title || '');
    const tt = tokenize(head);
    const has = (arr) => arr.includes(lead.t) || arr.some((t) => BRAND_ALIAS[t] === lead.t) ||
      arr.some((x, i) => x + (arr[i + 1] || '') === lead.t);
    if (has(tt)) return { verified: true, brand: lead.t };
    let path = '';
    try { path = new URL(item.url).pathname; } catch (e) { /* no url */ }
    const ct = tokenize((item.context || '') + ' ' + path.replace(/[-_/]+/g, ' '));
    return { verified: !has(ct), brand: lead.t };
  }

  const PCMatcher = { MATCH_THRESHOLD, tokenize, analyzeQuery, scoreItem, pick, brandCheck };
  root.PCMatcher = PCMatcher;
  if (typeof module !== 'undefined' && module.exports) module.exports = PCMatcher;
})(typeof globalThis !== 'undefined' ? globalThis : this);
