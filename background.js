chrome.action.onClicked.addListener((tab) => {
  const url = tab.url || "";
  const supported = url.includes("tavlatv.com") || url.includes("backgammongalaxy.com");
  if (supported) {
    chrome.tabs.sendMessage(tab.id, { action: "toggle_panel" }).catch(() => {
      console.log("İletişim kurulamadı. Lütfen sayfayı yenileyin (F5).");
    });
  } else {
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => alert("Bu uzantı sadece TavlaTV (tavlatv.com) ve Backgammon Galaxy sitelerinde çalışır.")
    });
  }
});
