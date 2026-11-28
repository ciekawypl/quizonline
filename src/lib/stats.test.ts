import { describe, expect, it } from 'vitest'
import { summarizeScores } from './stats'

describe('Statystyki wyników quizu (summarizeScores)', () => {
    it('zwraca null, gdy nikt nie wziął udziału w quizie', () => {
        expect(summarizeScores([])).toBeNull()
    })

    it('dla jednego uczestnika wszystkie miary są równe jego wynikowi', () => {
        expect(summarizeScores([80])).toEqual({ count: 1, mean: 80, median: 80, max: 80, min: 80 })
    })

    it('liczy średni, najwyższy i najniższy wynik', () => {
        const summary = summarizeScores([100, 50, 0])

        expect(summary).toMatchObject({ count: 3, mean: 50, max: 100, min: 0 })
    })

    it('mediana dla nieparzystej liczby wyników to wartość środkowa', () => {
        // średnia wynosi tu 63,(3), więc test odróżnia medianę od średniej
        expect(summarizeScores([100, 90, 0])?.median).toBe(90)
    })

    it('mediana dla parzystej liczby wyników to średnia dwóch środkowych wartości', () => {
        // posortowane: 100, 100, 50, 0 -> mediana (100 + 50) / 2 = 75, średnia = 62,5
        expect(summarizeScores([100, 100, 50, 0])?.median).toBe(75)
    })

    it('kolejność wyników nie wpływa na statystyki', () => {
        expect(summarizeScores([0, 100, 50, 75])).toEqual(summarizeScores([100, 75, 50, 0]))
    })

    it('nie modyfikuje przekazanej tablicy wyników', () => {
        const scores = [0, 100, 50]

        summarizeScores(scores)

        expect(scores).toEqual([0, 100, 50])
    })
})
