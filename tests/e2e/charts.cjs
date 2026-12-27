const { launch } = require('./launch.cjs');
const base = process.env.BASE_URL || 'http://localhost:3000'
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
(async () => {
  const b = await launch();
  for (const [w, h, theme] of [[1440, 900, 'dark'], [390, 844, 'light']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript((t) => { if (!sessionStorage.getItem('init')) { localStorage.clear(); sessionStorage.setItem('init', '1') } localStorage.setItem('northstar-careos-session', 'physician'); localStorage.setItem('northstar-careos-department', 'ward'); localStorage.setItem('northstar-theme', t) }, theme);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
    await p.goto(base + '/patients', { waitUntil: 'networkidle' });
    await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
    await p.getByText('Ethan Brooks').first().click(); await p.getByRole('tab', { name: 'Charts' }).waitFor({ timeout: 10000 });
    await p.getByRole('tab', { name: 'Charts' }).click(); await p.locator('.trend-card').first().waitFor({ timeout: 10000 });
    assert(await p.locator('.trend-card').count() === 6, 'six vital-sign trend charts');
    assert(await p.locator('.trend-toolbar').getByRole('button', { name: /Ward round/ }).count() === 1, 'context filter offers Ward round');
    await p.locator('.trend-card').first().screenshot({ path: `trend-${theme}.png` });
    const svg = p.locator('.trend-card svg').first(); const bb = await svg.boundingBox();
    await p.mouse.move(bb.x + bb.width * 0.5, bb.y + bb.height / 2); await p.waitForTimeout(150);
    assert(await p.locator('.trend-tip').count() === 1, 'hover shows tooltip');
    await p.locator('.trend-toolbar').getByRole('button', { name: /Triage/ }).click();
    assert(await p.locator('.trend-card').first().locator('rect[width="9"]').count() === 1, 'triage filter shows the triage reading');
    await p.locator('.trend-toolbar').getByRole('button', { name: 'All' }).click();
    if (w > 700) await p.locator('.patient-drawer').screenshot({ path: `charts-vitals-${theme}.png` });
    // record ward-round observations
    assert(await p.locator('.obs-context [aria-checked="true"]').innerText() === 'Ward round', 'physician defaults to ward round');
    const vals = { 'Heart rate': '88', 'Resp. rate': '18', 'SpO₂': '95', 'Systolic BP': '134', 'Diastolic BP': '78', 'Temperature': '36.8' };
    for (const [k, v] of Object.entries(vals)) await p.locator(`.obs-form label:has-text("${k}") input`).fill(v);
    await p.getByRole('button', { name: 'Save observations' }).click(); await p.waitForTimeout(300);
    assert((await p.locator('.data-table.compact tbody tr').first().innerText()).includes('Ward round'), 'new set tagged Ward round');

    await p.locator('.chart-switch').getByRole('tab', { name: 'Medications' }).click();
    assert(await p.locator('.mar-doses i').count() >= 10, 'medication chart shows doses by day');
    assert(await p.locator('.history-list li').count() >= 12, 'administration record lists doses');
    if (w > 700) await p.locator('.patient-drawer').screenshot({ path: `charts-meds-${theme}.png` });

    await p.locator('.chart-switch').getByRole('tab', { name: 'Procedures' }).click();
    assert(await p.getByText('Chest physiotherapy').count() === 1, 'procedure history lists physiotherapy');

    await p.locator('.chart-switch').getByRole('tab', { name: 'Investigations' }).click();
    assert(await p.getByText('Arterial blood gas').count() >= 1 && await p.getByText(/Hyperinflated lungs/).count() === 1, 'investigation history with results');
    await p.locator('.drawer-section .segmented').getByRole('button', { name: 'Imaging' }).click();
    assert(await p.getByText('Arterial blood gas').count() === 0, 'imaging filter');
    if (w > 700) await p.locator('.patient-drawer').screenshot({ path: `charts-inv-${theme}.png` });

    await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click();
    assert(await p.locator('.round-list li').count() === 4, 'rounds and nurse assessment listed');
    assert(await p.locator('.round-list li').first().locator('.round-obs').count() === 1, 'round shows that day\'s ward-round vitals');
    await p.locator('label:has-text("Assessment") textarea').fill('Ready for discharge.');
    await p.locator('label:has-text("Plan") textarea').first().fill('Discharge home with inhalers.');
    await p.getByRole('button', { name: 'Save ward round' }).click(); await p.waitForTimeout(300);
    assert(await p.locator('.round-list li').count() === 5, 'new round saved');
    if (w > 700) await p.locator('.patient-drawer').screenshot({ path: `charts-rounds-${theme}.png` });
    else await p.screenshot({ path: 'charts-mobile.png', fullPage: false });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert(!overflow, `no horizontal page scroll at ${w}`);
    console.log('errors', JSON.stringify(errs));
    await ctx.close();
  }
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
