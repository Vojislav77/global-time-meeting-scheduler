const DEFAULT_VISIBLE = ["New York", "London", "Tokyo", "Sydney", "Dubai", "São Paulo", "Lagos"];
const pad = n => String(n).padStart(2, '0');
const fmtCal = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

let activeTabId = null;
let notesTabs = [];
let saveTimeout;
let timeFormat = '12';
try { timeFormat = localStorage.getItem('timeFormat') || '12'; } catch {}
const formatterCache = new Map();

function loadJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function saveStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {}
}

function saveNotesTabs() {
    saveStorage('notesTabs', JSON.stringify(notesTabs));
}

function sanitizeHTML(html) {
    const div = document.createElement('div');
    div.innerHTML = html;
    div.querySelectorAll('script, iframe, object, embed, form, input, link').forEach(el => el.remove());
    div.querySelectorAll('*').forEach(el => {
        for (let i = el.attributes.length - 1; i >= 0; i--) {
            const attr = el.attributes[i].name.toLowerCase();
            if (attr.startsWith('on') || (attr === 'href' && el.attributes[i].value.trim().toLowerCase().startsWith('javascript'))) {
                el.removeAttribute(el.attributes[i].name);
            }
        }
    });
    return div.innerHTML;
}

function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2500);
}

function getFormatters(zone, format) {
    const key = `${zone}|${format}`;
    if (!formatterCache.has(key)) {
        formatterCache.set(key, {
            time: new Intl.DateTimeFormat('en-US', {
                timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit',
                hour12: format === '12'
            }),
            date: new Intl.DateTimeFormat('en-US', {
                timeZone: zone, weekday: 'short', month: 'short', day: 'numeric'
            }),
            tz: new Intl.DateTimeFormat('en-US', {
                timeZone: zone, timeZoneName: 'short'
            })
        });
    }
    return formatterCache.get(key);
}

function getLocalMinutes(date, zone) {
    const key = `hm|${zone}`;
    if (!formatterCache.has(key)) {
        formatterCache.set(key, new Intl.DateTimeFormat('en-US', {
            timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }));
    }
    const parts = formatterCache.get(key).formatToParts(date);
    const h = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
    const m = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
    return (h % 24) * 60 + m;
}

function formatMinutesDisplay(totalMinutes) {
    const norm = ((totalMinutes % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const m = norm % 60;
    if (timeFormat === '24') {
        return `${pad(h)}:${pad(m)}`;
    }
    const period = h < 12 ? 'AM' : 'PM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return m === 0 ? `${h12} ${period}` : `${h12}:${pad(m)} ${period}`;
}

function formatTimeInZone(utcMinutes, zone) {
    const now = new Date();
    const norm = ((utcMinutes % 1440) + 1440) % 1440;
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Math.floor(norm / 60), norm % 60, 0));
    return formatMinutesDisplay(getLocalMinutes(d, zone));
}

function findLongestContiguousRange(mask) {
    const n = mask.length; // 96 quarter-hour slots
    if (mask.every(Boolean)) return { startSlot: 0, slotCount: n };
    const firstGap = mask.indexOf(false);
    if (firstGap === -1) return { startSlot: 0, slotCount: n };

    let bestStart = -1;
    let bestLen = 0;
    let curStart = -1;
    let curLen = 0;

    for (let offset = 1; offset <= n; offset++) {
        const idx = (firstGap + offset) % n;
        if (mask[idx]) {
            if (curLen === 0) curStart = idx;
            curLen++;
            if (curLen > bestLen) {
                bestLen = curLen;
                bestStart = curStart;
            }
        } else {
            curLen = 0;
        }
    }
    return bestLen > 0 ? { startSlot: bestStart, slotCount: bestLen } : null;
}

function getRRule(rec) {
    if (rec === 'NONE') return '';
    if (rec === 'BIWEEKLY') return 'RRULE:FREQ=WEEKLY;INTERVAL=2';
    return `RRULE:FREQ=${rec}`;
}

document.addEventListener('DOMContentLoaded', function () {
    const toggleBtn = document.getElementById('toggleCities');
    const citySelector = document.getElementById('citySelector');
    const grid = document.getElementById('clockGrid');
    const checkboxGrid = document.getElementById('checkboxGrid');
    const searchCheckboxes = document.getElementById('searchCheckboxes');
    const selectAllBtn = document.getElementById('selectAllBtn');
    const deselectAllBtn = document.getElementById('deselectAllBtn');
    const selectionCount = document.getElementById('selectionCount');
    const cityA = document.getElementById('cityA');
    const cityB = document.getElementById('cityB');
    const durationSelect = document.getElementById('meetingDuration');
    const recurrenceSelect = document.getElementById('recurrence');
    const calcBtn = document.getElementById('calcBtn');
    const resultBox = document.getElementById('resultBox');
    const resultTitle = document.getElementById('resultTitle');
    const resultDesc = document.getElementById('resultDesc');
    const timeline = document.getElementById('timeline');
    const calendarLinks = document.getElementById('calendarLinks');
    const themeToggle = document.getElementById('themeToggle');
    const shareBtn = document.getElementById('shareBtn');
    const notesArea = document.getElementById('notesArea');
    const saveStatus = document.getElementById('saveStatus');
    const tabsHeader = document.getElementById('tabsHeader');
    const qrModal = document.getElementById('qrModal');
    const qrContainer = document.getElementById('qrContainer');
    const qrImage = document.getElementById('qrImage');
    const qrStatus = document.getElementById('qrStatus');
    const timeFormatToggle = document.getElementById('timeFormatToggle');
    const supportBtn = document.getElementById('supportBtn');
    const supportModal = document.getElementById('supportModal');
    const schedulerSubtitle = document.getElementById('schedulerSubtitle');
    const timelineLabels = document.getElementById('timelineLabels');

    const savedCities = loadJSON('selectedCities', null);
    const initialVisible = Array.isArray(savedCities) ? new Set(savedCities) : new Set(DEFAULT_VISIBLE);
    const clockItems = [];

    function saveSelectedCities() {
        const checked = Array.from(checkboxGrid.querySelectorAll('input:checked')).map(cb => cb.dataset.city);
        saveStorage('selectedCities', JSON.stringify(checked));
    }

    cities.forEach((city, i) => {
        const isChecked = initialVisible.has(city.name);

        const cb = document.createElement('div');
        cb.className = 'checkbox-item';
        cb.dataset.name = city.name.toLowerCase();

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = `cb-${i}`;
        input.dataset.city = city.name;
        input.checked = isChecked;
        input.setAttribute('aria-label', `Show ${city.name} clock`);

        const label = document.createElement('label');
        label.htmlFor = `cb-${i}`;
        label.textContent = city.name;

        cb.append(input, label);
        checkboxGrid.appendChild(cb);

        const card = document.createElement('div');
        card.className = `clock-card ${isChecked ? '' : 'hidden'}`;
        card.dataset.name = city.name.toLowerCase();
        card.setAttribute('role', 'status');
        card.setAttribute('aria-label', `${city.name} time`);

        const cityEl = document.createElement('div');
        cityEl.className = 'clock-city';
        cityEl.textContent = city.name;

        const timeEl = document.createElement('div');
        timeEl.className = 'clock-time';
        timeEl.setAttribute('aria-live', 'polite');
        timeEl.textContent = '--:--:--';

        const dateEl = document.createElement('div');
        dateEl.className = 'clock-date';
        dateEl.textContent = 'Loading...';

        const tzEl = document.createElement('div');
        tzEl.className = 'clock-tz';
        tzEl.textContent = '---';

        card.append(cityEl, timeEl, dateEl, tzEl);
        grid.appendChild(card);

        const item = { city, card, timeEl, dateEl, tzEl };
        clockItems.push(item);

        input.addEventListener('change', e => {
            card.classList.toggle('hidden', !e.target.checked);
            saveSelectedCities();
            updateCount();
            if (e.target.checked) updateSingleClock(item, new Date());
        });

        cityA.add(new Option(city.name, city.name));
        cityB.add(new Option(city.name, city.name));
    });

    notesTabs = loadJSON('notesTabs', null);
    if (!Array.isArray(notesTabs) || notesTabs.length === 0) {
        notesTabs = [{ id: 'default', title: 'General', content: '' }];
        saveNotesTabs();
    }
    renderTabs();

    const savedTheme = localStorage.getItem('theme') || 'light';
    document.body.classList.toggle('dark', savedTheme === 'dark');
    themeToggle.textContent = savedTheme === 'dark' ? '☀️ Theme' : '🌙 Theme';

    timeFormatToggle.textContent = timeFormat === '12' ? '🕐 12h' : '🕑 24h';
    updateSubtitle();
    updateTimelineLabels();

    updateClocks();
    setInterval(updateClocks, 1000);
    updateCount();

    toggleBtn.addEventListener('click', () => {
        const open = citySelector.classList.toggle('open');
        toggleBtn.classList.toggle('active', open);
        toggleBtn.setAttribute('aria-expanded', open);
        if (open) searchCheckboxes.focus();
    });

    searchCheckboxes.addEventListener('input', e => {
        const q = e.target.value.toLowerCase();
        checkboxGrid.querySelectorAll('.checkbox-item').forEach(item =>
            item.classList.toggle('hidden', !item.dataset.name.includes(q))
        );
    });

    searchCheckboxes.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            searchCheckboxes.value = '';
            searchCheckboxes.dispatchEvent(new Event('input'));
            citySelector.classList.remove('open');
            toggleBtn.classList.remove('active');
            toggleBtn.setAttribute('aria-expanded', 'false');
            toggleBtn.focus();
        }
    });

    checkboxGrid.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.target.type === 'checkbox') {
            e.target.checked = !e.target.checked;
            e.target.dispatchEvent(new Event('change'));
        }
    });

    selectAllBtn.addEventListener('click', () => {
        checkboxGrid.querySelectorAll('input').forEach((cb, idx) => {
            cb.checked = true;
            clockItems[idx].card.classList.remove('hidden');
        });
        saveSelectedCities();
        updateCount();
        updateClocks();
    });

    deselectAllBtn.addEventListener('click', () => {
        checkboxGrid.querySelectorAll('input').forEach((cb, idx) => {
            cb.checked = false;
            clockItems[idx].card.classList.add('hidden');
        });
        saveSelectedCities();
        updateCount();
    });

    themeToggle.addEventListener('click', () => {
        const isDark = document.body.classList.toggle('dark');
        localStorage.setItem('theme', isDark ? 'dark' : 'light');
        themeToggle.textContent = isDark ? '☀️ Theme' : '🌙 Theme';
    });

    timeFormatToggle.addEventListener('click', () => {
        timeFormat = timeFormat === '12' ? '24' : '12';
        localStorage.setItem('timeFormat', timeFormat);
        timeFormatToggle.textContent = timeFormat === '12' ? '🕐 12h' : '🕑 24h';
        updateClocks();
        updateSubtitle();
        updateTimelineLabels();
        if (resultBox.classList.contains('show')) calcBtn.click();
        showToast(`Switched to ${timeFormat}-hour format`);
    });

    shareBtn.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            showToast('✅ Link copied!');
        } catch {
            prompt('Copy link:', location.href);
        }
    });

    function renderCalendarLinks(c1, c2, startMin, windowSummary, durMin, rec) {
        calendarLinks.innerHTML = '';
        const now = new Date();
        const start = new Date(Date.UTC(
            now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(),
            Math.floor(startMin / 60), startMin % 60, 0
        ));
        const end = new Date(start.getTime() + durMin * 60 * 1000);
        const title = encodeURIComponent(`Meeting: ${c1} & ${c2}`);
        const recStr = rec !== 'NONE' ? `Recurrence: ${rec}\n` : '';
        const details = encodeURIComponent(`${recStr}Duration: ${durMin} min\nWindow: ${windowSummary}\nParticipants: ${c1} | ${c2}\nAuto-adjusts to local timezones.`);
        const dates = `${fmtCal(start)}/${fmtCal(end)}`;
        const rrule = getRRule(rec);
        const recurParam = rrule ? `&recur=${encodeURIComponent(rrule)}` : '';

        const googleLink = document.createElement('a');
        googleLink.href = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${dates}&details=${details}${recurParam}`;
        googleLink.target = '_blank';
        googleLink.rel = 'noopener';
        googleLink.className = 'cal-btn';
        googleLink.setAttribute('aria-label', 'Add to Google Calendar');
        googleLink.textContent = '📅 Google';

        const outlookLink = document.createElement('a');
        outlookLink.href = `https://outlook.office.com/calendar/0/action/compose?rru=addevent&startdt=${fmtCal(start)}&enddt=${fmtCal(end)}&subject=${title}&body=${details}`;
        outlookLink.target = '_blank';
        outlookLink.rel = 'noopener';
        outlookLink.className = 'cal-btn';
        outlookLink.setAttribute('aria-label', 'Add to Outlook');
        outlookLink.textContent = '🟦 Outlook';

        const icalBtn = document.createElement('button');
        icalBtn.className = 'cal-btn';
        icalBtn.setAttribute('aria-label', 'Download iCal file');
        icalBtn.textContent = '🍎 iCal';
        icalBtn.addEventListener('click', () => downloadICS(c1, c2, start, end, rec));

        const emailBtn = document.createElement('button');
        emailBtn.className = 'cal-btn';
        emailBtn.setAttribute('aria-label', 'Send email invite');
        emailBtn.textContent = '📧 Email';
        emailBtn.addEventListener('click', () => exportEmail(c1, c2, windowSummary, durMin, rec));

        const qrBtn = document.createElement('button');
        qrBtn.className = 'cal-btn';
        qrBtn.setAttribute('aria-label', 'Show QR code');
        qrBtn.textContent = '📱 QR';
        qrBtn.addEventListener('click', () => showQR());

        calendarLinks.append(googleLink, outlookLink, icalBtn, emailBtn, qrBtn);
    }

    calcBtn.addEventListener('click', () => {
        const c1 = cityA.value, c2 = cityB.value;
        if (!c1 || !c2) return alert('Select two cities.');
        calendarLinks.innerHTML = '';

        const tz1 = cities.find(c => c.name === c1).zone;
        const tz2 = cities.find(c => c.name === c2).zone;
        const durMin = parseInt(durationSelect.value, 10);
        const rec = recurrenceSelect.value;

        const now = new Date();
        const fullMask = new Array(96).fill(false);
        const partialMask = new Array(96).fill(false);

        for (let slot = 0; slot < 96; slot++) {
            const utcMin = slot * 15;
            const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Math.floor(utcMin / 60), utcMin % 60, 0));
            const m1 = getLocalMinutes(d, tz1);
            const m2 = getLocalMinutes(d, tz2);

            if (m1 >= 9 * 60 && m1 < 17 * 60 && m2 >= 9 * 60 && m2 < 17 * 60) {
                fullMask[slot] = true;
            } else if (m1 >= 7 * 60 && m1 < 19 * 60 && m2 >= 7 * 60 && m2 < 19 * 60) {
                partialMask[slot] = true;
            }
        }

        const fullHours = [];
        const partialHours = [];
        for (let h = 0; h < 24; h++) {
            const sliceFull = fullMask.slice(h * 4, h * 4 + 4);
            const slicePartial = partialMask.slice(h * 4, h * 4 + 4);
            if (sliceFull.some(Boolean)) fullHours.push(h);
            else if (slicePartial.some(Boolean)) partialHours.push(h);
        }

        const fullRange = findLongestContiguousRange(fullMask);
        const partialRange = findLongestContiguousRange(partialMask);

        if (fullRange) {
            renderTimeline(fullHours, []);
            updateTimelineLabels();

            const startMin = fullRange.startSlot * 15;
            const endMin = startMin + fullRange.slotCount * 15;
            const hrs = +(fullRange.slotCount / 4).toFixed(2);

            const utcStr = `${formatMinutesDisplay(startMin)} – ${formatMinutesDisplay(endMin)} UTC`;
            const c1Str = `${formatTimeInZone(startMin, tz1)} – ${formatTimeInZone(endMin, tz1)}`;
            const c2Str = `${formatTimeInZone(startMin, tz2)} – ${formatTimeInZone(endMin, tz2)}`;
            const summary = `${c1}: ${c1Str} | ${c2}: ${c2Str} (${utcStr})`;

            resultTitle.textContent = '✅ Overlap Found';
            resultDesc.innerHTML = '';
            const line1 = document.createElement('div');
            line1.innerHTML = `<strong>${c1}</strong>: ${c1Str} &nbsp;|&nbsp; <strong>${c2}</strong>: ${c2Str}`;
            const line2 = document.createElement('div');
            line2.textContent = `UTC: ${utcStr} (${hrs} ${hrs === 1 ? 'hr' : 'hrs'} available)`;
            resultDesc.append(line1, line2);

            renderCalendarLinks(c1, c2, startMin, summary, durMin, rec);
        } else if (partialRange) {
            renderTimeline([], partialHours);
            updateTimelineLabels();

            const startMin = partialRange.startSlot * 15;
            const endMin = startMin + partialRange.slotCount * 15;
            const hrs = +(partialRange.slotCount / 4).toFixed(2);

            const utcStr = `${formatMinutesDisplay(startMin)} – ${formatMinutesDisplay(endMin)} UTC`;
            const c1Str = `${formatTimeInZone(startMin, tz1)} – ${formatTimeInZone(endMin, tz1)}`;
            const c2Str = `${formatTimeInZone(startMin, tz2)} – ${formatTimeInZone(endMin, tz2)}`;
            const summary = `${c1}: ${c1Str} | ${c2}: ${c2Str} (${utcStr})`;

            resultTitle.textContent = '⚠️ Partial Overlap';
            resultDesc.innerHTML = '';
            const line1 = document.createElement('div');
            line1.innerHTML = `No full 9–5 overlap, but both are within 7 AM – 7 PM: <strong>${c1}</strong>: ${c1Str} &nbsp;|&nbsp; <strong>${c2}</strong>: ${c2Str}`;
            const line2 = document.createElement('div');
            line2.textContent = `UTC: ${utcStr} (${hrs} ${hrs === 1 ? 'hr' : 'hrs'} available)`;
            resultDesc.append(line1, line2);

            renderCalendarLinks(c1, c2, startMin, summary, durMin, rec);
        } else {
            renderTimeline([], []);
            updateTimelineLabels();
            resultTitle.textContent = '⚠️ No Overlap';
            resultDesc.textContent = `${c1} & ${c2} have no overlapping business hours (even within 7 AM – 7 PM). Consider flexible hours or asynchronous communication.`;
        }
        resultBox.classList.add('show');
    });

    supportBtn.addEventListener('click', () => {
        supportModal.classList.add('show');
        supportModal.querySelector('.btn').focus();
    });

    qrModal.addEventListener('click', e => { if (e.target === qrModal) closeQR(); });
    supportModal.addEventListener('click', e => { if (e.target === supportModal) closeSupport(); });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            if (qrModal.classList.contains('show')) closeQR();
            if (supportModal.classList.contains('show')) closeSupport();
        }
    });

    function updateSingleClock(item, now) {
        const fmt = getFormatters(item.city.zone, timeFormat);
        item.timeEl.textContent = fmt.time.format(now);

        const parts = fmt.date.formatToParts(now);
        const w = parts.find(p => p.type === 'weekday')?.value;
        const m = parts.find(p => p.type === 'month')?.value;
        const d = parts.find(p => p.type === 'day')?.value;
        item.dateEl.textContent = timeFormat === '24' ? `${d} ${m}, ${w}` : `${w}, ${m} ${d}`;

        item.tzEl.textContent = fmt.tz.formatToParts(now).find(p => p.type === 'timeZoneName')?.value || '';
    }

    function updateClocks() {
        const now = new Date();
        for (let i = 0; i < clockItems.length; i++) {
            const item = clockItems[i];
            if (!item.card.classList.contains('hidden')) {
                updateSingleClock(item, now);
            }
        }
    }

    function updateSubtitle() {
        schedulerSubtitle.textContent = timeFormat === '24'
            ? 'Find the best window for 09:00 - 17:00 business hours'
            : 'Find the best window for 9 AM - 5 PM business hours';
    }

    function updateTimelineLabels() {
        const labels = timeFormat === '24'
            ? ['00:00 UTC', '06:00', '12:00', '18:00', '24:00 UTC']
            : ['12 AM UTC', '6 AM', '12 PM', '6 PM', '12 AM UTC'];
        timelineLabels.innerHTML = labels.map(x => `<span>${x}</span>`).join('');
    }

    function updateCount() {
        selectionCount.textContent = `${checkboxGrid.querySelectorAll('input:checked').length} selected`;
    }

    function renderTabs() {
        if (!notesTabs.find(t => t.id === activeTabId)) activeTabId = notesTabs[0].id;
        tabsHeader.innerHTML = '';

        notesTabs.forEach(t => {
            const tab = document.createElement('div');
            tab.className = `tab ${t.id === activeTabId ? 'active' : ''}`;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(t.id === activeTabId));
            tab.tabIndex = 0;
            tab.addEventListener('click', () => switchTab(t.id));

            const titleSpan = document.createElement('span');
            titleSpan.textContent = t.title;
            tab.appendChild(titleSpan);

            if (t.id !== 'default') {
                const delBtn = document.createElement('button');
                delBtn.setAttribute('aria-label', `Delete ${t.title} tab`);
                delBtn.textContent = '×';
                delBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    deleteTab(t.id);
                });
                tab.appendChild(delBtn);
            }
            tabsHeader.appendChild(tab);
        });

        const addBtn = document.createElement('button');
        addBtn.className = 'tab-add';
        addBtn.setAttribute('aria-label', 'Add new note tab');
        addBtn.textContent = '+';
        addBtn.addEventListener('click', addTab);
        tabsHeader.appendChild(addBtn);

        const active = notesTabs.find(t => t.id === activeTabId);
        notesArea.innerHTML = active ? sanitizeHTML(active.content) : '';
    }

    function addTab() {
        const current = notesTabs.find(t => t.id === activeTabId);
        if (current) current.content = notesArea.innerHTML;
        const id = 'tab_' + Date.now();
        notesTabs.push({ id, title: `Note ${notesTabs.length}`, content: '' });
        activeTabId = id;
        saveNotesTabs();
        renderTabs();
    }

    function switchTab(id) {
        const current = notesTabs.find(t => t.id === activeTabId);
        if (current) current.content = notesArea.innerHTML;
        activeTabId = id;
        saveNotesTabs();
        renderTabs();
    }

    function deleteTab(id) {
        if (notesTabs.length <= 1) return;
        notesTabs = notesTabs.filter(t => t.id !== id);
        if (activeTabId === id) activeTabId = notesTabs[0].id;
        saveNotesTabs();
        renderTabs();
    }

    function clearCurrentNote() {
        if (confirm('Clear current tab?')) {
            const current = notesTabs.find(t => t.id === activeTabId);
            if (current) current.content = '';
            saveNotesTabs();
            renderTabs();
        }
    }

    function formatText(cmd) {
        document.execCommand(cmd, false, null);
        notesArea.focus();
    }

    notesArea.addEventListener('paste', e => {
        e.preventDefault();
        document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    });

    notesArea.addEventListener('input', () => {
        saveStatus.textContent = '💾 Saving...';
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => {
            const current = notesTabs.find(t => t.id === activeTabId);
            if (current) current.content = notesArea.innerHTML;
            saveNotesTabs();
            saveStatus.textContent = '✅ Saved';
        }, 500);
    });

    tabsHeader.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.target.click();
        }
    });

    function renderTimeline(overlap, partial) {
        timeline.innerHTML = '';
        for (let i = 0; i < 24; i++) {
            const s = document.createElement('div');
            if (overlap.includes(i)) s.className = 'time-slot overlap';
            else if (partial.includes(i)) s.className = 'time-slot partial';
            else s.className = 'time-slot';
            const label = `${formatMinutesDisplay(i * 60)} UTC`;
            s.setAttribute('aria-label', `${label}: ${overlap.includes(i) ? 'Full overlap' : partial.includes(i) ? 'Partial overlap' : 'No overlap'}`);
            timeline.appendChild(s);
        }
    }

    function downloadICS(c1, c2, s, e, rec) {
        const rrule = getRRule(rec);
        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//GlobalTimeTracker//EN',
            'BEGIN:VEVENT',
            `DTSTART:${fmtCal(s)}`,
            `DTEND:${fmtCal(e)}`
        ];
        if (rrule) lines.push(rrule);
        lines.push(
            `SUMMARY:Meeting: ${c1} & ${c2}`,
            `DESCRIPTION:Participants: ${c1} | ${c2}`,
            'END:VEVENT',
            'END:VCALENDAR'
        );
        const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `meeting-${c1.replace(/[^a-z0-9]/gi, '_')}-${c2.replace(/[^a-z0-9]/gi, '_')}.ics`;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    function exportEmail(c1, c2, windowSummary, dur, rec) {
        const subj = encodeURIComponent(`Meeting: ${c1} & ${c2}`);
        const body = encodeURIComponent(`CITIES: ${c1} & ${c2}\nWINDOW: ${windowSummary}\nDURATION: ${dur} min\nRECURRENCE: ${rec}\n\nNOTES:\n${notesArea.innerText || 'None'}`);
        location.href = `mailto:?subject=${subj}&body=${body}`;
    }

    function showQR() {
        const url = location.href;
        qrContainer.innerHTML = '';
        if (typeof QRCode !== 'undefined') {
            qrImage.style.display = 'none';
            qrContainer.style.display = 'flex';
            new QRCode(qrContainer, {
                text: url,
                width: 200,
                height: 200,
                colorDark: '#1e2d3d',
                colorLight: '#ffffff',
                correctLevel: QRCode.CorrectLevel.M
            });
        } else {
            qrContainer.style.display = 'none';
            const fallbackUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&bgcolor=ffffff&color=1e2d3d&data=${encodeURIComponent(url)}`;
            qrImage.src = fallbackUrl;
            qrImage.style.display = '';
            qrImage.onerror = () => {
                qrImage.style.display = 'none';
                qrStatus.textContent = `QR unavailable offline. Copy: ${url.slice(0, 40)}...`;
            };
        }
        qrModal.classList.add('show');
    }

    function closeQR() {
        qrModal.classList.remove('show');
        qrContainer.innerHTML = '';
        qrContainer.style.display = 'none';
        qrImage.style.display = 'none';
        qrImage.onerror = null;
        qrStatus.textContent = 'Scan to open this dashboard';
    }

    function exportNotesTxt() {
        const current = notesTabs.find(t => t.id === activeTabId);
        if (!current) return;
        current.content = notesArea.innerHTML;
        const text = notesArea.innerText.trim();
        const blob = new Blob([text || 'No notes yet.'], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${current.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.txt`;
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('✅ Notes exported!');
    }

    function closeSupport() {
        supportModal.classList.remove('show');
    }

    Object.assign(window, {
        addTab,
        switchTab,
        deleteTab,
        clearCurrentNote,
        formatText,
        showQR,
        closeQR,
        exportNotesTxt,
        closeSupport
    });
});
