import app from '../hono/hono';
import pushService from '../service/push-service';
import userContext from '../security/user-context';
import result from '../model/result';

app.get('/push/publicKey', (c) => {
	const publicKey = pushService.getPublicKey(c);
	return c.json(result.ok({ publicKey, enabled: !!publicKey && pushService.isConfigured(c) }));
});

app.post('/push/subscribe', async (c) => {
	let body;
	try {
		body = await c.req.json();
	} catch {
		return c.json(result.fail('Invalid JSON body', 400));
	}
	await pushService.subscribe(c, body, userContext.getUserId(c));
	return c.json(result.ok());
});

app.delete('/push/subscribe', async (c) => {
	await pushService.unsubscribe(c, c.req.query('endpoint') || '', userContext.getUserId(c));
	return c.json(result.ok());
});
