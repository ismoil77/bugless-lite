// On the bugless-lite launcher page only: one click puts the checklist in this tab's side panel and the app in this tab.
if (document.querySelector('meta[name="bugless-lite"][content="launcher"]')) {
  document.getElementById('side')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'open-panel', app: document.body.dataset.app || null, port: location.port, title: document.getElementById('title')?.textContent || '' });
  });
  document.documentElement.dataset.buglessExt = '1';
}
