// The side panel lives only on the tab where it was opened (the bugless-lite tab that becomes the app,
// or a tab where the toolbar button was pressed). Other tabs and other sites never show it.
const PANEL = 'sidepanel.html';

// No panel for the whole browser: tabs get one only when asked for.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

// open() needs the click that led here, so it is called at once, right after setOptions (calls run in order).
function openOn(tab, port) {
  const path = port ? `${PANEL}?tab=${tab.id}&port=${port}` : `${PANEL}?tab=${tab.id}`;
  chrome.sidePanel.setOptions({ tabId: tab.id, path, enabled: true }).catch(() => {});
  return chrome.sidePanel.open({ tabId: tab.id });
}

// Like Claude in Chrome keeps its tabs in its own group: the check's tab goes into an orange «bugless» group.
const GROUP = 'bugless';
async function groupTab(tabId, title) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const name = title ? `${GROUP} · ${String(title).slice(0, 28)}` : GROUP;
    if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
      const g = await chrome.tabGroups.get(tab.groupId);
      if (!g.title || !g.title.startsWith(GROUP)) return; // the person's own group: leave it alone
      return void chrome.tabGroups.update(g.id, { title: name, color: 'orange' });
    }
    const groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
    await chrome.tabGroups.update(groupId, { title: name, color: 'orange' });
  } catch {}
}
async function ungroupTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) return;
    const g = await chrome.tabGroups.get(tab.groupId);
    if (g.title && g.title.startsWith(GROUP)) await chrome.tabs.ungroup(tabId);
  } catch {}
}

// The toolbar button: the panel on this tab only; it looks for a running check itself.
chrome.action.onClicked.addListener((tab) => { openOn(tab).catch(() => {}).then(() => groupTab(tab.id)); });

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  // From the launcher page's «Открыть в боковой панели»: the panel on this tab, then the tab becomes the app.
  if (msg?.type === 'open-panel' && sender.tab) {
    const port = Number(msg.port) || 0;
    openOn(sender.tab, port).catch(() => {}).then(() => {
      groupTab(sender.tab.id, msg.title);
      if (typeof msg.app === 'string' && /^https?:\/\//i.test(msg.app)) chrome.tabs.update(sender.tab.id, { url: msg.app });
    });
  }
  // From the panel's «Закрыть панель» after a check ends: take it off its tab.
  if (msg?.type === 'close-panel' && Number.isInteger(msg.tab)) {
    ungroupTab(msg.tab).then(() => chrome.sidePanel.setOptions({ tabId: msg.tab, enabled: false })).catch(() => {}).then(() => respond({}));
    return true;
  }
});
