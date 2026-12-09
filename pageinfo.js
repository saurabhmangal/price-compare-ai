/* Injected into a product page (agent's open_listing tool): reads title, price, MRP, stock and a short description. */
(function () {
  'use strict';
  if (globalThis.pcPageInfo) return;

  const num = (v) => {
    if (v == null) return null;
    const n = parseFloat(String(v).replace(/[^0-9.]/g, ''));
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };
  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 400);

  function fromJsonLd() {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(s.textContent); } catch (e) { continue; }
      const list = [].concat(data || []).flatMap((d) => (d && d['@graph']) ? d['@graph'] : [d]);
      for (const d of list) {
        const type = [].concat(d && d['@type'] || []).join(',');
        if (!/Product/i.test(type)) continue;
        const offer = [].concat(d.offers || [])[0] || {};
        const price = num(offer.price || offer.lowPrice || (offer.priceSpecification && offer.priceSpecification.price));
        const avail = String(offer.availability || '');
        return {
          title: clean(d.name, 200), price,
          available: avail ? /InStock|LimitedAvailability|PreOrder/i.test(avail) : null,
          rating: d.aggregateRating ? num(d.aggregateRating.ratingValue) : null,
          brand: d.brand && (d.brand.name || d.brand) || null,
          description: clean(d.description, 300)
        };
      }
    }
    return null;
  }

  function fromMyntra() {
    const pdp = window.__myx && window.__myx.pdpData;
    if (!pdp) return null;
    const p = pdp.price || {};
    const sizes = pdp.sizes || [];
    return {
      title: clean((pdp.brand && pdp.brand.name ? pdp.brand.name + ' ' : '') + (pdp.name || ''), 200),
      price: num(p.discounted || p.mrp), mrp: num(p.mrp),
      available: sizes.length ? sizes.some((s) => s.available) : !pdp.flags || !pdp.flags.outOfStock,
      rating: pdp.ratings && num(pdp.ratings.averageRating),
      sizes: sizes.filter((s) => s.available).map((s) => s.label).slice(0, 12)
    };
  }

  function visibleText() {
    const main = document.querySelector('main') || document.body;
    return clean(main ? main.innerText : '', 6000);
  }

  globalThis.pcPageInfo = function () {
    const text = visibleText();
    const blocked = /access denied|verify (you are|that you are) (a )?human|are you a robot|captcha/i.test(text.slice(0, 600));
    const info = Object.assign({ title: null, price: null, mrp: null, available: null }, fromJsonLd() || {}, fromMyntra() || {});
    const og = (p) => { const m = document.querySelector('meta[property="' + p + '"]'); return m && m.content; };
    if (!info.title) info.title = clean(og('og:title') || (document.querySelector('h1') || {}).textContent || document.title, 200);
    if (!info.price) info.price = num(og('product:price:amount'));
    const rupees = (text.match(/₹\s?[\d,]+(\.\d+)?/g) || []).map(num).filter(Boolean);
    if (!info.price && rupees.length) info.price = rupees[0];
    if (!info.mrp && info.price) {
      const higher = rupees.slice(0, 6).filter((v) => v > info.price);
      if (higher.length) info.mrp = Math.max(...higher);
    }
    if (info.available == null) {
      info.available = !/(currently unavailable|out of stock|sold out|coming soon|notify me)/i.test(text.slice(0, 3000));
    }
    // a short description near the title helps the agent confirm size, pack and variant
    let details = info.description || '';
    if (!details && info.title) {
      const at = text.indexOf(info.title.slice(0, 30));
      details = clean(text.slice(at >= 0 ? at + info.title.length : 0, (at >= 0 ? at : 0) + 900), 500);
    }
    return { status: blocked ? 'blocked' : 'ok', url: location.href, title: info.title, price: info.price, mrp: info.mrp,
      available: info.available, rating: info.rating || null, sizes: info.sizes, details: clean(details, 500) };
  };
})();
