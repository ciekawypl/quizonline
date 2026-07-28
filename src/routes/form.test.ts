import { describe, expect, it } from 'vitest'
import { actions } from './+page.server'

describe('default action', () => {
    const createRequest = (room?: string) => {
        const formData = new FormData()

        if (room !== undefined) {
            formData.set('room', room)
        }

        return {
            formData: async () => formData
        }
    }

    it('returns error when room is missing', async () => {
        const result = await actions.default({
            request: createRequest()
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                error: 'Pole nie może być puste'
            }
        })
    })

    it('returns error when room is empty', async () => {
        const result = await actions.default({
            request: createRequest('')
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                error: 'Pole nie może być puste'
            }
        })
    })

    it('returns error when room contains only spaces', async () => {
        const result = await actions.default({
            request: createRequest('   ')
        } as any)

        expect(result).toEqual({
            status: 400,
            data: {
                error: 'Pole nie może być puste'
            }
        })
    })

    it('redirects to room when room is valid', async () => {
        await expect(
            actions.default({
                request: createRequest('abc123')
            } as any)
        ).rejects.toMatchObject({
            status: 300,
            location: '/play/abc123'
        })
    })

    it('trims whitespace from room', async () => {
        await expect(
            actions.default({
                request: createRequest('  abc123  ')
            } as any)
        ).rejects.toMatchObject({
            status: 300,
            location: '/play/abc123'
        })
    })
})