// The toolbar button opens the side panel; the panel itself finds the running bugless-lite server.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// From the launcher page's «Открыть в боковой панели»: open the panel for the window (it stays when the tab navigates),
// then turn the launcher tab into the app. open() must come first: it needs the click that sent this message.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'open-panel' || !sender.tab) return;
  const opening = chrome.sidePanel.open({ windowId: sender.tab.windowId });
  opening.catch(() => {}).then(() => {
    if (typeof msg.app === 'string' && /^https?:\/\//i.test(msg.app)) chrome.tabs.update(sender.tab.id, { url: msg.app });
  });
});
