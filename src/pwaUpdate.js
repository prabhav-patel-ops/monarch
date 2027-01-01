// Check the same-origin service worker without deleting the user's local data.
export async function checkPwaVersion(reload = false) {
  const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
  if (!sw) { if (reload) window.location.reload(); return; }
  const registration = await sw.getRegistration();
  if (registration) {
    await registration.update();
    const candidate = registration.installing || registration.waiting;
    if (reload && candidate && candidate.state !== "activated" && candidate.state !== "redundant") {
      // The generated auto-update worker uses skipWaiting and clientsClaim.
      // Wait briefly for activation, without unregistering or clearing caches.
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); candidate.removeEventListener("statechange", changed); resolve(); };
        const changed = () => { if (["activated","redundant"].includes(candidate.state)) finish(); };
        const timer = setTimeout(finish, 10000);
        candidate.addEventListener("statechange", changed);
        changed();
      });
    }
  }
  if (reload) window.location.reload();
}
