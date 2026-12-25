'use strict';
const Core = window.ChartCore;
const $ = id => document.getElementById(id);
const Project = window.ProjectCore;
const STORE = 'knitChart.current.v1';           // 目前這張的 id（舊版存的是整張圖）
const ITEM = 'knitChart.item.';
const SYMBOLS = ['', '×', '●', '／', '○', '▲', '＋', '■'];
const NEW_COLORS = ['#23344a', '#d9a441', '#4f7a5b', '#7a4b6d', '#8c8f94', '#c96f4a'];
const FONT = '"Segoe UI", "Microsoft JhengHei", sans-serif';

let chart = null;
let report = null;
let plan = null;             // 有選成品時的逐圈計畫
let tab = 'design';
let tool = 'paint';
let color = 1;
let cursor = { row: 0, col: 0 };
let undoStack = [];
let redoStack = [];
let stroke = null;
let imageSource = null;      // 縮到適當大小的原圖
let imageCrop = null;        // 框選範圍，單位是 imageSource 的像素
let imagePreview = 'grid';
let imageResult = null;
let wakeLock = null;
let saveWarned = false;

/* ---------- 狀態 ---------- */

const snapshot = () => JSON.stringify({ width: chart.width, height: chart.height, cells: chart.cells, palette: chart.palette });

/** 會改到圖的動作都走這裡，才能復原。 */
function edit(change) {
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
    chart = { ...chart, ...change };
    refresh();
}

function timeTravel(from, to) {
    if (!from.length || stroke) return;
    to.push(snapshot());
    chart = { ...chart, ...JSON.parse(from.pop()) };
    refresh();
}

function setOption(change) {
    chart = { ...chart, ...change };
    refresh();
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** 沒有 id 的一律當成新的一張，不會蓋掉既有的。 */
function loadChart(next) {
    chart = { ...next, id: next.id || newId() };
    undoStack = [];
    redoStack = [];
    color = Math.min(1, chart.palette.length - 1);
    cursor = { row: 0, col: 0 };
    refresh();
    fitZoom();
}

function refresh() {
    color = Math.min(color, chart.palette.length - 1);
    cursor = { row: Math.min(cursor.row, chart.height - 1), col: Math.min(cursor.col, chart.width - 1) };
    plan = Project.build(chart);
    if (plan) {
        chart.mode = plan.flat ? 'flat' : 'round';
        chart.edge = plan.edge;
        chart.repeats = { x: plan.repeatX, y: plan.repeatY };
    }
    chart.progress = Math.min(chart.progress, totalRows());
    report = Core.inspect(chart);
    persist();
    render();
}

function persist() {
    try {
        localStorage.setItem(ITEM + chart.id, JSON.stringify({ updated: Date.now(), chart }));
        localStorage.setItem(STORE, chart.id);
    } catch {
        if (!saveWarned) notify('瀏覽器不允許自動保存，離開前請按「存檔」。');
        saveWarned = true;
    }
}

let noticeTimer;
function notify(text, lasting = true) {
    clearTimeout(noticeTimer);
    $('notice').textContent = text;
    if (!lasting) noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 5000);
}

const unit = () => chart.mode === 'round' ? '圈' : '排';
const chartRows = () => chart.height * chart.repeats.y;
const totalRows = () => plan ? plan.steps.length : chartRows();

/* ---------- 織圖繪製 ---------- */

function prepare(canvas, width, height) {
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const g = canvas.getContext('2d');
    g.scale(ratio, ratio);
    return g;
}

const inkOn = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? '#1c2836' : '#ffffff';
};

/** 格子的寬高比照實際針目，畫面上看到的比例就是織出來的比例。 */
function geometry(size) {
    const cellHeight = size;
    const cellWidth = size * chart.gauge.rows / chart.gauge.stitches;
    const margin = Math.max(26, Math.min(36, size * 1.6));
    return {
        cellWidth, cellHeight, margin,
        width: chart.width * cellWidth + margin * 2,
        height: chart.height * cellHeight + margin,
        x: col => margin + (chart.width - 1 - col) * cellWidth,
        y: row => (chart.height - 1 - row) * cellHeight + 4
    };
}

function drawChart(canvas, size, { symbols = false, catches = false, focus = null } = {}) {
    const m = geometry(size);
    const g = prepare(canvas, m.width, m.height);
    const { cellWidth: cw, cellHeight: ch } = m;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    chart.cells.forEach((row, r) => row.forEach((v, c) => {
        g.fillStyle = chart.palette[v].hex;
        g.fillRect(m.x(c), m.y(r), cw + 0.5, ch + 0.5);
        if (symbols && SYMBOLS[v] && size >= 9) {
            g.fillStyle = inkOn(chart.palette[v].hex);
            g.font = `${Math.min(cw, ch) * 0.7}px ${FONT}`;
            g.fillText(SYMBOLS[v], m.x(c) + cw / 2, m.y(r) + ch / 2 + 0.5);
        }
    }));

    const left = m.x(chart.width - 1), top = m.y(chart.height - 1);
    const right = left + chart.width * cw, bottom = top + chart.height * ch;
    const line = (x1, y1, x2, y2, strong) => {
        g.strokeStyle = strong ? '#1c283699' : '#1c283633';
        g.lineWidth = strong ? 1.2 : 0.7;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    };
    for (let c = 0; c <= chart.width; c++) line(right - c * cw, top, right - c * cw, bottom, c % 10 === 0 || c === chart.width);
    for (let r = 0; r <= chart.height; r++) line(left, bottom - r * ch, right, bottom - r * ch, r % 10 === 0 || r === chart.height);

    // 編號：排號標在起織的那一側
    g.fillStyle = '#1c2836';
    g.font = `${Math.max(10, Math.min(13, size * 0.62))}px ${FONT}`;
    const every = size >= 14 ? 1 : 5;
    for (let r = 0; r < chart.height; r++) {
        const n = r + 1;
        if (n % every && n !== 1) continue;
        const wrong = Core.isWrongSide(chart, n);
        g.textAlign = wrong ? 'right' : 'left';
        g.fillText(n, wrong ? left - 5 : right + 5, m.y(r) + ch / 2);
    }
    g.textAlign = 'center';
    for (let c = 0; c < chart.width; c++) {
        if ((c + 1) % 5 === 0 || c === 0) g.fillText(c + 1, m.x(c) + cw / 2, bottom + 13);
    }

    if (catches) {
        for (const float of report.longFloats) {
            for (const c of float.catches) {
                g.beginPath();
                g.arc(m.x(c) + cw / 2, m.y(float.row) + ch / 2, Math.min(cw, ch) * 0.24, 0, Math.PI * 2);
                g.fillStyle = chart.palette[float.color].hex;
                g.fill();
                g.strokeStyle = inkOn(chart.palette[chart.cells[float.row][c]].hex);
                g.lineWidth = 1.5;
                g.stroke();
            }
        }
    }
    if (focus) {
        g.strokeStyle = '#3f7fc4';
        g.lineWidth = 2.5;
        g.strokeRect(m.x(focus.col), m.y(focus.row), cw, ch);
    }
}

/** 一針下針的 V 形。 */
function drawStitch(g, x, y, w, h, hex) {
    g.fillStyle = hex;
    for (const side of [1, -1]) {
        const mid = x + w / 2;
        g.beginPath();
        g.moveTo(mid, y + h * 1.25);
        g.quadraticCurveTo(mid + side * w * 0.12, y + h * 0.75, mid + side * w * 0.5, y + h * 0.3);
        g.lineTo(mid + side * w * 0.44, y - h * 0.12);
        g.quadraticCurveTo(mid + side * w * 0.04, y + h * 0.25, mid, y + h * 0.72);
        g.closePath();
        g.fill();
    }
}

function drawFabric(canvas, cells, palette, gauge, width, height, stitches) {
    const g = prepare(canvas, width, height);
    const w = width / stitches;
    const h = w * gauge.stitches / gauge.rows;
    const rows = Math.ceil(height / h) + 1;
    g.fillStyle = '#1c2836';
    g.fillRect(0, 0, width, height);
    for (let r = rows; r >= 0; r--) {
        for (let c = 0; c < stitches; c++) {
            const v = cells[r % cells.length][c % cells[0].length];
            const y = height - (r + 1) * h;
            g.globalAlpha = 0.72;
            g.fillStyle = palette[v].hex;
            g.fillRect(width - (c + 1) * w, y, w + 0.5, h + 0.5);
            g.globalAlpha = 1;
            drawStitch(g, width - (c + 1) * w, y, w, h, palette[v].hex);
        }
    }
}

/* ---------- 畫面 ---------- */

function render() {
    document.body.dataset.tab = tab;
    if (document.activeElement !== $('name')) $('name').value = chart.name;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
    for (const id of ['design', 'plan', 'make', 'knit', 'tools']) $(`view-${id}`).hidden = id !== tab;
    ({ design: renderDesign, plan: renderPlan, make: renderMake, knit: renderKnit, tools: renderTools })[tab]();
}

function renderCanvas() {
    drawChart($('chart'), Number($('zoom').value), {
        symbols: $('symbols').checked, catches: $('show-catches').checked,
        focus: document.activeElement === $('chart') ? cursor : null
    });
}

function setValue(id, value) {
    if (document.activeElement !== $(id)) $(id).value = value;
}

function element(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}
const chip = i => {
    const node = element('span', { className: 'chip' });
    node.style.background = chart.palette[i].hex;
    return node;
};

function renderDesign() {
    document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool));
    $('chart').classList.toggle('pan', tool === 'pan');
    $('undo').disabled = !undoStack.length;
    $('redo').disabled = !redoStack.length;
    $('palette').replaceChildren(...chart.palette.map((c, i) => {
        const button = element('button', { title: `${c.name}（數字鍵 ${i + 1}）`, onclick: () => { color = i; renderDesign(); } });
        button.style.background = c.hex;
        button.style.color = inkOn(c.hex);
        button.textContent = $('symbols').checked ? SYMBOLS[i] : '';
        button.setAttribute('aria-label', c.name);
        button.setAttribute('aria-pressed', i === color);
        return button;
    }));
    // 正在改名稱或顏色時不重建，否則輸入會中斷
    if (!$('colors').contains(document.activeElement)) renderColors();
    $('add-color').disabled = chart.palette.length >= Core.MAX_COLORS;
    setValue('width', chart.width);
    setValue('height', chart.height);
    renderCanvas();
    const width = $('fabric').parentElement.clientWidth;
    drawFabric($('fabric'), chart.cells, chart.palette, chart.gauge, width, 220,
        Math.min(90, Math.max(chart.width * 2, 30)));
}

function renderColors() {
    const update = (i, change) => edit({ palette: chart.palette.map((p, k) => k === i ? { ...p, ...change } : p) });
    $('colors').replaceChildren(...chart.palette.map((c, i) => {
        const picker = element('input', { type: 'color', value: c.hex, onchange: e => update(i, { hex: e.target.value }) });
        const name = element('input', { type: 'text', value: c.name, maxLength: 20,
            onchange: e => update(i, { name: e.target.value.trim() || `色 ${i + 1}` }) });
        picker.setAttribute('aria-label', `${c.name}的顏色`);
        name.setAttribute('aria-label', `第 ${i + 1} 色的名稱`);
        const remove = element('button', { textContent: '刪除', disabled: chart.palette.length < 2,
            title: '這個顏色的格子會變成第一色', onclick: () => { document.activeElement?.blur(); edit(Core.removeColor(chart, i)); } });
        return element('div', { className: 'color-row' }, picker, name, remove);
    }));
}

function renderPlan() {
    setValue('mode', chart.mode);
    setValue('max-float', chart.maxFloat);
    setValue('edge', chart.edge);
    $('edge').parentElement.hidden = chart.mode === 'round';
    setValue('gauge-stitches', chart.gauge.stitches);
    setValue('gauge-rows', chart.gauge.rows);
    setValue('repeat-x', chart.repeats.x);
    setValue('repeat-y', chart.repeats.y);
    renderReport();
    setValue('note', chart.note);
    $('size-by-project').hidden = !plan;
    $('size-by-hand').hidden = Boolean(plan);
    $('mode').disabled = Boolean(plan);
    if (plan) {
        setValue('gauge-stitches-2', chart.gauge.stitches);
        setValue('gauge-rows-2', chart.gauge.rows);
        $('project-size').textContent = `${plan.type.name}：起 ${plan.castOn} 針，花樣橫向 ${plan.repeatX} 組，完成約 ${plan.size.around.toFixed(1)} × ${plan.size.height.toFixed(1)} 公分。`;
    }

    const options = Core.castOnOptions(Number($('target').value) || 0, chart.gauge.stitches, chart.width, Core.edgeOf(chart));
    $('cast-on').replaceChildren(...(options.length ? options.map(o => {
        const button = element('button', { onclick: () => setOption({ repeats: { ...chart.repeats, x: Math.min(200, o.repeats) } }) },
            element('strong', { textContent: `起 ${o.stitches} 針` }),
            `${o.repeats} 組花樣，${o.cm.toFixed(1)} 公分`);
        button.setAttribute('aria-pressed', o.repeats === chart.repeats.x);
        return button;
    }) : [element('p', { className: 'muted', textContent: '請填想要的寬度。' })]));

    const size = Core.measure(chart);
    $('size').textContent = `共 ${size.stitches} 針 × ${size.rows} ${unit()}，約 ${size.widthCm.toFixed(1)} × ${size.heightCm.toFixed(1)} 公分`;

    const grams = Number($('swatch-grams').value), stitches = Number($('swatch-stitches').value);
    if (grams > 0 && stitches > 0) {
        const spare = Math.max(0, Number($('spare').value) || 0);
        const yarn = plan ? Project.colorCounts(chart, plan).map(n => n * grams / stitches * (1 + spare / 100))
            : Core.yarnEstimate(chart, grams, stitches, spare);
        $('yarn').replaceChildren(element('table', {}, element('tbody', {}, ...yarn.map((v, i) =>
            element('tr', {}, element('td', {}, chip(i), chart.palette[i].name), element('td', { textContent: `約 ${Math.ceil(v)} 克` }))))),
            element('p', { className: 'muted', textContent: `${plan ? `整件${plan.type.name}的估計。` : '只算花樣部分，不含邊針、羅紋和收尾。'}用得少的顏色實際會比估計多一些，因為它的渡線比例較高。` }));
    } else {
        $('yarn').replaceChildren();
    }
}

const misplacedText = ({ color: c, from, to }) =>
    `來回織時，${chart.palette[c].name}在第 ${from} 排織完會停在${from % 2 ? '左' : '右'}邊，第 ${to} 排卻要從${from % 2 ? '右' : '左'}邊開始用，線不在那裡。建議改成圈織，或換每排都有兩色的花樣，例如「階梯」「方塊」。
`.trim();

function renderReport() {
    const box = $('report');
    const items = [];
    const go = row => () => { cursor = { row, col: 0 }; switchTab('design'); $('chart').focus(); scrollToRow(row); };
    const name = i => chart.palette[i].name;
    for (const { row, count } of report.crowdedRows) {
        items.push(element('button', { onclick: go(row), textContent: `第 ${row + 1} ${unit()}用了 ${count} 色，背面要同時帶 ${count} 條線` }));
    }
    const byRow = new Map();
    report.longFloats.forEach(f => byRow.set(f.row, [...(byRow.get(f.row) || []), f]));
    for (const [row, floats] of byRow) {
        const cm = n => (n / chart.gauge.stitches * 10).toFixed(1);
        items.push(element('button', { onclick: go(row),
            textContent: `第 ${row + 1} ${unit()}：${floats.map(f => `${name(f.color)}渡 ${f.length} 針（${cm(f.length)} 公分），夾在第 ${[...f.catches].sort((a, b) => a - b).map(c => c + 1).join('、')} 針`).join('；')}` }));
    }
    const nodes = report.misplaced.map(m => element('p', { className: 'warning', textContent: misplacedText(m) }));
    if (items.length) {
        nodes.push(element('p', { className: 'verdict warn', textContent: `有 ${items.length} 處要留意` }),
            element('p', { className: 'muted', textContent: '點一下可以跳到那一排修改。不想改圖的話，照標示的位置夾線就好；針位由右往左數。' }),
            element('ul', {}, ...items.map(i => element('li', {}, i))));
    } else {
        nodes.push(element('p', { className: 'verdict', textContent: report.misplaced.length ? '渡線沒有問題' : '可以直接織' }),
            element('p', { textContent: report.longest
                ? `每${unit()}最多兩色，最長的渡線 ${report.longest} 針，不需要夾線。`
                : '這張圖每一排都只有一色，沒有渡線。' }));
    }
    if (report.lowContrast.length) {
        nodes.push(element('p', { textContent: `提醒：${report.lowContrast.map(([a, b]) => `${name(a)}和${name(b)}`).join('、')}的深淺很接近，花樣可能看不清楚。把兩捲線拍成黑白照片，看得出差別就沒問題。` }));
    }
    box.replaceChildren(...nodes);
}

function renderKnit() {
    const done = chart.progress >= totalRows();
    const number = Math.min(chart.progress + 1, totalRows());
    const current = done ? null : plan?.steps[number - 1];
    const chartNumber = plan ? current?.chartNumber : number;
    const onChart = !done && Boolean(chartNumber);
    const { row, wrongSide, order, runs, before, after } = Core.rowInstruction(chart, chartNumber || 1);
    $('knit-row').textContent = done ? '全部織完了' : current ? Project.title(plan, current) : `第 ${number} ${unit()}`;
    $('knit-side').textContent = done ? '' : [
        plan ? `全部第 ${number}／${totalRows()} 步` : '',
        ...!onChart ? [current.stitches ? `織完針上有 ${current.stitches} 針` : ''] : [
        chart.mode === 'round' ? '正面，全下針，由右往左讀圖'
            : wrongSide ? '反面，全上針，由左往右讀圖' : '正面，全下針，由右往左讀圖',
        chart.repeats.y > 1 ? `花樣第 ${row + 1} ${unit()}` : ''
    ]].filter(Boolean).join('，');
    $('knit-progress').max = totalRows();
    $('knit-progress').value = chart.progress;
    $('knit-progress').setAttribute('aria-label', `已織 ${chart.progress} / ${totalRows()} ${unit()}`);
    $('knit-back').disabled = chart.progress === 0;
    $('knit-next').disabled = done;
    $('knit-next').textContent = current && current.kind === 'action' ? '做好了' : `織完這${unit()}`;
    $('knit-back').textContent = plan ? '上一步' : `上一${unit()}`;
    $('knit-jump').max = totalRows();
    $('knit-jump-unit').textContent = plan ? '步' : unit();
    renderVoice();
    setValue('knit-jump', number);
    for (const id of ['knit-strip', 'knit-runs']) $(id).hidden = !onChart;
    $('knit-note').hidden = done;
    $('knit-text').hidden = done || onChart;
    if (done) return;
    if (!onChart) {
        $('knit-text').textContent = current.text;
        $('knit-note').textContent = stepTip(current);
        return;
    }

    drawStrip(row, chartNumber);
    $('knit-runs').replaceChildren(...runs.map(run =>
        element('li', {}, chip(run.color), chart.palette[run.color].name, element('b', { textContent: run.count }))));
    const notes = [];
    const tip = current && stepTip(current);
    if (tip) notes.push(tip);
    if (before || after) notes.push(`開頭先織 ${before} 針邊針，結尾再織 ${after} 針邊針。`);
    if (chart.repeats.x > 1) notes.push(`以上 ${chart.width} 針，重複 ${chart.repeats.x} 次。`);
    for (const f of report.longFloats.filter(f => f.row === row)) {
        const positions = f.catches.map(c => order.indexOf(c) + 1).sort((a, b) => a - b);
        notes.push(`織到第 ${positions.join('、')} 針時，把背面的${chart.palette[f.color].name}夾起來。`);
    }
    $('knit-note').textContent = notes.join(' ');
}

/** 目前這排加上下兩排，讓人對照剛織好的部分；目前排以外淡化。 */
function drawStrip(row, number) {
    const canvas = $('knit-strip');
    const width = canvas.parentElement.clientWidth;
    const cw = width / chart.width;
    const ch = Math.max(12, Math.min(44, cw * chart.gauge.stitches / chart.gauge.rows));
    const rows = [2, 1, 0, -1, -2].map(d => row + d);
    const g = prepare(canvas, width, ch * 5);
    rows.forEach((r, i) => {
        const absolute = number + 2 - i;
        if (absolute < 1 || absolute > chartRows()) return;   // 還沒起織或已超出的排留白
        const cells = chart.cells[((r % chart.height) + chart.height) % chart.height];
        cells.forEach((v, c) => {
            const x = width - (c + 1) * cw;
            g.globalAlpha = r === row ? 1 : 0.3;
            g.fillStyle = chart.palette[v].hex;
            g.fillRect(x, i * ch, cw + 0.5, ch);
            g.globalAlpha = 1;
            g.strokeStyle = (c + 1) % 5 === 0 ? '#1c283680' : '#1c283626';
            g.lineWidth = 1;
            g.strokeRect(x, i * ch, cw, ch);
        });
    });
    for (const f of report.longFloats.filter(f => f.row === row)) {
        for (const c of f.catches) {
            g.beginPath();
            g.arc(width - (c + 0.5) * cw, ch * 2.5, Math.min(cw, ch) * 0.25, 0, Math.PI * 2);
            g.fillStyle = chart.palette[f.color].hex;
            g.fill();
            g.lineWidth = 1.5;
            g.strokeStyle = inkOn(chart.palette[chart.cells[row][c]].hex);
            g.stroke();
        }
    }
    g.strokeStyle = '#a3262a';
    g.lineWidth = 3;
    g.strokeRect(1.5, ch * 2, width - 3, ch);
}

function switchTab(next) {
    tab = next;
    if (tab !== 'knit') quiet();
    render();
    keepAwake();
}

/** 跟著織時不讓螢幕自動關閉；不支援的瀏覽器略過。 */
async function keepAwake() {
    try {
        if (tab === 'knit' && document.visibilityState === 'visible') wakeLock ||= await navigator.wakeLock?.request('screen');
        else { await wakeLock?.release(); wakeLock = null; }
    } catch { wakeLock = null; }
}

/* ---------- 聲音 ---------- */

const VOICE_STORE = 'knitChart.voice.v1';

function announce() {
    const phrases = chart.progress >= totalRows() ? ['全部完成了']
        : plan ? Project.spokenStep(chart, plan, plan.steps[chart.progress]) : Core.spokenRow(chart, chart.progress + 1);
    Voice.say(phrases,
        Number($('speak-pause').value));
}

/** 離開「跟著織」或切到別的程式時，麥克風和朗讀都要停。 */
function quiet() {
    Voice.hush();
    Voice.deafen();
    $('voice-status').textContent = '';
}

function renderVoice() {
    const on = Voice.isListening();
    $('listen').hidden = !Voice.canListen;
    $('listen').textContent = on ? '停止聆聽' : '用說的前進';
    $('listen').setAttribute('aria-pressed', on);
    for (const id of ['speak', 'speak-pause', 'speak-again']) $(id).disabled = !Voice.canSpeak;
    $('listen-help').textContent = Voice.canListen
        ? `可以說「下一${unit()}」「上一${unit()}」「再唸一次」「停止聆聽」。語音由瀏覽器辨識，聲音可能會傳到瀏覽器廠商（例如 Google 或 Apple）的伺服器；本網站不錄音也不保存。`
        : '這個瀏覽器不支援語音辨識，想用說的前進，請改用 Chrome 或 Safari。';
}

Voice.parse = Core.parseCommand;
Voice.onproblem = text => { $('voice-status').textContent = text; };
Voice.onchange = () => {
    $('voice-status').textContent = Voice.isListening() ? `正在聽，說「下一${unit()}」就會前進` : '';
    renderVoice();
};
Voice.oncommand = (name, heard) => {
    if (tab !== 'knit') return;
    if (name === 'stop') { Voice.deafen(); return; }
    if (!name) { $('voice-status').textContent = `聽到「${heard.slice(-12)}」，不是指令`; return; }
    if (name === 'repeat') announce();
    else {
        const before = chart.progress;
        step(name === 'next' ? 1 : -1);
        // 沒開朗讀時也要有回應，眼睛才不用離開織片
        if (chart.progress !== before && !$('speak').checked) {
            Voice.say([chart.progress >= totalRows() ? '全部完成了' : plan ? Project.title(plan, plan.steps[chart.progress]) : `第 ${chart.progress + 1} ${unit()}`]);
        }
    }
    $('voice-status').textContent = `聽到「${heard.slice(-12)}」`;
};

/* ---------- 畫圖操作 ---------- */

function cellAt(event) {
    const m = geometry(Number($('zoom').value));
    const box = $('chart').getBoundingClientRect();
    const col = chart.width - 1 - Math.floor((event.clientX - box.left - m.margin) / m.cellWidth);
    const row = chart.height - 1 - Math.floor((event.clientY - box.top - 4) / m.cellHeight);
    return row >= 0 && row < chart.height && col >= 0 && col < chart.width ? { row, col } : null;
}

function paintCell({ row, col }) {
    chart.cells[row][col] = color;
    if ($('symmetry').checked) chart.cells[row][chart.width - 1 - col] = color;
}

function pointerDown(event) {
    if (tool === 'pan' || event.button) return;
    const cell = cellAt(event);
    if (!cell) return;
    cursor = cell;
    if (tool === 'fill') {
        if (chart.cells[cell.row][cell.col] !== color) edit({ cells: Core.floodFill(chart, cell.row, cell.col, color) });
        return;
    }
    $('chart').setPointerCapture(event.pointerId);
    stroke = { before: snapshot(), last: cell };
    paintCell(cell);
    renderCanvas();
}

function pointerMove(event) {
    const cell = cellAt(event);
    $('hover').textContent = cell ? `第 ${cell.row + 1} ${unit()}、第 ${cell.col + 1} 針` : '';
    if (!stroke || !cell) return;
    // 滑鼠移動快時會跳格，補上中間經過的格子
    const { row, col } = stroke.last;
    const steps = Math.max(Math.abs(cell.row - row), Math.abs(cell.col - col));
    for (let i = 1; i <= steps; i++) {
        paintCell({ row: Math.round(row + (cell.row - row) * i / steps), col: Math.round(col + (cell.col - col) * i / steps) });
    }
    if (steps) { stroke.last = cursor = cell; renderCanvas(); }
}

function pointerUp() {
    if (!stroke) return;
    const { before } = stroke;
    stroke = null;
    if (before !== snapshot()) {
        undoStack.push(before);
        if (undoStack.length > 60) undoStack.shift();
        redoStack = [];
    }
    refresh();
}

function scrollToRow(row) {
    const m = geometry(Number($('zoom').value));
    const box = document.querySelector('.chart-scroll');
    box.scrollTop = m.y(row) - box.clientHeight / 2;
}

function fitZoom() {
    const box = document.querySelector('.chart-scroll');
    if (!box.clientWidth) return;
    const perCell = (box.clientWidth - 80) / chart.width * chart.gauge.stitches / chart.gauge.rows;
    const perRow = (window.innerHeight - 300) / chart.height;
    $('zoom').value = Math.max(6, Math.min(30, Math.floor(Math.min(perCell, perRow))));
    render();
}

/* ---------- 檔案 ---------- */

function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    element('a', { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const safeName = () => chart.name.replace(/[\\/:*?"<>|]/g, '_') || '織圖';

async function openFile(file) {
    if (!file) return;
    try {
        let data;
        try { data = JSON.parse(await file.text()); } catch { throw new Error('這不是可用的織圖檔：讀不出內容'); }
        if (Array.isArray(data?.charts)) {
            restoreBackup(data.charts);
            return;
        }
        const { id, ...incoming } = Core.parseChart(data);
        loadChart(incoming);
        $('library').close();
        switchTab('design');
        fitZoom();
        notify(`已開啟「${chart.name}」。`, false);
    } catch (error) {
        if ($('library').open) $('library-status').textContent = error.message;
        else notify(error.message);
    }
}

const toBase64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64 = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** 整張圖壓縮後放在網址 # 後面，瀏覽器不會把這段送給伺服器。 */
async function encodeShare() {
    const { id, ...data } = { ...chart, progress: 0 };
    return toBase64(await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw')));
}
async function decodeShare(text) {
    return Core.parseChart(JSON.parse(new TextDecoder().decode(await pipe(fromBase64(text), new DecompressionStream('deflate-raw')))));
}

async function share() {
    const url = `${location.origin}${location.pathname}#c=${await encodeShare()}`;
    try {
        await navigator.clipboard.writeText(url);
        notify(url.length > 8000 ? '已複製分享連結。這張圖很大，有些通訊軟體可能會截斷連結，改傳存檔比較保險。' : '已複製分享連結。', false);
    } catch {
        notify('瀏覽器不允許複製，請改用「存檔」傳檔案。');
    }
}

function buildPrintSheet() {
    const canvas = document.createElement('canvas');
    drawChart(canvas, 22, { symbols: true, catches: true });
    const size = Core.measure(chart);
    const legend = element('p', {});
    chart.palette.forEach((c, i) => legend.append(chip(i), `${c.name}${SYMBOLS[i] ? ` ${SYMBOLS[i]}` : ''}　`));
    const text = Core.writtenInstructions(chart);
    const rows = text.slice(text.indexOf('\n\n') + 2).split('\n');
    $('print-sheet').replaceChildren(
        element('h1', { textContent: chart.name }),
        element('p', { textContent: `一組花樣 ${chart.width} 針 × ${chart.height} ${unit()}；橫向 ${chart.repeats.x} 次、直向 ${chart.repeats.y} 次，${Core.edgeOf(chart) ? `加邊針 ${chart.edge} 針，` : ''}共 ${size.stitches} 針 × ${size.rows} ${unit()}（約 ${size.widthCm.toFixed(1)} × ${size.heightCm.toFixed(1)} 公分）。` }),
        element('p', { textContent: `密度：10 公分 ${chart.gauge.stitches} 針 × ${chart.gauge.rows} 排。${report.longFloats.length ? '圖上圓點是夾線位置。' : ''}` }),
        legend,
        element('img', { src: canvas.toDataURL('image/png'), alt: '織圖' }),
        element('ol', {}, ...rows.map(line => element('li', { textContent: line }))),
        ...(plan ? [element('h2', { textContent: `${plan.type.name}的步驟` }),
            element('p', { textContent: `完成約 ${plan.size.around.toFixed(1)} × ${plan.size.height.toFixed(1)} 公分。` }),
            element('ol', { className: 'steps' }, ...groupSteps(plan).map(g => element('li', { textContent: g })))] : []),
        ...(chart.note ? [element('h2', { textContent: '筆記' }), element('p', { className: 'note', textContent: chart.note })] : []));
}

/* ---------- 新織圖 ---------- */

const MOTIF_PALETTE = [{ hex: '#f3efe6', name: '米白' }, { hex: '#a3262a', name: '紅' }, { hex: '#23344a', name: '深藍' }];
const motifChart = motif => {
    const used = Math.max(...motif.cells.flat()) + 1;
    return Core.createChart({
        name: motif.name, width: motif.cells[0].length, height: motif.cells.length,
        cells: motif.cells.map(r => [...r]), palette: MOTIF_PALETTE.slice(0, used).map(c => ({ ...c })),
        gauge: { ...(chart?.gauge || { stitches: 22, rows: 26 }) }, repeats: { x: 6, y: 2 }
    });
};

function openStart() {
    const first = !chart;
    $('start-warning').hidden = first;
    $('start-cancel').hidden = first;
    $('motifs').replaceChildren(...Core.motifs.map(motif => {
        const canvas = document.createElement('canvas');
        const next = motifChart(motif);
        drawFabric(canvas, next.cells, next.palette, next.gauge, 120, 120, Math.max(16, Math.min(28, next.width * 2)));
        canvas.style.width = canvas.style.height = '';
        return element('button', { onclick: () => { $('start').close(); loadChart(next); switchTab('design'); fitZoom(); } }, canvas, motif.name, element('small', { textContent: motif.level }));
    }));
    $('start').showModal();
}

/* ---------- 圖片轉織圖 ---------- */

function openImage() {
    $('image-source-colors').options[1].disabled = !chart;
    $('image-dialog').showModal();
    renderImage();
}

async function readImage(file) {
    if (!file) return;
    $('image-error').textContent = '';
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
        const source = element('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
        source.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, source.width, source.height);
        imageSource = source;
        imageSource.title = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || '圖片織圖';
        wholeImage();
    } catch {
        $('image-error').textContent = '這張圖片讀不出來，請換成 JPG 或 PNG。';
    }
    renderImage();
}

const wholeImage = () => { imageCrop = { x: 0, y: 0, width: imageSource.width, height: imageSource.height }; };

function renderImage() {
    $('image-work').hidden = !imageSource;
    $('image-use').disabled = !imageSource;
    $('image-pick').textContent = imageSource ? '換一張圖片' : '選圖片';
    if (!imageSource) return;
    drawSource();
    convertImage();
}

/** 兩張圖並排時各占一半寬，太高的圖改以高度為準。 */
const fitPreview = (canvas, ratio) => Math.min(canvas.parentElement.clientWidth - 2, 340, 300 * ratio);

function drawSource() {
    const canvas = $('image-source');
    const width = fitPreview(canvas, imageSource.width / imageSource.height);
    const scale = width / imageSource.width;
    const height = imageSource.height * scale;
    const g = prepare(canvas, width, height);
    g.drawImage(imageSource, 0, 0, width, height);
    const { x, y, width: w, height: h } = imageCrop;
    if (w === imageSource.width && h === imageSource.height) return;
    g.fillStyle = '#101924a8';
    g.beginPath();
    g.rect(0, 0, width, height);
    g.rect(x * scale, y * scale, w * scale, h * scale);
    g.fill('evenodd');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.strokeRect(x * scale, y * scale, w * scale, h * scale);
}

let convertQueued = false;
function queueConvert() {
    if (convertQueued) return;
    convertQueued = true;
    requestAnimationFrame(() => { convertQueued = false; convertImage(); });
}

function convertImage() {
    if (!imageSource) return;
    const gauge = chart?.gauge || { stitches: 22, rows: 26 };
    const useChart = chart && $('image-source-colors').value === 'chart';
    $('image-colors').parentElement.hidden = useChart;
    const { x, y, width: w, height: h } = imageCrop;
    const pixels = imageSource.getContext('2d').getImageData(x, y, w, h);
    const options = {
        gauge, clean: $('image-clean').checked, palette: useChart ? chart.palette : null,
        stitches: Math.max(5, Math.min(Core.MAX_WIDTH, Math.round(Number($('image-stitches').value)) || 40)),
        colors: Number($('image-colors').value),
        brightness: Number($('image-brightness').value), contrast: Number($('image-contrast').value)
    };
    const twoPerRow = $('image-two').checked;
    const full = Core.imageToChart(pixels, { ...options, twoPerRow: false });
    const crowded = full.cells.filter(row => new Set(row).size > 2).length;
    const simplified = twoPerRow ? crowded : 0;
    imageResult = Core.createChart({
        name: imageSource.title, gauge: { ...gauge }, repeats: { x: 1, y: 1 },
        ...(simplified ? Core.imageToChart(pixels, { ...options, twoPerRow }) : full)
    });
    drawImagePreview();

    const { width, height, palette } = imageResult;
    const check = Core.inspect(imageResult);
    const idealRows = Math.round(options.stitches * h / w * gauge.rows / gauge.stitches);
    $('image-info').textContent = [
        `${width} 針 × ${height} 排，${palette.length} 色，約 ${(width / gauge.stitches * 10).toFixed(0)} × ${(height / gauge.rows * 10).toFixed(0)} 公分。最長渡線 ${check.longest} 針。`,
        idealRows > Core.MAX_HEIGHT ? `圖片太長，已壓到上限 ${Core.MAX_HEIGHT} 排，比例會變扁；請框小一點或減少針數。` : '',
        palette.length < 2 ? '只剩一種顏色，看不出圖案；請調整對比或取色方式。' : '',
        simplified ? `有 ${simplified} 排原本超過兩色，已簡化成兩色；細節不見的話，取消「每排最多兩色」再看看。` : '',
        crowded && !twoPerRow ? `有 ${crowded} 排超過兩色，織的時候要同時帶 3 條以上的線；可以勾「每排最多兩色」，或轉好後自己修。` : '',
        check.longest > 15 ? '渡線很長，大面積單色圖比較適合改用嵌花（intarsia）或織完再繡。' : ''
    ].filter(Boolean).join('\n');
}

function drawImagePreview() {
    document.querySelectorAll('[data-preview]').forEach(b => b.setAttribute('aria-pressed', b.dataset.preview === imagePreview));
    const { width, height, cells, palette, gauge } = imageResult;
    const canvas = $('image-preview');
    const ratio = width / height * gauge.rows / gauge.stitches;
    const w = fitPreview(canvas, ratio);
    if (imagePreview === 'fabric') return drawFabric(canvas, cells, palette, gauge, w, w / ratio, width);
    const g = prepare(canvas, w, w / ratio);
    const cw = w / width, ch = w / ratio / height;
    cells.forEach((row, r) => row.forEach((v, c) => {
        g.fillStyle = palette[v].hex;
        g.fillRect((width - 1 - c) * cw, (height - 1 - r) * ch, cw + 0.5, ch + 0.5);
    }));
    if (Math.min(cw, ch) < 3) return;          // 格子太小時畫線只會糊成一片
    g.strokeStyle = '#1c283640';
    g.lineWidth = 0.5;
    g.beginPath();
    for (let c = 1; c < width; c++) { g.moveTo(c * cw, 0); g.lineTo(c * cw, w / ratio); }
    for (let r = 1; r < height; r++) { g.moveTo(0, r * ch); g.lineTo(w, r * ch); }
    g.stroke();
}

function sourcePoint(event) {
    const box = $('image-source').getBoundingClientRect();
    const limit = (v, high) => Math.max(0, Math.min(high, Math.round(v)));
    return {
        x: limit((event.clientX - box.left) / box.width * imageSource.width, imageSource.width),
        y: limit((event.clientY - box.top) / box.height * imageSource.height, imageSource.height)
    };
}

let cropStart = null;
const sourceCanvas = $('image-source');
sourceCanvas.onpointerdown = event => {
    if (event.button) return;
    cropStart = { ...sourcePoint(event), before: imageCrop };
    sourceCanvas.setPointerCapture(event.pointerId);
};
sourceCanvas.onpointermove = event => {
    if (!cropStart) return;
    const p = sourcePoint(event);
    const width = Math.abs(p.x - cropStart.x), height = Math.abs(p.y - cropStart.y);
    // 只是點一下、或框得太小時，維持原本的範圍
    const small = Math.min(width, height) < Math.max(imageSource.width, imageSource.height) * 0.03;
    imageCrop = small || !width || !height ? cropStart.before
        : { x: Math.min(p.x, cropStart.x), y: Math.min(p.y, cropStart.y), width, height };
    drawSource();
};
sourceCanvas.onpointerup = sourceCanvas.onpointercancel = () => {
    if (!cropStart) return;
    cropStart = null;
    convertImage();
};

/** 轉好的圖是新的一張，原本那張留在「我的織圖」。 */
function applyImage() {
    $('image-dialog').close();
    if ($('start').open) $('start').close();
    loadChart(chart ? { ...imageResult, mode: chart.mode, maxFloat: chart.maxFloat } : imageResult);
    notify('已轉成新的織圖，可以逐格修改。', false);
    // 圖片的渡線通常很多，圓點會蓋住圖案，修圖時先關掉
    $('show-catches').checked = false;
    switchTab('design');
    fitZoom();
    $('zoom').value = Math.max(14, Number($('zoom').value));
    renderCanvas();
}

/* ---------- 事件 ---------- */

document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });
document.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => { tool = b.dataset.tool; renderDesign(); }; });
document.querySelectorAll('[data-move]').forEach(b => {
    b.onclick = () => edit({ cells: Core.shift(chart, ...b.dataset.move.split(',').map(Number)) });
});
$('name').onchange = e => setOption({ name: e.target.value.trim() || '未命名織圖' });
$('undo').onclick = () => timeTravel(undoStack, redoStack);
$('redo').onclick = () => timeTravel(redoStack, undoStack);
$('mirror').onclick = () => edit({ cells: Core.mirror(chart) });
$('flip').onclick = () => edit({ cells: Core.flip(chart) });
$('width').onchange = $('height').onchange = () => {
    const next = Core.resize(chart, Number($('width').value) || chart.width, Number($('height').value) || chart.height);
    edit({ width: next.width, height: next.height, cells: next.cells });
    $('width').value = chart.width;
    $('height').value = chart.height;
};
$('add-color').onclick = () => {
    const used = new Set(chart.palette.map(c => c.hex));
    const hex = NEW_COLORS.find(c => !used.has(c)) || '#888888';
    color = chart.palette.length;
    edit({ palette: [...chart.palette, { hex, name: `色 ${chart.palette.length + 1}` }] });
};
$('zoom').oninput = renderCanvas;
$('symbols').onchange = renderDesign;
$('show-catches').onchange = renderCanvas;

const canvas = $('chart');
canvas.addEventListener('pointerdown', pointerDown);
canvas.addEventListener('pointermove', pointerMove);
canvas.addEventListener('pointerup', pointerUp);
canvas.addEventListener('pointercancel', pointerUp);
canvas.addEventListener('pointerleave', () => { $('hover').textContent = ''; });
canvas.onfocus = canvas.onblur = renderCanvas;
canvas.onkeydown = event => {
    const move = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, 1], ArrowRight: [0, -1] }[event.key];
    if (move) {
        cursor = {
            row: Math.max(0, Math.min(chart.height - 1, cursor.row + move[0])),
            col: Math.max(0, Math.min(chart.width - 1, cursor.col + move[1]))
        };
        renderCanvas();
    } else if (event.key === ' ') {
        const cells = chart.cells.map(r => [...r]);
        cells[cursor.row][cursor.col] = color;
        if ($('symmetry').checked) cells[cursor.row][chart.width - 1 - cursor.col] = color;
        edit({ cells });
    } else return;
    event.preventDefault();
};

const bound = (id, low, high, fallback) => {
    const value = Number($(id).value);
    const result = Number.isFinite(value) && value > 0 ? Math.min(high, Math.max(low, value)) : fallback;
    $(id).value = result;
    return result;
};
$('mode').onchange = e => setOption({ mode: e.target.value });
$('max-float').onchange = () => setOption({ maxFloat: Math.round(bound('max-float', 1, 20, 5)) });
$('edge').onchange = () => setOption({ edge: Math.round(Math.min(40, Math.max(0, Number($('edge').value) || 0))) });
$('gauge-stitches').onchange = () => setOption({ gauge: { ...chart.gauge, stitches: bound('gauge-stitches', 4, 80, 22) } });
for (const [axis, low, high, fallback] of [['stitches', 4, 80, 22], ['rows', 4, 100, 26]]) {
    $(`gauge-${axis}-2`).onchange = () => setOption({ gauge: { ...chart.gauge, [axis]: bound(`gauge-${axis}-2`, low, high, fallback) } });
}
$('note').onchange = () => setOption({ note: $('note').value });
$('to-make').onclick = () => switchTab('make');
$('gauge-rows').onchange = () => setOption({ gauge: { ...chart.gauge, rows: bound('gauge-rows', 4, 100, 26) } });
$('repeat-x').onchange = () => setOption({ repeats: { ...chart.repeats, x: Math.round(bound('repeat-x', 1, 200, 1)) } });
$('repeat-y').onchange = () => setOption({ repeats: { ...chart.repeats, y: Math.round(bound('repeat-y', 1, 200, 1)) } });
for (const id of ['target', 'swatch-grams', 'swatch-stitches', 'spare']) $(id).oninput = renderPlan;

const goTo = progress => {
    const next = Math.max(0, Math.min(totalRows(), progress));
    if (next === chart.progress) return;
    setOption({ progress: next });
    if ($('speak').checked) announce();
};
const step = by => goTo(chart.progress + by);
$('knit-next').onclick = () => step(1);
$('knit-back').onclick = () => step(-1);
$('knit-jump').onchange = () => goTo(Math.round(bound('knit-jump', 1, totalRows(), 1)) - 1);

$('listen').onclick = () => Voice.isListening() ? Voice.deafen() : Voice.listen();
$('speak-again').onclick = announce;
const saveVoice = () => {
    try { localStorage.setItem(VOICE_STORE, JSON.stringify({ speak: $('speak').checked, pause: $('speak-pause').value })); } catch { /* 存不了就用預設 */ }
};
$('speak').onchange = () => { saveVoice(); if ($('speak').checked) announce(); else Voice.hush(); };
$('speak-pause').onchange = saveVoice;
try {
    const saved = JSON.parse(localStorage.getItem(VOICE_STORE));
    $('speak').checked = Boolean(saved?.speak) && Voice.canSpeak;
    if (['0', '2', '5'].includes(saved?.pause)) $('speak-pause').value = saved.pause;
} catch { /* 第一次使用 */ }

$('new').onclick = openStart;
$('open').onclick = () => $('open-file').click();
$('open-file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
$('save').onclick = () => download(new Blob([JSON.stringify(chart)], { type: 'application/json' }), `${safeName()}.json`);
$('print').onclick = () => window.print();
$('share').onclick = share;
window.addEventListener('beforeprint', buildPrintSheet);

$('start-cancel').onclick = () => $('start').close();
$('start').oncancel = event => { if (!chart) event.preventDefault(); };
$('start-blank').onclick = () => { $('start').close(); loadChart(Core.createChart()); switchTab('design'); fitZoom(); };
$('from-image').onclick = $('start-image').onclick = openImage;
$('image-pick').onclick = () => $('image').click();
$('image').onchange = e => { readImage(e.target.files[0]); e.target.value = ''; };
$('image-whole').onclick = () => { wholeImage(); renderImage(); };
$('image-cancel').onclick = () => $('image-dialog').close();
$('image-use').onclick = applyImage;
document.querySelectorAll('[data-preview]').forEach(b => { b.onclick = () => { imagePreview = b.dataset.preview; drawImagePreview(); }; });
for (const id of ['image-stitches', 'image-colors', 'image-source-colors', 'image-brightness', 'image-contrast', 'image-two', 'image-clean']) $(id).oninput = queueConvert;

document.addEventListener('keydown', event => {
    if (!chart || document.querySelector('dialog[open]')) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName) && !['checkbox', 'range'].includes(event.target.type);
    if (typing) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
        if (tab !== 'design') return;
        if (key === 'z' && !event.shiftKey) timeTravel(undoStack, redoStack);
        else if (key === 'y' || (key === 'z' && event.shiftKey)) timeTravel(redoStack, undoStack);
        else return;
        event.preventDefault();
    } else if (tab === 'knit' && key === ' ' && event.target.tagName !== 'BUTTON' && event.target.type !== 'checkbox') {
        event.preventDefault();
        if (!event.repeat) step(1);
    } else if (tab === 'design' && Number(key) >= 1 && Number(key) <= chart.palette.length) {
        color = Number(key) - 1;
        renderDesign();
    }
});
window.addEventListener('resize', () => chart && render());
document.addEventListener('visibilitychange', () => {
    wakeLock = null;
    keepAwake();
    if (document.hidden) quiet();
});

/* ---------- 啟動 ---------- */

async function start() {
    const online = location.protocol !== 'file:';
    $('share').hidden = !online || !window.CompressionStream;
    if (online && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

    const saved = readCurrent();
    const shared = location.hash.startsWith('#c=') ? location.hash.slice(3) : '';
    if (shared) {
        history.replaceState(null, '', location.pathname);
        try {
            const { id, ...incoming } = await decodeShare(shared);
            loadChart(incoming);
            notify(`已開啟分享的「${incoming.name}」。${saved ? `你原本的「${saved.name}」在「我的織圖」裡。` : ''}`);
            return;
        } catch {
            notify('這個分享連結不完整或已損壞，請對方重新複製一次。');
        }
    }
    if (saved) loadChart(saved);
    else openStart();
}
