// Sample shop pages for the simulated demo: invented listings for the five test products, in each site's real page
// structure so the extension's own page readers handle them. Prices and titles are illustrative, not real offers.
const fs = require('fs');
const L = {
  'sparx men sandals': {
    fk: [['Sparx Men SS-119 Sandals (Black, Grey)', 649, 1299], ['Sparx Men Floaters (Navy)', 549, 999], ['Bata Men Comfort Sandals', 799, 1199]],
    my: [['Sparx', 'Men Black Solid Sandals', 629, 1299], ['Sparx', 'Men Running Shoes', 1099, 1899]],
    ms: [['Sparx Men Sandals Black', 589], ['Trendy Men Comfort Slippers', 249]],
    aj: [['Sparx', 'Men Velcro Sandals', 659, 1299], ['Sparx', 'Men Slip-on Flip-Flops', 349, 599]] },
  'aurelia women kurta': {
    fk: [['Aurelia Women Printed Straight Kurta (Blue)', 899, 1799], ['W Women Embroidered Kurta', 1299, 2499]],
    my: [['Aurelia', 'Women Printed Straight Kurta', 849, 1799], ['Aurelia', 'Women Kurta with Palazzos (Set of 2)', 1599, 3299]],
    ms: [['Aurelia Women Kurta Printed', 879], ['Women Rayon Kurti', 299]],
    aj: [['Aurelia', 'Women Floral Print Straight Kurta', 869, 1799]] },
  'american tourister backpack': {
    fk: [['American Tourister Valex 28 L Laptop Backpack (Black)', 1299, 3150], ['Skybags Brat 22 L Backpack', 899, 1650]],
    my: [['American Tourister', 'Unisex Valex Laptop Backpack', 1349, 3150]],
    ms: [['College Bag Backpack for Boys', 399], ['American Tourister Backpack Unisex', 1249]],
    aj: [['American Tourister', 'Valex Laptop Backpack', 1279, 3150], ['American Tourister', 'Backpack (Pack of 2)', 2399, 6300]] },
  'lavie women handbag': {
    fk: [['LAVIE Women Brown Handbag', 1099, 3199], ['Caprese Women Tote Bag', 1499, 3999]],
    my: [['Lavie', 'Women Structured Handbag', 1049, 3199]],
    ms: [['Lavie Women Handbag Brown', 999], ['Women Sling Bag', 349]],
    aj: [['Lavie', 'Women Satchel Handbag', 1129, 3199]] },
  'plum green tea face wash': {
    fk: [['Plum Green Tea Pore Cleansing Face Wash (100 ml)', 299, 345], ['Plum Green Tea Face Wash 2 x 100 ml', 579, 690]],
    my: [['Plum', 'Green Tea Pore Cleansing Face Wash 100 ml', 285, 345]],
    ms: [['Plum Green Tea Face Wash 100 ml', 310], ['Neem Face Wash 100 ml', 120]],
    aj: [['Plum', 'Green Tea Pore Cleansing Face Wash 100 ml', 295, 345]] }
};
const inr = (n) => '₹' + n.toLocaleString('en-IN');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function find(q) {
  q = String(q || '').toLowerCase().replace(/[-+]/g, ' ').replace(/\s+/g, ' ').trim();
  return L[q] || L[Object.keys(L).find((k) => q.includes(k))] || { fk: [], my: [], ms: [], aj: [] };
}
function flipkart(q) {
  return `<!doctype html><html><head><title>Flipkart</title></head><body><div id="c">${find(q).fk.map(([t, p, m], i) => {
    const id = 'ITM' + slug(t).slice(0, 8).toUpperCase() + i;
    return `<div data-id="${id}"><div><a href="/${slug(t)}/p/itm${id}?pid=${id}&lid=1"><img alt="${t}"></a>
 <a title="${t}" href="/${slug(t)}/p/itm${id}?pid=${id}">${t.slice(0, 40)}...</a><div><span>4.2</span><span>(1,234)</span></div>
 <a href="/x/p/itm${id}"><div class="row"><div>${inr(p)}</div><div>${inr(m)}</div><div>${Math.round(100 - 100 * p / m)}% off</div></div></a></div></div>`;
  }).join('\n')}</div></body></html>`;
}
function myntra(q) {
  const products = find(q).my.map(([b, n, p, m], i) => ({ productName: b + ' ' + n, brand: b, price: p, mrp: m, rating: 4.1, ratingCount: 300,
    landingPageUrl: 'x/' + slug(b) + '/' + slug(b + ' ' + n) + '/' + (31000 + i) + '/buy', isPLA: false }));
  return `<!doctype html><html><head><title>Myntra</title><script>window.__myx = ${JSON.stringify({ searchData: { results: { totalCount: products.length, products } } })};</script></head><body></body></html>`;
}
function meesho(q) {
  const html = find(q).ms.map(([t, p], i) => `<a href="/${slug(t)}/p/${(i + 7).toString(36)}x${i}"><div><img alt="${t}"><p>${t}</p><div><h5>${inr(p)} </h5></div><span>4.0</span><span>210 Reviews</span></div></a>`).join('');
  return `<!doctype html><html><head><title>Meesho</title></head><body><div id="root"></div><script>
setTimeout(function(){ document.getElementById('root').innerHTML = ${JSON.stringify(html)}; }, 900);</script></body></html>`;
}
function ajio(q) {
  return `<!doctype html><html><head><title>AJIO</title></head><body><div class="grid">${find(q).aj.map(([b, n, p, m], i) =>
    `<div class="item rilrtl-products-list__item"><a class="rilrtl-products-list__link" href="/${slug(b + ' ' + n)}/p/4695${i}7_black">
 <div class="brand"><strong>${b}</strong></div><div class="nameCls">${n}</div><div class="price"><strong>${inr(p)}</strong></div><span class="orginal-price">${inr(m)}</span></a></div>`).join('\n')}</div></body></html>`;
}
function start() {
  const https = require('https');
  const srv = https.createServer({ key: fs.readFileSync('/tmp/pwtest/key.pem'), cert: fs.readFileSync('/tmp/pwtest/cert.pem') }, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    const u = new URL(req.url, 'https://' + host);
    let body = null;
    if (host === 'www.flipkart.com') body = flipkart(u.searchParams.get('q'));
    else if (host === 'www.myntra.com') body = myntra(u.searchParams.get('rawQuery') || u.pathname.slice(1));
    else if (host === 'www.meesho.com') body = meesho(u.searchParams.get('q'));
    else if (host === 'www.ajio.com') body = ajio(u.searchParams.get('text'));
    setTimeout(() => { res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); res.end(body || 'not found'); }, 300 + Math.random() * 500);
  });
  return new Promise((r) => srv.listen(443, '127.0.0.1', () => r(srv)));
}
module.exports = { start, find };
