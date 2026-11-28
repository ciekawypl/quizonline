/**
 * Testy logiki quizu na żywo (serwer WebSocket, plik ws.ts).
 *
 * Prawdziwy serwer WebSocket i baza danych są tu zastąpione atrapami:
 * - sveltekit-ws: zamiast serwera zwracamy konfigurację z handlerami,
 *   a wszystkie wiadomości wysyłane przez serwer trafiają do sendMock,
 * - baza danych: zwraca przygotowany quiz, sesje i odpowiedzi.
 * Dzięki temu można sprawdzić, jakie wiadomości dostaje prowadzący i uczestnicy
 * w odpowiedzi na kolejne zdarzenia.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }))

vi.mock('sveltekit-ws', () => ({
    webSocketServer: (options: unknown) => options,
    getWebSocketManager: () => ({ send: sendMock })
}))

// Po stronie serwera SvelteMap jest używana jak zwykła mapa
vi.mock('svelte/reactivity', () => ({ SvelteMap: Map }))

vi.mock('./db', () => ({
    default: {
        session: { findUnique: vi.fn() },
        quiz: { findUnique: vi.fn() },
        answer: { findMany: vi.fn() },
        $transaction: vi.fn()
    }
}))

import db from './db'
import wsServer from './ws'

type Connection = { id: string; metadata: { headers: { cookie?: string } } }
type Message = Record<string, unknown> & { type: string }
type Handlers = {
    onMessage: (connection: Connection, message: Message) => Promise<void>
    onDisconnect: (connection: Connection) => void
}

const { onMessage, onDisconnect } = (wsServer as unknown as { handlers: Handlers }).handlers

// ---------------------------------------------------------------------------
// Dane testowe
// ---------------------------------------------------------------------------

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const HOST_TOKEN = 'token-prowadzacego'
const OTHER_TOKEN = 'token-innego-uzytkownika'

// W bazie przechowywany jest skrót identyfikatora sesji
const sessions: Record<string, { userId: string }> = {
    [sha256(HOST_TOKEN)]: { userId: 'host-user' },
    [sha256(OTHER_TOKEN)]: { userId: 'other-user' }
}

const quizLite = {
    id: 'quiz-1',
    title: 'Quiz testowy',
    questions: [
        { id: 1, content: 'Pytanie 1', answers: [{ id: 11, content: 'A' }, { id: 12, content: 'B' }] },
        { id: 2, content: 'Pytanie 2', answers: [{ id: 21, content: 'C' }, { id: 22, content: 'D' }] }
    ]
}

const correctAnswers = new Set([11, 21])

// ---------------------------------------------------------------------------
// Funkcje pomocnicze
// ---------------------------------------------------------------------------

let connectionCounter = 0

function connect(cookie?: string): Connection {
    connectionCounter++
    return { id: `conn-${connectionCounter}`, metadata: { headers: cookie ? { cookie } : {} } }
}

// Handlery są asynchroniczne i nie zawsze czekają na swoje operacje,
// dlatego po każdej wiadomości czekamy na wykonanie zaległych zadań.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function send(connection: Connection, message: Message) {
    await onMessage(connection, message)
    await flush()
}

function messagesTo(connection: Connection): Message[] {
    return sendMock.mock.calls
        .filter(([connectionId]) => connectionId === connection.id)
        .map(([, message]) => message as Message)
}

async function createRoom() {
    const host = connect(`session=${HOST_TOKEN}`)
    await send(host, { type: 'createRoom', quizId: 'quiz-1' })
    const created = messagesTo(host).find((m) => m.type === 'roomCreated')
    if (!created) throw new Error('Nie udało się utworzyć pokoju')
    return { host, roomId: created.roomId as string }
}

async function joinPlayer(roomId: string, nickname: string, userId: string | null = null) {
    const player = connect()
    await send(player, { type: 'joinRoom', roomId, nickname, userId })
    return player
}

async function startRoom(host: Connection, roomId: string, players: Connection[]) {
    await send(host, { type: 'startRoom', roomId })
    // przeglądarka uczestnika po otrzymaniu "roomStarted" zgłasza status "started"
    for (const player of players) {
        await send(player, { type: 'statusUpdate', roomId, status: 'started' })
    }
}

function mockTransaction() {
    const tx = {
        game: {
            create: vi.fn(async ({ data }: any) => ({
                id: 7,
                players: data.players.create.map((p: object, i: number) => ({ id: 100 + i, ...p }))
            }))
        },
        solution: { createMany: vi.fn() }
    }
    vi.mocked(db.$transaction).mockImplementation((async (fn: (t: typeof tx) => unknown) => fn(tx)) as any)
    return tx
}

beforeEach(() => {
    vi.clearAllMocks()

    vi.mocked(db.session.findUnique).mockImplementation(
        (async ({ where }: any) => sessions[where.session_hash] ?? null) as any
    )

    vi.mocked(db.quiz.findUnique).mockImplementation((async ({ where, select }: any) => {
        if (where.id !== 'quiz-1') return null
        return select ? quizLite : { id: 'quiz-1', title: quizLite.title, userId: 'host-user' }
    }) as any)

    vi.mocked(db.answer.findMany).mockImplementation((async ({ where }: any) =>
        where.id.in.map((id: number) => ({ id, isCorrect: correctAnswers.has(id) }))) as any)
})

// ---------------------------------------------------------------------------
// Testy
// ---------------------------------------------------------------------------

describe('Tworzenie pokoju przez prowadzącego', () => {
    it('właściciel quizu tworzy pokój z 6-cyfrowym kodem', async () => {
        const host = connect(`session=${HOST_TOKEN}`)

        await send(host, { type: 'createRoom', quizId: 'quiz-1' })

        expect(messagesTo(host)).toEqual([
            { type: 'roomCreated', roomId: expect.stringMatching(/^\d{6}$/), quizLength: 2 }
        ])
    })

    it.each([
        ['bez żadnych ciasteczek', undefined],
        ['z ciasteczkami, ale bez ciasteczka sesji', 'motyw=ciemny']
    ])('odrzuca utworzenie pokoju przez niezalogowanego użytkownika (%s)', async (_, cookie) => {
        const guest = connect(cookie)

        await send(guest, { type: 'createRoom', quizId: 'quiz-1' })

        expect(messagesTo(guest)).toEqual([{ type: 'error', error_msg: 'Nie jestes zalogowany' }])
    })

    it('odrzuca utworzenie pokoju z nieważną sesją', async () => {
        const guest = connect('session=nieistniejaca-sesja')

        await send(guest, { type: 'createRoom', quizId: 'quiz-1' })

        expect(messagesTo(guest)).toEqual([
            { type: 'error', error_msg: 'Nie jestes zalogowany - nie ma cie w bazie' }
        ])
    })

    it('odrzuca utworzenie pokoju dla quizu innego użytkownika', async () => {
        const intruder = connect(`session=${OTHER_TOKEN}`)

        await send(intruder, { type: 'createRoom', quizId: 'quiz-1' })

        expect(messagesTo(intruder)).toEqual([{ type: 'error', error_msg: 'Brak uprawnien do zasobu' }])
    })

    it('odrzuca utworzenie pokoju dla nieistniejącego quizu', async () => {
        const host = connect(`session=${HOST_TOKEN}`)

        await send(host, { type: 'createRoom', quizId: 'nie-ma-takiego' })

        expect(messagesTo(host)).toEqual([{ type: 'error', error_msg: 'Nie ma takiego quizu' }])
    })
})

describe('Dołączanie uczestników', () => {
    it('gość dołącza do pokoju i otrzymuje treść quizu, a prowadzący informację o nowym uczestniku', async () => {
        const { host, roomId } = await createRoom()

        const player = await joinPlayer(roomId, 'Ala')

        expect(messagesTo(player)).toEqual([{ type: 'joinedRoom', roomStatus: 'waiting', quiz: quizLite }])
        expect(messagesTo(host)).toContainEqual({
            type: 'playerJoined',
            playerId: player.id,
            nickname: 'Ala',
            playerStatus: 'waiting'
        })
    })

    it('nie można dołączyć do nieistniejącego pokoju', async () => {
        const player = await joinPlayer('000000', 'Ala')

        expect(messagesTo(player)).toEqual([{ type: 'error', error_msg: 'Nie znaleziono pokoju' }])
    })

    it('sprawdzenie nieistniejącego kodu pokoju zwraca błąd', async () => {
        const player = connect()

        await send(player, { type: 'checkForRoom', roomId: '000000' })

        expect(messagesTo(player)).toEqual([{ type: 'error', error_msg: 'Nie znaleziono pokoju' }])
    })

    it('nie można dołączyć do quizu, który już się zakończył', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')
        await startRoom(host, roomId, [player])
        mockTransaction()
        await send(host, { type: 'stopRoom', roomId })
        sendMock.mockClear()

        const latecomer = await joinPlayer(roomId, 'Spóźniony')

        expect(messagesTo(latecomer)).toEqual([{ type: 'error', error_msg: 'Quiz już się zakończył' }])
        expect(messagesTo(host)).toEqual([])
    })
})

describe('Przebieg quizu', () => {
    it('rozpoczęcie quizu jest rozsyłane do prowadzącego i wszystkich uczestników', async () => {
        const { host, roomId } = await createRoom()
        const ala = await joinPlayer(roomId, 'Ala')
        const bartek = await joinPlayer(roomId, 'Bartek')

        await send(host, { type: 'startRoom', roomId })

        for (const connection of [host, ala, bartek]) {
            expect(messagesTo(connection)).toContainEqual({ type: 'roomStarted' })
        }
    })

    it('tylko właściciel quizu może go rozpocząć', async () => {
        const { roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')
        const intruder = connect(`session=${OTHER_TOKEN}`)

        await send(intruder, { type: 'startRoom', roomId })

        expect(messagesTo(intruder)).toEqual([{ type: 'error', error_msg: 'Brak uprawnien do zasobu' }])
        expect(messagesTo(player)).not.toContainEqual({ type: 'roomStarted' })
    })

    it('odpowiedzi uczestnika są na bieżąco przekazywane prowadzącemu', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')
        await startRoom(host, roomId, [player])

        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' })

        expect(messagesTo(host)).toContainEqual({
            type: 'playerProgressUpdate',
            playerId: player.id,
            questionId: '1',
            answerId: '11'
        })
    })

    it('po zatwierdzeniu odpowiedzi uczestnik otrzymuje liczbę poprawnych odpowiedzi', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')
        await startRoom(host, roomId, [player])

        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' }) // poprawna
        await send(player, { type: 'progressUpdate', roomId, questionId: '2', answerId: '22' }) // błędna
        await send(player, { type: 'statusUpdate', roomId, status: 'ended' })

        expect(db.answer.findMany).toHaveBeenCalledWith({ where: { id: { in: [11, 22] } } })
        expect(messagesTo(player)).toContainEqual({ type: 'playerScore', score: 1 })
        expect(messagesTo(host)).toContainEqual({ type: 'playerStatusUpdate', playerId: player.id, status: 'ended' })
    })

    it('liczy się ostatnia wybrana odpowiedź na pytanie', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')
        await startRoom(host, roomId, [player])

        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '12' })
        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' })
        await send(player, { type: 'statusUpdate', roomId, status: 'ended' })

        expect(messagesTo(player)).toContainEqual({ type: 'playerScore', score: 1 })
    })

    it('osoba spoza pokoju nie może wysyłać odpowiedzi', async () => {
        const { host, roomId } = await createRoom()
        await startRoom(host, roomId, [])
        const stranger = connect()

        await send(stranger, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' })

        expect(messagesTo(stranger)).toEqual([{ type: 'error', error_msg: 'Gracz nie nalezy do pokoju' }])
        expect(messagesTo(host).filter((m) => m.type === 'playerProgressUpdate')).toEqual([])
    })
})

describe('Zakończenie quizu i zapis wyników', () => {
    it('zapisuje w bazie rozgrywkę, uczestników i ich odpowiedzi', async () => {
        const tx = mockTransaction()
        const { host, roomId } = await createRoom()
        const ala = await joinPlayer(roomId, 'Ala')
        const bartek = await joinPlayer(roomId, 'Bartek', 'user-b')
        await startRoom(host, roomId, [ala, bartek])

        await send(ala, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' })
        await send(ala, { type: 'progressUpdate', roomId, questionId: '2', answerId: '21' })
        await send(ala, { type: 'statusUpdate', roomId, status: 'ended' })
        await send(bartek, { type: 'progressUpdate', roomId, questionId: '1', answerId: '12' })

        await send(host, { type: 'stopRoom', roomId })

        expect(tx.game.create).toHaveBeenCalledWith({
            data: {
                quizId: 'quiz-1',
                players: { create: [{ name: 'Ala', userId: null }, { name: 'Bartek', userId: 'user-b' }] }
            },
            include: { players: true }
        })
        expect(tx.solution.createMany).toHaveBeenCalledWith({
            data: [
                { playerId: 100, questionId: 1, answerId: 11 },
                { playerId: 100, questionId: 2, answerId: 21 },
                { playerId: 101, questionId: 1, answerId: 12 }
            ]
        })
        for (const connection of [host, ala, bartek]) {
            expect(messagesTo(connection)).toContainEqual({ type: 'roomStopped', gameId: '7' })
        }
    })

    it('uczestnik, który nie zatwierdził odpowiedzi, otrzymuje wynik po zakończeniu quizu', async () => {
        mockTransaction()
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Bartek')
        await startRoom(host, roomId, [player])
        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '12' })

        await send(host, { type: 'stopRoom', roomId })

        expect(messagesTo(player)).toContainEqual({ type: 'playerScore', score: 0 })
        expect(messagesTo(host)).toContainEqual({ type: 'playerStatusUpdate', playerId: player.id, status: 'ended' })
    })

    it('quiz bez uczestników kończy się bez zapisu do bazy', async () => {
        const { host, roomId } = await createRoom()

        await send(host, { type: 'stopRoom', roomId })

        expect(db.$transaction).not.toHaveBeenCalled()
        expect(messagesTo(host)).toContainEqual({ type: 'roomStopped', gameId: undefined })
    })

    it('tylko właściciel quizu może go zakończyć', async () => {
        const { roomId } = await createRoom()
        const intruder = connect(`session=${OTHER_TOKEN}`)

        await send(intruder, { type: 'stopRoom', roomId })

        expect(messagesTo(intruder)).toEqual([{ type: 'error', error_msg: 'Brak uprawnien do zasobu' }])
        expect(db.$transaction).not.toHaveBeenCalled()
    })
})

describe('Zarządzanie uczestnikami', () => {
    it('prowadzący może wyprosić uczestnika, który traci dostęp do pokoju', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')

        await send(host, { type: 'kickPlayer', roomId, playerId: player.id })
        await send(player, { type: 'progressUpdate', roomId, questionId: '1', answerId: '11' })

        expect(messagesTo(player)).toContainEqual({ type: 'error', error_msg: 'Zostales wyrzucony z pokoju' })
        expect(messagesTo(player)).toContainEqual({ type: 'error', error_msg: 'Gracz nie nalezy do pokoju' })
    })

    it('rozłączenie uczestnika jest widoczne u prowadzącego', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')

        onDisconnect(player)
        await flush()

        expect(messagesTo(host)).toContainEqual({ type: 'playerStatusUpdate', playerId: player.id, status: 'left' })
    })

    it('rozłączenie prowadzącego zamyka pokój', async () => {
        const { host, roomId } = await createRoom()
        const player = await joinPlayer(roomId, 'Ala')

        onDisconnect(host)
        await flush()
        const latecomer = await joinPlayer(roomId, 'Spóźniony')

        expect(messagesTo(player)).toContainEqual({ type: 'roomClosed' })
        expect(messagesTo(latecomer)).toEqual([{ type: 'error', error_msg: 'Nie znaleziono pokoju' }])
    })
})
