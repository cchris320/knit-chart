'use strict';
/* 我的織圖、做成品、小工具、拍照對圖。共用 app.js 的狀態與工具函式。 */

/* ---------- 我的織圖 ---------- */

/** 讀不出來的項目略過但不刪除，免得一次程式錯誤就毀掉使用者的圖。 */
function readItem(key) {
    try {
        const { updated, chart: data } = JSON.parse(localStorage.getItem(key));
        return { key, updated: Number(updated) || 0, chart: Core.parseChart(data) };
    } catch { return null; }
}

function libraryItems() {
    let keys = [];
    try { keys = Object.keys(localStorage).filter(k => k.startsWith(ITEM)); } catch { /* 不允許使用儲存空間 */ }
    return keys.map(readItem).filter(Boolean).sort((a, b) => b.updated - a.updated);
}

function readCurrent() {
    let value = null;
    try { value = localStorage.getItem(STORE); } catch { return null; }
    if (value?.startsWith('{')) {
        try { return Core.parseChart(JSON.parse(value)); } catch { return null; }      // 舊版格式
    }
    return (value && readItem(ITEM + value)?.chart) || libraryItems()[0]?.chart || null;
}

function openLibrary() {
    $('library-status').textContent = '';
    renderLibrary();
    if (!$('library').open) $('library').showModal();
}

function renderLibrary() {
    $('library-list').replaceChildren(...libraryItems().map(({ key, updated, chart: item }) => {
        const thumb = document.createElement('canvas');
        drawFabric(thumb, item.cells, item.palette, item.gauge, 96, 96, Math.max(12, Math.min(48, item.width)));
        const itemPlan = Project.build(item);
        const total = itemPlan ? itemPlan.steps.length : item.height * item.repeats.y;
        const open = element('button', { textContent: item.id === chart?.id ? '繼續' : '開啟', onclick: () => {
            $('library').close();
            if (item.id !== chart?.id) { loadChart(item); switchTab(item.progress ? 'knit' : 'design'); fitZoom(); }
        } });
        const copy = element('button', { textContent: '複製', onclick: () => {
            const { id, ...rest } = item;
            const next = newId();
            try {
                localStorage.setItem(ITEM + next, JSON.stringify({ updated: Date.now(), chart: { ...rest, id: next, progress: 0, name: `${item.name} 副本`.slice(0, 60) } }));
            } catch { $('library-status').textContent = '儲存空間滿了，請先備份並刪除幾張。'; }
            renderLibrary();
        } });
        // 刪除無法復原，按第二次才真的刪
        const remove = element('button', { textContent: '刪除', onclick: () => {
            if (remove.dataset.armed) { deleteItem(key, item); return; }
            remove.dataset.armed = '1';
            remove.textContent = '確定刪除？';
            setTimeout(() => { delete remove.dataset.armed; remove.textContent = '刪除'; }, 4000);
        } });
        return element('article', {}, thumb, element('div', {},
            element('strong', { textContent: item.name }),
            element('p', { className: 'muted', textContent: `${itemPlan ? `${itemPlan.type.name}，` : ''}${item.width} × ${item.height}，織了 ${Math.round(Math.min(1, item.progress / total) * 100)}%，${new Date(updated).toLocaleDateString('zh-TW')}` }),
            element('div', { className: 'button-row' }, open, copy, remove)));
    }));
    $('backup').disabled = !$('library-list').children.length;
}

function deleteItem(key, item) {
    localStorage.removeItem(key);
    if (item.id === chart?.id) {
        const next = libraryItems()[0]?.chart;
        if (next) loadChart(next);
        else {
            localStorage.removeItem(STORE);
            chart = null;
            $('library').close();
            openStart();
            return;
        }
    }
    renderLibrary();
    $('library-status').textContent = `已刪除「${item.name}」。`;
}

function restoreBackup(charts) {
    const existing = new Map(libraryItems().map(i => [i.chart.id, JSON.stringify(i.chart)]));
    let added = 0, same = 0, bad = 0;
    for (const data of charts) {
        try {
            const item = Core.parseChart(data);
            if (existing.get(item.id) === JSON.stringify(item)) { same++; continue; }
            // 內容不同就另存一張，不蓋掉現有的進度
            if (!item.id || existing.has(item.id)) item.id = newId();
            localStorage.setItem(ITEM + item.id, JSON.stringify({ updated: Date.now(), chart: item }));
            added++;
        } catch { bad++; }
    }
    renderLibrary();
    $('library-status').textContent = `加入 ${added} 張${same ? `，${same} 張已經有了` : ''}${bad ? `，${bad} 張無法讀取或存不下` : ''}。`;
}

$('library-open').onclick = openLibrary;
$('library-close').onclick = () => $('library').close();
$('backup').onclick = () => download(new Blob([JSON.stringify({ charts: libraryItems().map(i => i.chart) })], { type: 'application/json' }),
    `提花織圖備份-${new Date().toLocaleDateString('sv')}.json`);

/* ---------- 做成品 ---------- */

/** 同一段、同樣織法的連續圈數併成一行。 */
function groupSteps(p) {
    const lines = [];
    let last = null;
    const text = s => s.kind === 'chart' ? '照織圖織' : s.text;
    for (const step of p.steps) {
        if (last && step.kind !== 'action' && last.section === step.section && (step.kind === 'chart' || last.text === text(step))) {
            last.to = step.index;
        } else {
            last = { section: step.section, text: text(step), from: step.index, to: step.index };
            lines.push(last);
        }
    }
    return lines.map(l => l.from ? `${l.section} 第 ${l.from}${l.to > l.from ? `～${l.to}` : ''} ${p.unit}：${l.text}` : `${l.section}：${l.text}`);
}

/** 換成品要從頭織；已經有進度時留一個反悔的機會。 */
function switchProject(project) {
    const { project: old, progress, mode, edge, repeats, id } = chart;
    setOption({ project, progress: 0 });
    if (!progress) return;
    notify('換了成品，進度從頭開始。');
    $('notice').append(' ', element('button', { textContent: '恢復原本的進度', onclick: () => {
        if (chart.id === id) setOption({ project: old, progress, mode, edge, repeats });
        notify('');
    } }));
}

function renderMake() {
    $('templates').replaceChildren(...Project.TEMPLATES.map(t => {
        const button = element('button', { onclick: () => {
            if (chart.project?.type === t.id) return;
            switchProject(Project.defaults(t.id));
        } }, element('strong', { textContent: t.name }), element('span', { className: 'muted', textContent: t.hint }));
        button.setAttribute('aria-pressed', chart.project?.type === t.id);
        return button;
    }));
    $('make-detail').hidden = !plan;
    if (!plan) return;
    const p = chart.project;
    $('make-title').textContent = plan.type.name;
    $('make-hint').textContent = plan.type.hint;
    $('make-around-label').textContent = plan.type.aroundLabel;
    for (const key of ['around', 'height', 'rib', 'ease']) setValue(`make-${key}`, p[key]);
    setValue('make-repeat', p.repeatY);
    $('make-main').replaceChildren(...chart.palette.map((c, i) => element('option', { value: i, textContent: c.name })));
    $('make-main').value = plan.main;
    $('make-warnings').replaceChildren(...[...plan.warnings, ...report.misplaced.map(misplacedText)].map(w => element('p', { className: 'warning', textContent: w })));
    $('make-start').textContent = chart.progress ? '繼續跟著織' : '開始跟著織';
    $('make-summary').textContent = `起 ${plan.castOn} 針，花樣橫向 ${plan.repeatX} 組、直向 ${plan.repeatY} 組，完成約 ${plan.size.around.toFixed(1)} × ${plan.size.height.toFixed(1)} 公分`;
    $('make-steps').replaceChildren(...groupSteps(plan).map(line => element('li', { textContent: line })));
}

/** 改尺寸會讓步驟數改變，已經在織時要說清楚進度落在哪裡。 */
function changeProject(change) {
    const before = chart.progress, total = plan.steps.length;
    setOption({ project: { ...chart.project, ...change } });
    if (before && plan.steps.length !== total) notify('步驟數變了，回到「跟著織」時請確認目前是第幾步。');
}
for (const [key, low, high] of [['around', 5, 300], ['height', 2, 200], ['rib', 0, 50], ['ease', 0, 40]]) {
    $(`make-${key}`).onchange = e => {
        const value = e.target.value === '' ? chart.project[key] : Math.min(high, Math.max(low, Number(e.target.value) || 0));
        e.target.value = value;
        changeProject({ [key]: value });
    };
}
$('make-repeat').onchange = e => {
    e.target.value = Math.round(Math.min(50, Math.max(0, Number(e.target.value) || 0)));
    changeProject({ repeatY: Number(e.target.value) });
};
$('make-main').onchange = e => changeProject({ main: Number(e.target.value) });
$('make-start').onclick = () => switchTab('knit');
$('make-none').onclick = () => switchProject(null);

/** 新手在這一步最常需要的提醒，只在該段第一圈出現。 */
function stepTip(step) {
    if (step.index > 1) return '';
    const round = !plan.flat;
    return {
        起針: round ? '羅紋用小 1～2 號的棒針，邊緣才不會外翻。' : '兩側各 2 針是邊針，每排都織下針，邊緣會比較平。',
        花樣: '換回正常針號。提花通常比素色緊，可以再大 0.5 號；換色時把針目往右推開，渡線才夠長。',
        帽頂減針: '每組開頭放一個記號圈，織到記號前 2 針就併。針數變少後改用雙頭棒針或魔術圈。',
        素色: round && plan.steps.indexOf(step) > plan.steps.findIndex(s => s.kind === 'chart') ? '配色線可以剪斷，留 15 公分藏線。' : ''
    }[step.section] || '';
}

/* ---------- 小工具 ---------- */

const TIPS = [
    ['渡線不要拉緊', '換色前，把右針上剛織好的針目往右撥開，再帶新的線過去。織片攤平時，背面的線要剛好貼著，不能繃住。緊了會皺，而且洗也救不回來。'],
    ['兩條線不要纏在一起', '固定一條線從上方帶、一條從下方帶，整件都不要對調。這樣線不會打結，背面也整齊。'],
    ['讓花樣更明顯', '從下方帶的那條線，正面看起來會稍微突出。通常把花樣的顏色放下面，底色放上面，織到一半不要換。'],
    ['夾線', '渡線太長時，在中間把它跟正在織的線交叉一次，再繼續織。上下兩圈不要夾在同一個位置，正面才不會透出來。本工具的圓點已經幫你錯開。'],
    ['圈織起點的錯位', '圈織其實是螺旋，換圈的地方花樣會差一階，這是正常的。把起點放在側邊或後面就不明顯。'],
    ['二併針', '右針從左到右，一次穿過左針上的 2 針，當成 1 針織下針。英文織譜寫 k2tog，成品會往右斜。'],
    ['魔術圈和雙頭棒針', '針數少到撐不滿輪針時使用。魔術圈是用 80 公分以上的長輪針，把多出來的線從中間拉出來，兩邊輪流織。'],
    ['織錯一針顏色', '不用拆。織完後用毛線針沿著那一針的 V 形，用正確的顏色繡過去就能蓋掉，叫做平針繡（duplicate stitch）。'],
    ['一定要定型', '泡溫水 15 分鐘，用毛巾捲起來壓乾，攤平晾乾。提花剛織完都會凹凸不平，洗過差很多。']
];

const num = id => Number($(id).value);

function renderTools() {
    if (!$('tips').children.length) {
        $('tips').append(...TIPS.map(([title, text]) => element('details', {}, element('summary', { textContent: title }), element('p', { textContent: text }))));
    }
    const from = Math.round(num('spread-from')), to = Math.round(num('spread-to'));
    const spread = Project.spread(from, to - from);
    const verb = to > from ? '加 1 針' : '二併針 1 次';
    $('spread-result').textContent = from === to ? '針數一樣，不用加減。'
        : !spread ? (to > from ? '一次加太多了，請分成兩圈加。' : '一次減太多了，請分成兩圈減。')
        : `${spread.groups.map(g => `${g.knit ? `下針 ${g.knit} 針、` : ''}${verb}，這樣織 ${g.times} 次`).join('；接著')}。完成後 ${spread.result} 針。`;

    if ([num('convert-amount'), num('convert-theirs'), num('convert-mine'), num('convert-multiple')].every(v => v > 0)) {
        const r = Project.convertGauge(num('convert-amount'), num('convert-theirs'), num('convert-mine'), Math.round(num('convert-multiple')), Math.max(0, Math.round(num('convert-extra'))));
        $('convert-result').textContent = `改成 ${r.rounded} 針，約 ${r.actualCm.toFixed(1)} 公分（織譜是 ${r.cm.toFixed(1)} 公分）。`;
    } else $('convert-result').textContent = '';

    const gauge = measuredGauge();
    $('gauge-result').textContent = gauge ? `10 公分是 ${gauge.stitches} 針 × ${gauge.rows} 排。` : '';
    $('gauge-apply').disabled = !gauge;

    $('balls-result').textContent = num('balls-need') > 0 && num('balls-each') > 0
        ? `買 ${Project.balls(num('balls-need'), num('balls-each'), Math.max(0, num('balls-spare')))} 球。兩格的單位要一樣（都用公尺，或都用公克），並確認缸號相同。` : '';
}

function measuredGauge() {
    const stitches = Math.round(num('gauge-w-count') / num('gauge-w') * 100) / 10;
    const rows = Math.round(num('gauge-h-count') / num('gauge-h') * 100) / 10;
    return stitches >= 4 && stitches <= 80 && rows >= 4 && rows <= 100 ? { stitches, rows } : null;
}

for (const id of ['spread-from', 'spread-to', 'convert-amount', 'convert-theirs', 'convert-mine', 'convert-multiple', 'convert-extra',
    'gauge-w', 'gauge-w-count', 'gauge-h', 'gauge-h-count', 'balls-need', 'balls-each', 'balls-spare']) $(id).oninput = renderTools;
$('gauge-apply').onclick = () => {
    setOption({ gauge: measuredGauge() });
    notify('已套用密度，尺寸和起針數都重新算過了。', false);
};

/* ---------- 文字轉織圖 ---------- */

$('image-text-use').onclick = () => {
    const text = $('image-text').value.trim();
    if (!text) { $('image-text').focus(); return; }
    const probe = document.createElement('canvas').getContext('2d');
    const font = `900 240px ${FONT}`;
    probe.font = font;
    const width = Math.ceil(probe.measureText(text).width) + 60;
    const source = element('canvas', { width, height: 330, title: text });
    const g = source.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#f3efe6';
    g.fillRect(0, 0, width, 330);
    g.fillStyle = '#a3262a';
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, width / 2, 172);
    imageSource = source;
    wholeImage();
    $('image-colors').value = '2';
    // 筆畫多的中文字要夠大才看得懂
    const wide = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 20 : 11), 4);
    $('image-stitches').value = Math.min(Core.MAX_WIDTH, wide);
    renderImage();
};
$('image-text').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('image-text-use').click(); } };

/* ---------- 拍照對圖 ---------- */

const Photo = window.PhotoCore;
let photoSource = null;
let corners = null;
let dragging = -1;
let photoMatch = null;

$('photo-open').onclick = () => {
    if (!photoSource) $('photo-cols').value = Math.min(200, chart.width * (chart.width < 12 ? 3 : 1));
    clearMatch();
    $('photo-dialog').showModal();
    renderPhoto();
};
$('photo-close').onclick = () => $('photo-dialog').close();
$('photo-pick').onclick = () => $('photo').click();
$('photo').onchange = e => { readPhoto(e.target.files[0]); e.target.value = ''; };
$('photo-cols').oninput = () => { clearMatch(); drawPhoto(); };

async function readPhoto(file) {
    if (!file) return;
    $('photo-error').textContent = '';
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
        const source = element('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
        source.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, source.width, source.height);
        photoSource = source;
        const at = (x, y) => ({ x: source.width * x, y: source.height * y });
        corners = [at(0.2, 0.2), at(0.8, 0.2), at(0.8, 0.8), at(0.2, 0.8)];
        clearMatch();
    } catch {
        $('photo-error').textContent = '這張照片讀不出來，請換成 JPG 或 PNG。';
    }
    renderPhoto();
}

function clearMatch() {
    photoMatch = null;
    $('photo-result').replaceChildren();
    $('photo-apply').hidden = true;
}

function renderPhoto() {
    $('photo-work').hidden = !photoSource;
    $('photo-pick').textContent = photoSource ? '換一張照片' : '選照片';
    if (photoSource) drawPhoto();
}

function drawPhoto() {
    if (!photoSource) return;
    const canvas = $('photo-canvas');
    const width = Math.min(canvas.parentElement.clientWidth, 460 * photoSource.width / photoSource.height);
    const scale = width / photoSource.width;
    const g = prepare(canvas, width, photoSource.height * scale);
    g.drawImage(photoSource, 0, 0, width, photoSource.height * scale);
    const map = Photo.quadMap(corners);
    const path = (...points) => {
        g.beginPath();
        points.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p.x * scale, p.y * scale));
    };
    const cols = Math.round(num('photo-cols'));
    // 直線要落在針目邊界上，使用者靠它判斷針數有沒有填對
    if (cols >= 4 && cols <= 200) {
        g.strokeStyle = '#ffffffb0';
        g.lineWidth = 1;
        for (let c = 1; c < cols; c++) { path(map(c / cols, 0), map(c / cols, 1)); g.stroke(); }
    }
    path(...corners);
    g.closePath();
    g.strokeStyle = '#3f7fc4';
    g.lineWidth = 3;
    g.stroke();
    for (const m of photoMatch?.ok ? photoMatch.mismatches : []) {
        const p = map((photoMatch.cols - 0.5 - m.x) / photoMatch.cols, (photoMatch.rows - 0.5 - m.y) / photoMatch.rows);
        g.beginPath();
        g.arc(p.x * scale, p.y * scale, 9, 0, Math.PI * 2);
        g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.stroke();
        g.strokeStyle = '#a3262a'; g.lineWidth = 2.5; g.stroke();
    }
    corners.forEach((p, i) => {
        g.beginPath();
        g.arc(p.x * scale, p.y * scale, 11, 0, Math.PI * 2);
        g.fillStyle = i === dragging ? '#3f7fc4' : '#ffffff';
        g.fill();
        g.strokeStyle = '#3f7fc4';
        g.lineWidth = 3;
        g.stroke();
    });
}

function photoPoint(event) {
    const box = $('photo-canvas').getBoundingClientRect();
    const limit = (v, high) => Math.max(0, Math.min(high, v));
    return { x: limit((event.clientX - box.left) / box.width, 1) * photoSource.width, y: limit((event.clientY - box.top) / box.height, 1) * photoSource.height };
}
$('photo-canvas').onpointerdown = event => {
    const p = photoPoint(event);
    const gaps = corners.map(c => Math.hypot(c.x - p.x, c.y - p.y));
    const near = gaps.indexOf(Math.min(...gaps));
    if (gaps[near] > 45 * photoSource.width / $('photo-canvas').clientWidth) return;
    dragging = near;
    $('photo-canvas').setPointerCapture(event.pointerId);
    clearMatch();
};
$('photo-canvas').onpointermove = event => {
    if (dragging < 0) return;
    corners[dragging] = photoPoint(event);
    drawPhoto();
};
$('photo-canvas').onpointerup = $('photo-canvas').onpointercancel = () => { dragging = -1; drawPhoto(); };

/** 四角交叉或太小時算不出東西。 */
function validQuad() {
    const turns = corners.map((a, i) => {
        const b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
        return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    });
    return turns.every(t => t > 100);
}

/** 織完 progress 步後，最上面那圈在織圖的第幾排；不在花樣段時沒有。 */
const progressFor = row => {
    const options = [];
    for (let n = 1; n <= totalRows(); n++) {
        const at = plan ? plan.steps[n - 1].chartRow : (n - 1) % chart.height;
        if (at === row) options.push(n);
    }
    return options.sort((a, b) => Math.abs(a - chart.progress) - Math.abs(b - chart.progress))[0];
};

$('photo-run').onclick = async () => {
    clearMatch();
    const cols = Math.round(num('photo-cols'));
    const say = (...lines) => $('photo-result').replaceChildren(...lines.map((textContent, i) => element('p', { textContent, className: i ? '' : 'verdict' })));
    if (!(cols >= 4 && cols <= 200)) { say('請填框內橫向有幾針（4～200）。'); return; }
    if (!validQuad()) { say('框的形狀不對，四個角不能交叉。'); return; }
    say('比對中……');
    await new Promise(resolve => setTimeout(resolve, 30));      // 先讓文字顯示出來
    const pixels = photoSource.getContext('2d').getImageData(0, 0, photoSource.width, photoSource.height);
    photoMatch = Photo.match(pixels, corners, cols, chart);
    if (photoMatch.ok) corners = photoMatch.corners;      // 顯示微調後的框，讓使用者看得到對在哪裡
    drawPhoto();
    if (!photoMatch.ok) {
        say('對不起來', '請檢查：橫向針數是否正確、直線有沒有落在針目邊界上、四個角是否剛好框住提花區，還有照片是不是這張織圖的正面。');
        return;
    }
    const near = photoMatch.tops.map(row => ({ row, progress: progressFor(row) }))
        .sort((a, b) => Math.abs(a.progress - chart.progress) - Math.abs(b.progress - chart.progress))[0];
    const label = n => plan ? Project.title(plan, plan.steps[n - 1]) : `第 ${n} ${unit()}`;
    const { mismatches } = photoMatch;
    const lines = [`最上面是花樣的第 ${near.row + 1} ${unit()}`,
        `依你目前的進度推算，已經織完「${label(near.progress)}」。框內約 ${photoMatch.rows} ${unit()}。上緣如果沒對準，可能會差一${unit()}，請跟織片核對一下。`];
    if (photoMatch.tops.length > 1) lines.push(`花樣本身有重複的地方，也可能是第 ${photoMatch.tops.filter(r => r !== near.row).map(r => r + 1).sort((a, b) => a - b).join('、')} ${unit()}，請再看一眼。`);
    if (!mismatches.length) lines.push('框內沒有發現顏色不對的針。');
    else if (mismatches.length > cols * photoMatch.rows * 0.08) lines.push('有不少針對不上，比較可能是框沒對準，而不是織錯。');
    else lines.push(`有 ${mismatches.length} 針顏色可能不對（紅圈）：${mismatches.slice(0, 8).map(m => `花樣第 ${m.row + 1} ${unit()}第 ${m.col + 1} 針，應該是${chart.palette[m.expected].name}`).join('；')}${mismatches.length > 8 ? '……' : ''}。可以用平針繡蓋過去，不必拆。`);
    say(...lines);
    $('photo-result').scrollIntoView({ block: 'nearest' });
    if (near.progress !== chart.progress) {
        $('photo-apply').hidden = false;
        $('photo-apply').textContent = `把進度改成織完「${label(near.progress)}」`;
        $('photo-apply').onclick = () => { $('photo-dialog').close(); setOption({ progress: near.progress }); };
    }
};
window.addEventListener('resize', () => { if ($('photo-dialog').open) renderPhoto(); });

start();
