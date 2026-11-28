export type ScoreSummary = {
    count: number
    mean: number
    median: number
    max: number
    min: number
}

export function summarizeScores(scores: number[]): ScoreSummary | null {
    if (scores.length === 0) return null

    const sorted = [...scores].sort((a, b) => b - a)
    const count = sorted.length
    const mean = sorted.reduce((sum, score) => sum + score, 0) / count
    const middle = Math.floor(count / 2)
    const median = count % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2

    return {
        count,
        mean,
        median,
        max: sorted[0],
        min: sorted[count - 1]
    }
}
