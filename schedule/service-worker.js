const CACHE_NAME = "jade-jinhua-schedule-v21";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "../config.js",
  "./manifest.webmanifest",
  "./notification.wav",
  "./tones/bubbles.mp3",
  "./tones/trumpets.mp3",
  "./tones/bells.mp3",
  "./tones/marimba.mp3",
  "./images/logo-app.png",
  "./images/jade-black-180.png",
  "./images/jade-black-192.png",
  "./images/jade-black-512.png",
  "./images/jade-black-maskable.png",
  "../logo.webp",
  "../mobile.webp"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key.startsWith("jade-jinhua-") && key !== CACHE_NAME).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if(new URL(event.request.url).origin!==self.location.origin || new URL(event.request.url).search)return;
  if (event.request.method !== "GET") return;

  event.respondWith(
    fetch(event.request)
      .then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});


self.addEventListener("notificationclick", event => {
  event.notification.close();
  const appointmentId = event.notification.data?.appointmentId || null;
  const targetUrl = new URL("./?pending=1",self.registration.scope).href;
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(async clientList => {
      for (const client of clientList) {
        if (client.url.startsWith(self.registration.scope) && "focus" in client) {
          await client.focus();
          client.postMessage({ type: "OPEN_PENDING_BOOKINGS", appointmentId });
          return;
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('push',event=>{
 let data={};
 try{data=event.data?.json()||{}}catch{}
 const icon=new URL('images/logo-app.png',self.registration.scope).href;
 event.waitUntil(self.registration.showNotification(data.test?'Jade Jinhua · Push test':'New booking request',{
   body:data.test?'This device received a server notification.':'Open your schedule to review the request.',
   tag:data.test?'jade-test':'jade-request-'+(data.id||Date.now()),
   icon,renotify:true,data:{appointmentId:data.id||null}
 }));
});


// Jade Jinhua gallery image protection
["contextmenu", "dragstart"].forEach(eventName => {
    document.addEventListener(eventName, function (event) {
        if (
            event.target.closest(
                "#gallery, #photoViewer"
            )
        ) {
            event.preventDefault();
        }
    });
});

