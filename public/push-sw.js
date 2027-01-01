/* Imported by the generated Workbox service worker. No user data here. */
function recordPushReceipt(kind) {
  return new Promise((resolve) => {
    const opened = indexedDB.open("monarch-push-receipts.v1", 1);
    opened.onupgradeneeded = () => opened.result.createObjectStore("receipts");
    opened.onerror = () => resolve();
    opened.onsuccess = () => {
      const db = opened.result;
      const tx = db.transaction("receipts","readwrite");
      tx.objectStore("receipts").put(Date.now(),kind === "test" ? "lastTest" : "lastReminder");
      tx.oncomplete = tx.onerror = tx.onabort = () => { db.close(); resolve(); };
    };
  });
}
self.addEventListener("push", event => {
  let kind = "reminder";
  try { if (event.data?.json()?.kind === "test") kind = "test"; } catch {}
  const scope = self.registration.scope;
  event.waitUntil((async () => {
    // No content from the remote message is rendered. Keep the Lock Screen generic.
    await self.registration.showNotification("MONARCH", {
      body: kind === "test" ? "Background alert test received." : "A reminder is due. Open Monarch for the details.",
      tag: kind === "test" ? "monarch-test" : "monarch-reminder",
      icon: new URL("icon-192.png",scope).href,
      badge: new URL("icon-192.png",scope).href,
    });
    await recordPushReceipt(kind);
    const windows = await clients.matchAll({type:"window",includeUncontrolled:true});
    for (const window of windows) if (window.url.startsWith(scope)) window.postMessage({type:"MONARCH_PUSH_RECEIVED",kind});
  })());
});
self.addEventListener("notificationclick", event => {
  if (!["monarch-test","monarch-reminder"].includes(event.notification.tag)) return;
  event.notification.close();
  const scope = self.registration.scope;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({type:"window",includeUncontrolled:true});
    const open = windows.find(window => window.url.startsWith(scope));
    if (open) return open.focus();
    return clients.openWindow(scope);
  })());
});
