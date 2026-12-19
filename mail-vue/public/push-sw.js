/* Web Push handler.
 * Loaded into the PWA service worker via workbox.importScripts (vite.config.js),
 * so push subscriptions use the existing Workbox registration/scope.
 */
self.addEventListener('push', (event) => {
	let payload = {};
	if (event.data) {
		try {
			payload = event.data.json();
		} catch {
			payload = { body: event.data.text() };
		}
	}

	const title = payload.title || 'New email';
	const options = {
		body: payload.body || '',
		icon: payload.icon || '/mail-pwa.png',
		badge: payload.badge || '/mail-pwa.png',
		tag: payload.tag || 'cloud-mail',
		renotify: true,
		data: {
			url: payload.url || '/inbox',
			emailId: payload.emailId || null
		}
	};

	event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();

	const target = new URL(event.notification.data?.url || '/inbox', self.location.origin).href;

	event.waitUntil((async () => {
		const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
		for (const client of windows) {
			if (new URL(client.url).origin !== self.location.origin) {
				continue;
			}
			try {
				await client.focus();
			} catch {
				// 窗口可能已关闭，继续尝试下一个
			}
			if ('navigate' in client) {
				try {
					await client.navigate(target);
				} catch {
					// 忽略导航失败，至少已聚焦
				}
			}
			return;
		}
		if (self.clients.openWindow) {
			await self.clients.openWindow(target);
		}
	})());
});
