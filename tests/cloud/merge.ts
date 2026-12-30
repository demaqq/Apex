/** Two people change the same record: what the shared system keeps. Run with bun. */
import { merge3, type Json } from '../../src/lib/merge'
import { noKnownAllergies } from '../../src/lib/clinical'
let failed = 0
const check = (what: string, base: Json | undefined, mine: Json, theirs: Json, want: Json) => {
  const got = JSON.stringify(merge3(base, mine, theirs)); const ok = got === JSON.stringify(want)
  console.log(ok ? 'ok -' : 'FAIL -', what, ok ? '' : `\n  got  ${got}\n  want ${JSON.stringify(want)}`); if (!ok) failed++
}
check('different fields are both kept', { a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 }, { a: 2, b: 3 })
check('the same field: the change being saved now wins', { a: 1 }, { a: 2 }, { a: 3 }, { a: 2 })
check('two medicines handed out from the same stock are both counted', { stock: 10 }, { stock: 8 }, { stock: 7 }, { stock: 5 })
check('a field one person cleared stays cleared', { a: 1, b: 1 }, { b: 1 }, { a: 1, b: 2 }, { b: 2 })
const one = { id: '1', t: 'x' }; const two = { id: '2', t: 'y' }; const three = { id: '3', t: 'z' }
const both = merge3({ list: [one] }, { list: [two, one] }, { list: [three, one] }) as { list: Array<{ id: string }> }
const ids = both.list.map((item) => item.id).sort().join()
console.log(ids === '1,2,3' ? 'ok - entries both people added are kept' : (failed++, `FAIL - lists: ${ids}`))
check('an entry one person removed stays removed', { list: [one, two] }, { list: [two] }, { list: [one, two] }, { list: [two] })
check('changes inside the same entry are joined', { list: [{ id: '1', t: 'x', u: 'x' }] }, { list: [{ id: '1', t: 'n', u: 'x' }] }, { list: [{ id: '1', t: 'x', u: 'n' }] }, { list: [{ id: '1', t: 'n', u: 'n' }] })
check('a real allergy recorded at the same time as "no known allergies" is kept, alone', { allergies: ['Not yet recorded'] }, { allergies: ['No known allergies'] }, { allergies: ['Penicillin'] }, { allergies: ['Penicillin'] })
check('and the other way round', { allergies: ['Not yet recorded'] }, { allergies: ['Penicillin'] }, { allergies: ['No known allergies'] }, { allergies: ['Penicillin'] })
check('two real allergies recorded at once are both kept', { allergies: ['Not yet recorded'] }, { allergies: ['Penicillin'] }, { allergies: ['Sulfa drugs'] }, { allergies: ['Sulfa drugs', 'Penicillin'] })
check('"no known allergies" replaces "not yet recorded"', { allergies: [] }, { allergies: ['Not yet recorded'] }, { allergies: ['No known allergies'] }, { allergies: ['No known allergies'] })
if (failed) process.exit(1)
// What the screens make of such a list: the allergy banner shows unless every entry says "no known allergies".
for (const [list, want] of [[['No known allergies'], true], [['No known allergies', 'Penicillin'], false], [['Not yet recorded'], false], [[], false]] as const) {
  const ok = noKnownAllergies([...list]) === want; console.log(ok ? 'ok -' : 'FAIL -', `allergy banner for ${JSON.stringify(list)}`); if (!ok) process.exit(1)
}
