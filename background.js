/* Service worker: the popup, the right-click menu and the address bar ("pca" + space) all open the compare page. */
'use strict';
importScripts('shared.js');

async function openCompare(query, mode) {
  const q = String(query || '').trim();
  if (!q) return;
  const m = mode || (await PCAI.getSettings()).mode;
  chrome.tabs.create({ url: chrome.runtime.getURL('compare.html') + '?q=' + encodeURIComponent(q) + '&mode=' + m });
}

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.create({ id: 'pcai-llm', title: 'Compare prices with Claude: “%s”', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'pcai-agent', title: 'Compare with the Claude agent: “%s”', contexts: ['selection'] });
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('options.html') + '#welcome' });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'pcai-llm') openCompare(info.selectionText, 'llm');
  if (info.menuItemId === 'pcai-agent') openCompare(info.selectionText, 'agent');
});

chrome.omnibox.setDefaultSuggestion({ description: 'Compare prices with Claude on Flipkart, Myntra and Meesho: %s' });
chrome.omnibox.onInputEntered.addListener((text) => openCompare(text));
