import { beforeEach, describe, expect, it, vi } from 'vitest'
import bcrypt from 'bcrypt'
import { createHash } from 'crypto'
import db from '$lib/server/db'
import { actions } from './+page.server'

vi.mock('$lib/server/db', () => ({
    default: {
        user: { findUnique: vi.fn(), create: vi.fn() },
        session: { create: vi.fn() }
    }
}))

const PASSWORD = 'tajne-haslo-123'

const createRequest = (username: string, password: string) => {
    const formData = new FormData()
    formData.set('username', username)
    formData.set('password', password)
    return { formData: vi.fn().mockResolvedValue(formData) }
}

const createCookies = () => ({ set: vi.fn() })

async function runAction(action: 'login' | 'register', username: string, password: string) {
    const cookies = createCookies()
    await expect(
        actions[action]({ request: createRequest(username, password), cookies } as any)
    ).rejects.toMatchObject({ status: 300 })
    return cookies
}

function savedPasswordHashes(): string[] {
    return vi.mocked(db.user.create).mock.calls.map(([args]: any) => args.data.password_hash)
}

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(db.user.create).mockImplementation((async ({ data }: any) => ({ id: 'user-1', ...data })) as any)
    vi.mocked(db.session.create).mockResolvedValue({} as any)
})

describe('Przechowywanie haseł', () => {
    it('hasło trafia do bazy wyłącznie jako skrót bcrypt o koszcie 12', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        await runAction('register', 'jan', PASSWORD)

        const [hash] = savedPasswordHashes()
        expect(hash).not.toContain(PASSWORD)
        expect(hash).toMatch(/^\$2[aby]\$12\$/)
        expect(await bcrypt.compare(PASSWORD, hash)).toBe(true)
    })

    it('to samo hasło daje za każdym razem inny skrót (losowa sól)', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        await runAction('register', 'jan', PASSWORD)
        await runAction('register', 'anna', PASSWORD)

        const [first, second] = savedPasswordHashes()
        expect(first).not.toBe(second)
    })
})

describe('Sesje użytkowników', () => {
    it('w bazie zapisywany jest skrót SHA-256 identyfikatora sesji, a nie sam identyfikator', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        const cookies = await runAction('register', 'jan', PASSWORD)

        const sessionId: string = cookies.set.mock.calls[0][1]
        const { session_hash } = vi.mocked(db.session.create).mock.calls[0][0].data as any
        expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
        expect(session_hash).not.toBe(sessionId)
        expect(session_hash).toBe(createHash('sha256').update(sessionId).digest('hex'))
    })

    it('każde logowanie tworzy nowy, losowy identyfikator sesji', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue({
            id: 'user-1',
            username: 'jan',
            password_hash: await bcrypt.hash(PASSWORD, 4)
        } as any)

        const first = await runAction('login', 'jan', PASSWORD)
        const second = await runAction('login', 'jan', PASSWORD)

        expect(first.set.mock.calls[0][1]).not.toBe(second.set.mock.calls[0][1])
    })

    it('komunikat o błędzie logowania nie zdradza, czy konto istnieje', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValueOnce(null)
        const unknownUser = await actions.login({
            request: createRequest('nie-ma-mnie', PASSWORD),
            cookies: createCookies()
        } as any)

        vi.mocked(db.user.findUnique).mockResolvedValueOnce({
            id: 'user-1',
            username: 'jan',
            password_hash: await bcrypt.hash(PASSWORD, 4)
        } as any)
        const wrongPassword = await actions.login({
            request: createRequest('jan', 'zle-haslo-123'),
            cookies: createCookies()
        } as any)

        expect((unknownUser as any).data.globalError.error).toBe((wrongPassword as any).data.globalError.error)
        expect(db.session.create).not.toHaveBeenCalled()
    })
})
