// The web client's service worker (RFC 0009): shows the notices a person's own computer sends, and opens the terminal
// one is about. The browser has already decrypted the message; nothing here talks to a server or keeps anything.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data.json()
  } catch {
    // an empty or broken message still has to show something: browsers require it
  }
  event.waitUntil(self.registration.showNotification(String(message.title || 'Eloterm'), {
    body: String(message.body || ''),
    tag: message.tag ? String(message.tag) : undefined,
    icon: 'web-icon-192.png',
    data: { host: message.host, session: message.session },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const { host, session } = event.notification.data || {}
  const target = [host, session].filter((id) => /^[\w-]+$/.test(String(id ?? ''))).join('.')
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!page) return self.clients.openWindow(`./${target ? `#open=${target}` : ''}`)
    await page.focus().catch(() => {})
    if (target) page.postMessage({ open: target })
  })())
})
