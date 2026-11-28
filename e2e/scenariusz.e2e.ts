/**
 * Test end-to-end pełnego scenariusza użycia aplikacji w prawdziwej przeglądarce.
 *
 * Trzech użytkowników działa jednocześnie (osobne konteksty przeglądarki):
 * prowadzący, gość bez konta i zalogowany uczestnik. Test obejmuje wymagania:
 * rejestracja i logowanie, tworzenie i edycja quizów, przeprowadzanie quizów na żywo,
 * dołączanie i rozwiązywanie (gość i zalogowany) oraz analiza wyników.
 */
import { expect, test } from '@playwright/test';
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
	title: 'Quiz E2E',
	questions: [
		{ content: 'Ile to 2 + 2?', answers: ['4', '5'], correct: 0 },
		{ content: 'Stolica Polski to:', answers: ['Warszawa', 'Kraków'], correct: 0 }
	]
};

const GUEST = 'Gość E2E';

test('pełny przebieg quizu na żywo: od utworzenia quizu do analizy wyników', async ({ browser }) => {
	const host = await newUser(browser);
	const guest = await newUser(browser);
	const student = await newUser(browser);
	const studentName = uniqueName('uczen');
	let quizId = '';
	let roomId = '';

	await test.step('Prowadzący zakłada konto i tworzy quiz z dwoma pytaniami', async () => {
		await register(host, uniqueName('prowadzacy'));
		quizId = await createQuiz(host, QUIZ);
	});

	await test.step('Po ponownym otwarciu edytora każde pytanie ma zapisaną poprawną odpowiedź', async () => {
		// osobna karta: edytor wczytuje stan zapisany w bazie, a nie ten widoczny w pierwszej karcie
		const editor = await host.context().newPage();
		await editor.goto(`/me/quizzes/${quizId}`, { waitUntil: 'networkidle' });
		await expect(editor.locator('form[action="?/editQuestion"] textarea')).toHaveCount(2);
		await expect
			.soft(
				editor.getByText('To pytanie nie ma ustawionej poprawnej odpowiedzi'),
				'Poprawne odpowiedzi zaznaczone w edytorze powinny zostać zapisane w bazie'
			)
			.toHaveCount(0);
		await editor.close();
	});

	await test.step('Prowadzący uruchamia quiz na żywo i otrzymuje kod pokoju', async () => {
		roomId = await startHosting(host, quizId);
	});

	await test.step('Gość i zalogowany uczestnik dołączają za pomocą kodu', async () => {
		await openRoom(guest, roomId);
		await enterName(guest, GUEST);

		await register(student, studentName);
		await openRoom(student, roomId);
		await expect(student.locator('input[name="nickname"]')).toHaveValue(studentName);
		await enterName(student);

		await expect(participantRow(host, GUEST)).toContainText('Czeka');
		await expect(participantRow(host, studentName)).toContainText('Czeka');
	});

	await test.step('Rozpoczęcie quizu jest widoczne u wszystkich uczestników', async () => {
		await host.getByRole('button', { name: 'Rozpocznij quiz' }).click();

		await expect(guest.locator('h1')).toHaveText(QUIZ.title);
		await expect(student.locator('h1')).toHaveText(QUIZ.title);
		await expect(participantRow(host, GUEST)).toContainText('Rozwiązuje');
		await expect(participantRow(host, studentName)).toContainText('Rozwiązuje');
	});

	await test.step('Uczestnicy odpowiadają, a prowadzący na bieżąco widzi ich postęp', async () => {
		await answerQuestion(guest, 'Ile to 2 + 2?', '4');
		await expect(participantRow(host, GUEST)).toContainText('1/2');
		await answerQuestion(guest, 'Stolica Polski to:', 'Warszawa');
		await expect(participantRow(host, GUEST)).toContainText('2/2');

		await answerQuestion(student, 'Ile to 2 + 2?', '4');
		await answerQuestion(student, 'Stolica Polski to:', 'Kraków');
		await expect(participantRow(host, studentName)).toContainText('2/2');
	});

	await test.step('Po zatwierdzeniu odpowiedzi uczestnicy widzą swój wynik', async () => {
		await guest.getByRole('button', { name: 'Zatwierdź odpowiedzi' }).click();
		await student.getByRole('button', { name: 'Zatwierdź odpowiedzi' }).click();

		await expect(guest.locator('h1')).toHaveText(/^Zdobyto/);
		await expect(student.locator('h1')).toHaveText(/^Zdobyto/);
		await expect.soft(guest.locator('h1'), 'Gość odpowiedział poprawnie na 2 z 2 pytań').toHaveText('Zdobyto 100%');
		await expect.soft(student.locator('h1'), 'Uczestnik odpowiedział poprawnie na 1 z 2 pytań').toHaveText('Zdobyto 50%');
		await expect(participantRow(host, GUEST)).toContainText('Ukończył');
		await expect(participantRow(host, studentName)).toContainText('Ukończył');
	});

	await test.step('Po zakończeniu quizu prowadzący widzi statystyki i wykres', async () => {
		await host.getByRole('button', { name: 'Zakończ quiz' }).click();
		await expect(host.getByRole('heading', { name: 'Zakończony' })).toBeVisible();
		await host.getByRole('button', { name: /Sprawdź wyniki/ }).click();

		await expect(host).toHaveURL(/\/me\/stats\/hosted\/\d+$/);
		await expect(host.getByText('Ilość uczestników: 2')).toBeVisible();
		await expect(host.locator('canvas')).toBeVisible();
		await expect.soft(host.getByText('Średni wynik: 75%')).toBeVisible();
		await expect.soft(participantRow(host, GUEST)).toContainText('100%');
		await expect.soft(participantRow(host, studentName)).toContainText('50%');
	});

	await test.step('Zalogowany uczestnik widzi wynik w swoich statystykach', async () => {
		await student.goto('/me/stats', { waitUntil: 'networkidle' });
		const played = student.locator('article').filter({ hasText: 'Quizy w których brano udział' });
		await expect(played).toContainText(QUIZ.title);
		await played.getByRole('button', { name: /Przejrzyj/ }).click();

		await expect(student).toHaveURL(/\/me\/stats\/played\/\d+$/);
		await expect(student.locator('canvas')).toBeVisible();
		await expect.soft(student.locator('h1')).toHaveText('Zdobyto 50%');
		await expect.soft(student.locator('table').filter({ hasText: 'Poprane odpowiedzi' })).toContainText('Ile to 2 + 2?');
		await expect
			.soft(student.locator('table').filter({ hasText: 'Niepoprawne odpowiedzi' }))
			.toContainText('Stolica Polski to:');
	});

	await test.step('Prowadzący widzi przeprowadzony quiz na liście statystyk', async () => {
		await host.goto('/me/stats', { waitUntil: 'networkidle' });
		await expect(host.locator('article').filter({ hasText: 'Przeprowadzone quizy' })).toContainText(QUIZ.title);
	});

	await closeAll([host, guest, student]);
});
