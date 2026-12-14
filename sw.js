/* Hiranali : le service worker.
   La page s'ouvre même sans réseau : la dernière version reçue est gardée sur l'appareil.
   Les données ne passent jamais par ici : l'application tient son propre cache, par compte.
   Il reçoit aussi les notifications, et ouvre la bonne page quand on les touche. */
"use strict";

const VERSION = "2026-12-14-a";
const CACHE = "hiranali-" + VERSION;
const COQUILLE = ["./", "manifest.webmanifest", "marque/icone-180.png", "marque/icone-192.png", "marque/icone-512.png", "marque/hiranali-icone.svg", "marque/badge-72.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(COQUILLE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k.startsWith("hiranali-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Une promesse qui abandonne au bout de ms millisecondes.
function delai(promesse, ms) {
  return new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error("délai")), ms);
    promesse.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); ko(e); });
  });
}

// Chaque page garde sa propre copie : l'application à la racine, Terrain dans son dossier.
function clePage(url) {
  const chemin = url.pathname.replace(/index\.html$/, "");
  return chemin === new URL(self.registration.scope).pathname ? "./" : chemin;
}

// La page : le réseau d'abord, pour avoir la dernière version ; s'il tarde ou manque, la copie gardée.
async function page(e) {
  const cache = await caches.open(CACHE);
  const cle = clePage(new URL(e.request.url));
  const reseau = fetch(e.request).then((r) => {
    if (r && r.ok && r.type === "basic") cache.put(cle, r.clone());
    return r;
  });
  e.waitUntil(reseau.then(() => {}, () => {}));
  try {
    return await delai(reseau, 4000);
  } catch (_) {
    const garde = await cache.match(cle);
    return garde || reseau;
  }
}

// Icônes et manifeste : la copie gardée tout de suite, rafraîchie en arrière-plan.
async function fichier(e) {
  const cache = await caches.open(CACHE);
  const garde = await cache.match(e.request);
  const reseau = fetch(e.request).then((r) => {
    if (r && r.ok && r.type === "basic") cache.put(e.request, r.clone());
    return r;
  });
  if (garde) {
    e.waitUntil(reseau.then(() => {}, () => {}));
    return garde;
  }
  return reseau;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // La base, l'annuaire, les fonctions : jamais en cache ici.
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") { e.respondWith(page(e)); return; }
  // La vidéo passe directement : elle se lit par morceaux.
  if (url.pathname.indexOf("/media/") >= 0) return;
  e.respondWith(fichier(e));
});

// Les notifications. Le message suit le format déclaratif de Safari ; les autres navigateurs passent par ici.
self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (_) {
    d = { notification: { title: "Hiranali", body: e.data ? e.data.text() : "" } };
  }
  const n = d.notification || d;
  const options = {
    body: n.body || "",
    icon: "marque/icone-192.png",
    badge: "marque/badge-72.png",
    lang: "fr",
    data: { lien: n.navigate || self.registration.scope },
    timestamp: n.timestamp || Date.now(),
  };
  if (n.tag) { options.tag = n.tag; options.renotify = true; }
  e.waitUntil(self.registration.showNotification(n.title || "Hiranali", options));
});

// Toucher une notification : la fenêtre ouverte va à la bonne page, sinon une nouvelle s'ouvre.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const lien = new URL((e.notification.data && e.notification.data.lien) || "./", self.registration.scope);
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((fenetres) => {
      for (const f of fenetres) {
        if (f.url.indexOf(self.registration.scope) === 0) {
          f.postMessage({ type: "aller", lien: lien.hash || "#/" });
          return "focus" in f ? f.focus() : null;
        }
      }
      return self.clients.openWindow(lien.href);
    })
  );
});
