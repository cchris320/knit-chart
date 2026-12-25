/* 把織圖變成一件成品的逐圈計畫：起針、羅紋、花樣、減針、收尾。不碰 DOM。 */
(function (root, factory) {
    const api = factory(typeof require === 'function' ? require('./chart-core.js') : root.ChartCore);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ProjectCore = api;
})(typeof self !== 'undefined' ? self : this, function (Core) {
    /** 照練習難度排。around 是身體或物品的實際圍度，ease 是要比它小多少（%）。 */
    const TEMPLATES = [
        { id: 'swatch', name: '練習片', shape: 'flat', around: 15, height: 12, rib: 1.5, ease: 0,
            aroundLabel: '寬度', hint: '來回織的小方片。先用它練換色，順便量密度；反面要織上針，比圈織難一點。' },
        { id: 'cozy', name: '杯套', shape: 'tube', around: 25, height: 9, rib: 1.5, ease: 8,
            aroundLabel: '杯子一圈', hint: '第一個圈織提花的好選擇：小、快，而且每圈都是下針。' },
        { id: 'headband', name: '頭帶', shape: 'tube', around: 56, height: 10, rib: 2, ease: 10,
            aroundLabel: '頭圍', hint: '練習讓渡線保持鬆度；太緊會套不進頭。' },
        { id: 'cowl', name: '圍脖', shape: 'tube', around: 62, height: 24, rib: 3, ease: 0,
            aroundLabel: '圍脖一圈', hint: '圈數多，適合把花樣織到熟。' },
        { id: 'cuffs', name: '腕套（一雙）', shape: 'tube', around: 18, height: 16, rib: 4, ease: 5, pair: true,
            aroundLabel: '手腕圍', hint: '沒有拇指洞的直筒。小圈要用雙頭棒針或魔術圈。' },
        { id: 'pouch', name: '小收納袋', shape: 'tube', around: 32, height: 16, rib: 3, ease: 0, sewn: true,
            aroundLabel: '袋子一圈', hint: '直筒織好後把底部縫合。' },
        { id: 'hat', name: '毛帽', shape: 'hat', around: 56, height: 21, rib: 4, ease: 10,
            aroundLabel: '頭圍', hint: '前面都學會了，最後加上帽頂減針。' }
    ];
    const template = id => TEMPLATES.find(t => t.id === id);

    const defaults = id => {
        const { around, height, rib, ease } = template(id);
        return { type: id, around, height, rib, ease, main: 0, repeatY: 0 };
    };

    /** 平均減 count 針：每段先織幾針再二併，最後剩幾針照織。 */
    function evenDecrease(stitches, count) {
        const group = Math.floor(stitches / count);
        return { plain: group - 2, times: count, rest: stitches - group * count };
    }

    /** 帽頂：先隔圈減，過半後每圈減，減到每組剩 1 針。 */
    function crown(stitches) {
        const rounds = [];
        const options = [8, 7, 9, 6, 10].filter(n => stitches >= n * 3);
        const wedges = options.find(n => stitches % n === 0) || options[0] || 6;
        const extra = stitches % wedges;
        let left = stitches;
        if (extra) {
            const { plain, times, rest } = evenDecrease(stitches, extra);
            left -= extra;
            rounds.push({
                text: `${plain ? `下針 ${plain} 針、` : ''}二併針 1 次，這樣織 ${times} 次${rest ? `；剩下 ${rest} 針織下針` : ''}`,
                worked: stitches, stitches: left
            });
        }
        const start = left / wedges;
        for (let each = start; each > 1; each--) {
            const before = left;
            left -= wedges;
            rounds.push({
                text: each === 2 ? '整圈都織二併針' : `下針 ${each - 2} 針、二併針 1 次，這樣織 ${wedges} 次`,
                worked: before, stitches: left
            });
            if (each - 1 > start / 2) rounds.push({ text: '整圈織下針，不減', worked: left, stitches: left });
        }
        return { wedges, rounds, left };
    }

    /**
     * 回傳逐步計畫。steps 每一項是一圈（或起針、收針等動作）：
     * kind 為 chart 時看織圖的第 chartNumber 圈，其他看 text。
     */
    function build(chart, settings = chart.project) {
        const type = settings && template(settings.type);
        if (!type) return null;
        const flat = type.shape === 'flat';
        const unit = flat ? '排' : '圈';
        const { stitches: density, rows: rowDensity } = chart.gauge;
        const main = Math.min(settings.main || 0, chart.palette.length - 1);
        const color = chart.palette[main].name;
        const edge = flat ? 4 : 0;
        const wanted = settings.around * (1 - settings.ease / 100);
        const repeatX = Math.max(1, Math.round((wanted * density / 10 - edge) / chart.width));
        const body = repeatX * chart.width + edge;
        const rowsOf = cm => Math.max(0, Math.round(cm * rowDensity / 10));
        // 片織的邊要是偶數排，花樣才會從正面開始
        const rib = flat ? Math.max(2, Math.round(rowsOf(settings.rib) / 2) * 2) : rowsOf(settings.rib);
        const top = type.shape === 'hat' ? crown(body) : null;
        const ribTop = top ? 0 : rib;
        const odd = !flat && rib > 0 && body % 2 === 1;      // 一下一上的羅紋要雙數針
        const available = rowsOf(settings.height) - rib - ribTop - (top ? top.rounds.length : 0) - (odd ? 1 : 0);
        const repeatY = settings.repeatY || Math.max(1, Math.floor(available / chart.height));
        const chartRows = repeatY * chart.height;
        let plain = Math.max(0, available - chartRows);
        if (flat) plain -= plain % 2;
        const below = top ? Math.min(2, plain) : flat ? 0 : Math.floor(plain / 2);
        const above = plain - below;

        const steps = [];
        const action = (section, text) => steps.push({ section, kind: 'action', text });
        const rounds = (section, kind, count, text, extra = {}) => {
            for (let i = 1; i <= count; i++) {
                steps.push({ section, kind, index: i, count, text, stitches: body, worked: body, ...extra });
            }
        };
        const ribText = flat ? '整排織下針（正反面都一樣）' : n => `下針 1 針、上針 1 針，這樣織 ${n / 2} 次`;
        const castOn = odd ? body - 1 : body;

        action('起針', flat ? `用${color}起 ${castOn} 針`
            : `用${color}起 ${castOn} 針，接成一圈，在起點放記號圈。接之前先確認針目沒有扭轉`);
        rounds(flat ? '下緣' : '羅紋', 'rib', rib, flat ? ribText : ribText(castOn), { stitches: castOn, worked: castOn });
        if (odd) rounds('加針', 'plain', 1, `整圈織下針，最後加 1 針，變成 ${body} 針`, { worked: castOn });
        rounds('素色', 'plain', below, `用${color}整圈織下針`);
        for (let i = 1; i <= chartRows; i++) {
            steps.push({ section: '花樣', kind: 'chart', index: i, count: chartRows, chartNumber: i,
                chartRow: (i - 1) % chart.height, stitches: body, worked: body });
        }
        for (let i = 1; i <= above; i++) {
            const wrong = flat && (rib + below + chartRows + i) % 2 === 0;
            steps.push({ section: '素色', kind: 'plain', index: i, count: above, stitches: body, worked: body,
                text: flat ? `用${color}整排織${wrong ? '上針（反面）' : '下針（正面）'}` : `用${color}整圈織下針` });
        }
        if (top) {
            top.rounds.forEach((r, i) => steps.push({ section: '帽頂減針', kind: 'decrease', index: i + 1, count: top.rounds.length, ...r }));
            action('收帽頂', `剪線留 20 公分，用毛線針穿過剩下的 ${top.left} 針，拉緊後在裡面打結`);
        } else {
            rounds(flat ? '上緣' : '羅紋', 'rib', ribTop, flat ? ribText : ribText(castOn), { stitches: castOn, worked: castOn });
            if (odd && ribTop) {
                const first = steps.find((s, i) => i > rib + 1 && s.kind === 'rib' && s.index === 1);
                Object.assign(first, { text: `先織一次二併針減掉 1 針，再${ribText(castOn)}`, worked: body });
            }
            action('收針', '照著下針、上針鬆鬆地收針，太緊會撐不開');
            if (type.sewn) action('縫合底部', '翻到反面，把起針邊對齊縫合');
        }
        action('整理', `藏好線頭，泡水壓乾後攤平晾乾，花樣會變平整${type.pair ? '。然後從頭再織一只' : ''}`);

        const size = { around: body / density * 10, height: steps.filter(s => s.kind !== 'action').length / rowDensity * 10 };
        const warnings = [];
        if (Math.abs(size.around - wanted) / wanted > 0.08) {
            warnings.push(`這個花樣一組有 ${chart.width} 針，只能湊到 ${size.around.toFixed(1)} 公分，和想要的 ${wanted.toFixed(1)} 公分有差。可以換一組針數較少的花樣，或換粗細不同的線。`);
        }
        if (size.height - settings.height > 1) {
            warnings.push(`花樣有 ${chartRows} ${unit}，織完會到 ${size.height.toFixed(1)} 公分，比想要的高。可以減少直向重複，或縮短羅紋。`);
        }
        return { type, flat, unit, steps, castOn, body, edge, repeatX, repeatY, wedges: top?.wedges || 0, main, size, wanted, warnings };
    }

    /** 每種顏色總共織幾針，用來估線量。 */
    function colorCounts(chart, plan) {
        const counts = chart.palette.map(() => 0);
        for (const step of plan.steps) {
            if (step.kind === 'action') continue;
            if (step.kind !== 'chart') { counts[plan.main] += step.worked; continue; }
            chart.cells[step.chartRow].forEach(v => { counts[v] += plan.repeatX; });
            counts[plan.main] += plan.edge;
        }
        return counts.map(n => n * (plan.type.pair ? 2 : 1));
    }

    const title = (plan, step) => step.kind === 'action' ? step.section : `${step.section} 第 ${step.index} ${plan.unit}`;

    function spokenStep(chart, plan, step) {
        if (step.kind !== 'chart') return [title(plan, step), ...step.text.split(/[，；。]/).filter(Boolean)];
        return [`花樣${Core.spokenRow(chart, step.chartNumber)[0]}`, ...Core.spokenRow(chart, step.chartNumber).slice(1)];
    }

    /* ---------- 小工具的計算 ---------- */

    /**
     * 平均加針或減針。除不盡時分成兩種間隔，差距只有 1 針，
     * 不會把多出來的針全堆在最後。
     */
    function spread(stitches, change) {
        const count = Math.abs(change);
        const add = change > 0;
        if (!Number.isInteger(stitches) || !Number.isInteger(change) || !count || stitches < 1) return null;
        const group = Math.floor(stitches / count);
        if (group < (add ? 1 : 2)) return null;           // 針數不夠分
        const longer = stitches % count;
        const knit = size => add ? size : size - 2;
        return {
            add, result: stitches + change,
            groups: [{ knit: knit(group), times: count - longer }, { knit: knit(group + 1), times: longer }].filter(g => g.times)
        };
    }

    /** 織譜寫的針數或排數，換成自己密度下同尺寸的數字；可指定花樣倍數。 */
    function convertGauge(amount, theirs, mine, multiple = 1, extra = 0) {
        const exact = amount * mine / theirs;
        const rounded = Math.max(1, Math.round((exact - extra) / multiple)) * multiple + extra;
        return { exact, rounded, cm: amount / theirs * 10, actualCm: rounded / mine * 10 };
    }

    /** 線標上的長度與重量算球數；同染缸買齊，所以無條件進位。 */
    function balls(needed, perBall, sparePercent = 0) {
        return Math.ceil(needed * (1 + sparePercent / 100) / perBall - 1e-9);
    }

    return { spread, convertGauge, balls, TEMPLATES, template, defaults, evenDecrease, crown, build, colorCounts, title, spokenStep };
});
