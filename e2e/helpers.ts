import { expect, type Browser, type Locator, type Page } from '@playwright/test';

export const PASSWORD = 'haslo-testowe-123';

export type QuizSpec = {
	title: string;
	questions: { content: string; answers: string[]; correct: number }[];
};

/** Unikalna nazwa, aby kolejne uruchomienia testów nie kolidowały ze sobą. */
export function uniqueName(prefix: string) {
	return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Nowy, niezależny użytkownik (osobny kontekst przeglądarki = osobne ciasteczka). */
export async function newUser(browser: Browser): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	// aplikacja w kilku miejscach prosi o potwierdzenie (window.confirm) – test je akceptuje
	page.on('dialog', (dialog) => dialog.accept().catch(() => {}));
	return page;
}

export async function closeAll(pages: Page[]) {
	await Promise.all(pages.map((page) => page.context().close()));
}

function waitForAction(page: Page, action: string) {
	return page.waitForResponse(
		(response) => response.request().method() === 'POST' && response.url().includes(`?/${action}`)
	);
}

/** Po udanej akcji formularza SvelteKit pobiera ponownie dane strony (__data.json). */
function waitForDataReload(page: Page) {
	return page.waitForResponse(
		(response) => response.request().method() === 'GET' && response.url().includes('__data.json')
	);
}

/** Formularze edytora zapisują się automatycznie po zmianie pola (zdarzenie change). */
async function saveField(page: Page, field: Locator, value: string, action: string, reloadsData: boolean) {
	const saved = waitForAction(page, action);
	const reloaded = reloadsData ? waitForDataReload(page) : null;
	await field.fill(value);
	await field.blur();
	await saved;
	await reloaded;
}

export async function register(page: Page, username: string, password = PASSWORD) {
	// networkidle: przed interakcją aplikacja musi zostać w pełni załadowana (hydracja)
	await page.goto('/login', { waitUntil: 'networkidle' });
	await page.locator('input[name="username"]').fill(username);
	await page.locator('input[name="password"]').fill(password);
	await page.getByRole('button', { name: 'Zarejestruj' }).click();
	await expect(page.getByRole('link', { name: 'Twoje quizy' })).toBeVisible();
}

/**
 * Tworzy quiz w edytorze tak, jak zrobiłby to użytkownik:
 * dla każdej odpowiedzi dodaje ją, wpisuje treść i – jeśli to poprawna odpowiedź – zaznacza ją.
 * Zwraca identyfikator quizu.
 */
export async function createQuiz(page: Page, quiz: QuizSpec): Promise<string> {
	await page.goto('/me/quizzes', { waitUntil: 'networkidle' });
	await page.locator('input[name="quizName"]').fill(quiz.title);
	await page.getByRole('button', { name: /Stwórz quiz/ }).click();
	await page.waitForURL(/\/me\/quizzes\/[\w-]+$/);
	const quizId = new URL(page.url()).pathname.split('/').pop()!;

	const questions = page.locator('article').filter({ has: page.locator('form[action="?/editQuestion"]') });

	for (const [qi, question] of quiz.questions.entries()) {
		let reloaded = waitForDataReload(page);
		await page.getByRole('button', { name: /Dodaj pytanie/ }).click();
		await reloaded;
		await expect(questions).toHaveCount(qi + 1);

		const article = questions.nth(qi);
		await saveField(page, article.locator('form[action="?/editQuestion"] textarea'), question.content, 'editQuestion', true);

		const answerForms = article.locator('form[action="?/editAnswer"]');
		for (const [ai, answer] of question.answers.entries()) {
			reloaded = waitForDataReload(page);
			await article.getByRole('button', { name: /Dodaj odpowiedź/ }).click();
			await reloaded;
			await expect(answerForms).toHaveCount(ai + 1);

			const form = answerForms.nth(ai);
			await saveField(page, form.locator('textarea'), answer, 'editAnswer', false);

			if (ai === question.correct) {
				const saved = waitForAction(page, 'editAnswer');
				await form.locator('input[name="isCorrect"]').click();
				await saved;
				await expect(form.locator('input[name="isCorrect"]')).toBeChecked();
			}
		}
	}

	return quizId;
}

/** Otwiera panel prowadzącego i zwraca 6-cyfrowy kod pokoju. */
export async function startHosting(page: Page, quizId: string): Promise<string> {
	await page.goto(`/me/host/${quizId}`, { waitUntil: 'networkidle' });
	const code = page.locator('hgroup').filter({ hasText: 'Kod twojego quizu' }).locator('h1');
	await expect(code).toHaveText(/^\d{6}$/);
	return (await code.innerText()).trim();
}

/** Uczestnik wpisuje kod pokoju na stronie głównej i przechodzi do formularza imienia. */
export async function openRoom(page: Page, roomId: string) {
	const framesSent: string[] = [];
	page.on('websocket', (socket) => {
		if (new URL(socket.url()).pathname === '/ws') {
			socket.on('framesent', (frame) => framesSent.push(String(frame.payload)));
		}
	});

	await page.goto('/', { waitUntil: 'networkidle' });
	await page.locator('input[name="room"]').fill(roomId);
	await page.getByRole('button', { name: /^Dołącz/ }).click();
	await page.waitForURL(`**/play/${roomId}`);
	await expect(page.locator('input[name="nickname"]')).toBeVisible();

	// dołączenie do pokoju odbywa się przez WebSocket – czekamy, aż połączenie zostanie otwarte
	await expect.poll(() => framesSent.some((frame) => frame.includes('checkForRoom'))).toBe(true);
}

/** Uczestnik podaje imię (zalogowany ma je wypełnione automatycznie) i czeka na start. */
export async function enterName(page: Page, nickname?: string) {
	if (nickname !== undefined) {
		await page.locator('input[name="nickname"]').fill(nickname);
	}
	await page.getByRole('button', { name: /Przejd/ }).click();
	await expect(page.getByText('Quiz wkrótce się rozpocznie...')).toBeVisible();
}

function exactText(text: string) {
	return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}

export async function answerQuestion(page: Page, question: string, answer: string) {
	const article = page.locator('article').filter({ hasText: question });
	const option = article.locator('label').filter({ has: page.locator('.answer', { hasText: exactText(answer) }) });
	await option.locator('.answer').click();
	await expect(option.locator('input[type="radio"]')).toBeChecked();
}

/** Wiersz uczestnika w tabeli panelu prowadzącego. */
export function participantRow(host: Page, nickname: string) {
	return host.locator('tbody tr').filter({ hasText: nickname });
}
