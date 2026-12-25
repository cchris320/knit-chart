// 執行：node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../chart-core.js');

/** 由左到右照眼睛看的樣子寫一排，轉成編織順序。 */
const chartOf = (lines, options = {}) => {
    const cells = [...lines].reverse().map(l => [...l].reverse().map(Number));
    return K.createChart({ width: cells[0].length, height: cells.length, cells,
        palette: ['#ffffff', '#000000', '#cc0000', '#0000cc'].map((hex, i) => ({ hex, name: `C${i}` })), ...options });
};

test('圈織渡線跨過花樣接縫', () => {
    const floats = K.rowFloats(chartOf(['0100000000']), 0);
    assert.deepEqual(floats.filter(f => f.color === 1).map(f => f.length), [9]);
    assert.deepEqual(floats.filter(f => f.color === 0).map(f => f.length), [1]);
});

test('單片片織不接縫，算到兩側邊緣', () => {
    const chart = chartOf(['0100000000'], { mode: 'flat', repeats: { x: 1, y: 1 } });
    assert.deepEqual(K.rowFloats(chart, 0).filter(f => f.color === 1).map(f => f.length).sort(), [1, 8]);
    chart.repeats.x = 2;
    assert.deepEqual(K.rowFloats(chart, 0).filter(f => f.color === 1).map(f => f.length), [9]);
});

test('單色排沒有渡線', () => assert.deepEqual(K.rowFloats(chartOf(['1111']), 0), []));

test('夾線後每段都不超過上限，而且夾線數最少', () => {
    for (let max = 2; max <= 7; max++) {
        for (let length = 1; length <= 60; length++) {
            const points = K.catchPoints(length, max);
            const marks = [0, ...points, length + 1];
            for (let i = 1; i < marks.length; i++) assert.ok(marks[i] - marks[i - 1] - 1 <= max, `${length}/${max}`);
            assert.equal(points.length, Math.ceil((length + 1) / (max + 1)) - 1);
        }
    }
});

test('相鄰兩排的夾線位置錯開', () => {
    const { longFloats } = K.inspect(chartOf(['0000100000', '0000100000']));
    assert.equal(longFloats.length, 2);
    assert.notDeepEqual(longFloats[0].catches, longFloats[1].catches);
});

test('檢查：三色排、明度太近、最長渡線', () => {
    const report = K.inspect(chartOf(['0123', '0101']));
    assert.deepEqual(report.crowdedRows, [{ row: 1, count: 4 }]);
    assert.equal(report.longest, 3);
    const close = K.inspect(chartOf(['01'], { palette: [{ hex: '#cc3333', name: 'a' }, { hex: '#338833', name: 'b' }] }));
    assert.equal(close.lowContrast.length, 1);
});

test('圈織每圈由右往左；片織偶數排由左往右', () => {
    const lines = ['0011', '0001'];
    const text = (chart, n) => K.rowInstruction(chart, n).runs.map(r => `${r.color}x${r.count}`).join(' ');
    assert.equal(text(chartOf(lines), 1), '1x1 0x3');
    assert.equal(text(chartOf(lines), 2), '1x2 0x2');
    const flat = chartOf(lines, { mode: 'flat' });
    assert.equal(text(flat, 1), '1x1 0x3');
    assert.equal(text(flat, 2), '0x2 1x2');
});

test('片織奇數排花樣，第二次重複時正反面對調', () => {
    const chart = chartOf(['001'], { mode: 'flat', repeats: { x: 1, y: 2 } });
    assert.equal(K.rowInstruction(chart, 1).wrongSide, false);
    assert.equal(K.rowInstruction(chart, 2).wrongSide, true);
    assert.equal(K.rowInstruction(chart, 2).row, 0);
    assert.match(K.writtenInstructions(chart), /第 2 排（反面，上針）：C0 2、C1 1/);
});

test('起針數是花樣倍數加邊針，並夾住目標尺寸', () => {
    const options = K.castOnOptions(50, 22, 20);
    assert.deepEqual(options.map(o => o.stitches), [100, 120]);
    assert.ok(options[0].cm <= 50 && options[1].cm > 50);
    assert.deepEqual(K.castOnOptions(50, 22, 20, 2).map(o => o.stitches), [102, 122]);
    assert.deepEqual(K.castOnOptions(5, 22, 20).map(o => o.repeats), [1]);
});

test('用線量：各色加總等於試織片換算的總量', () => {
    const chart = chartOf(['0001'], { repeats: { x: 10, y: 5 } });
    const grams = K.yarnEstimate(chart, 10, 100, 20);
    assert.ok(Math.abs(grams.reduce((a, b) => a + b) - 200 * 0.1 * 1.2) < 1e-9);
    assert.ok(Math.abs(grams[0] / grams[1] - 3) < 1e-9);
});

function picture(width, height, color) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4);
    return { width, height, data };
}

test('圖片轉換依密度補足排數，方向不顛倒', () => {
    const gauge = { stitches: 20, rows: 30 };
    const image = picture(100, 100, (x, y) => x < 25 && y < 25 ? [200, 0, 0] : [255, 255, 255]);
    const result = K.imageToChart(image, { stitches: 20, colors: 2, gauge });
    assert.equal(result.height, 30);
    assert.equal(result.palette[0].hex, '#ffffff');
    assert.equal(result.cells[29][19], 1, '圖片左上角應在最高排、最左針');
    assert.equal(result.cells[0][0], 0);
});

test('每排限兩色時，任何一排都不超過兩色', () => {
    const colors = [[255, 255, 255], [0, 0, 0], [220, 0, 0], [0, 0, 220]];
    const image = picture(80, 80, (x, y) => colors[(Math.floor(x / 10) + Math.floor(y / 20)) % 4]);
    const options = { stitches: 16, colors: 4, gauge: { stitches: 20, rows: 20 } };
    assert.ok(K.imageToChart(image, options).cells.every(row => new Set(row).size <= 2));
    assert.ok(K.imageToChart(image, { ...options, twoPerRow: false }).cells.some(row => new Set(row).size > 2));
});

test('純色圖片不會硬湊出多種顏色', () => {
    const result = K.imageToChart(picture(10, 10, () => [10, 120, 60]), { stitches: 5, colors: 4, gauge: { stitches: 1, rows: 1 } });
    assert.equal(result.palette.length, 1);
});

test('存檔往返不變，壞檔明確拒絕', () => {
    const chart = chartOf(['0123', '3210'], { mode: 'flat', progress: 3 });
    assert.deepEqual(K.parseChart(JSON.parse(JSON.stringify(chart))), chart);
    for (const bad of [null, {}, { ...chart, width: 9 }, { ...chart, cells: [[9, 0, 0, 0], [0, 0, 0, 0]] }, { ...chart, palette: [{ hex: 'red' }] }]) {
        assert.throws(() => K.parseChart(bad), /織圖檔/);
    }
});

test('編輯：填滿、平移、鏡射、刪色、改尺寸', () => {
    const chart = chartOf(['010', '010']);
    assert.deepEqual(K.floodFill(chart, 0, 0, 2), [[2, 1, 0], [2, 1, 0]]);
    assert.deepEqual(K.shift(chart, 0, 1), [[0, 0, 1], [0, 0, 1]]);
    assert.deepEqual(K.shift({ ...chart, cells: K.shift(chart, 1, 1) }, -1, -1), chart.cells);
    assert.deepEqual(K.removeColor(chartOf(['012']), 1).cells, [[1, 0, 0]]);
    assert.deepEqual(K.resize(chart, 4, 1).cells, [[0, 1, 0, 0]]);
});

test('內建花樣：格子完整、每排最多兩色、渡線不超過 7 針', () => {
    for (const motif of K.motifs) {
        const width = motif.cells[0].length;
        assert.ok(motif.cells.every(row => row.length === width && row.every(Number.isInteger)), motif.name);
        const chart = K.createChart({ width, height: motif.cells.length, cells: motif.cells,
            palette: [{ hex: '#ffffff', name: 'a' }, { hex: '#000000', name: 'b' }, { hex: '#880000', name: 'c' }] });
        const report = K.inspect(chart);
        assert.equal(report.crowdedRows.length, 0, motif.name);
        assert.ok(report.longest <= 7, `${motif.name} 最長 ${report.longest}`);
    }
});

test('片織邊針分到兩側並計入總針數；圈織不算邊針', () => {
    const flat = chartOf(['01'], { mode: 'flat', edge: 3, repeats: { x: 4, y: 2 } });
    assert.equal(K.measure(flat).stitches, 11);
    const ends = n => { const r = K.rowInstruction(flat, n); return [r.before, r.after]; };
    assert.deepEqual(ends(1), [2, 1]);
    assert.deepEqual(ends(2), [1, 2]);
    assert.match(K.writtenInstructions(flat), /邊針合計 3 針/);
    assert.equal(K.measure({ ...flat, mode: 'round' }).stitches, 8);
});

test('指定毛線色時只用那些顏色，並保留色名', () => {
    const image = picture(40, 40, x => x < 20 ? [250, 40, 30] : [240, 240, 235]);
    const yarn = [{ hex: '#23344a', name: '深藍' }, { hex: '#a3262a', name: '紅' }, { hex: '#f3efe6', name: '米白' }];
    const { palette } = K.imageToChart(image, { stitches: 10, colors: 2, gauge: { stitches: 20, rows: 20 }, palette: yarn });
    assert.deepEqual(palette.map(c => c.name).sort(), ['紅', '米白'].sort());
});

test('提高對比能分開原本混在一起的灰階', () => {
    const image = picture(40, 40, x => x < 20 ? [120, 120, 120] : [136, 136, 136]);
    const spread = contrast => {
        const { palette } = K.imageToChart(image, { stitches: 10, colors: 2, gauge: { stitches: 20, rows: 20 }, contrast });
        const levels = palette.map(c => parseInt(c.hex.slice(1, 3), 16));
        return Math.max(...levels) - Math.min(...levels);
    };
    assert.ok(spread(100) > spread(0) * 2);
});

test('最大尺寸、8 色的圖片能在合理時間內轉完', () => {
    const image = picture(400, 500, (x, y) => [x * 255 / 400, y * 255 / 500, (x * y) % 256]);
    const start = performance.now();
    const result = K.imageToChart(image, { stitches: 200, colors: 8, gauge: { stitches: 20, rows: 24 } });
    assert.deepEqual([result.width, result.height], [200, 300]);
    assert.ok(performance.now() - start < 5000);
});

test('語音指令：接受同音字，聊天內容不觸發', () => {
    const cases = { next: ['下一圈', '下一排。', '好，下一圈', '下一拳', '織完了'], back: ['上一圈', '上一牌'],
        repeat: ['再唸一次', '再念一次', '再說一次'], stop: ['停止聆聽'] };
    for (const [name, list] of Object.entries(cases)) for (const text of list) assert.equal(K.parseCommand(text), name, text);
    for (const text of ['', '我織到下一圈再休息', '下一圈要換線嗎', '下一', '紅 3 針', '等一下']) assert.equal(K.parseCommand(text), null, text);
    assert.equal(K.parseCommand('紅 3 針 下一圈', true), 'next');
    assert.equal(K.parseCommand('紅 3 針 下一圈', false), null);
});

test('朗讀內容不會被自己的麥克風聽成指令', () => {
    for (const motif of K.motifs) {
        for (const mode of ['round', 'flat']) {
            const chart = K.createChart({ width: motif.cells[0].length, height: motif.cells.length, cells: motif.cells, mode, edge: 3,
                palette: [{ hex: '#ffffff', name: '米白' }, { hex: '#a00000', name: '紅' }, { hex: '#000080', name: '色 3' }] });
            for (let n = 1; n <= chart.height * 2; n++) {
                const phrases = K.spokenRow({ ...chart, repeats: { x: 6, y: 2 } }, n);
                for (let i = 1; i <= phrases.length; i++) assert.equal(K.parseCommand(phrases.slice(0, i).join('，'), true), null, phrases.join('，'));
            }
        }
    }
});

test('朗讀內容：針數加總正確、反面與夾線說清楚', () => {
    const chart = chartOf(['0000100000'], { repeats: { x: 3, y: 2 }, palette: [{ hex: '#ffffff', name: '白' }, { hex: '#000000', name: '色 2' }] });
    const phrases = K.spokenRow(chart, 1);
    assert.deepEqual(phrases.slice(0, 5), ['第 1 圈', '白 5 針', '色 2，1 針', '白 4 針', '這組共織 3 次']);
    assert.match(phrases[5], /^第 \d+ 針，夾色 2$/);
    assert.match(K.spokenRow({ ...chart, mode: 'flat' }, 2)[0], /反面/);
    assert.deepEqual(K.spokenRow(chartOf(['111']), 1), ['第 1 圈', '整圈都是C1']);
});

test('片織時線停在另一側會提醒，圈織不會', () => {
    const flat = motif => { const m = K.motifs.find(x => x.name === motif); return K.createChart({ width: m.cells[0].length, height: m.cells.length, cells: m.cells, mode: 'flat', repeats: { x: 4, y: 3 }, palette: ['#ffffff', '#aa0000', '#0000aa'].map((hex, i) => ({ hex, name: `C${i}` })) }); };
    assert.deepEqual(K.inspect(flat('小點')).misplaced.map(m => [m.color, m.from, m.to]), [[1, 1, 3]]);
    for (const name of ['階梯', '方塊', '直條']) assert.deepEqual(K.inspect(flat(name)).misplaced, [], name);
    assert.deepEqual(K.inspect({ ...flat('小點'), mode: 'round' }).misplaced, []);
});
