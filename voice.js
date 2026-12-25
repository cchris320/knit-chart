/* 朗讀與語音指令。只管聲音，不知道織圖的事。 */
(function () {
    const synth = window.speechSynthesis;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    /* ---------- 朗讀 ---------- */

    let job = 0;
    let reading = false;
    let timer = 0;
    let current = null;      // 保留參照，否則有些瀏覽器會回收掉，onend 不觸發

    function hush() {
        job++;
        reading = false;
        clearTimeout(timer);
        synth?.cancel();
    }

    /** 一句唸完才送下一句；整段一次送出時，Chrome 唸太久會自己中斷。 */
    function say(phrases, pauseSeconds = 0) {
        if (!synth) return;
        hush();
        const id = job;
        reading = true;
        const voice = synth.getVoices().find(v => /^zh[-_]TW/i.test(v.lang));
        const next = i => {
            if (id !== job) return;
            if (i >= phrases.length) { reading = false; return; }
            current = new SpeechSynthesisUtterance(phrases[i]);
            current.lang = 'zh-TW';
            if (voice) current.voice = voice;
            // 第一句是「第幾圈」，後面不必停
            const go = () => { if (id === job) timer = setTimeout(next, i ? pauseSeconds * 1000 : 0, i + 1); };
            current.onend = go;
            current.onerror = event => {
                if (id !== job) return;
                reading = false;
                if (!['canceled', 'interrupted'].includes(event.error)) api.onproblem('這台裝置唸不出中文，請確認系統已安裝中文語音。');
            };
            synth.speak(current);
        };
        next(0);
    }

    /* ---------- 聆聽 ---------- */

    let recognizer = null;
    let listening = false;
    let quickEnds = 0;
    let lastCommand = { name: '', at: 0 };

    const PROBLEMS = {
        'not-allowed': '麥克風沒有開放。請在瀏覽器的網站設定允許麥克風，再按一次。',
        'service-not-allowed': '這個瀏覽器不提供語音辨識，請改用 Chrome 或 Safari 直接開啟網頁。',
        'audio-capture': '找不到麥克風。',
        'network': '語音辨識需要網路，目前連不上。',
        'language-not-supported': '這個瀏覽器不支援中文語音辨識。'
    };

    function listen() {
        if (!Recognition || listening) return;
        listening = true;
        quickEnds = 0;
        open();
        api.onchange();
    }

    function open() {
        const mine = recognizer = new Recognition();
        const startedAt = Date.now();
        mine.lang = 'zh-TW';
        mine.continuous = true;
        mine.maxAlternatives = 3;
        mine.onresult = event => {
            if (!listening || mine !== recognizer) return;
            quickEnds = 0;
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i];
                if (!result.isFinal) continue;
                const heard = Array.from(result, r => r.transcript);
                const name = heard.map(t => api.parse(t, reading)).find(Boolean) || null;
                // Android 會把同一句回報兩次
                if (name && name === lastCommand.name && Date.now() - lastCommand.at < 1200) continue;
                if (name) lastCommand = { name, at: Date.now() };
                api.oncommand(name, heard[0].trim());
            }
        };
        mine.onerror = event => {
            if (mine !== recognizer || !PROBLEMS[event.error]) return;     // 沒聲音等狀況會自動重開
            deafen();
            api.onproblem(PROBLEMS[event.error]);
        };
        // 瀏覽器安靜一陣子就會自己結束，要一直重開才能持續聽
        mine.onend = () => {
            if (!listening || mine !== recognizer) return;
            quickEnds = Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
            if (quickEnds >= 5) {
                deafen();
                api.onproblem('語音辨識一直中斷，已先關閉。可能有其他程式正在用麥克風。');
                return;
            }
            setTimeout(() => { if (listening && mine === recognizer) open(); }, 250);
        };
        try {
            mine.start();
        } catch {
            deafen();
            api.onproblem('語音辨識啟動失敗，請再按一次。');
        }
    }

    function deafen() {
        if (!listening) return;
        listening = false;
        const old = recognizer;
        recognizer = null;
        try { old?.abort(); } catch { /* 已經結束 */ }
        api.onchange();
    }

    const api = window.Voice = {
        canSpeak: Boolean(synth), canListen: Boolean(Recognition),
        say, hush, listen, deafen,
        isListening: () => listening,
        parse: () => null, oncommand() {}, onproblem() {}, onchange() {}
    };
})();
