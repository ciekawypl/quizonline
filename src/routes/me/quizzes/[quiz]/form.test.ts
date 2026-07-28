import { beforeEach, describe, expect, it, vi } from 'vitest'
import db from '$lib/server/db'
import { actions } from './+page.server'

vi.mock('$lib/server/db', () => ({
    default: {
        quiz: {
            findUnique: vi.fn(),
            update: vi.fn(),
            delete: vi.fn()
        },
        question: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            deleteMany: vi.fn()
        },
        answer: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn(),
            delete: vi.fn(),
            deleteMany: vi.fn()
        }
    }
}))

beforeEach(() => {
    vi.clearAllMocks()
})

const createRequest = (
    fields: Record<string, string>
) => {
    const formData = new FormData()

    for (const [key, value] of Object.entries(fields)) {
        formData.set(key, value)
    }

    return {
        formData: vi.fn().mockResolvedValue(formData)
    }
}

const createLocals = (userId = 'user-123') => ({
    user: {
        userId
    }
})

describe('editQuiz', () => {
    it('returns 400 when quizId is missing', async () => {
        const result = await actions.editQuiz({
            request: createRequest({
                title: 'New title',
                description: 'Description'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })

        expect(db.quiz.findUnique).not.toHaveBeenCalled()
    })

    it('returns 400 when title is empty', async () => {
        const result = await actions.editQuiz({
            request: createRequest({
                quizId: 'quiz-123',
                title: '',
                description: 'Description'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })

        expect(db.quiz.findUnique).not.toHaveBeenCalled()
    })

    it('returns 400 when description is empty', async () => {
        const result = await actions.editQuiz({
            request: createRequest({
                quizId: 'quiz-123',
                title: 'Title',
                description: ''
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })
    })

    it('returns 404 when quiz does not exist', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue(null)

        const result = await actions.editQuiz({
            request: createRequest({
                quizId: 'quiz-123',
                title: 'Title',
                description: 'Description'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 404,
            data: 'Nie znaleziono zasobu'
        })

        expect(db.quiz.update).not.toHaveBeenCalled()
    })

    it('returns 403 when user does not own quiz', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'other-user'
        } as any)

        const result = await actions.editQuiz({
            request: createRequest({
                quizId: 'quiz-123',
                title: 'Title',
                description: 'Description'
            }),
            locals: createLocals('user-123')
        } as any)

        expect(result).toEqual({
            status: 403,
            data: 'Brak uprawnien do zasobu'
        })

        expect(db.quiz.update).not.toHaveBeenCalled()
    })

    it('updates quiz successfully', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'user-123'
        } as any)

        await actions.editQuiz({
            request: createRequest({
                quizId: 'quiz-123',
                title: 'New title',
                description: 'New description'
            }),
            locals: createLocals('user-123')
        } as any)

        expect(db.quiz.update).toHaveBeenCalledWith({
            where: {
                id: 'quiz-123'
            },
            data: {
                title: 'New title',
                description: 'New description'
            }
        })
    })
})

describe('deleteQuiz', () => {
    it('returns 400 when quizId is missing', async () => {
        const result = await actions.deleteQuiz({
            request: createRequest({}),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })
    })

    it('returns 404 when quiz does not exist', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue(null)

        const result = await actions.deleteQuiz({
            request: createRequest({
                quizId: 'quiz-123'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 404,
            data: 'Nie znaleziono zasobu'
        })

        expect(db.answer.deleteMany).not.toHaveBeenCalled()
        expect(db.question.deleteMany).not.toHaveBeenCalled()
        expect(db.quiz.delete).not.toHaveBeenCalled()
    })

    it('returns 403 when user does not own quiz', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'other-user'
        } as any)

        const result = await actions.deleteQuiz({
            request: createRequest({
                quizId: 'quiz-123'
            }),
            locals: createLocals('user-123')
        } as any)

        expect(result).toEqual({
            status: 403,
            data: 'Brak uprawnien do zasobu'
        })

        expect(db.quiz.delete).not.toHaveBeenCalled()
    })

    it('deletes quiz and related data', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'user-123'
        } as any)

        await expect(
            actions.deleteQuiz({
                request: createRequest({
                    quizId: 'quiz-123'
                }),
                locals: createLocals('user-123')
            } as any)
        ).rejects.toMatchObject({
            status: 302,
            location: '/me/quizzes'
        })

        expect(db.answer.deleteMany).toHaveBeenCalledWith({
            where: {
                question: {
                    quiz: {
                        id: 'quiz-123'
                    }
                }
            }
        })

        expect(db.question.deleteMany).toHaveBeenCalledWith({
            where: {
                quiz: {
                    id: 'quiz-123'
                }
            }
        })

        expect(db.quiz.delete).toHaveBeenCalledWith({
            where: {
                id: 'quiz-123'
            }
        })
    })
})

describe('newQuestion', () => {
    it('returns 404 when quiz does not exist', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue(null)

        const result = await actions.newQuestion({
            params: {
                quiz: 'quiz-123'
            },
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 404,
            data: 'Zasób nie istnieje'
        })

        expect(db.question.create).not.toHaveBeenCalled()
    })

    it('returns 403 when user does not own quiz', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'other-user'
        } as any)

        const result = await actions.newQuestion({
            params: {
                quiz: 'quiz-123'
            },
            locals: createLocals('user-123')
        } as any)

        expect(result).toEqual({
            status: 403,
            data: 'Brak uprawnień do zasobu'
        })

        expect(db.question.create).not.toHaveBeenCalled()
    })

    it('creates question successfully', async () => {
        vi.mocked(db.quiz.findUnique).mockResolvedValue({
            id: 'quiz-123',
            userId: 'user-123'
        } as any)

        await actions.newQuestion({
            params: {
                quiz: 'quiz-123'
            },
            locals: createLocals('user-123')
        } as any)

        expect(db.question.create).toHaveBeenCalledWith({
            data: {
                content: 'Treść pytania',
                quizId: 'quiz-123'
            }
        })
    })
})

describe('deleteQuestion', () => {
    it('returns 400 when questionId is missing', async () => {
        const result = await actions.deleteQuestion({
            request: createRequest({}),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })
    })

    it('returns 404 when question does not exist', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue(null)

        const result = await actions.deleteQuestion({
            request: createRequest({
                questionId: '123'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 404,
            data: 'Zasób nie istnieje'
        })

        expect(db.answer.deleteMany).not.toHaveBeenCalled()
        expect(db.question.delete).not.toHaveBeenCalled()
    })

    it('returns 403 when user does not own quiz', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue({
            id: 123,
            quiz: {
                userId: 'other-user'
            }
        } as any)

        const result = await actions.deleteQuestion({
            request: createRequest({
                questionId: '123'
            }),
            locals: createLocals('user-123')
        } as any)

        expect(result).toEqual({
            status: 403,
            data: 'Brak uprawnień do zasobu'
        })

        expect(db.question.delete).not.toHaveBeenCalled()
    })

    it('deletes answers and then question', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue({
            id: 123,
            quiz: {
                userId: 'user-123'
            }
        } as any)

        await actions.deleteQuestion({
            request: createRequest({
                questionId: '123'
            }),
            locals: createLocals('user-123')
        } as any)

        expect(db.answer.deleteMany).toHaveBeenCalledWith({
            where: {
                questionId: 123
            }
        })

        expect(db.question.delete).toHaveBeenCalledWith({
            where: {
                id: 123
            }
        })
    })
})

describe('editQuestion', () => {
    it('returns 400 when questionId is missing', async () => {
        const result = await actions.editQuestion({
            request: createRequest({
                newContent: 'New content'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Nie poprawne zapytanie'
        })
    })

    it('returns 400 when content is empty', async () => {
        const result = await actions.editQuestion({
            request: createRequest({
                questionId: '123',
                newContent: ''
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: 'Pole nie może być puste'
        })
    })

    it('returns 400 when content is longer than 256 characters', async () => {
        const content = 'a'.repeat(257)

        const result = await actions.editQuestion({
            request: createRequest({
                questionId: '123',
                newContent: content
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                contentError: {
                    content,
                    error: 'Treść jest zbyt długa'
                }
            }
        })

        expect(db.question.findUnique).not.toHaveBeenCalled()
    })

    it('returns 404 when question does not exist', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue(null)

        const result = await actions.editQuestion({
            request: createRequest({
                questionId: '123',
                newContent: 'New content'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 404,
            data: 'Zasób nie istnieje'
        })
    })

    it('returns 403 when user does not own quiz', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue({
            id: 123,
            quiz: {
                userId: 'other-user'
            }
        } as any)

        const result = await actions.editQuestion({
            request: createRequest({
                questionId: '123',
                newContent: 'New content'
            }),
            locals: createLocals()
        } as any)

        expect(result).toEqual({
            status: 403,
            data: 'Brak uprawnień do zasobu'
        })
    })

    it('updates question successfully', async () => {
        vi.mocked(db.question.findUnique).mockResolvedValue({
            id: 123,
            quiz: {
                userId: 'user-123'
            }
        } as any)

        await actions.editQuestion({
            request: createRequest({
                questionId: '123',
                newContent: 'New content'
            }),
            locals: createLocals()
        } as any)

        expect(db.question.update).toHaveBeenCalledWith({
            where: {
                id: 123
            },
            data: {
                content: 'New content'
            }
        })
    })
})

it('edits answer and resets other correct answers', async () => {
    vi.mocked(db.answer.findUnique).mockResolvedValue({
        id: 10,
        questionId: 20,
        question: {
            quiz: {
                userId: 'user-123'
            }
        }
    } as any)

    await actions.editAnswer({
        request: createRequest({
            answerId: '10',
            newContent: 'Correct answer',
            isCorrect: 'true'
        }),
        locals: createLocals('user-123')
    } as any)

    expect(db.answer.updateMany).toHaveBeenCalledWith({
        where: {
            questionId: 20
        },
        data: {
            isCorrect: false
        }
    })

    expect(db.answer.update).toHaveBeenCalledWith({
        where: {
            id: 10
        },
        data: {
            content: 'Correct answer',
            isCorrect: true
        }
    })
})

it('resets answers before setting selected answer as correct', async () => {
    vi.mocked(db.answer.findUnique).mockResolvedValue({
        id: 10,
        questionId: 20,
        question: {
            quiz: {
                userId: 'user-123'
            }
        }
    } as any)

    await actions.editAnswer({
        request: createRequest({
            answerId: '10',
            newContent: 'Correct answer',
            isCorrect: 'true'
        }),
        locals: createLocals('user-123')
    } as any)

    const resetOrder = vi.mocked(db.answer.updateMany).mock.invocationCallOrder[0]
    const updateOrder = vi.mocked(db.answer.update).mock.invocationCallOrder[0]

    expect(resetOrder).toBeLessThan(updateOrder)
})