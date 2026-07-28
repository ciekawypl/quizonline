import { describe, expect, it, vi, beforeEach } from 'vitest'
import bcrypt from 'bcrypt'
import db from '$lib/server/db'
import { actions } from './+page.server'

vi.mock('$lib/server/db', () => ({
    default: {
        user: {
            findUnique: vi.fn(),
            create: vi.fn()
        },
        session: {
            create: vi.fn()
        }
    }
}))

vi.mock('bcrypt', () => ({
    default: {
        compare: vi.fn(),
        hash: vi.fn()
    }
}))

describe('login action', () => {
    const createRequest = (username?: string, password?: string) => {
        const formData = new FormData()

        if (username !== undefined) {
            formData.set('username', username)
        }

        if (password !== undefined) {
            formData.set('password', password)
        }

        return {
            formData: vi.fn().mockResolvedValue(formData)
        }
    }

    const createCookies = () => ({
        set: vi.fn()
    })

    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('returns error when username is empty', async () => {
        const result = await actions.login({
            request: createRequest('', 'password123'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                usernameError: {
                    username: '',
                    error: 'Pole nie może być puste'
                }
            }
        })

        expect(db.user.findUnique).not.toHaveBeenCalled()
    })

    it('returns error when password is empty', async () => {
        const result = await actions.login({
            request: createRequest('john', ''),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                passwordError: {
                    username: 'john',
                    error: 'Pole nie może być puste'
                }
            }
        })

        expect(db.user.findUnique).not.toHaveBeenCalled()
    })

    it('returns error when user does not exist', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        const result = await actions.login({
            request: createRequest('john', 'password123'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                globalError: {
                    username: 'john',
                    error: 'Nie poprawny użytkownik lub hasło'
                }
            }
        })

        expect(bcrypt.compare).not.toHaveBeenCalled()
        expect(db.session.create).not.toHaveBeenCalled()
    })

    it('returns error when password is invalid', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue({
            id: 'user-123',
            username: 'john',
            password_hash: 'hashed-password'
        } as any)

        vi.mocked(bcrypt.compare).mockResolvedValue(false)

        const result = await actions.login({
            request: createRequest('john', 'wrong-password'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                globalError: {
                    username: 'john',
                    error: 'Nie poprawny użytkownik lub hasło'
                }
            }
        })

        expect(bcrypt.compare).toHaveBeenCalledWith(
            'wrong-password',
            'hashed-password'
        )

        expect(db.session.create).not.toHaveBeenCalled()
    })

    it('logs in user successfully', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue({
            id: 'user-123',
            username: 'john',
            password_hash: 'hashed-password'
        } as any)

        vi.mocked(bcrypt.compare).mockResolvedValue(true)

        vi.mocked(db.session.create).mockResolvedValue({
            id: 'session-123'
        } as any)

        const cookies = createCookies()

        await expect(
            actions.login({
                request: createRequest('john', 'password123'),
                cookies
            } as any)
        ).rejects.toMatchObject({
            status: 300,
            location: '/'
        })

        expect(db.user.findUnique).toHaveBeenCalledWith({
            where: {
                username: 'john'
            }
        })

        expect(bcrypt.compare).toHaveBeenCalledWith(
            'password123',
            'hashed-password'
        )

        expect(db.session.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                userId: 'user-123',
                session_hash: expect.any(String)
            })
        })

        expect(cookies.set).toHaveBeenCalledWith(
            'session',
            expect.any(String),
            {
                path: '/',
                secure: true,
                maxAge: 60 * 60 * 24 * 30
            }
        )
    })
})

describe('register action', () => {
    const createRequest = (username?: string, password?: string) => {
        const formData = new FormData()

        if (username !== undefined) {
            formData.set('username', username)
        }

        if (password !== undefined) {
            formData.set('password', password)
        }

        return {
            formData: vi.fn().mockResolvedValue(formData)
        }
    }

    const createCookies = () => ({
        set: vi.fn()
    })

    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('returns error when username is empty', async () => {
        const result = await actions.register({
            request: createRequest('', 'password123'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                usernameError: {
                    username: '',
                    error: 'Pole nie może być puste'
                }
            }
        })

        expect(db.user.findUnique).not.toHaveBeenCalled()
    })

    it('returns error when password is empty', async () => {
        const result = await actions.register({
            request: createRequest('john', ''),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                passwordError: {
                    username: 'john',
                    error: 'Pole nie może być puste'
                }
            }
        })

        expect(db.user.findUnique).not.toHaveBeenCalled()
    })

    it('returns error when username is already taken', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue({
            id: 'existing-user',
            username: 'john'
        } as any)

        const result = await actions.register({
            request: createRequest('john', 'password123'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                usernameError: {
                    username: 'john',
                    error: 'Nazwa uzytkownika jest zajeta'
                }
            }
        })

        expect(db.user.create).not.toHaveBeenCalled()
        expect(bcrypt.hash).not.toHaveBeenCalled()
    })

    it('returns error when password is shorter than 8 characters', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        const result = await actions.register({
            request: createRequest('john', '1234567'),
            cookies: createCookies()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                passwordError: {
                    username: 'john',
                    error: 'Haslo musi miec min 8 znakow'
                }
            }
        })

        expect(bcrypt.hash).not.toHaveBeenCalled()
        expect(db.user.create).not.toHaveBeenCalled()
    })

    it('registers user successfully', async () => {
        vi.mocked(db.user.findUnique).mockResolvedValue(null)

        vi.mocked(bcrypt.hash).mockResolvedValue(
            'hashed-password' as never
        )

        vi.mocked(db.user.create).mockResolvedValue({
            id: 'user-123',
            username: 'john',
            password_hash: 'hashed-password'
        } as any)

        vi.mocked(db.session.create).mockResolvedValue({
            id: 'session-123'
        } as any)

        const cookies = createCookies()

        await expect(
            actions.register({
                request: createRequest('john', 'password123'),
                cookies
            } as any)
        ).rejects.toMatchObject({
            status: 300,
            location: '/'
        })

        expect(db.user.findUnique).toHaveBeenCalledWith({
            where: {
                username: 'john'
            }
        })

        expect(bcrypt.hash).toHaveBeenCalledWith(
            'password123',
            12
        )

        expect(db.user.create).toHaveBeenCalledWith({
            data: {
                username: 'john',
                password_hash: 'hashed-password'
            }
        })

        expect(db.session.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                userId: 'user-123',
                session_hash: expect.any(String)
            })
        })

        expect(cookies.set).toHaveBeenCalledWith(
            'session',
            expect.any(String),
            {
                path: '/',
                secure: true,
                maxAge: 60 * 60 * 24 * 30
            }
        )
    })
})