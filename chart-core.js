/* 棒針提花織圖的純邏輯，不碰 DOM。
 *
 * 座標一律照編織順序：row 0 是最底排（第 1 排），col 0 是最右針（正面的第 1 針）。
 * 畫面上由下往上、由右往左讀，跟一般織圖相同。
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ChartCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
    const MAX_WIDTH = 200;
    const MAX_HEIGHT = 300;
    const MAX_COLORS = 8;
    const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

    function createChart({ width = 24, height = 24, palette, ...rest } = {}) {
        return {
            version: 1,
            name: '未命名織圖',
            width, height,
            cells: Array.from({ length: height }, () => new Array(width).fill(0)),
            palette: palette || [{ hex: '#f3efe6', name: '米白' }, { hex: '#a3262a', name: '紅' }],
            mode: 'round',                    // round 圈織；flat 片織
            repeats: { x: 6, y: 1 },
            gauge: { stitches: 22, rows: 26 },   // 10 公分內的針數、排數
            maxFloat: 5,
            edge: 0,                          // 兩側合計的邊針，只用於片織
            progress: 0,
            project: null,                    // 成品設定，見 project-core.js
            note: '',
            ...rest
        };
    }

    /** 讀取存檔：缺的補預設，壞的直接拒絕，不默默修成別的圖。 */
    function parseChart(data) {
        const fail = why => { throw new Error(`這不是可用的織圖檔：${why}`); };
        if (!data || typeof data !== 'object' || data.version !== 1) fail('格式或版本不符');
        const { width, height, cells, palette } = data;
        if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) fail('針數超出範圍');
        if (!Number.isInteger(height) || height < 1 || height > MAX_HEIGHT) fail('排數超出範圍');
        if (!Array.isArray(palette) || !palette.length || palette.length > MAX_COLORS
            || !palette.every(c => /^#[0-9a-f]{6}$/i.test(c?.hex))) fail('色盤有誤');
        if (!Array.isArray(cells) || cells.length !== height
            || !cells.every(row => Array.isArray(row) && row.length === width
                && row.every(v => Number.isInteger(v) && v >= 0 && v < palette.length))) fail('格子內容有誤');
        const number = (v, fallback, low, high) => Number.isFinite(v) ? clamp(v, low, high) : fallback;
        const p = data.project;
        const project = p && typeof p.type === 'string' ? {
            type: p.type.slice(0, 20),
            around: number(p.around, 50, 5, 300), height: number(p.height, 20, 2, 200),
            rib: number(p.rib, 2, 0, 50), ease: number(p.ease, 0, 0, 40),
            main: Math.round(number(p.main, 0, 0, palette.length - 1)), repeatY: Math.round(number(p.repeatY, 0, 0, 50))
        } : null;
        return createChart({
            ...(typeof data.id === 'string' && /^[\w-]{1,40}$/.test(data.id) ? { id: data.id } : {}),
            project, note: String(data.note || '').slice(0, 5000),
            width, height,
            cells: cells.map(row => [...row]),
            palette: palette.map((c, i) => ({ hex: c.hex.toLowerCase(), name: String(c.name || `色 ${i + 1}`).slice(0, 20) })),
            name: String(data.name || '未命名織圖').slice(0, 60),
            mode: data.mode === 'flat' ? 'flat' : 'round',
            repeats: {
                x: Math.round(number(data.repeats?.x, 1, 1, 200)),
                y: Math.round(number(data.repeats?.y, 1, 1, 200))
            },
            gauge: { stitches: number(data.gauge?.stitches, 22, 4, 80), rows: number(data.gauge?.rows, 26, 4, 100) },
            maxFloat: Math.round(number(data.maxFloat, 5, 1, 20)),
            edge: Math.round(number(data.edge, 0, 0, 40)),
            progress: Math.round(number(data.progress, 0, 0, height * 200))
        });
    }

    /* ---------- 編輯 ---------- */

    function resize(chart, width, height) {
        width = clamp(Math.round(width), 1, MAX_WIDTH);
        height = clamp(Math.round(height), 1, MAX_HEIGHT);
        const cells = Array.from({ length: height }, (_, r) =>
            Array.from({ length: width }, (_, c) => chart.cells[r]?.[c] ?? 0));
        return { ...chart, width, height, cells };
    }

    function floodFill(chart, row, col, color) {
        const from = chart.cells[row][col];
        if (from === color) return chart.cells;
        const cells = chart.cells.map(r => [...r]);
        const stack = [[row, col]];
        while (stack.length) {
            const [r, c] = stack.pop();
            if (cells[r]?.[c] !== from) continue;
            cells[r][c] = color;
            stack.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]);
        }
        return cells;
    }

    /** 整張平移，超出的從另一側補回，用來調整花樣接縫。 */
    function shift(chart, rows, cols) {
        const { width: w, height: h } = chart;
        return Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) =>
            chart.cells[((r - rows) % h + h) % h][((c - cols) % w + w) % w]));
    }

    const mirror = chart => chart.cells.map(row => [...row].reverse());
    const flip = chart => [...chart.cells].reverse().map(row => [...row]);

    function removeColor(chart, index) {
        return {
            ...chart,
            project: chart.project && { ...chart.project, main: chart.project.main === index ? 0 : chart.project.main - (chart.project.main > index) },
            palette: chart.palette.filter((_, i) => i !== index),
            cells: chart.cells.map(row => row.map(v => v === index ? 0 : v > index ? v - 1 : v))
        };
    }

    /* ---------- 檢查 ---------- */

    /** 花樣左右是否相接：圈織一定相接，片織要重複兩次以上。 */
    const wraps = chart => chart.mode === 'round' || chart.repeats.x > 1;

    /**
     * 長渡線要夾線的針位（從渡線起點算第幾針，1 起算）。
     * 夾線後每一段都不超過 max；avoid 是前一排的夾線位置，盡量錯開，
     * 上下夾在同一針會在正面透出來。
     */
    function catchPoints(length, max, avoid = () => false) {
        const count = Math.ceil((length + 1) / (max + 1)) - 1;
        if (count <= 0) return [];
        const valid = points => [0, ...points, length + 1]
            .every((p, i, all) => !i || (p - all[i - 1] - 1 <= max && p > all[i - 1]));
        const even = Array.from({ length: count }, (_, i) => Math.round((i + 1) * (length + 1) / (count + 1)));
        const options = [0, 1, -1, 2, -2].map(d => even.map(p => p + d)).filter(valid);
        return options.find(points => !points.some(avoid)) || options[0] || even;
    }

    /** 一排裡某色兩次出現之間跨過的針數，就是背面渡線的長度。 */
    function rowFloats(chart, row) {
        const cells = chart.cells[row];
        const width = chart.width;
        const colors = [...new Set(cells)];
        if (colors.length < 2) return [];
        const floats = [];
        for (const color of colors) {
            const at = [];
            cells.forEach((v, c) => { if (v === color) at.push(c); });
            const add = (start, length) => { if (length > 0) floats.push({ row, color, start, length }); };
            for (let i = 1; i < at.length; i++) add(at[i - 1] + 1, at[i] - at[i - 1] - 1);
            const last = at[at.length - 1];
            if (wraps(chart)) {
                add((last + 1) % width, at[0] + width - last - 1);
            } else {
                add(0, at[0]);
                add(last + 1, width - last - 1);
            }
        }
        return floats;
    }

    function hexToLab(hex) {
        const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
        return rgbToLab(rgb);
    }
    function rgbToLab([r, g, b]) {
        const [lr, lg, lb] = [r, g, b].map(v => {
            v /= 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
        const x = f((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047);
        const y = f(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
        const z = f((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
        return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    }

    const MIN_LIGHTNESS_GAP = 20;

    /**
     * 片織時，線織完一排會停在那一側。下次再用若隔了偶數排，就得從另一側開始，
     * 線卻不在那裡。圈織沒有這個問題。
     */
    function misplacedYarns(chart) {
        if (chart.mode !== 'flat') return [];
        const main = chart.project && edgeOf(chart) ? chart.project.main : -1;      // 邊針每排都用主色
        const total = chart.height * Math.min(2, chart.repeats.y);
        const found = [];
        chart.palette.forEach((_, color) => {
            if (color === main) return;
            const rows = [];
            for (let r = 0; r < total; r++) if (chart.cells[r % chart.height].includes(color)) rows.push(r + 1);
            const at = rows.findIndex((r, i) => i && (r - rows[i - 1]) % 2 === 0);
            if (at > 0) found.push({ color, from: rows[at - 1], to: rows[at] });
        });
        return found;
    }

    function inspect(chart) {
        const longFloats = [];
        const crowdedRows = [];
        const pairs = new Map();
        let longest = 0;
        let previous = new Set();
        for (let row = 0; row < chart.height; row++) {
            const colors = [...new Set(chart.cells[row])].sort((a, b) => a - b);
            if (colors.length > 2) crowdedRows.push({ row, count: colors.length });
            colors.forEach((a, i) => colors.slice(i + 1).forEach(b => pairs.set(`${a},${b}`, [a, b])));
            const caught = new Set();
            for (const float of rowFloats(chart, row)) {
                longest = Math.max(longest, float.length);
                if (float.length <= chart.maxFloat) continue;
                const column = p => (float.start + p - 1) % chart.width;
                const catches = catchPoints(float.length, chart.maxFloat, p => previous.has(column(p))).map(column);
                catches.forEach(c => caught.add(c));
                longFloats.push({ ...float, catches });
            }
            previous = caught;
        }
        const lowContrast = [...pairs.values()].filter(([a, b]) =>
            Math.abs(hexToLab(chart.palette[a].hex)[0] - hexToLab(chart.palette[b].hex)[0]) < MIN_LIGHTNESS_GAP);
        return { longFloats, crowdedRows, lowContrast, longest, misplaced: misplacedYarns(chart) };
    }

    /* ---------- 編織指示 ---------- */

    /** 片織的偶數排是反面，從左往右讀；圈織每一圈都是正面，從右往左讀。 */
    const isWrongSide = (chart, rowNumber) => chart.mode === 'flat' && rowNumber % 2 === 0;

    /** rowNumber 從 1 起算，可超過圖高（直向重複時繼續往上數）。 */
    function rowInstruction(chart, rowNumber) {
        const row = (rowNumber - 1) % chart.height;
        const wrongSide = isWrongSide(chart, rowNumber);
        const order = Array.from({ length: chart.width }, (_, i) => wrongSide ? chart.width - 1 - i : i);
        const runs = [];
        for (const col of order) {
            const color = chart.cells[row][col];
            const last = runs[runs.length - 1];
            if (last?.color === color) last.count++;
            else runs.push({ color, count: 1 });
        }
        const { right, left } = edgeSides(chart);
        return { row, wrongSide, order, runs, before: wrongSide ? left : right, after: wrongSide ? right : left };
    }

    /** 一排要唸的內容，拆成短句，讓播放端能在句子之間停頓。 */
    function spokenRow(chart, rowNumber) {
        const unit = chart.mode === 'round' ? '圈' : '排';
        const { row, wrongSide, order, runs, before, after } = rowInstruction(chart, rowNumber);
        const name = i => chart.palette[i].name;
        // 「色 2」後面直接接針數會聽成「二三」，用逗號隔開
        const stitches = r => `${name(r.color)}${/\d$/.test(name(r.color)) ? '，' : ' '}${r.count} 針`;
        const phrases = [`第 ${rowNumber} ${unit}${chart.mode === 'round' ? '' : wrongSide ? '，反面' : '，正面'}`];
        if (before) phrases.push(`邊針 ${before} 針`);
        if (runs.length === 1) phrases.push(`整${unit}都是${name(runs[0].color)}`);
        else phrases.push(...runs.map(stitches));
        if (runs.length > 1 && chart.repeats.x > 1) phrases.push(`這組共織 ${chart.repeats.x} 次`);
        if (after) phrases.push(`最後邊針 ${after} 針`);
        for (const float of inspect(chart).longFloats.filter(f => f.row === row)) {
            const at = float.catches.map(c => order.indexOf(c) + 1).sort((a, b) => a - b);
            phrases.push(`第 ${at.join('、')} 針，夾${name(float.color)}`);
        }
        return phrases;
    }

    // 圈、排常被聽成同音字，一併接受
    const COMMANDS = [
        ['next', '下一(?:圈|排|行|個|步|全|拳|權|泉|牌|盤|派)|織完了|织完了|下一个'],
        ['back', '上一(?:圈|排|行|個|步|全|拳|權|泉|牌|盤|派)|上一个'],
        ['repeat', '再[唸念說说講讲]一[次遍]|重[唸念]'],
        ['stop', '停止聆聽|停止聆听|關閉語音|关闭语音']
    ];

    /**
     * 整句剛好是指令才算，免得聊天時講到「下一圈」就跳走。
     * reading 表示正在朗讀：麥克風會連朗讀聲一起收進來，所以只看句尾。
     */
    function parseCommand(transcript, reading = false) {
        const text = String(transcript).replace(/[\s，。！？、,.!?]/g, '');
        for (const [name, pattern] of COMMANDS) {
            if (new RegExp(`${reading ? '' : '^(?:好了?|OK|ok)?'}(?:${pattern})(?:了|吧)?$`).test(text)) return name;
        }
        return null;
    }

    function writtenInstructions(chart) {
        const total = chart.height * chart.repeats.y;
        const unit = chart.mode === 'round' ? '圈' : '排';
        const lines = [
            chart.name,
            `一組花樣 ${chart.width} 針 × ${chart.height} ${unit}，橫向重複 ${chart.repeats.x} 次、直向重複 ${chart.repeats.y} 次。`,
            ...(edgeOf(chart) ? [`兩側邊針合計 ${edgeOf(chart)} 針，不含在下面的針數裡。`] : []),
            `配色：${chart.palette.map(c => `${c.name}（${c.hex}）`).join('、')}`,
            ''
        ];
        for (let n = 1; n <= Math.min(total, chart.height * (chart.mode === 'flat' && chart.height % 2 ? 2 : 1)); n++) {
            const { runs, wrongSide } = rowInstruction(chart, n);
            const side = chart.mode === 'round' ? '' : wrongSide ? '（反面，上針）' : '（正面，下針）';
            lines.push(`第 ${n} ${unit}${side}：${runs.map(r => `${chart.palette[r.color].name} ${r.count}`).join('、')}`);
        }
        // 片織且排數是奇數時，第二次重複的正反面會對調，所以上面列出兩組
        return lines.join('\n');
    }

    /* ---------- 尺寸與用線 ---------- */

    /** 圈織沒有邊，邊針只在片織時算。 */
    const edgeOf = chart => chart.mode === 'flat' ? chart.edge : 0;
    /** 分到兩側；單數時多的一針放右側（正面排的開頭）。 */
    const edgeSides = chart => ({ right: Math.ceil(edgeOf(chart) / 2), left: Math.floor(edgeOf(chart) / 2) });

    function measure(chart) {
        const stitches = chart.width * chart.repeats.x + edgeOf(chart);
        const rows = chart.height * chart.repeats.y;
        return {
            stitches, rows,
            widthCm: stitches / chart.gauge.stitches * 10,
            heightCm: rows / chart.gauge.rows * 10
        };
    }

    /** 最接近目標寬度的兩個「花樣倍數」起針數；edge 是兩側合計的邊針。 */
    function castOnOptions(targetCm, gaugeStitches, repeatWidth, edge = 0) {
        const target = targetCm * gaugeStitches / 10;
        const lower = Math.floor((target - edge) / repeatWidth);
        return [lower, lower + 1].filter(n => n >= 1).map(repeats => {
            const stitches = repeats * repeatWidth + edge;
            return { repeats, stitches, cm: stitches / gaugeStitches * 10 };
        });
    }

    /** 以織片實際重量推算；同一織法的試織片已包含渡線用量，再按各色針數分配。 */
    function yarnEstimate(chart, swatchGrams, swatchStitches, sparePercent) {
        const counts = chart.palette.map(() => 0);
        chart.cells.forEach(row => row.forEach(v => counts[v]++));
        const each = swatchGrams / swatchStitches * chart.repeats.x * chart.repeats.y * (1 + sparePercent / 100);
        return counts.map(n => n * each);
    }

    /* ---------- 圖片轉織圖 ---------- */

    /** 針目通常寬大於高，直接照像素比例轉會變扁，所以排數要依密度換算。 */
    function rowsForImage(stitches, imageWidth, imageHeight, gauge) {
        return clamp(Math.round(stitches * imageHeight / imageWidth * gauge.rows / gauge.stitches), 1, MAX_HEIGHT);
    }

    function averageCells(image, width, height) {
        const out = [];
        for (let y = 0; y < height; y++) {
            const row = [];
            const y0 = Math.floor(y * image.height / height);
            const y1 = Math.max(y0 + 1, Math.floor((y + 1) * image.height / height));
            for (let x = 0; x < width; x++) {
                const x0 = Math.floor(x * image.width / width);
                const x1 = Math.max(x0 + 1, Math.floor((x + 1) * image.width / width));
                let r = 0, g = 0, b = 0, n = 0;
                for (let py = y0; py < y1; py++) {
                    for (let px = x0; px < x1; px++) {
                        const i = (py * image.width + px) * 4;
                        const a = image.data[i + 3] / 255;      // 透明處當白底
                        r += image.data[i] * a + 255 * (1 - a);
                        g += image.data[i + 1] * a + 255 * (1 - a);
                        b += image.data[i + 2] * a + 255 * (1 - a);
                        n++;
                    }
                }
                row.push([r / n, g / n, b / n]);
            }
            out.push(row);
        }
        return out;
    }

    const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const nearest = (centers, lab) => centers.reduce((best, c, i) =>
        distance(c, lab) < distance(centers[best], lab) ? i : best, 0);

    /** Lab 空間 k-means；起點取彼此最遠的顏色，同一張圖每次結果相同。 */
    function quantize(labs, count) {
        const average = list => [0, 1, 2].map(k => list.reduce((s, v) => s + v[k], 0) / list.length);
        const mean = average(labs);
        let centers = [labs.reduce((a, b) => distance(a, mean) >= distance(b, mean) ? a : b)];
        while (centers.length < count) {
            const gap = lab => Math.min(...centers.map(c => distance(c, lab)));
            const far = labs.reduce((a, b) => gap(a) >= gap(b) ? a : b);
            if (gap(far) < 4) break;                       // 圖片本身沒那麼多顏色
            centers.push(far);
        }
        for (let round = 0; round < 12; round++) {
            const groups = centers.map(() => []);
            labs.forEach(lab => groups[nearest(centers, lab)].push(lab));
            centers = centers.map((c, i) => groups[i].length ? average(groups[i]) : c);
        }
        return centers;
    }

    /** brightness、contrast 都是 -100～100，0 表示不變。 */
    function adjustTone(rgb, brightness, contrast) {
        const slope = contrast >= 0 ? 1 + contrast / 50 : 1 + contrast / 125;
        return rgb.map(v => clamp((v - 128) * slope + 128 + brightness, 0, 255));
    }

    /**
     * image 是 { width, height, data }（RGBA）。給 palette 時不自動取色，
     * 每格改用其中最接近的顏色，結果也保留原本的色名。
     */
    function imageToChart(image, { stitches, colors, gauge, twoPerRow = true, clean = true, brightness = 0, contrast = 0, palette: fixed = null }) {
        const width = clamp(Math.round(stitches), 1, MAX_WIDTH);
        const height = rowsForImage(width, image.width, image.height, gauge);
        const rgb = averageCells(image, width, height).map(row => row.map(v => adjustTone(v, brightness, contrast)));
        const labs = rgb.map(row => row.map(rgbToLab));
        const centers = fixed ? fixed.map(c => hexToLab(c.hex)) : quantize(labs.flat(), clamp(colors, 2, MAX_COLORS));
        let grid = labs.map(row => row.map(lab => nearest(centers, lab)));

        if (clean) {
            // 四周都不同色的單獨一針多半是雜點，換成鄰近最多的顏色
            grid = grid.map((row, y) => row.map((v, x) => {
                const around = [grid[y - 1]?.[x], grid[y + 1]?.[x], row[x - 1], row[x + 1]].filter(n => n !== undefined);
                if (!around.length || around.includes(v)) return v;
                return around.reduce((a, b) => around.filter(n => n === a).length >= around.filter(n => n === b).length ? a : b);
            }));
        }
        if (twoPerRow) {
            grid = grid.map((row, y) => {
                const used = [...new Set(row)];
                if (used.length <= 2) return row;
                let best = null;
                used.forEach((a, i) => used.slice(i + 1).forEach(b => {
                    const picked = labs[y].map(lab => distance(centers[a], lab) <= distance(centers[b], lab) ? a : b);
                    const error = picked.reduce((s, v, x) => s + distance(centers[v], labs[y][x]), 0);
                    if (!best || error < best.error) best = { picked, error };
                }));
                return best.picked;
            });
        }

        // 用得最多的當底色（色 0），沒用到的不留在色盤
        const counts = centers.map((_, i) => grid.flat().filter(v => v === i).length);
        const order = counts.map((n, i) => i).filter(i => counts[i]).sort((a, b) => counts[b] - counts[a]);
        const palette = order.map((id, i) => {
            if (fixed) return { ...fixed[id] };
            const sum = [0, 0, 0];
            grid.forEach((row, y) => row.forEach((v, x) => { if (v === id) rgb[y][x].forEach((c, k) => { sum[k] += c; }); }));
            const hex = '#' + sum.map(s => Math.round(s / counts[id]).toString(16).padStart(2, '0')).join('');
            return { hex, name: i ? `色 ${i + 1}` : '底色' };
        });
        const cells = grid.map(row => row.map(v => order.indexOf(v)).reverse()).reverse();
        return { width, height, palette, cells };
    }

    /* ---------- 內建花樣 ---------- */

    /** 由上到下、由左到右的文字圖，照眼睛看到的樣子寫。 */
    const fromText = rows => [...rows].reverse().map(line => [...line].reverse().map(ch => ch === '.' ? 0 : Number(ch)));

    function star(size = 20) {
        const center = 8;
        return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => {
            const dx = Math.abs(c - center), dy = Math.abs(r - center);
            const long = Math.max(dx, dy), short = Math.min(dx, dy);
            if (short >= 1 && short <= 4 && long - short >= 1 && long - short <= 4) return 1;
            // 星星之間的空白用棋盤菱形和小點填滿，否則兩側渡線會長達 17 針
            const near = v => Math.min(Math.abs(v - (center + size / 2)), Math.abs(v - (center - size / 2)));
            const corner = near(r) + near(c);
            if (corner <= 5) return corner % 2;
            if (near(r) + dx === 1) return 1;
            return dy === 1 && near(c) === 0 ? 1 : 0;
        }));
    }

    /** 照練習難度排：渡線短、每排變化少的在前。 */
    const motifs = [
        { name: '方塊', level: '入門', cells: fromText(['22..', '22..', '..11', '..11']) },
        { name: '小點', level: '入門', cells: fromText(['....', '.1..', '....', '...1']) },
        { name: '直條', level: '入門', cells: fromText(['.1.1', '.1.1', '1.1.', '1.1.']) },
        { name: '階梯', level: '入門', cells: fromText(['11....', '.11...', '..11..', '...11.', '....11', '1....1']) },
        { name: '山形', level: '入門', cells: fromText(['1.....', '11...1', '.11.11', '..111.', '...1..', '2.....', '22...2', '.22.22', '..222.', '...2..']) },
        { name: '菱格', level: '中等', cells: fromText(['...1....', '..1.1...', '.1...1..', '1..1..1.', '.1...1..', '..1.1...', '...1....', '.......1']) },
        { name: '千鳥格', level: '中等', cells: fromText(['1...', '111.', '.111', '.1..']) },
        { name: '波浪', level: '中等', cells: fromText(['11......', '.11....1', '..11..11', '...1111.', '....11..', '........']) },
        { name: '小花', level: '中等', cells: fromText(['..1.....', '.1.1....', '..1.....', '......2.', '.....2.2', '......2.']) },
        { name: '愛心', level: '中等', cells: fromText(['..........', '..11.11...', '.1111111..', '.1111111..', '..11111...', '...111....', '....1....1', '..........']) },
        { name: '小樹', level: '挑戰', cells: fromText(['...1....1.', '..111...1.', '.11111....', '..111...1.', '.11111....', '1111111.1.', '...1....1.', '.1....1...']) },
        { name: '八瓣星', level: '挑戰', cells: star() }
    ];

    return {
        MAX_WIDTH, MAX_HEIGHT, MAX_COLORS, createChart, parseChart, resize, floodFill, shift, mirror, flip, removeColor,
        wraps, catchPoints, rowFloats, inspect, isWrongSide, rowInstruction, writtenInstructions, spokenRow, parseCommand,
        hexToLab, rgbToLab, edgeOf, measure, castOnOptions, yarnEstimate, rowsForImage, imageToChart, motifs
    };
});
