/* Site definitions: how to build a search URL for each marketplace. */
(function (root) {
  'use strict';

  function slugify(q) {
    return String(q).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  const PC_SITES = {
    flipkart: {
      key: 'flipkart',
      name: 'Flipkart',
      color: '#2874f0',
      origin: 'https://www.flipkart.com',
      searchUrl: (q) => 'https://www.flipkart.com/search?q=' + encodeURIComponent(q)
    },
    myntra: {
      key: 'myntra',
      name: 'Myntra',
      color: '#ff3f6c',
      origin: 'https://www.myntra.com',
      searchUrl: (q) => 'https://www.myntra.com/' + (slugify(q) || 'search') + '?rawQuery=' + encodeURIComponent(q)
    },
    meesho: {
      key: 'meesho',
      name: 'Meesho',
      color: '#9f2089',
      origin: 'https://www.meesho.com',
      searchUrl: (q) => 'https://www.meesho.com/search?q=' + encodeURIComponent(q)
    },
    ajio: {
      key: 'ajio',
      name: 'Ajio',
      color: '#41494f',
      origin: 'https://www.ajio.com',
      searchUrl: (q) => 'https://www.ajio.com/search/?text=' + encodeURIComponent(q)
    }
  };

  const PC_SITE_ORDER = ['flipkart', 'myntra', 'meesho', 'ajio'];

  root.PC_SITES = PC_SITES;
  root.PC_SITE_ORDER = PC_SITE_ORDER;
  if (typeof module !== 'undefined' && module.exports) module.exports = { PC_SITES, PC_SITE_ORDER, slugify };
})(typeof globalThis !== 'undefined' ? globalThis : this);
