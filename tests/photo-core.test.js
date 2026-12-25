const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../chart-core.js');
const Photo = require('../photo-core.js');

let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** 產生一張斜拍、有雜訊、針目紋理、光線不均、偏黃的織片照片。 */
function photograph(chart, { cols, rows, rowAt, colAt, noise = 18, wrong = [], light = 0.35 }) {
    const width = 640, height = 560;
    const corners = [{ x: 90, y: 60 }, { x: 560, y: 95 }, { x: 590, y: 0 }, { x: 60, y: 0 }];
    const tall = 500 * rows / cols * chart.gauge.stitches / chart.gauge.rows;
    corners[2].y = 80 + tall; corners[3].y = 70 + tall;
    const map = Photo.quadMap(corners);
    const image = { width, height: Math.ceil(Math.max(height, tall + 130)) };
    image.data = new Uint8ClampedArray(image.width * image.height * 4).fill(90);
    const rgb = chart.palette.map(c => [1, 3, 5].map(i => parseInt(c.hex.slice(i, i + 2), 16)));
    const fine = 9;
    for (let y = 0; y < rows * fine * 2; y++) for (let x = 0; x < cols * fine * 2; x++) {
        const u = x / (cols * fine * 2), v = y / (rows * fine * 2);
        const c = cols - 1 - Math.floor(u * cols), r = rows - 1 - Math.floor(v * rows);
        let k = chart.cells[(r + rowAt) % chart.height][(c + colAt) % chart.width];
        if (wrong.some(w => w[0] === r && w[1] === c)) k = k ? 0 : 1;
        const shade = (0.82 + 0.18 * Math.abs(Math.sin(u * cols * Math.PI))) * (1 - light * u);
        const p = map(u, v);
        const at = (Math.round(p.y) * width + Math.round(p.x)) * 4;
        [1, 0.93, 0.78].forEach((tint, q) => { image.data[at + q] = rgb[k][q] * shade * tint + (random() - 0.5) * 2 * noise; });
    }
    return { image, corners };
}
const chartFor = motif => K.createChart({
    width: motif.cells[0].length, height: motif.cells.length, cells: motif.cells,
    palette: [{ hex: '#f3efe6', name: '米白' }, { hex: '#a3262a', name: '紅' }, { hex: '#23344a', name: '深藍' }]
});

test('斜拍、偏色、光線不均時仍找到正確的排', () => {
    for (const motif of K.motifs) {
        const chart = chartFor(motif);
        for (let i = 0; i < 4; i++) {
            const cols = Math.max(12, chart.width), rows = 12 + i * 3;
            const rowAt = Math.floor(random() * chart.height), colAt = Math.floor(random() * chart.width);
            const { image, corners } = photograph(chart, { cols, rows, rowAt, colAt });
            const result = Photo.match(image, corners, cols, chart);
            assert.ok(result.ok, `${motif.name} 分數 ${result.score.toFixed(2)}`);
            assert.ok(result.tops.includes((rowAt + rows - 1) % chart.height), `${motif.name} rows=${rows} 找到 ${result.rows} 排`);
        }
    }
});

test('抓得出織錯色的針，沒錯的不誤報', () => {
    const chart = chartFor(K.motifs.find(m => m.name === '菱格'));
    const base = { cols: 16, rows: 16, rowAt: 2, colAt: 3 };
    const clean = photograph(chart, base);
    assert.equal(Photo.match(clean.image, clean.corners, 16, chart).mismatches.length, 0);
    const bad = photograph(chart, { ...base, wrong: [[5, 4], [11, 9]] });
    const { mismatches } = Photo.match(bad.image, bad.corners, 16, chart);
    assert.deepEqual(mismatches.map(m => [m.y, m.x]), [[5, 4], [11, 9]]);
});

test('不是這個花樣的照片會說對不起來', () => {
    const star = chartFor(K.motifs.find(m => m.name === '八瓣星'));
    for (const motif of K.motifs.filter(m => m.name !== '八瓣星')) {
        const { image, corners } = photograph(chartFor(motif), { cols: 20, rows: 20, rowAt: 0, colAt: 0 });
        const result = Photo.match(image, corners, 20, star);
        assert.ok(!result.ok, `${motif.name} 分數 ${result.score.toFixed(2)}`);
    }
});

test('大張圖片織圖也能在幾秒內比完', () => {
    const cells = Array.from({ length: 120 }, (_, r) => Array.from({ length: 100 }, (_, c) => Math.hypot(r - 60, c - 50) % 23 < 9 ? 1 : 0));
    const chart = K.createChart({ width: 100, height: 120, cells });
    const { image, corners } = photograph(chart, { cols: 40, rows: 40, rowAt: 30, colAt: 20 });
    const start = performance.now();
    const result = Photo.match(image, corners, 40, chart);
    assert.ok(result.tops.includes(69), `找到 ${result.topRow}`);
    assert.ok(performance.now() - start < 8000);
});

test('四個角拉歪半針，仍多半能自動對回來', () => {
    let hit = 0, total = 0;
    for (const motif of K.motifs) for (let i = 0; i < 2; i++) {
        const chart = chartFor(motif);
        const cols = Math.max(16, chart.width), rows = 16, rowAt = Math.floor(random() * chart.height);
        const { image, corners } = photograph(chart, { cols, rows, rowAt, colAt: 1 });
        const half = 470 / cols / 2;
        const off = corners.map(p => ({ x: p.x + (random() * 2 - 1) * half, y: p.y + (random() * 2 - 1) * half }));
        const result = Photo.match(image, off, cols, chart);
        total++;
        if (result.ok && result.tops.includes((rowAt + rows - 1) % chart.height)) hit++;
    }
    assert.ok(hit / total >= 0.85, `${hit}/${total}`);
});
