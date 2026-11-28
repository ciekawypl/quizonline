#!/usr/bin/env node
/**
 * Test wydajnościowy i obciążeniowy aplikacji Quizonline.
 *
 * Skrypt odtwarza typowe użycie aplikacji: prowadzący uruchamia quiz na żywo, a N uczestników
 * w ciągu kilku sekund wchodzi na stronę, wpisuje kod pokoju, podaje imię, rozwiązuje quiz
 * i zatwierdza odpowiedzi. Następnie prowadzący kończy quiz i przegląda wyniki.
 *
 * Każdy uczestnik działa jak przeglądarka: wysyła te same żądania HTTP (formularze SvelteKit)
 * i te same wiadomości WebSocket co interfejs aplikacji. Mierzone są:
 *  - czasy odpowiedzi serwera na żądania HTTP (do odebrania całej odpowiedzi),
 *  - czasy dostarczenia wiadomości WebSocket (od wysłania zdarzenia do odebrania reakcji serwera).
 * Wymaganie jest spełnione, gdy 95. percentyl każdego pomiaru nie przekracza progu (domyślnie 1000 ms)
 * i nie wystąpił żaden błąd.
 *
 * Użycie (aplikacja musi być uruchomiona):
 *   node load/load-test.mjs --url http://localhost:5173 --players 10,50,100
 *
 * Opcje:
 *   --url        adres aplikacji (domyślnie http://localhost:5173)
 *   --players    łączna liczba uczestników; kilka wartości po przecinku = kilka poziomów obciążenia (50)
 *   --rooms      liczba równoległych quizów (pokoi), między które dzieleni są uczestnicy (1)
 *   --questions  liczba pytań w quizie testowym (10)
 *   --answers    liczba odpowiedzi w pytaniu (4)
 *   --threshold  próg czasu odpowiedzi w ms dla 95. percentyla (1000)
 *   --ramp       czas w ms, w którym dołączają wszyscy uczestnicy (2000)
 *   --think-min, --think-max  czas "namysłu" uczestnika nad pytaniem w ms (300 – 1500)
 *   --timeout    maksymalny czas oczekiwania na odpowiedź serwera w ms (15000)
 *   --out        katalog na wyniki (load/results)
 */
import WebSocket from 'ws';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
	options: {
		url: { type: 'string', default: 'http://localhost:5173' },
		players: { type: 'string', default: '50' },
		rooms: { type: 'string', default: '1' },
		questions: { type: 'string', default: '10' },
		answers: { type: 'string', default: '4' },
		threshold: { type: 'string', default: '1000' },
		ramp: { type: 'string', default: '2000' },
		'think-min': { type: 'string', default: '300' },
		'think-max': { type: 'string', default: '1500' },
		timeout: { type: 'string', default: '15000' },
		out: { type: 'string', default: 'load/results' }
	}
});

const BASE = options.url.replace(/\/$/, '');
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const PLAYER_LEVELS = options.players.split(',').map((value) => Number(value.trim()));
const ROOMS = Number(options.rooms);
const QUESTIONS = Number(options.questions);
const ANSWERS = Number(options.answers);
const THRESHOLD = Number(options.threshold);
const RAMP = Number(options.ramp);
const THINK_MIN = Number(options['think-min']);
const THINK_MAX = Number(options['think-max']);
const TIMEOUT = Number(options.timeout);
const OUT_DIR = options.out;

for (const [name, value] of Object.entries({ ROOMS, QUESTIONS, ANSWERS, THRESHOLD, RAMP, THINK_MIN, THINK_MAX, TIMEOUT })) {
	if (!Number.isFinite(value) || value < 0) throw new Error(`Nieprawidłowa wartość opcji ${name}`);
}
if (PLAYER_LEVELS.some((n) => !Number.isInteger(n) || n < 1)) throw new Error('Opcja --players musi zawierać liczby całkowite ≥ 1');
if (ROOMS < 1) throw new Error('Opcja --rooms musi być ≥ 1');

const METRICS = {
	http_home: 'HTTP  strona główna (GET /)',
	http_join: 'HTTP  wysłanie kodu pokoju (POST /)',
	http_play: 'HTTP  strona quizu (GET /play/[kod])',
	http_name: 'HTTP  wysłanie imienia (POST ?/setName)',
	ws_connect: 'WS    nawiązanie połączenia',
	ws_create: 'WS    utworzenie pokoju przez prowadzącego',
	ws_join: 'WS    dołączenie do pokoju',
	ws_start: 'WS    rozesłanie startu quizu do uczestników',
	ws_answer: 'WS    przekazanie odpowiedzi prowadzącemu',
	ws_score: 'WS    wynik po zatwierdzeniu odpowiedzi',
	ws_stop: 'WS    zakończenie quizu i zapis wyników w bazie',
	http_results: 'HTTP  wyniki rozgrywki (GET /me/stats/hosted/[id])',
	http_stats: 'HTTP  lista statystyk (GET /me/stats)'
};

// ---------------------------------------------------------------------------
// Narzędzia
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Odmiana liczebnika: 1 pytanie, 2 pytania, 5 pytań. */
function plural(n, one, few, many) {
	if (n === 1) return `${n} ${one}`;
	const lastDigit = n % 10;
	const lastTwo = n % 100;
	return `${n} ${lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many}`;
}
const randomBetween = (min, max) => min + Math.random() * (max - min);

async function waitUntil(condition, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (!condition() && Date.now() < deadline) await sleep(20);
	return condition();
}

/** Żądanie HTTP; czas mierzony do odebrania całej treści odpowiedzi. */
async function request(method, urlPath, { cookie, form, action = false } = {}) {
	// Origin jest wymagany przez ochronę CSRF SvelteKit dla formularzy
	const headers = { origin: BASE };
	if (cookie) headers.cookie = cookie;
	if (action) {
		// tak jak use:enhance – odpowiedź akcji formularza w formacie JSON
		headers.accept = 'application/json';
		headers['x-sveltekit-action'] = 'true';
	}
	const started = performance.now();
	const response = await fetch(BASE + urlPath, {
		method,
		headers,
		body: form ? new URLSearchParams(form) : undefined,
		redirect: 'manual',
		signal: AbortSignal.timeout(TIMEOUT)
	});
	const body = await response.text();
	return { status: response.status, headers: response.headers, body, ms: performance.now() - started };
}

function expectStatus(response, status, what) {
	if (response.status !== status) {
		throw new Error(`${what}: HTTP ${response.status} zamiast ${status}: ${response.body.slice(0, 150)}`);
	}
}

function actionResult(response, expectedType, what) {
	let result;
	try {
		result = JSON.parse(response.body);
	} catch {
		throw new Error(`${what}: HTTP ${response.status}, odpowiedź nie jest JSON: ${response.body.slice(0, 150)}`);
	}
	if (result.type !== expectedType) {
		throw new Error(`${what}: oczekiwano "${expectedType}", otrzymano ${JSON.stringify(result).slice(0, 150)}`);
	}
	return result;
}

/** Klient WebSocket zachowujący się jak strona aplikacji. */
class Client {
	constructor(label) {
		this.label = label;
		this.handlers = new Set();
	}

	open(cookie) {
		return new Promise((resolve, reject) => {
			const started = performance.now();
			const headers = { origin: BASE };
			if (cookie) headers.cookie = cookie;
			const socket = new WebSocket(WS_URL, { headers, handshakeTimeout: TIMEOUT });
			this.socket = socket;
			socket.once('open', () => resolve(performance.now() - started));
			socket.on('error', (error) =>
				reject(
					new Error(
						`połączenie z ${WS_URL} nie powiodło się (${error.message}); serwer WebSocket działa w trybie "npm run dev"`
					)
				)
			);
			socket.on('message', (data) => {
				const at = performance.now();
				let message;
				try {
					message = JSON.parse(data.toString());
				} catch {
					return;
				}
				for (const handler of [...this.handlers]) handler(message, at);
			});
		});
	}

	/** Wysyła wiadomość i zwraca chwilę wysłania. */
	send(message) {
		const sentAt = performance.now();
		this.socket.send(JSON.stringify(message));
		return sentAt;
	}

	/** Czeka na wiadomość danego typu; wiadomość "error" od serwera przerywa oczekiwanie. */
	waitFor(type) {
		return new Promise((resolve, reject) => {
			const finish = () => {
				clearTimeout(timer);
				this.handlers.delete(handler);
			};
			const timer = setTimeout(() => {
				finish();
				reject(new Error(`${this.label}: brak wiadomości "${type}" w ciągu ${TIMEOUT} ms`));
			}, TIMEOUT);
			const handler = (message, at) => {
				if (message.type === 'error') {
					finish();
					reject(new Error(`${this.label}: serwer zgłosił błąd "${message.error_msg}"`));
				} else if (message.type === type) {
					finish();
					resolve({ message, at });
				}
			};
			this.handlers.add(handler);
		});
	}

	close() {
		try {
			this.socket?.close();
		} catch {
			/* połączenie już zamknięte */
		}
	}
}

// ---------------------------------------------------------------------------
// Przygotowanie danych (nie jest mierzone)
// ---------------------------------------------------------------------------

/** Odczytuje z HTML edytora identyfikatory pytań i ich odpowiedzi (w kolejności na stronie). */
function parseEditor(html) {
	const structure = new Map();
	let current = null;
	for (const match of html.matchAll(/name="(questionId|answerId)"[^>]*?value="(\d+)"/g)) {
		const id = Number(match[2]);
		if (match[1] === 'questionId') {
			current = id;
			if (!structure.has(id)) structure.set(id, []);
		} else if (current !== null) {
			structure.get(current).push(id);
		}
	}
	return structure;
}

async function prepareQuiz() {
	const username = `obciazenie_${Date.now().toString(36)}`;
	let response = await request('POST', '/login?/register', {
		form: { username, password: 'haslo-testowe-123' },
		action: true
	});
	actionResult(response, 'redirect', 'rejestracja prowadzącego');
	const cookie = response.headers
		.getSetCookie()
		.map((header) => header.split(';')[0])
		.find((value) => value.startsWith('session='));
	if (!cookie) throw new Error('rejestracja prowadzącego nie zwróciła ciasteczka sesji');

	response = await request('POST', '/me/quizzes?/newQuiz', {
		cookie,
		form: { quizName: `Test obciążeniowy ${username.slice(-6)}` },
		action: true
	});
	const quizId = actionResult(response, 'redirect', 'utworzenie quizu').location.split('/').pop();
	const quizPath = `/me/quizzes/${quizId}`;

	for (let i = 0; i < QUESTIONS; i++) {
		actionResult(await request('POST', `${quizPath}?/newQuestion`, { cookie, form: {}, action: true }), 'success', 'dodanie pytania');
	}
	let structure = parseEditor((await request('GET', quizPath, { cookie })).body);
	if (structure.size !== QUESTIONS) throw new Error(`w edytorze znaleziono ${structure.size} pytań zamiast ${QUESTIONS}`);

	for (const questionId of structure.keys()) {
		for (let i = 0; i < ANSWERS; i++) {
			actionResult(
				await request('POST', `${quizPath}?/newAnswer`, { cookie, form: { questionId }, action: true }),
				'success',
				'dodanie odpowiedzi'
			);
		}
	}
	structure = parseEditor((await request('GET', quizPath, { cookie })).body);
	for (const [questionId, answerIds] of structure) {
		if (answerIds.length !== ANSWERS) throw new Error(`pytanie ${questionId} ma ${answerIds.length} odpowiedzi zamiast ${ANSWERS}`);
		actionResult(
			await request('POST', `${quizPath}?/editAnswer`, {
				cookie,
				form: { answerId: answerIds[0], newContent: 'Poprawna odpowiedź', isCorrect: 'on' },
				action: true
			}),
			'success',
			'oznaczenie poprawnej odpowiedzi'
		);
	}

	// rozgrzanie serwera deweloperskiego (kompilacja stron przy pierwszym wejściu) – bez pomiaru
	for (const page of ['/', '/login', '/play/000000']) await request('GET', page);
	for (const page of ['/me/stats', quizPath]) await request('GET', page, { cookie });

	return { cookie, quizId };
}

// ---------------------------------------------------------------------------
// Przebieg jednego quizu na żywo
// ---------------------------------------------------------------------------

async function joinPlayer(roomId, nickname, run) {
	await sleep(randomBetween(0, RAMP));
	const client = new Client(nickname);
	try {
		let response = await request('GET', '/');
		expectStatus(response, 200, 'strona główna');
		run.record('http_home', response.ms);

		response = await request('POST', '/', { form: { room: roomId }, action: true });
		const redirect = actionResult(response, 'redirect', 'wysłanie kodu pokoju');
		if (redirect.location !== `/play/${roomId}`) throw new Error(`nieoczekiwane przekierowanie: ${redirect.location}`);
		run.record('http_join', response.ms);

		response = await request('GET', `/play/${roomId}`);
		expectStatus(response, 200, 'strona quizu');
		run.record('http_play', response.ms);

		run.record('ws_connect', await client.open());
		client.send({ type: 'checkForRoom', roomId });

		response = await request('POST', `/play/${roomId}?/setName`, { form: { nickname }, action: true });
		actionResult(response, 'success', 'wysłanie imienia');
		run.record('http_name', response.ms);

		const joined = client.waitFor('joinedRoom');
		const sentAt = client.send({ type: 'joinRoom', roomId, nickname, userId: null });
		const { message, at } = await joined;
		run.record('ws_join', at - sentAt);

		return { client, nickname, quiz: message.quiz };
	} catch (error) {
		run.fail(nickname, error);
		client.close();
		return null;
	}
}

async function solveQuiz(player, roomId, pendingAnswers, run) {
	try {
		player.client.send({ type: 'statusUpdate', roomId, status: 'started' });
		for (const question of player.quiz.questions) {
			await sleep(randomBetween(THINK_MIN, THINK_MAX));
			const answer = question.answers[Math.floor(Math.random() * question.answers.length)];
			pendingAnswers.set(`${player.nickname}|${question.id}`, performance.now());
			player.client.send({
				type: 'progressUpdate',
				roomId,
				questionId: String(question.id),
				answerId: String(answer.id)
			});
		}
		const scored = player.client.waitFor('playerScore');
		const sentAt = player.client.send({ type: 'statusUpdate', roomId, status: 'ended' });
		const { at } = await scored;
		run.record('ws_score', at - sentAt);
	} catch (error) {
		run.fail(player.nickname, error);
	}
}

async function runRoom(roomNo, playerCount, setup, run) {
	const host = new Client(`prowadzący ${roomNo}`);
	const clients = [host];
	try {
		run.record('ws_connect', await host.open(setup.cookie));

		const created = host.waitFor('roomCreated');
		let sentAt = host.send({ type: 'createRoom', quizId: setup.quizId });
		const { message: room, at: createdAt } = await created;
		run.record('ws_create', createdAt - sentAt);
		const roomId = room.roomId;

		// prowadzący odbiera informacje o uczestnikach i ich odpowiedziach
		const nicknames = new Map();
		const pendingAnswers = new Map();
		host.handlers.add((message, at) => {
			if (message.type === 'playerJoined') nicknames.set(message.playerId, message.nickname);
			if (message.type === 'playerProgressUpdate') {
				const key = `${nicknames.get(message.playerId)}|${message.questionId}`;
				if (pendingAnswers.has(key)) {
					run.record('ws_answer', at - pendingAnswers.get(key));
					pendingAnswers.delete(key);
				}
			}
		});

		// 1. uczestnicy dołączają w ciągu RAMP ms
		const joined = await Promise.all(
			Array.from({ length: playerCount }, (_, i) => joinPlayer(roomId, `Gracz ${roomNo}-${i + 1}`, run))
		);
		const players = joined.filter(Boolean);
		clients.push(...players.map((player) => player.client));
		if (!(await waitUntil(() => nicknames.size >= players.length, TIMEOUT))) {
			run.fail(host.label, new Error(`widzi ${nicknames.size} z ${players.length} uczestników`));
		}

		// 2. start quizu – mierzony czas dotarcia informacji do każdego uczestnika
		const started = players.map((player) => player.client.waitFor('roomStarted'));
		sentAt = host.send({ type: 'startRoom', roomId });
		(await Promise.allSettled(started)).forEach((result, i) => {
			if (result.status === 'fulfilled') run.record('ws_start', result.value.at - sentAt);
			else run.fail(players[i].nickname, result.reason);
		});

		// 3. rozwiązywanie quizu
		await Promise.all(players.map((player) => solveQuiz(player, roomId, pendingAnswers, run)));
		if (!(await waitUntil(() => pendingAnswers.size === 0, TIMEOUT))) {
			run.fail(host.label, new Error(`nie otrzymał ${pendingAnswers.size} odpowiedzi uczestników`));
		}

		// 4. zakończenie quizu i zapis wyników
		const stopped = host.waitFor('roomStopped');
		sentAt = host.send({ type: 'stopRoom', roomId });
		const { message: stop, at: stoppedAt } = await stopped;
		run.record('ws_stop', stoppedAt - sentAt);

		// 5. prowadzący przegląda wyniki (pierwsze żądanie bez pomiaru – kompilacja strony)
		if (stop.gameId) {
			await request('GET', `/me/stats/hosted/${stop.gameId}`, { cookie: setup.cookie });
			for (let i = 0; i < 5; i++) {
				let response = await request('GET', `/me/stats/hosted/${stop.gameId}`, { cookie: setup.cookie });
				expectStatus(response, 200, 'wyniki rozgrywki');
				run.record('http_results', response.ms);
				response = await request('GET', '/me/stats', { cookie: setup.cookie });
				expectStatus(response, 200, 'lista statystyk');
				run.record('http_stats', response.ms);
			}
		} else {
			run.fail(host.label, new Error('serwer nie zwrócił identyfikatora zapisanej rozgrywki'));
		}
	} catch (error) {
		run.fail(host.label, error);
	} finally {
		clients.forEach((client) => client.close());
	}
}

// ---------------------------------------------------------------------------
// Statystyki i raport
// ---------------------------------------------------------------------------

function summarize(samples) {
	const sorted = [...samples].sort((a, b) => a - b);
	const n = sorted.length;
	const percentile = (p) => sorted[Math.max(0, Math.ceil((p / 100) * n) - 1)];
	return {
		count: n,
		min: sorted[0],
		median: percentile(50),
		p95: percentile(95),
		max: sorted[n - 1],
		mean: sorted.reduce((sum, value) => sum + value, 0) / n,
		overThreshold: sorted.filter((value) => value > THRESHOLD).length / n
	};
}

const ms = (value) => `${Math.round(value)} ms`;

function printTable(summaries) {
	const header = ['Pomiar'.padEnd(52), 'Liczba', 'Mediana', '   p95', '  Maks.', `>${THRESHOLD} ms`, 'Wynik'];
	console.log(header.join('  '));
	for (const [name, label] of Object.entries(METRICS)) {
		const s = summaries[name];
		if (!s) continue;
		console.log(
			[
				label.padEnd(52),
				String(s.count).padStart(6),
				ms(s.median).padStart(7),
				ms(s.p95).padStart(6),
				ms(s.max).padStart(7),
				`${(s.overThreshold * 100).toFixed(1)}%`.padStart(4 + String(THRESHOLD).length),
				s.p95 <= THRESHOLD ? 'OK' : 'PRZEKROCZONO'
			].join('  ')
		);
	}
}

const decimal = (value) => value.toFixed(1).replace('.', ',');

function saveResults(result) {
	mkdirSync(OUT_DIR, { recursive: true });
	const stamp = result.startedAt.replace(/[:.]/g, '-');
	const file = path.join(OUT_DIR, `wynik-${result.players}-uczestnikow-${stamp}.json`);
	writeFileSync(file, JSON.stringify(result, null, 2));

	const csv = path.join(OUT_DIR, 'podsumowanie.csv');
	if (!existsSync(csv)) {
		appendFileSync(csv, 'data;uczestnicy;pokoje;pomiar;liczba;mediana_ms;p95_ms;max_ms;bledy\n');
	}
	for (const [name, s] of Object.entries(result.summaries)) {
		appendFileSync(
			csv,
			[result.startedAt, result.players, result.rooms, name, s.count, decimal(s.median), decimal(s.p95), decimal(s.max), result.errors.length].join(';') + '\n'
		);
	}
	return file;
}

async function runLevel(totalPlayers) {
	const startedAt = new Date().toISOString();
	const samples = {};
	const errors = [];
	const run = {
		record: (name, value) => (samples[name] ??= []).push(value),
		fail: (who, error) => errors.push(`${who}: ${error?.message ?? error}`)
	};

	console.log(
		`\n=== ${plural(totalPlayers, 'uczestnik', 'uczestników', 'uczestników')} w ${ROOMS} ${ROOMS === 1 ? 'pokoju' : 'pokojach'} (+ ${plural(ROOMS, 'prowadzący', 'prowadzących', 'prowadzących')}) ===`
	);
	console.log('Przygotowanie quizu testowego...');
	const setup = await prepareQuiz();

	console.log('Symulacja quizu na żywo...');
	const began = performance.now();
	const perRoom = Array.from({ length: ROOMS }, (_, i) => Math.floor(totalPlayers / ROOMS) + (i < totalPlayers % ROOMS ? 1 : 0));
	await Promise.all(perRoom.map((count, i) => runRoom(i + 1, count, setup, run)));
	const durationSeconds = (performance.now() - began) / 1000;

	const summaries = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarize(values)]));
	console.log(`Czas trwania: ${durationSeconds.toFixed(1)} s\n`);
	printTable(summaries);

	const passed = errors.length === 0 && Object.values(summaries).every((s) => s.p95 <= THRESHOLD);
	if (errors.length) {
		console.log(`\nBłędy (${errors.length}):`);
		errors.slice(0, 20).forEach((error) => console.log(`  - ${error}`));
		if (errors.length > 20) console.log(`  ... i ${errors.length - 20} kolejnych (pełna lista w pliku wyników)`);
	}
	console.log(`\nWYNIK: ${passed ? 'wymaganie spełnione' : 'wymaganie NIE jest spełnione'} (p95 ≤ ${THRESHOLD} ms, bez błędów)`);

	const result = {
		startedAt,
		environment,
		parameters: { questions: QUESTIONS, answers: ANSWERS, threshold: THRESHOLD, ramp: RAMP, thinkMin: THINK_MIN, thinkMax: THINK_MAX },
		players: totalPlayers,
		rooms: ROOMS,
		passed,
		durationSeconds,
		summaries,
		errors,
		samples
	};
	return { ...result, file: saveResults(result) };
}

// ---------------------------------------------------------------------------

const environment = {
	url: BASE,
	node: process.version,
	system: `${os.type()} ${os.release()} (${os.arch()})`,
	cpu: `${os.cpus()[0]?.model ?? 'nieznany'} – ${plural(os.cpus().length, 'wątek', 'wątki', 'wątków')}`,
	memoryGB: Math.round(os.totalmem() / 1024 ** 3)
};

console.log('Test obciążeniowy Quizonline');
console.log(`Aplikacja: ${BASE}  |  Node ${environment.node}  |  ${environment.system}`);
console.log(`Procesor: ${environment.cpu}  |  Pamięć RAM: ${environment.memoryGB} GB`);
console.log(
	`Quiz: ${plural(QUESTIONS, 'pytanie', 'pytania', 'pytań')} × ${plural(ANSWERS, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')}  |  dołączanie w ciągu ${RAMP} ms  |  namysł ${THINK_MIN}–${THINK_MAX} ms`
);

const results = [];
for (const [index, players] of PLAYER_LEVELS.entries()) {
	if (index > 0) await sleep(3000);
	try {
		results.push(await runLevel(players));
	} catch (error) {
		console.error(`\nTest przerwany: ${error.message}`);
		console.error('Sprawdź, czy aplikacja działa pod podanym adresem (opcja --url) i czy baza ma aktualny schemat.');
		process.exit(2);
	}
}

if (results.length > 1) {
	console.log('\n=== Porównanie poziomów obciążenia – 95. percentyl czasu odpowiedzi ===');
	const header = ['Pomiar'.padEnd(52), ...results.map((r) => `${r.players} ucz.`.padStart(9))];
	console.log(header.join('  '));
	for (const [name, label] of Object.entries(METRICS)) {
		if (!results.some((r) => r.summaries[name])) continue;
		console.log([label.padEnd(52), ...results.map((r) => (r.summaries[name] ? ms(r.summaries[name].p95) : '–').padStart(9))].join('  '));
	}
	console.log(['Błędy'.padEnd(52), ...results.map((r) => String(r.errors.length).padStart(9))].join('  '));
}

for (const r of results) console.log(`Zapisano: ${r.file}`);
process.exit(results.every((r) => r.passed) ? 0 : 1);