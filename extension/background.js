// The toolbar button opens the side panel; the panel itself finds the running bugless-lite server.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
