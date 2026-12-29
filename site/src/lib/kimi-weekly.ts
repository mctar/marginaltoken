// OpenRouter, 29 Dec 2026, moonshotai/kimi-k3-20260715. USD per million tokens.
export const routes = [
  { name: 'Sail Research', tag: 'sail-research/fp4', input: 0.345, output: 16.58 },
  { name: 'Parasail FP4', tag: 'parasail/fp4', input: 3, output: 15 },
  { name: 'Parasail Fast', tag: 'parasail/fast', input: 4.5, output: 22.5 },
]

export function kimiBills(count: number, input: number, output: number) {
  if (![count, input, output].every(v => Number.isSafeInteger(v) && v > 0)
    || input + output > 1_048_576 || output > 943_718) return []
  return routes.map(route => {
    const read = count * input * route.input / 1e6
    const write = count * output * route.output / 1e6
    return { ...route, read, write, total: read + write }
  }).sort((a, b) => a.total - b.total)
}
