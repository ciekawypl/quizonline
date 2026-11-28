/**
 * Test responsywności interfejsu.
 *
 * Ten sam przebieg (od strony głównej, przez quiz na żywo, do statystyk) jest wykonywany
 * dla każdego rozmiaru ekranu zdefiniowanego w playwright.config.ts (projekty telefon-360,
 * telefon-412, tablet-768, laptop-1366, monitor-1920). Na każdym ekranie aplikacji test
 * sprawdza, czy treść mieści się w szerokości ekranu (brak poziomego przewijania),
 * i zapisuje zrzut ekranu do katalogu screenshots/<rozmiar>/.
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
	answerQuestion,
	closeAll,
	createQuiz,
	enterName,
	newUser,
	openRoom,
	participantRow,
	register,
	startHosting,
	uniqueName,
	type QuizSpec
} from './helpers';

const QUIZ: QuizSpec = {
	title: 'Wiedza o Europie',
	questions: [
		{
			content: 'Która z wymienionych stolic europejskich leży najdalej na północ?',
			answers: ['Helsinki', 'Oslo', 'Sztokholm', 'Reykjavík'],
			correct: 3
		},
		{
			content: 'Ile państw należy obecnie do Unii Europejskiej?',
			answers: ['25', '27', '28', 'Żadna z powyższych odpowiedzi nie jest poprawna'],
			correct: 1
		}
	]
};

function layoutChecker(testInfo: TestInfo) {
	let counter = 0;

	return async function checkLayout(page: Page, screen: string) {
		await page.waitForLoadState('networkidle');
		// wykresy Chart.js są animowane – czekamy na koniec animacji przed zrzutem ekranu
		if ((await page.locator('canvas').count()) > 0) await page.waitForTimeout(1500);

		const viewport = page.viewportSize()!;
		const layout = await page.evaluate(() => ({
			innerWidth: window.innerWidth,
			scrollWidth: document.documentElement.scrollWidth,
			clientWidth: document.documentElement.clientWidth
		}));
		const overflow = layout.scrollWidth - layout.clientWidth;

		expect
			.soft(layout.innerWidth, `„${screen}”: strona powinna mieć szerokość ekranu (${viewport.width}px)`)
			.toBe(viewport.width);
		expect
			.soft(overflow, `„${screen}”: treść jest szersza od ekranu o ${overflow}px (poziome przewijanie)`)
			.toBeLessThanOrEqual(1); // 1 px tolerancji na zaokrąglenia

		counter++;
		const file = path.join('screenshots', testInfo.project.name, `${String(counter).padStart(2, '0')}-${screen}.png`);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		await page.screenshot({ path: file, fullPage: true });
		await testInfo.attach(screen, { path: file, contentType: 'image/png' });
	};
}

test('układ wszystkich ekranów dopasowuje się do szerokości urządzenia', async ({ browser }, testInfo) => {
	const check = layoutChecker(testInfo);
	const host = await newUser(browser);
	const student = await newUser(browser);
	const studentName = uniqueName('uczen');
	let quizId = '';
	let roomId = '';

	await test.step('Strony publiczne', async () => {
		await student.goto('/', { waitUntil: 'networkidle' });
		await check(student, 'strona-glowna');
		await student.goto('/login', { waitUntil: 'networkidle' });
		await check(student, 'logowanie');
	});

	await test.step('Tworzenie i edycja quizu', async () => {
		await register(host, uniqueName('prowadzacy'));
		quizId = await createQuiz(host, QUIZ);
		await host.reload({ waitUntil: 'networkidle' });
		await check(host, 'edycja-quizu');
		await host.goto('/me/quizzes', { waitUntil: 'networkidle' });
		await check(host, 'lista-quizow');
	});

	await test.step('Quiz na żywo – dołączanie', async () => {
		roomId = await startHosting(host, quizId);
		await register(student, studentName);
		await openRoom(student, roomId);
		await check(student, 'podanie-imienia');
		await enterName(student);
		await check(student, 'oczekiwanie-na-start');
		await expect(participantRow(host, studentName)).toBeVisible();
		await check(host, 'panel-prowadzacego-poczekalnia');
	});

	await test.step('Quiz na żywo – rozwiązywanie', async () => {
		await host.getByRole('button', { name: 'Rozpocznij quiz' }).click();
		await expect(student.locator('h1')).toHaveText(QUIZ.title);
		await check(student, 'rozwiazywanie-quizu');

		await answerQuestion(student, QUIZ.questions[0].content, 'Reykjavík');
		await answerQuestion(student, QUIZ.questions[1].content, '27');
		await expect(participantRow(host, studentName)).toContainText('2/2');
		await check(host, 'panel-prowadzacego-w-trakcie');

		await student.getByRole('button', { name: 'Zatwierdź odpowiedzi' }).click();
		await expect(student.locator('h1')).toHaveText(/^Zdobyto/);
		await check(student, 'wynik-uczestnika');
	});

	await test.step('Analiza wyników', async () => {
		await host.getByRole('button', { name: 'Zakończ quiz' }).click();
		await host.getByRole('button', { name: /Sprawdź wyniki/ }).click();
		await expect(host.locator('canvas')).toBeVisible();
		await check(host, 'wyniki-quizu');

		await host.goto('/me/stats', { waitUntil: 'networkidle' });
		await check(host, 'statystyki-prowadzacego');

		await student.goto('/me/stats', { waitUntil: 'networkidle' });
		await student.getByRole('button', { name: /Przejrzyj/ }).click();
		await expect(student.locator('canvas')).toBeVisible();
		await check(student, 'wyniki-uczestnika');
	});

	await closeAll([host, student]);
});
