/** Joins two people's changes to the same record, so saving never silently throws away someone else's work. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Same text for the same content, whatever the order of the keys (the database keeps its own order). */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : stable(item)).join(',')}]`
  if (isObject(value)) return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

/** Counters both people may have moved: both moves count (two pharmacists dispensing from the same stock). */
const COUNTERS = new Set(['stock', 'occupied'])
/** What identifies an entry of a list inside a record: timeline events have ids, observations and payments a time, allergies are their own text. */
const keyOf = (item: Json) => typeof item === 'string' ? `text:${item}` : isObject(item) ? (typeof item.id === 'string' ? `id:${item.id}` : typeof item.at === 'string' ? `at:${item.at}` : null) : null
const keyed = (list: Json[]) => { const keys = list.map(keyOf); return keys.every((key) => key !== null) && new Set(keys).size === keys.length }

/** "No known allergies" and "Not yet recorded" stand for no allergy: never next to a real one. */
const NO_ALLERGY = /no known|not yet/i
/** Two people recorded allergies at the same time (say "Penicillin" and "No known allergies"): the real allergy is kept, the placeholder goes. */
function allergyList(list: Json[]): Json[] {
  const real = list.filter((item) => typeof item !== 'string' || !NO_ALLERGY.test(item))
  if (real.length) return real
  const none = list.filter((item) => typeof item === 'string' && /no known/i.test(item))
  return none.length ? none.slice(0, 1) : list
}

/** `base` is the copy both started from. Where both changed the very same field, mine (the later save) stands. */
export function merge3(base: Json | undefined, mine: Json | undefined, theirs: Json | undefined, name = ''): Json | undefined {
  const [b, m, t] = [base, mine, theirs].map((value) => value === undefined ? undefined : stable(value))
  if (m === t || b === t) return mine
  if (b === m) return theirs
  if (COUNTERS.has(name) && typeof base === 'number' && typeof mine === 'number' && typeof theirs === 'number') return Math.max(0, mine + theirs - base)
  if (isObject(mine) && isObject(theirs)) {
    const from = isObject(base) ? base : {}
    const out: Record<string, Json> = {}
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const value = merge3(from[key], mine[key], theirs[key], key)
      if (value !== undefined) out[key] = value
    }
    return out
  }
  if (Array.isArray(mine) && Array.isArray(theirs) && keyed(mine) && keyed(theirs)) {
    const from = new Map((Array.isArray(base) ? base : []).map((item) => [keyOf(item), item]))
    const other = new Map(theirs.map((item) => [keyOf(item), item]))
    const own = new Set(mine.map(keyOf))
    // Mine, without what they removed; then what they added goes where they put it (start or end).
    const kept = mine.flatMap((item) => {
      const key = keyOf(item)
      if (other.has(key)) return [merge3(from.get(key), item, other.get(key)) as Json]
      return from.has(key) && stable(from.get(key)) === stable(item) ? [] : [item]
    })
    const added = theirs.filter((item) => !own.has(keyOf(item)) && !(from.has(keyOf(item)) && stable(from.get(keyOf(item))) === stable(item)))
    const firstShared = theirs.findIndex((item) => own.has(keyOf(item)))
    const before = firstShared < 0 ? added : added.filter((item) => theirs.indexOf(item) < firstShared)
    const joined = [...before, ...kept, ...added.filter((item) => !before.includes(item))]
    return name === 'allergies' ? allergyList(joined) : joined
  }
  return mine
}
