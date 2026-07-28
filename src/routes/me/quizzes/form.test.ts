import { describe, expect, it, vi } from 'vitest'
import db from '$lib/server/db'
import { actions } from './+page.server'

vi.mock('$lib/server/db', () => ({
    default: {
        quiz: {
            create: vi.fn()
        }
    }
}))

describe('newQuiz action', () => {
    const createRequest = (quizName?: string) => {
        const formData = new FormData()

        if (quizName !== undefined) {
            formData.set('quizName', quizName)
        }

        return {
            formData: vi.fn().mockResolvedValue(formData)
        }
    }

    const createEvent = (quizName?: string) => ({
        request: createRequest(quizName),
        locals: {
            user: {
                userId: 'user-123'
            }
        }
    })

    it('returns error when quizName is empty', async () => {
        const result = await actions.newQuiz(
            createEvent('') as any
        )

        expect(result).toEqual({
            status: 400,
            data: {
                errorBlank: 'Pole jest wymagane!'
            }
        })

        expect(db.quiz.create).not.toHaveBeenCalled()
    })

    it('returns error when quizName is missing', async () => {
        const result = await actions.newQuiz(
            createEvent() as any
        )

        expect(result).toEqual({
            status: 400,
            data: {
                errorBlank: 'Pole jest wymagane!'
            }
        })

        expect(db.quiz.create).not.toHaveBeenCalled()
    })

    it('returns error when quizName is longer than 64 characters', async () => {
        const quizName = 'a'.repeat(65)

        const result = await actions.newQuiz(
            createEvent(quizName) as any
        )

        expect(result).toEqual({
            status: 400,
            data: {
                quizName,
                errorTooLong: 'Tytuł jest zbyt długi!'
            }
        })

        expect(db.quiz.create).not.toHaveBeenCalled()
    })

    it('creates quiz with valid name', async () => {
        vi.mocked(db.quiz.create).mockResolvedValue({
            id: 'quiz-123'
        } as any)

        await expect(
            actions.newQuiz(
                createEvent('My Quiz') as any
            )
        ).rejects.toMatchObject({
            status: 300,
            location: '/me/quizzes/quiz-123'
        })

        expect(db.quiz.create).toHaveBeenCalledWith({
            data: {
                title: 'My Quiz',
                userId: 'user-123'
            }
        })
    })
})