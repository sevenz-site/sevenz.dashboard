// POR QUÉ LOS ICONOS LLEVAN -v2 EN EL NOMBRE.
//
// Android no guarda una PWA instalada como una página: genera un WebAPK, un
// paquete real con el icono dentro, y decide si lo regenera comparando el
// manifest que descarga contra el que guardó. Cambiar los bytes de
// /icon-512.png dejando el nombre igual le da un manifest idéntico al que ya
// tiene, así que el icono nuevo puede no llegar nunca a un teléfono que ya
// tiene Sevenz en la pantalla de inicio. El nombre es lo que se compara.
//
// Y ESTA LISTA TIENE QUE SEGUIRLES EL PASO. `cache.addAll` rechaza la
// instalación ENTERA si una sola URL da 404, así que un rename aquí no
// aplicado deja el service worker sin instalarse y al anterior sirviendo los
// iconos viejos — el fallo justo contrario al que el rename buscaba arreglar.
// Si algún día vuelven a cambiar los iconos: nombre nuevo en los tres sitios
// (este, public/manifest.json y app/layout.tsx) y CACHE_NAME al siguiente
// número, que es lo que borra del caché los bytes anteriores.
const CACHE_NAME = "sevenz-shell-v5";
// v5 (2026-12-27, MS-5): adds /open.html, the step between a tapped notice and its screen.
// v4 (2026-11-27, PL-48 step 1.2): adds /offline.html, the «Sin conexión» screen. It
// must also stay out of the proxy matcher in proxy.ts: through the session, a
// signed-out install would cache the /login redirect instead of the page.
const OFFLINE_PAGE = "/offline.html";
// Why it exists is written in the file itself. Out of the proxy matcher too.
const OPEN_PAGE = "/open.html";
const SHELL_ASSETS = ["/manifest.json", "/icon-192-v2.png", "/icon-512-v2.png", OFFLINE_PAGE, OPEN_PAGE];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

// Network-first, and deliberately narrow: only same-origin GETs for the small
// set of shell assets we actually cached. Everything else (pages, Next.js
// chunks, Supabase API calls) goes straight to the network untouched, so the
// service worker can never serve a stale bundle or interfere with auth.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // A PAGE NAVIGATION still goes to the network, untouched: the response, a redirect
  // to /login included, is passed through as it comes. Only when the network itself
  // fails (no signal, airplane mode) does the cached «Sin conexión» screen answer
  // instead of Chrome's error page. A slow page is not a failed one and still loads.
  // This is the one exception to "only shell assets" above, and it never serves a
  // cached page: there is none to serve.
  if (event.request.mode === "navigate") {
    // The one page answered from the cache first: it only forwards, so it is never stale, and
    // waiting for the network to be told where to go would show a blank screen twice.
    if (url.pathname === OPEN_PAGE) {
      event.respondWith(caches.match(OPEN_PAGE).then((cached) => cached ?? fetch(event.request)));
      return;
    }
    event.respondWith(
      fetch(event.request).catch(async () => {
        const offline = await caches.match(OFFLINE_PAGE);
        return offline ?? Response.error();
      }),
    );
    return;
  }

  if (!SHELL_ASSETS.includes(url.pathname)) return;

  event.respondWith(
    fetch(event.request).catch(async () => {
      // caches.match resolves to undefined on a miss, and respondWith(undefined)
      // throws "Failed to convert value to 'Response'" — always return a Response.
      const cached = await caches.match(event.request);
      return cached ?? Response.error();
    }),
  );
});

// ── PUSH TO THE OWNER'S PHONE (MS-5, 2026-12-12) ───────────────────────
//
// The server (lib/push/send.ts) sends the text itself: title, body, the app path to open,
// and the id of its push_sends row. Shown as it comes, at once: iPhone revokes the
// permission of a worker that receives a push and shows nothing.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Sevenz";
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: data.body || "",
        icon: "/icon-192-v2.png",
        // The status-bar badge. Android draws ONLY its shape, in white, so it has to be the «S» on
        // a transparent background: the app icon, which has one, came out as a white square
        // (seen on the owner's phone 2026-12-12). Made from Logo/fav-icon-secondary-transparent.png.
        badge: "/push-badge-v1.png",
        // Same tag replaces instead of piling up: two morning summaries never sit side by side.
        tag: data.tag || undefined,
        // Rings again when it replaces one still on screen. Only with a tag: without one the
        // browser throws and nothing is shown.
        renotify: Boolean(data.tag && data.renotify),
        data: { url: data.url || "/dashboard", sendId: data.sendId || null },
      }),
      // THE TILL SOUND (owner's request of 2026-12-12: «sonido de caja registradora ingresando
      // dinero»). A page cannot choose the sound of its notifications -- the phone plays its own
      // -- so the open app plays it instead. Every open window is told; only one on screen rings.
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((list) => list.forEach((c) => c.postMessage({ type: "sevenz-push", kind: data.kind || null }))),
    ]),
  );
});

// THE TAP: report it, then open the screen -- in a Sevenz tab already open if there is one,
// so the owner does not end up with five copies of the app.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, sendId } = event.notification.data || {};
  // Only paths inside the app: a payload can never send the owner somewhere else.
  const path = typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/dashboard";
  // Through /open.html, never straight to the screen: opened straight, Android leaves the session
  // cookie out and the owner meets the sign-in screen with his session alive.
  const target = new URL(`${OPEN_PAGE}#${path}`, self.location.origin).href;

  event.waitUntil(
    (async () => {
      if (sendId) {
        try {
          await fetch("/api/push/opened", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sendId }),
          });
        } catch {
          // Counting the tap never stops the page from opening.
        }
      }
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          await w.focus();
          if (!("navigate" in w)) return;
          try {
            await w.navigate(target);
            return;
          } catch {
            // A window this worker does not control refuses to move: open a new one below
            // instead of leaving the owner on whatever screen it had.
            break;
          }
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
