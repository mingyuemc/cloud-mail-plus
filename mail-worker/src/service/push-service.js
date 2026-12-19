import { buildPushHTTPRequest } from '@pushforge/builder';
import { and, eq } from 'drizzle-orm';
import orm from '../entity/orm';
import pushSubscription from '../entity/push-subscription';
import BizError from '../error/biz-error';

const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 512;

function parsePrivateJWK(value) {
	if (!value) {
		return null;
	}
	try {
		const jwk = typeof value === 'string' ? JSON.parse(value) : value;
		if (jwk?.kty !== 'EC' || jwk?.crv !== 'P-256' || !jwk.x || !jwk.y || !jwk.d) {
			return null;
		}
		return jwk;
	} catch {
		return null;
	}
}

function base64UrlToBytes(value) {
	const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
	const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function bytesToBase64Url(bytes) {
	let binary = '';
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function normalizeSubscription(raw) {
	const endpoint = typeof raw?.endpoint === 'string' ? raw.endpoint.trim() : '';
	const p256dh = raw?.keys?.p256dh || raw?.p256dh;
	const auth = raw?.keys?.auth || raw?.auth;

	if (!endpoint || !p256dh || !auth) {
		return null;
	}
	if (endpoint.length > MAX_ENDPOINT_LENGTH || p256dh.length > MAX_KEY_LENGTH || auth.length > MAX_KEY_LENGTH) {
		return null;
	}
	try {
		if (new URL(endpoint).protocol !== 'https:') {
			return null;
		}
	} catch {
		return null;
	}

	return { endpoint, p256dh, auth };
}

const pushService = {

	async subscribe(c, raw, userId) {
		const subscription = normalizeSubscription(raw);
		if (!subscription) {
			throw new BizError('Invalid push subscription', 400);
		}

		const userAgent = (c.req.header('user-agent') || '').slice(0, 300);

		await orm(c).insert(pushSubscription).values({
			userId,
			endpoint: subscription.endpoint,
			p256dh: subscription.p256dh,
			auth: subscription.auth,
			userAgent
		}).onConflictDoUpdate({
			target: pushSubscription.endpoint,
			set: {
				userId,
				p256dh: subscription.p256dh,
				auth: subscription.auth,
				userAgent
			}
		}).run();
	},

	async unsubscribe(c, endpoint, userId) {
		const conditions = [eq(pushSubscription.userId, userId)];
		if (endpoint) {
			conditions.push(eq(pushSubscription.endpoint, endpoint));
		}
		await orm(c).delete(pushSubscription).where(and(...conditions)).run();
	},

	listByUserId(c, userId) {
		return orm(c).select().from(pushSubscription).where(eq(pushSubscription.userId, userId)).all();
	},

	removeById(c, subId) {
		return orm(c).delete(pushSubscription).where(eq(pushSubscription.subId, subId)).run();
	},

	isConfigured(c) {
		return !!parsePrivateJWK(c.env.VAPID_PRIVATE_KEY);
	},

	getPublicKey(c) {
		const configured = (c.env.VAPID_PUBLIC_KEY || '').trim();
		if (configured) {
			return configured;
		}

		const jwk = parsePrivateJWK(c.env.VAPID_PRIVATE_KEY);
		if (!jwk) {
			return '';
		}

		const raw = new Uint8Array(65);
		raw[0] = 4;
		raw.set(base64UrlToBytes(jwk.x), 1);
		raw.set(base64UrlToBytes(jwk.y), 33);
		return bytesToBase64Url(raw);
	},

	async sendToUser(c, userId, emailRow) {
		if (!userId || !emailRow) {
			return;
		}

		const privateJWK = parsePrivateJWK(c.env.VAPID_PRIVATE_KEY);
		if (!privateJWK) {
			return;
		}

		let subscriptions = [];
		try {
			subscriptions = await this.listByUserId(c, userId);
		} catch (e) {
			console.error('[web-push] failed to list subscriptions:', e.message);
			return;
		}
		if (subscriptions.length === 0) {
			return;
		}

		const payload = {
			title: emailRow.name || emailRow.sendEmail || 'New email',
			body: emailRow.subject || '(no subject)',
			emailId: emailRow.emailId,
			sender: emailRow.sendEmail || '',
			subject: emailRow.subject || '',
			icon: '/mail-pwa.png',
			badge: '/mail-pwa.png',
			tag: `mail-${emailRow.emailId}`,
			url: '/inbox'
		};
		const adminContact = c.env.VAPID_SUBJECT || (c.env.admin ? `mailto:${c.env.admin}` : 'mailto:admin@example.com');

		const results = await Promise.allSettled(subscriptions.map(async (subscription) => {
			const { endpoint, headers, body } = await buildPushHTTPRequest({
				privateJWK,
				subscription: {
					endpoint: subscription.endpoint,
					keys: { p256dh: subscription.p256dh, auth: subscription.auth }
				},
				message: {
					payload,
					adminContact,
					options: { ttl: 86400, urgency: 'normal' }
				}
			});

			const response = await fetch(endpoint, { method: 'POST', headers, body });

			if (response.status === 404 || response.status === 410) {
				await this.removeById(c, subscription.subId);
				return { subId: subscription.subId, status: response.status, removed: true };
			}

			if (!response.ok) {
				const text = await response.text().catch(() => '');
				console.warn(`[web-push] ${subscription.subId} -> ${response.status} ${text}`.slice(0, 300));
			}

			return { subId: subscription.subId, status: response.status };
		}));

		for (const result of results) {
			if (result.status === 'rejected') {
				console.error('[web-push] send failed:', result.reason?.message || result.reason);
			}
		}
	},

	notifyNewEmail(c, emailRow) {
		return this.sendToUser(c, emailRow?.userId, emailRow).catch(e => {
			console.error('[web-push] notify failed:', e?.message || e);
		});
	}
};

export default pushService;
