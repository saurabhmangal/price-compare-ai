/* Shared tab logic: open a site's search page in a tab, inject the extractor, return what it read. */
(function (root) {
  'use strict';

  const TAB_LOAD_TIMEOUT = 25000;
  const EXTRACT_TIMEOUT = 12000;

  function waitForTabComplete(tabId, timeout) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(onUpd); clearTimeout(t); resolve(ok); };
      const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') finish(true); };
      const t = setTimeout(() => finish(false), timeout);
      chrome.tabs.onUpdated.addListener(onUpd);
      chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') finish(true); }).catch(() => finish(false));
    });
  }

  async function runExtractor(tabId, site, timeoutMs) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['extractor.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (s, t) => globalThis.pcExtract(s, { timeoutMs: t }),
      args: [site, timeoutMs]
    });
    return res && res.result;
  }

  /**
   * opts: { windowId, returnTabId (tab to re-focus after a visibility retry), onTab(tabId), closeAfter }
   */
  async function searchSite(siteKey, query, opts) {
    opts = opts || {};
    const site = PC_SITES[siteKey];
    const tab = await chrome.tabs.create({ url: site.searchUrl(query), active: false, windowId: opts.windowId });
    if (opts.onTab) opts.onTab(tab.id);
    try {
      await waitForTabComplete(tab.id, TAB_LOAD_TIMEOUT);
      let raw = await runExtractor(tab.id, siteKey, EXTRACT_TIMEOUT);
      if (raw && raw.status === 'timeout') {
        // Some pages only render while visible: show the tab briefly and read again.
        await chrome.tabs.update(tab.id, { active: true });
        raw = await runExtractor(tab.id, siteKey, 8000);
        if (opts.returnTabId) await chrome.tabs.update(opts.returnTabId, { active: true }).catch(() => {});
      }
      return raw || { site: siteKey, status: 'error', reason: 'No response from the page', items: [] };
    } finally {
      if (opts.closeAfter) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  /** Open a product page in a background tab and read it with pageinfo.js (agent's open_listing tool). */
  async function readProductPage(url, opts) {
    opts = opts || {};
    const tab = await chrome.tabs.create({ url, active: false, windowId: opts.windowId });
    try {
      await waitForTabComplete(tab.id, TAB_LOAD_TIMEOUT);
      await new Promise((r) => setTimeout(r, 1500));          // let client-rendered prices appear
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['pageinfo.js'] });
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.pcPageInfo() });
      return (res && res.result) || { status: 'error', reason: 'No response from the page' };
    } finally {
      if (!opts.keepOpen) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  root.PCCore = { searchSite, runExtractor, waitForTabComplete, readProductPage };
})(globalThis);
