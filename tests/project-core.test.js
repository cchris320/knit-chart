const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../chart-core.js');
const P = require('../project-core.js');

const chartFor = (motif, gauge = { stitches: 22, rows: 26 }) => K.createChart({
    width: motif.cells[0].length, height: motif.cells.length, cells: motif.cells, gauge,
    palette: ['#ffffff', '#990000', '#000099'].map((hex, i) => ({ hex, name: ['米白', '紅', '藍'][i] }))
});
const everyPlan = check => {
    for (const motif of K.motifs) for (const t of P.TEMPLATES) for (const st of [16, 21, 22, 28, 33]) {
        const chart = chartFor(motif, { stitches: st, rows: Math.round(st * 1.2) });
        check(P.build(chart, P.defaults(t.id)), chart, `${motif.name}/${t.name}/${st}`);
    }
};

/** 把文字指示實際「織」一遍，回傳用掉與留下的針數。 */
function work(text, stitches) {
    if (/^整圈都織二併針/.test(text)) return [stitches, stitches / 2];
    if (/^整[圈排]|整[圈排]織|整[圈排]織上針/.test(text)) return [stitches, stitches + (/加 1 針/.test(text) ? 1 : 0)];
    const start = /^先織一次二併針/.test(text) ? 1 : 0;
    const times = Number(text.match(/這樣織 (\d+) 次/)[1]);
    const knit = Number(text.match(/下針 (\d+) 針、/)?.[1] || 0);
    const purl = Number(text.match(/上針 (\d+) 針/)?.[1] || 0);
    const together = /二併針 1 次/.test(text) ? 1 : 0;
    const rest = Number(text.match(/剩下 (\d+) 針/)?.[1] || 0);
    // 開頭先併的那 1 針就是羅紋的第 1 針
    return [(knit + purl + together * 2) * times + rest + start, (knit + purl + together) * times + rest];
}

test('照文字一圈一圈織，每圈針數都接得上，沒有多也沒有少', () => {
    everyPlan((plan, chart, label) => {
        let on = plan.castOn;
        for (const step of plan.steps) {
            if (step.kind === 'action') continue;
            if (step.kind === 'chart') { assert.equal(on, plan.body, label); continue; }
            const [used, left] = work(step.text, on);
            assert.equal(used, on, `${label} ${step.section} ${step.index}：${step.text}（針上 ${on}）`);
            on = left;
        }
        if (plan.type.shape === 'hat') {
            assert.ok(on >= 6 && on <= 10, `${label} 帽頂剩 ${on}`);
            assert.match(plan.steps.find(s => s.section === '收帽頂').text, new RegExp(`剩下的 ${on} 針`));
        }
    });
});

test('花樣針數是整數倍，片織從正面開始', () => {
    everyPlan((plan, chart, label) => {
        assert.equal((plan.body - plan.edge) % chart.width, 0, label);
        const rowsBefore = plan.steps.filter(s => s.kind !== 'action').findIndex(s => s.kind === 'chart');
        if (plan.flat) assert.equal(rowsBefore % 2, 0, label);
        const numbers = plan.steps.filter(s => s.kind === 'chart').map(s => s.chartNumber);
        assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
        assert.equal(numbers.length, plan.repeatY * chart.height);
    });
});

test('尺寸偏差大時一定有提醒', () => {
    everyPlan((plan, chart, label) => {
        const off = Math.abs(plan.size.around - plan.wanted) / plan.wanted > 0.08;
        assert.equal(plan.warnings.some(w => w.includes('只能湊到')), off, label);
    });
    const tall = K.createChart({ width: 10, height: 80 });
    assert.ok(P.build(tall, P.defaults('hat')).warnings.some(w => w.includes('比想要的高')));
});

test('標準毛帽的數字合理', () => {
    const plan = P.build(chartFor(K.motifs[0]), P.defaults('hat'));
    assert.equal(plan.castOn, 112);
    assert.equal(plan.wedges, 8);
    assert.ok(Math.abs(plan.size.height - 21) < 1);
});

test('各色針數加總等於整件的針數；腕套算兩只', () => {
    const chart = chartFor(K.motifs[0]);
    const total = id => {
        const plan = P.build(chart, P.defaults(id));
        const steps = plan.steps.filter(s => s.kind !== 'action').reduce((n, s) => n + s.worked, 0);
        assert.equal(P.colorCounts(chart, plan).reduce((a, b) => a + b), steps * (plan.type.pair ? 2 : 1), id);
    };
    P.TEMPLATES.forEach(t => total(t.id));
});

test('朗讀內容不會被聽成語音指令', () => {
    for (const t of P.TEMPLATES) {
        const chart = { ...chartFor(K.motifs[4]), project: P.defaults(t.id) };
        const plan = P.build(chart);
        for (const step of plan.steps) {
            const phrases = P.spokenStep(chart, plan, step);
            phrases.forEach((_, i) => assert.equal(K.parseCommand(phrases.slice(0, i + 1).join('，'), true), null, phrases.join()));
        }
    }
});

test('不認得的成品類型回傳 null，不會當掉', () => {
    assert.equal(P.build(chartFor(K.motifs[0]), { type: '沙發' }), null);
    assert.equal(P.build(chartFor(K.motifs[0])), null);
});

test('平均加減針：用掉的針數和結果都對，間隔最多差 1 針', () => {
    for (let n = 10; n <= 200; n += 7) for (let change = -60; change <= 60; change++) {
        const plan = P.spread(n, change);
        if (!plan) { assert.ok(!change || (change < 0 ? n < -change * 2 : n < change)); continue; }
        const used = plan.groups.reduce((s, g) => s + g.times * (g.knit + (plan.add ? 0 : 2)), 0);
        const left = plan.groups.reduce((s, g) => s + g.times * (g.knit + 1), 0);
        assert.deepEqual([used, left], [n, n + change]);
        assert.ok(Math.max(...plan.groups.map(g => g.knit)) - Math.min(...plan.groups.map(g => g.knit)) <= 1);
    }
});

test('密度換算保留尺寸並對上花樣倍數；球數無條件進位', () => {
    const r = P.convertGauge(100, 20, 24, 8, 2);
    assert.equal(r.exact, 120);
    assert.equal((r.rounded - 2) % 8, 0);
    assert.ok(Math.abs(r.actualCm - r.cm) <= 8 / 24 * 10 / 2 + 1e-9);
    assert.equal(P.balls(100, 50), 2);
    assert.equal(P.balls(101, 50), 3);
    assert.equal(P.balls(100, 50, 10), 3);
});
