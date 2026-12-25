/* 拿織片照片和織圖比對：框內是花樣的哪幾排、哪幾針顏色不同。不碰 DOM。 */
(function (root, factory) {
    const api = factory(typeof require === 'function' ? require('./chart-core.js') : root.ChartCore);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.PhotoCore = api;
})(typeof self !== 'undefined' ? self : this, function (Core) {
    /** 單位正方形對應到照片上的四邊形（左上、右上、右下、左下），修正斜拍的透視。 */
    function quadMap([a, b, c, d]) {
        const dx1 = b.x - c.x, dx2 = d.x - c.x, dx3 = a.x - b.x + c.x - d.x;
        const dy1 = b.y - c.y, dy2 = d.y - c.y, dy3 = a.y - b.y + c.y - d.y;
        const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
        const g = (dx3 * dy2 - dx2 * dy3) / det;
        const h = (dx1 * dy3 - dx3 * dy1) / det;
        return (u, v) => {
            const w = g * u + h * v + 1;
            return {
                x: ((b.x - a.x + g * b.x) * u + (d.x - a.x + h * d.x) * v + a.x) / w,
                y: ((b.y - a.y + g * b.y) * u + (d.y - a.y + h * d.y) * v + a.y) / w
            };
        };
    }

    /** 每格取中間一塊的平均色。列從最底、欄從最右起算，跟織圖一致。 */
    function sampleGrid(image, corners, cols, rows, N = 5) {
        const map = quadMap(corners);
        const out = new Float64Array(cols * rows * 3);
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const sum = [0, 0, 0];
                let n = 0;
                for (let i = 0; i < N; i++) {
                    for (let j = 0; j < N; j++) {
                        const p = map((cols - 1 - c + 0.2 + 0.6 * i / (N - 1)) / cols, (rows - 1 - r + 0.2 + 0.6 * j / (N - 1)) / rows);
                        const x = Math.round(p.x), y = Math.round(p.y);
                        if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
                        const k = (y * image.width + x) * 4;
                        for (let q = 0; q < 3; q++) sum[q] += image.data[k + q];
                        n++;
                    }
                }
                out.set(Core.rgbToLab(sum.map(v => v / Math.max(1, n))), (r * cols + c) * 3);
            }
        }
        return out;
    }

    /**
     * 照明不均會讓一側偏暗。用平面配適去掉大範圍的明暗變化，
     * 再減平均，之後的分數就不受白平衡影響。
     */
    function flatten(labs, cols, rows) {
        const n = cols * rows;
        const out = new Float64Array(labs);
        for (let q = 0; q < 3; q++) {
            let mean = 0, sx = 0, sy = 0, vx = 0, vy = 0;
            for (let i = 0; i < n; i++) mean += labs[i * 3 + q] / n;
            for (let i = 0; i < n; i++) {
                const x = i % cols - (cols - 1) / 2, y = Math.floor(i / cols) - (rows - 1) / 2;
                sx += x * labs[i * 3 + q]; sy += y * labs[i * 3 + q]; vx += x * x; vy += y * y;
            }
            const kx = q === 0 && vx ? sx / vx : 0, ky = q === 0 && vy ? sy / vy : 0;
            for (let i = 0; i < n; i++) {
                out[i * 3 + q] -= mean + kx * (i % cols - (cols - 1) / 2) + ky * (Math.floor(i / cols) - (rows - 1) / 2);
            }
        }
        return out;
    }

    const GOOD_SCORE = 0.5;
    const BUDGET = 3e7;
    const PULL = 0.1;

    /**
     * 找出最像的位置。分數是「照織圖分組後，顏色差異被解釋掉多少」（0～1），
     * 只看分組，不要求照片顏色跟色盤相同。
     */
    function match(image, corners, cols, chart) {
        const [a, b, c, d] = corners;
        const length = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
        const guess = cols * (length(a, d) + length(b, c)) / (length(a, b) + length(d, c)) * chart.gauge.rows / chart.gauge.stitches;
        const options = [];
        for (let rows = Math.max(2, Math.floor(guess * 0.85)); rows <= Math.ceil(guess * 1.15); rows++) options.push(rows);

        const { width: W, height: H } = chart;
        const colors = chart.palette.length;
        const palette = chart.palette.map(p => Core.hexToLab(p.hex));
        const flatCells = Uint8Array.from(chart.cells.flat());
        const sum = new Float64Array(colors * 3), count = new Float64Array(colors);

        const evaluate = (grid, rowAt, colAt, stride) => {
            sum.fill(0); count.fill(0);
            let total = 0;
            for (let i = 0; i < grid.n; i += stride) {
                const r = (Math.floor(i / cols) + rowAt) % H, k = (i % cols + colAt) % W;
                const v = flatCells[r * W + k];
                count[v]++;
                for (let q = 0; q < 3; q++) {
                    const value = grid.data[i * 3 + q];
                    sum[v * 3 + q] += value;
                    total += value * value;
                }
            }
            let explained = 0, polarity = 0;
            for (let v = 0; v < colors; v++) {
                if (!count[v]) continue;
                for (let q = 0; q < 3; q++) {
                    explained += sum[v * 3 + q] ** 2 / count[v];
                    polarity += sum[v * 3 + q] * palette[v][q];
                }
            }
            return polarity > 0 && total ? explained / total : 0;      // 深淺相反的不算
        };

        let found = [];
        for (const rows of options) {
            const grid = { rows, n: rows * cols, data: flatten(sampleGrid(image, corners, cols, rows), cols, rows) };
            let stride = Math.max(1, Math.ceil(W * H * grid.n * options.length / BUDGET));
            while (stride > 1 && (cols % stride === 0 || W % stride === 0)) stride++;   // 避免每次都抽到同一欄
            for (let r = 0; r < H; r++) {
                for (let k = 0; k < W; k++) {
                    const score = evaluate(grid, r, k, stride);
                    if (score > 0.1) found.push({ grid, rowAt: r, colAt: k, score, stride });
                }
            }
            found.sort((x, y) => y.score - x.score);
            found = found.slice(0, 80);
        }
        found.forEach(f => { if (f.stride > 1) f.score = evaluate(f.grid, f.rowAt, f.colAt, 1); });
        found.sort((x, y) => y.score - x.score);
        const topOf = f => (f.rowAt + f.grid.rows - 1) % H;
        if (!found.length) return { ok: false, score: 0 };

        /**
         * 手拉的框很難剛好落在針目邊界。對前幾名各自微調四個角，
         * 每個角最多移動約一針，留下對得最準的那個。
         */
        const cell = Math.max(2, (length(a, b) + length(d, c)) / 2 / cols);
        const gridAt = (points, rows, samples) => ({ rows, n: rows * cols, data: flatten(sampleGrid(image, points, cols, rows, samples), cols, rows) });
        const refine = f => {
            let points = corners.map(p => ({ ...p }));
            // 挪得越遠扣越多，否則少一排的錯誤答案也能靠拉伸湊上
            const moved = q => Math.sqrt(q.reduce((n, p, i) => n + (p.x - corners[i].x) ** 2 + (p.y - corners[i].y) ** 2, 0) / 4) / cell;
            const rate = q => evaluate(gridAt(q, f.grid.rows, 3), f.rowAt, f.colAt, 1) - PULL * moved(q);
            let score = rate(points);
            // 先整條邊一起動，再動單一個角
            const moves = [[0, 1], [2, 3], [0, 3], [1, 2], [0], [1], [2], [3]].flatMap(group => ['x', 'y'].map(axis => ({ group, axis })));
            for (const size of [0.5, 0.25, 0.12]) {
                for (let pass = 0; pass < 2; pass++) {
                    let improved = false;
                    for (const { group, axis } of moves) for (const sign of [1, -1]) {
                        const next = points.map((p, i) => group.includes(i) ? { ...p, [axis]: p[axis] + sign * size * cell } : p);
                        if (next.some((p, i) => Math.abs(p[axis] - corners[i][axis]) > cell * 1.1)) continue;
                        const value = rate(next);
                        if (value > score + 1e-4) { score = value; points = next; improved = true; }
                    }
                    if (!improved) break;
                }
            }
            const grid = gridAt(points, f.grid.rows, 5);
            const fit = evaluate(grid, f.rowAt, f.colAt, 1);
            return { ...f, grid, points, fit, score: fit - PULL * moved(points) };
        };
        // 使用者框得很準時，微調前的第一名會遙遙領先；之後若結論不同，兩個都要列出來
        // （花樣本身會重複時，同分的幾個位置算同一組）
        const leaders = new Set(found.filter(f => f.score > found[0].score - 0.03).map(topOf));
        const rival = found.find(f => !leaders.has(topOf(f)));
        const early = found[0].score - (rival?.score || 0) > 0.2 ? [...leaders] : [];
        found = found.slice(0, 12).map(refine).sort((x, y) => y.score - x.score);
        const best = found[0];

        const tops = [...new Set(found.filter(f => f.score > best.score - 0.03).map(topOf).concat(early))];
        evaluate(best.grid, best.rowAt, best.colAt, 1);
        const means = Array.from({ length: colors }, (_, v) => count[v] ? [0, 1, 2].map(q => sum[v * 3 + q] / count[v]) : null);
        const mismatches = [];
        for (let i = 0; i < best.grid.n; i++) {
            const y = Math.floor(i / cols), x = i % cols;
            const row = (y + best.rowAt) % H, col = (x + best.colAt) % W;
            const lab = [0, 1, 2].map(q => best.grid.data[i * 3 + q]);
            const gaps = means.map(m => m ? Math.hypot(...m.map((v, q) => v - lab[q])) : Infinity);
            const seen = gaps.indexOf(Math.min(...gaps));
            const expected = chart.cells[row][col];
            if (seen !== expected && gaps[expected] > gaps[seen] * 2) mismatches.push({ x, y, row, col, expected, seen });
        }
        return {
            corners: best.points,
            ok: best.fit >= GOOD_SCORE, score: best.fit, rows: best.grid.rows, cols,
            topRow: topOf(best), bottomRow: best.rowAt, colAt: best.colAt, tops, mismatches
        };
    }

    return { quadMap, match, GOOD_SCORE };
});
