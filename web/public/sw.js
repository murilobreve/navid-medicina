/* Navid's service worker: the phone's notices (app/push.py) and nothing else.
 *
 * It caches nothing on purpose. There is no fetch handler, so every page, script and API answer goes straight to the
 * network as if the worker were not there: health data never stays in a cache on the phone, and a new version of the
 * app is seen at once. Served at /sw.js with Cache-Control: no-cache (app/main.py), so a change here reaches phones on
 * the next visit. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// the payload is {title, body, url, tag}, encrypted for this device by the server; the text is generic on purpose
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  const url = typeof d.url === "string" && d.url.startsWith("/") ? d.url : "/";
  e.waitUntil(self.registration.showNotification(d.title || "Navid", {
    body: d.body || "",
    tag: d.tag || undefined,
    icon: "/icones/icone-app-192.png",
    lang: "pt-BR",
    data: { url },
  }));
});

// a tap: the Navid window already on that page comes forward; otherwise an open one goes there, or a new one opens
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mesma = janelas.find((j) => j.url === alvo);
    if (mesma) return mesma.focus();
    const outra = janelas.find((j) => "navigate" in j);
    if (outra) {
      try { return await (await outra.focus()).navigate(alvo); } catch { /* not ours to steer: open a new one */ }
    }
    return self.clients.openWindow(alvo);
  })());
});

// the browser renewed this device's subscription: hand the new one to the server under the same account (the cookie goes along)
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    const chave = e.oldSubscription && e.oldSubscription.options && e.oldSubscription.options.applicationServerKey;
    const nova = e.newSubscription || (chave && await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave }));
    if (!nova) return;
    await fetch("/api/push/inscricao", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(nova.toJSON()) });
  })());
});
