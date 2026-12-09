/*
 * Page extractor — injected into a marketplace search-results tab.
 * Reads product cards with plain DOM rules (no ML / no LLM) and returns
 * { status, items:[{title, brand, price, mrp, rating, ratingCount, url, context, sponsored, available}] }.
 * status: ok | no_results | blocked | timeout | error
 */
(function () {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const PRICE_ONLY = /^(?:₹|rs\.?|inr)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?$/i;

  function toPrice(s) {
    const m = String(s == null ? '' : s).match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/,/g, ''));
    return isFinite(v) && v > 0 ? v : null;
  }

  // element leaves = elements without element children, with their trimmed text
  function leaves(root) {
    const out = [];
    for (const el of root.querySelectorAll('*')) {
      if (el.children.length || /^(SCRIPT|STYLE|SVG|PATH|NOSCRIPT)$/i.test(el.tagName)) continue;
      const t = clean(el.textContent);
      if (t) out.push({ el, t });
    }
    return out;
  }

  function abs(href, origin) {
    try { return new URL(href, origin).href; } catch (e) { return href || ''; }
  }

  function slugWords(href) {
    try {
      const path = new URL(href, 'https://x.invalid').pathname;
      return decodeURIComponent(path.split('/p/')[0]).replace(/[\/\-_+]+/g, ' ').trim();
    } catch (e) { return ''; }
  }

  function textOf(doc) {
    const b = doc.body;
    return b ? clean(b.textContent).slice(0, 20000) : '';
  }

  // ---------------------------------------------------------------- Flipkart
  function flipkart(doc) {
    let cards = Array.from(doc.querySelectorAll('[data-id]')).filter((c) => c.querySelector('a[href*="/p/"]'));
    cards = cards.filter((c) => !cards.some((o) => o !== c && c.contains(o)));
    return cards.map((card) => {
      const a = card.querySelector('a[href*="/p/"]');
      const href = a.getAttribute('href') || '';
      const titled = Array.from(card.querySelectorAll('a[title]')).map((x) => clean(x.getAttribute('title'))).filter(Boolean);
      const alts = Array.from(card.querySelectorAll('img[alt]')).map((x) => clean(x.getAttribute('alt'))).filter(Boolean)
        .sort((x, y) => y.length - x.length);
      const lv = leaves(card);
      let title = titled[0] || alts[0] || '';
      if (!title) {
        const cand = lv.map((x) => x.t).filter((t) => !/₹|^\d|compare|sponsored|^ad$|off$|ratings?|reviews?/i.test(t))
          .sort((x, y) => y.length - x.length);
        title = cand[0] || '';
      }
      // grid layout shows the brand in its own line above the title
      let brand = '';
      const ti = lv.findIndex((x) => x.t === title || (x.t.length > 8 && title.startsWith(x.t.replace(/\.{3}$|…$/, ''))));
      if (ti > 0) {
        for (let k = ti - 1; k >= 0; k--) {
          const t = lv[k].t;
          if (/₹|^\d|compare|sponsored|^ad$|bestseller|off$|assured|trending|hot deal|unavailable|sold out|coming soon|out of stock/i.test(t)) continue;
          if (t.length <= 30) brand = t;
          break;
        }
      }
      const priceLv = lv.filter((x) => PRICE_ONLY.test(x.t));
      const price = priceLv.length ? toPrice(priceLv[0].t) : null;
      let mrp = null;
      if (priceLv[1] && priceLv[1].el.parentElement === priceLv[0].el.parentElement) {
        const v = toPrice(priceLv[1].t);
        if (v && price && v > price) mrp = v;
      }
      const ratingLv = lv.find((x) => /^[1-5](\.\d)?$/.test(x.t));
      const countLv = lv.find((x) => /^\(?[\d,]+\)?$/.test(x.t) && x !== ratingLv) || lv.find((x) => /[\d,]+\s+Ratings?/i.test(x.t));
      const cardText = clean(card.textContent);
      let url = abs(href, 'https://www.flipkart.com/');
      try { const u = new URL(url); const pid = u.searchParams.get('pid'); u.search = pid ? '?pid=' + pid : ''; url = u.href; } catch (e) { /* keep */ }
      return {
        title, brand, price, mrp,
        rating: ratingLv ? parseFloat(ratingLv.t) : null,
        ratingCount: countLv ? parseInt(countLv.t.replace(/[^\d]/g, ''), 10) || null : null,
        url, context: slugWords(href),
        sponsored: lv.some((x) => /^(ad|sponsored)$/i.test(x.t)),
        available: !/currently unavailable|sold out|out of stock|coming soon/i.test(cardText)
      };
    });
  }

  // ------------------------------------------------------------------ Myntra
  function jsonAfter(text, marker) {
    const i = text.indexOf(marker);
    if (i < 0) return null;
    const s = text.indexOf('{', i);
    let depth = 0, inStr = false, esc = false;
    for (let k = s; k < text.length; k++) {
      const ch = text[k];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) { try { return JSON.parse(text.slice(s, k + 1)); } catch (e) { return null; } }
    }
    return null;
  }

  function myntraJson(doc) {
    for (const sc of doc.querySelectorAll('script')) {
      const t = sc.textContent || '';
      if (t.indexOf('window.__myx = {') < 0) continue;
      const j = jsonAfter(t, 'window.__myx = ');
      const res = j && j.searchData && j.searchData.results;
      if (!res || !Array.isArray(res.products)) return null;
      return res.products.map((p) => ({
        title: clean(p.productName), brand: clean(p.brand),
        price: Number(p.price) || null, mrp: Number(p.mrp) > Number(p.price) ? Number(p.mrp) : null,
        rating: p.rating ? Math.round(p.rating * 10) / 10 : null, ratingCount: p.ratingCount || null,
        url: abs(p.landingPageUrl, 'https://www.myntra.com/'), context: String(p.landingPageUrl || '').replace(/[\/\-]+/g, ' '),
        sponsored: !!p.isPLA, available: true
      }));
    }
    return null;
  }

  function myntraDom(doc) {
    return Array.from(doc.querySelectorAll('li.product-base')).map((li) => {
      const a = li.querySelector('a[href]');
      const href = a ? a.getAttribute('href') : '';
      const brand = clean((li.querySelector('.product-brand') || {}).textContent);
      const name = clean((li.querySelector('.product-product') || {}).textContent);
      const priceEl = li.querySelector('.product-discountedPrice') || li.querySelector('.product-price span');
      const mrpEl = li.querySelector('.product-strike');
      const ratingEl = li.querySelector('.product-ratingsContainer span');
      return {
        title: clean(brand + ' ' + name), brand,
        price: priceEl ? toPrice(priceEl.textContent) : null, mrp: mrpEl ? toPrice(mrpEl.textContent) : null,
        rating: ratingEl ? parseFloat(ratingEl.textContent) || null : null, ratingCount: null,
        url: abs(href, 'https://www.myntra.com/'), context: String(href).replace(/[\/\-]+/g, ' '),
        sponsored: /\bAD\b/.test(clean((li.querySelector('.product-waterMark') || {}).textContent)), available: true
      };
    });
  }

  // Myntra embeds its search JSON even when nothing matched: totalCount 0 means "no results"
  function myntraEmpty(doc) {
    for (const sc of doc.querySelectorAll('script')) {
      const t = sc.textContent || '';
      if (t.indexOf('window.__myx = {') >= 0) return /"results":\{[^{}]*?"totalCount":0[,}]/.test(t.slice(0, 4000));
    }
    return false;
  }

  function myntra(doc, opts) {
    if (!opts.forceDom) { const j = myntraJson(doc); if (j && j.length) return j; }
    return myntraDom(doc);
  }

  // ------------------------------------------------------------------ Meesho
  function meesho(doc) {
    const seen = new Set();
    const out = [];
    for (const a of doc.querySelectorAll('a[href*="/p/"]')) {
      const href = a.getAttribute('href') || '';
      const key = href.split('?')[0];
      if (seen.has(key)) continue;
      const lv = leaves(a);
      const priceLv = lv.filter((x) => /^(?:₹|rs\.?)\s*[0-9][0-9,]*/i.test(x.t));
      if (!priceLv.length) continue;
      seen.add(key);
      const h5 = priceLv.find((x) => x.el.tagName === 'H5');
      const price = toPrice((h5 || priceLv[0]).t);
      const other = priceLv.map((x) => toPrice(x.t)).filter((v) => v && price && v > price);
      const p = a.querySelector('p');
      const img = a.querySelector('img[alt]');
      const ratingLv = lv.find((x) => /^[1-5]\.\d$/.test(x.t));
      const revLv = lv.find((x) => /^[\d,]+\s+Reviews?$/i.test(x.t));
      out.push({
        title: clean(p ? p.textContent : img ? img.getAttribute('alt') : ''), brand: '',
        price, mrp: other.length ? Math.max(...other) : null,
        rating: ratingLv ? parseFloat(ratingLv.t) : null,
        ratingCount: revLv ? parseInt(revLv.t.replace(/[^\d]/g, ''), 10) : null,
        url: abs(key, 'https://www.meesho.com/'), context: slugWords(href),
        sponsored: lv.some((x) => /^(ad|sponsored)$/i.test(x.t)), available: true
      });
    }
    return out;
  }

  // -------------------------------------------------------------------- Ajio
  function ajio(doc) {
    const cards = doc.querySelectorAll('.item.rilrtl-products-list__item');
    return Array.from(cards).map((card) => {
      const a = card.querySelector('a.rilrtl-products-list__link');
      if (!a) return null;
      const href = a.getAttribute('href') || '';
      const brandEl = card.querySelector('.brand strong');
      const nameEl = card.querySelector('.nameCls');
      const priceEl = card.querySelector('.price strong');
      const mrpEl = card.querySelector('.orginal-price');
      const brand = clean(brandEl ? brandEl.textContent : '');
      const name = clean(nameEl ? nameEl.textContent : '');
      const title = clean(brand + ' ' + name);
      const price = priceEl ? toPrice(priceEl.textContent) : null;
      const mrp = mrpEl ? toPrice(mrpEl.textContent) : null;
      const lv = leaves(card);
      return {
        title, brand, price, mrp,
        rating: null, ratingCount: null,
        url: abs(href, 'https://www.ajio.com/'),
        context: slugWords(href),
        sponsored: lv.some((x) => /^(ad|sponsored)$/i.test(x.t)),
        available: true
      };
    }).filter(Boolean);
  }

  // ---------------------------------------------------- generic fallback
  // Used when a site changes its markup: group product links, climb to the card, read title + first price.
  const LINK = { flipkart: 'a[href*="/p/"]', myntra: 'a[href$="/buy"]', meesho: 'a[href*="/p/"]', ajio: 'a[href*="/p/"]' };
  function generic(doc, site) {
    const groups = new Map();
    for (const a of doc.querySelectorAll(LINK[site] || 'a[href]')) {
      const k = (a.getAttribute('href') || '').split('?')[0];
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(a);
    }
    const out = [];
    for (const [href, as] of groups) {
      let card = as[0];
      for (let up = 0; up < 8 && card; up++) {
        if (/₹|Rs\./.test(card.textContent) && as.every((a) => card.contains(a))) break;
        card = card.parentElement;
      }
      if (!card) continue;
      const lv = leaves(card);
      const priceLv = lv.find((x) => PRICE_ONLY.test(x.t));
      const title = clean((card.querySelector('a[title]') || {}).title || (card.querySelector('img[alt]') || {}).alt ||
        lv.map((x) => x.t).filter((t) => !/₹|^\d/.test(t)).sort((x, y) => y.length - x.length)[0]);
      if (!priceLv || !title) continue;
      out.push({ title, brand: '', price: toPrice(priceLv.t), mrp: null, rating: null, ratingCount: null,
        url: abs(href, location.href), context: slugWords(href), sponsored: false, available: true });
    }
    return out;
  }

  const EXTRACT = { flipkart, myntra, meesho, ajio };
  const NO_RESULTS = {
    flipkart: /sorry,? no results found/i,
    myntra: /we couldn.?t find any matches/i,
    meesho: /sorry,? no results found|no products found|we couldn.?t find/i,
    ajio: /couldn.?t find any matching items/i
  };

  function blockedReason(doc) {
    const title = clean(doc.title);
    if (/access denied|attention required|are you a human|just a moment|captcha|robot check/i.test(title)) return title;
    const t = textOf(doc).slice(0, 4000);
    if (/verify (that )?you are (a )?human|unusual traffic|please complete the security check|press (&|and) hold/i.test(t)) {
      return 'verification page';
    }
    return '';
  }

  async function pcExtract(site, opts) {
    opts = opts || {};
    const doc = opts.doc || document;
    const timeout = opts.timeoutMs || 15000;
    const limit = opts.limit || 40;
    const t0 = Date.now();
    let items = [], last = -1, stable = 0, noRes = false;
    try {
      for (;;) {
        const why = blockedReason(doc);
        if (why) return { site, status: 'blocked', reason: why, items: [], url: doc.URL };
        items = (EXTRACT[site](doc, opts) || []).filter((x) => x.title);
        if (!items.length) items = generic(doc, site);
        noRes = NO_RESULTS[site].test(textOf(doc)) || (site === 'myntra' && myntraEmpty(doc));
        if (noRes && !items.length) break;
        if (items.length) {
          if (items.length === last) stable++; else { stable = 0; last = items.length; }
          if (stable >= (site === 'meesho' ? 2 : 1)) break;   // wait until the list stops growing
        }
        if (Date.now() - t0 > timeout) break;
        await sleep(400);
      }
    } catch (e) {
      return { site, status: 'error', reason: String(e && e.message || e), items: [], url: doc.URL };
    }
    const status = items.length ? 'ok' : (noRes ? 'no_results' : 'timeout');
    return { site, status, items: items.slice(0, limit), url: doc.URL, ms: Date.now() - t0 };
  }

  globalThis.pcExtract = pcExtract;
})();
