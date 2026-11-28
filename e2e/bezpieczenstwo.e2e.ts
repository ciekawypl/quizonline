/**
 * Testy end-to-end wymagania "Bezpieczeństwo": ochrona sesji i kontrola dostępu.
 */
import { expect, test } from '@playwright/test';
import { closeAll, createQuiz, newUser, register, uniqueName } from './helpers';

test('ciasteczko sesji jest niedostępne dla skryptów strony (HttpOnly, Secure, SameSite)', async ({ browser }) => {
	const user = await newUser(browser);
	await register(user, uniqueName('sesja'));

	const session = (await user.context().cookies()).find((cookie) => cookie.name === 'session');

	expect(session, 'po rejestracji użytkownik ma ciasteczko sesji').toBeDefined();
	expect(session!.httpOnly).toBe(true);
	expect(session!.secure).toBe(true);
	expect(session!.sameSite).toBe('Lax');
	expect(await user.evaluate(() => document.cookie)).not.toContain('session=');

	await closeAll([user]);
});

test('niezalogowany użytkownik nie ma dostępu do panelu i jest kierowany do logowania', async ({ browser }) => {
	const visitor = await newUser(browser);

	for (const path of ['/me/quizzes', '/me/stats']) {
		await visitor.goto(path);
		await expect(visitor).toHaveURL(/\/login$/);
	}

	await closeAll([visitor]);
});

test('po wylogowaniu sesja przestaje działać', async ({ browser }) => {
	const user = await newUser(browser);
	await register(user, uniqueName('wyloguj'));

	await user.getByRole('button', { name: 'Wyloguj' }).click();
	await expect(user.getByRole('link', { name: 'Twoje quizy' })).toBeHidden();

	await user.goto('/me/quizzes');
	await expect(user).toHaveURL(/\/login$/);

	await closeAll([user]);
});

test('użytkownik nie może edytować ani uruchomić cudzego quizu', async ({ browser }) => {
	const owner = await newUser(browser);
	const intruder = await newUser(browser);
	await register(owner, uniqueName('wlasciciel'));
	const quizId = await createQuiz(owner, {
		title: 'Prywatny quiz',
		questions: [{ content: 'Pytanie', answers: ['Tak', 'Nie'], correct: 0 }]
	});
	await register(intruder, uniqueName('intruz'));

	const editor = await intruder.goto(`/me/quizzes/${quizId}`);
	expect(editor?.status()).toBe(403);
	await expect(intruder.getByText('Brak uprawnień do zasobu')).toBeVisible();

	// próba uruchomienia cudzego quizu na żywo – serwer WebSocket odmawia utworzenia pokoju
	const received: string[] = [];
	intruder.on('websocket', (socket) => socket.on('framereceived', (frame) => received.push(String(frame.payload))));
	await intruder.goto(`/me/host/${quizId}`, { waitUntil: 'networkidle' });
	await expect.poll(() => received.some((frame) => frame.includes('Brak uprawnien do zasobu'))).toBe(true);
	await expect(intruder.getByText('Kod twojego quizu')).toBeHidden();

	await closeAll([owner, intruder]);
});
