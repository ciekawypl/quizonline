import { beforeEach, describe, expect, it, vi } from 'vitest'
import db from '$lib/server/db'
import { actions } from './+page.server'

vi.mock('$lib/server/db', () => ({
    default: {
        answer: {
            findUnique: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn()
        }
    }
}))

const createRequest = (fields: Record<string, string>) => {
    const formData = new FormData()
    for (const [key, value] of Object.entries(fields)) formData.set(key, value)
    return { formData: vi.fn().mockResolvedValue(formData) }
}

const locals = { user: { userId: 'user-123' } }

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(db.answer.findUnique).mockResolvedValue({
        id: 10,
        questionId: 20,
        question: { quiz: { userId: 'user-123' } }
    } as any)
})

describe('editAnswer – zachowanie poprawnej odpowiedzi', () => {
    it('zmiana samej treści odpowiedzi nie usuwa oznaczenia poprawnej odpowiedzi w pytaniu', async () => {
        await actions.editAnswer({
            request: createRequest({ answerId: '10', newContent: 'Nowa treść' }),
            locals
        } as any)

        expect(db.answer.updateMany).not.toHaveBeenCalled()
        expect(db.answer.update).toHaveBeenCalledWith({
            where: { id: 10 },
            data: { content: 'Nowa treść' }
        })
    })

    it('zaznaczenie odpowiedzi jako poprawnej odznacza pozostałe odpowiedzi pytania', async () => {
        await actions.editAnswer({
            request: createRequest({ answerId: '10', newContent: 'Poprawna', isCorrect: 'on' }),
            locals
        } as any)

        expect(db.answer.updateMany).toHaveBeenCalledWith({
            where: { questionId: 20 },
            data: { isCorrect: false }
        })
        expect(db.answer.update).toHaveBeenCalledWith({
            where: { id: 10 },
            data: { content: 'Poprawna', isCorrect: true }
        })
    })
})
