// ==UserScript==
// @name         Steam Profile Multi Award Queue
// @namespace    steamcommunity.profile-award-queue
// @version      1.1.3
// @description  Queue and send multiple Steam profile community awards without refreshing the page.
// @match        https://steamcommunity.com/id/*
// @match        https://steamcommunity.com/profiles/*
// @homepageURL  https://github.com/saintordevil/steam-profile-award-queue
// @supportURL   https://github.com/saintordevil/steam-profile-award-queue/issues
// @updateURL    https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js
// @downloadURL  https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js
// @require      https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.steampowered.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_NAME = 'SteamAwardQueue';
    const SCRIPT_VERSION = '1.1.3';
    const LOG_PREFIX = '[SteamAwardQueue]';
    const API_BASE = 'https://api.steampowered.com/ILoyaltyRewardsService/';
    const AWARD_ICON_BASE = 'https://store.cloudflare.steamstatic.com/public/images/loyalty/reactions/still/';
    const PROFILE_TARGET_TYPE = 3;
    const SEND_DELAY_MS = 900;
    const RELOAD_AFTER_SEND_DELAY_MS = 1200;
    const RECENT_SENDS_KEY = 'recentProfileAwardSends';
    const SELECTED_QUEUE_KEY = 'selectedProfileAwardQueue';
    const DRY_RUN_DEFAULT_OFF_KEY = 'dryRunDefaultOffApplied';
    const RECENT_SEND_TTL_MS = 10 * 60 * 1000;
    const applyDryRunDefaultOff = !GM_getValue(DRY_RUN_DEFAULT_OFF_KEY, false);

    const state = {
        targetSteamId: '',
        targetName: '',
        selfSteamId: '',
        token: '',
        awards: [],
        selected: new Set(),
        receivedCounts: new Map(),
        recentlySent: new Map(),
        availablePoints: null,
        running: false,
        stopRequested: false,
        loaded: false,
        awardMotionSignature: '',
        ui: {},
    };

    const settings = {
        dryRun: applyDryRunDefaultOff ? false : GM_getValue('dryRun', false),
        skipReceived: GM_getValue('skipReceived', true),
        stopOnError: GM_getValue('stopOnError', true),
    };

    if (applyDryRunDefaultOff) {
        GM_setValue('dryRun', false);
        GM_setValue(DRY_RUN_DEFAULT_OFF_KEY, true);
    }

    function log(level, message, data) {
        const normalized = level || 'info';
        const stamp = new Date().toLocaleTimeString();
        const line = `${stamp} ${normalized.toUpperCase()} ${message}`;

        if (data !== undefined) {
            if (normalized === 'error') {
                console.error(LOG_PREFIX, message, redactForLog(data));
            } else if (normalized === 'warn') {
                console.warn(LOG_PREFIX, message, redactForLog(data));
            } else {
                console.log(LOG_PREFIX, message, redactForLog(data));
            }
        } else if (normalized === 'error') {
            console.error(LOG_PREFIX, message);
        } else if (normalized === 'warn') {
            console.warn(LOG_PREFIX, message);
        } else {
            console.log(LOG_PREFIX, message);
        }

        if (state.ui.log) {
            const row = document.createElement('div');
            row.className = `saq-log-line saq-log-${normalized}`;
            row.textContent = line;
            state.ui.log.prepend(row);
            while (state.ui.log.children.length > 120) {
                state.ui.log.lastElementChild.remove();
            }
        }
    }

    function redactForLog(value) {
        if (typeof value === 'string') {
            return value.replace(/access_token=[^&\s]+/gi, 'access_token=[redacted]');
        }
        if (!value || typeof value !== 'object') {
            return value;
        }

        try {
            return JSON.parse(JSON.stringify(value, (key, innerValue) => {
                if (/token|access_token|webapi/i.test(key)) {
                    return '[redacted]';
                }
                if (typeof innerValue === 'string') {
                    return innerValue.replace(/access_token=[^&\s]+/gi, 'access_token=[redacted]');
                }
                return innerValue;
            }));
        } catch (_) {
            return '[unserializable data]';
        }
    }

    function shortSteamId(steamId) {
        return steamId ? `${steamId.slice(0, 6)}...${steamId.slice(-4)}` : 'unknown';
    }

    function sleep(ms) {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

    function awardIconUrl(reactionId) {
        const id = Number(reactionId);
        return Number.isFinite(id) ? `${AWARD_ICON_BASE}${id}.png` : '';
    }

    function prefersReducedMotion() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function motionEngine() {
        let requiredGsap = null;
        try {
            requiredGsap = typeof gsap !== 'undefined' ? gsap : null;
        } catch (_) {
            requiredGsap = null;
        }
        return requiredGsap || unsafeWindowSafe('gsap') || window.gsap || null;
    }

    function animatePanelIn(panel) {
        if (!panel || prefersReducedMotion()) {
            return;
        }

        const gsap = motionEngine();
        if (gsap?.fromTo) {
            gsap.fromTo(panel, {
                autoAlpha: 0,
                y: 18,
                scale: 0.985,
            }, {
                autoAlpha: 1,
                y: 0,
                scale: 1,
                duration: 0.48,
                ease: 'power3.out',
                clearProps: 'transform',
            });
            return;
        }

        panel.animate([
            { opacity: 0, transform: 'translate3d(0, 18px, 0) scale(0.985)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ], {
            duration: 480,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        });
    }

    function animateAwardCards() {
        if (!state.ui.awardGrid || prefersReducedMotion()) {
            return;
        }

        const cards = Array.from(state.ui.awardGrid.querySelectorAll('.saq-award'));
        if (!cards.length) {
            return;
        }

        const gsap = motionEngine();
        if (gsap?.fromTo) {
            gsap.fromTo(cards, {
                autoAlpha: 0,
                y: 8,
                scale: 0.992,
            }, {
                autoAlpha: 1,
                y: 0,
                scale: 1,
                duration: 0.32,
                stagger: 0.018,
                ease: 'power2.out',
                clearProps: 'transform',
            });
            return;
        }

        cards.forEach((card, index) => {
            card.animate([
                { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.992)' },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ], {
                duration: 300,
                delay: Math.min(index * 18, 180),
                easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            });
        });
    }

    function pulseStatus() {
        if (!state.ui.status || prefersReducedMotion()) {
            return;
        }

        const gsap = motionEngine();
        if (gsap?.fromTo) {
            gsap.fromTo(state.ui.status, { scale: 0.992 }, {
                scale: 1,
                duration: 0.2,
                ease: 'power2.out',
                clearProps: 'transform',
            });
        }
    }

    function getApplicationConfig() {
        const configNode = document.querySelector('#application_config');
        if (!configNode) {
            return { loyalty: {}, userInfo: {} };
        }

        return {
            loyalty: parseDatasetJson(configNode.dataset.loyaltystore),
            userInfo: parseDatasetJson(configNode.dataset.userinfo),
        };
    }

    function parseDatasetJson(raw) {
        if (!raw) {
            return {};
        }

        try {
            return JSON.parse(raw);
        } catch (error) {
            log('warn', 'Failed to parse Steam page config JSON.', error.message);
            return {};
        }
    }

    function detectProfileTarget() {
        const pageProfile = unsafeWindowSafe('g_rgProfileData') || window.g_rgProfileData || {};
        const pathProfileMatch = window.location.pathname.match(/^\/profiles\/(\d+)/);

        state.targetSteamId = String(pageProfile.steamid || (pathProfileMatch && pathProfileMatch[1]) || '').trim();
        state.targetName = String(pageProfile.personaname || document.querySelector('.actual_persona_name')?.textContent || 'Profile').trim();
        state.selfSteamId = String(unsafeWindowSafe('g_steamID') || window.g_steamID || '').trim();

        const config = getApplicationConfig();
        state.token = String(
            config.loyalty.webapi_token ||
            config.loyalty.token ||
            document.querySelector('#application_config')?.dataset.loyalty_webapi_token ||
            unsafeWindowSafe('g_wapit') ||
            ''
        ).replace(/^"|"$/g, '').trim();

        log('info', 'Profile data captured.', {
            target: shortSteamId(state.targetSteamId),
            targetName: state.targetName,
            hasToken: Boolean(state.token),
            self: shortSteamId(state.selfSteamId),
            loggedIn: Boolean(config.userInfo.logged_in),
        });

        return Boolean(state.targetSteamId);
    }

    function unsafeWindowSafe(name) {
        try {
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow[name] !== undefined) {
                return unsafeWindow[name];
            }
        } catch (_) {
            return undefined;
        }

        return undefined;
    }

    function gmRequest(method, url, bodyParams) {
        return new Promise((resolve, reject) => {
            const request = {
                method,
                url,
                timeout: 20000,
                responseType: 'json',
                onload: response => {
                    const payload = response.response || parseJsonMaybe(response.responseText);
                    if (response.status >= 200 && response.status < 300) {
                        resolve({
                            status: response.status,
                            headers: response.responseHeaders || '',
                            body: payload || {},
                        });
                    } else {
                        const error = new Error(`HTTP ${response.status}`);
                        error.response = payload;
                        error.headers = response.responseHeaders || '';
                        reject(error);
                    }
                },
                onerror: error => reject(error),
                ontimeout: () => reject(new Error('Request timed out')),
            };

            if (bodyParams) {
                request.headers = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' };
                request.data = new URLSearchParams(bodyParams).toString();
            }

            GM_xmlhttpRequest(request);
        });
    }

    function parseJsonMaybe(text) {
        if (!text) {
            return null;
        }

        try {
            return JSON.parse(text);
        } catch (_) {
            return null;
        }
    }

    async function apiGet(method, params = {}) {
        const url = `${API_BASE}${method}/v1/?${new URLSearchParams(params).toString()}`;
        log('info', `API GET ${method}`);
        return gmRequest('GET', url);
    }

    async function apiPost(method, params = {}) {
        log('info', `API POST ${method}`);
        return gmRequest('POST', `${API_BASE}${method}/v1/`, params);
    }

    async function loadAwardData() {
        if (!detectProfileTarget()) {
            setStatus('This page does not expose a Steam profile id.', 'bad');
            log('error', 'Missing target SteamID. Use a Steam profile page.');
            return;
        }

        setStatus('Loading award data...', 'busy');
        setBusy(true);

        try {
            loadRecentlySent();

            const [configResponse, summaryResponse, pointsResponse] = await Promise.all([
                apiGet('GetReactionConfig', { elanguage: 0 }),
                apiGet('GetReactionsSummaryForUser', { steamid: state.targetSteamId }),
                loadAvailablePoints(),
            ]);

            const reactions = configResponse.body?.response?.reactions || [];
            const profileSummary = summaryResponse.body?.response?.profile || [];

            state.receivedCounts = new Map(profileSummary.map(item => [Number(item.reactionid), Number(item.received || 0)]));
            pruneRecentlySent();
            state.awards = reactions
                .filter(award => Boolean(award.purchaseable))
                .filter(award => Array.isArray(award.valid_target_types) && award.valid_target_types.includes(PROFILE_TARGET_TYPE))
                .sort((a, b) => Number(a.reactionid) - Number(b.reactionid))
                .map(award => {
                    const id = Number(award.reactionid);
                    const received = Math.max(state.receivedCounts.get(id) || 0, wasRecentlySent(id) ? 1 : 0);
                    return {
                        id,
                        title: String(award.localized_title || `Award ${award.reactionid}`),
                        description: String(award.localized_desc || ''),
                        cost: Number(award.points_cost || 0),
                        iconUrl: awardIconUrl(id),
                        received,
                    };
                });

            state.loaded = true;
            restoreSelectedAwardsOrDefault();
            renderAwards({ animate: true });
            renderSummary();
            setStatus(`Loaded ${state.awards.length} current profile awards.`, 'good');
            log('info', 'Award definitions loaded.', {
                count: state.awards.length,
                target: shortSteamId(state.targetSteamId),
                availablePoints: state.availablePoints,
            });

            if (!state.token) {
                setStatus('Loaded, but Steam did not expose a web API token. Sign in and refresh.', 'bad');
                log('warn', 'No loyalty web API token found on page. Sending is disabled until logged in.');
            }
            return true;
        } catch (error) {
            setStatus('Failed to load award data. Check console log.', 'bad');
            log('error', 'Award data load failed.', error);
            return false;
        } finally {
            setBusy(false);
        }
    }

    async function loadAvailablePoints() {
        state.availablePoints = null;

        if (!state.token || !state.selfSteamId) {
            return null;
        }

        try {
            const response = await apiGet('GetSummary', {
                access_token: state.token,
                steamid: state.selfSteamId,
            });
            const points = Number(response.body?.response?.summary?.points);
            if (Number.isFinite(points)) {
                state.availablePoints = points;
            }
        } catch (error) {
            log('warn', 'Could not read current Steam point balance.', error);
        }

        return state.availablePoints;
    }

    function selectRemainingAwards() {
        state.selected.clear();
        for (const award of state.awards) {
            if (!settings.skipReceived || award.received === 0) {
                state.selected.add(award.id);
            }
        }
        persistSelectedQueue();
    }

    function restoreSelectedAwardsOrDefault() {
        const stored = loadStoredSelection();
        const validIds = new Set(state.awards.map(award => award.id));
        const restored = stored.ids.filter(id => validIds.has(id));

        state.selected.clear();
        if (stored.exists) {
            for (const id of restored) {
                const award = state.awards.find(candidate => candidate.id === id);
                if (award && (!settings.skipReceived || award.received === 0)) {
                    state.selected.add(id);
                }
            }
            log('info', 'Restored saved award selection.', {
                target: shortSteamId(state.targetSteamId),
                count: state.selected.size,
            });
        } else {
            for (const award of state.awards) {
                if (!settings.skipReceived || award.received === 0) {
                    state.selected.add(award.id);
                }
            }
            log('info', 'No saved selection found; selected remaining awards by default.', {
                target: shortSteamId(state.targetSteamId),
                count: state.selected.size,
            });
        }

        persistSelectedQueue();
    }

    function selectionStorageKey() {
        return state.targetSteamId || 'unknown';
    }

    function loadAllSelections() {
        const stored = GM_getValue(SELECTED_QUEUE_KEY, {});
        return stored && typeof stored === 'object' ? stored : {};
    }

    function loadSelectedQueue() {
        return loadStoredSelection().ids;
    }

    function loadStoredSelection() {
        const allSelections = loadAllSelections();
        const key = selectionStorageKey();
        const exists = Object.prototype.hasOwnProperty.call(allSelections, key);
        const raw = allSelections[key];
        const ids = Array.isArray(raw)
            ? raw.map(Number).filter(Number.isFinite)
            : [];
        return { exists, ids };
    }

    function persistSelectedQueue() {
        if (!state.targetSteamId) {
            return;
        }

        const allSelections = loadAllSelections();
        allSelections[selectionStorageKey()] = Array.from(state.selected).sort((a, b) => a - b);
        GM_setValue(SELECTED_QUEUE_KEY, allSelections);
    }

    function selectedAwards() {
        return state.awards.filter(award => state.selected.has(award.id));
    }

    function selectedSendList() {
        return selectedAwards().filter(award => !settings.skipReceived || award.received === 0);
    }

    function selectedCost() {
        return selectedSendList().reduce((sum, award) => sum + award.cost, 0);
    }

    function hasKnownPointBalance() {
        return Number.isFinite(state.availablePoints);
    }

    function canAffordSelection() {
        return hasKnownPointBalance() && selectedCost() <= state.availablePoints;
    }

    function renderAwards(options = {}) {
        if (!state.ui.awardGrid) {
            return;
        }

        state.ui.awardGrid.replaceChildren();

        if (!state.awards.length) {
            const empty = document.createElement('div');
            empty.className = 'saq-empty';
            empty.textContent = 'No current purchaseable profile awards were returned by Steam.';
            state.ui.awardGrid.appendChild(empty);
            return;
        }

        for (const award of state.awards) {
            const card = document.createElement('label');
            card.className = 'saq-award';
            card.dataset.awardId = String(award.id);
            if (state.selected.has(award.id)) {
                card.classList.add('saq-selected');
            }
            if (award.received > 0) {
                card.classList.add('saq-received');
            }

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = state.selected.has(award.id);
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) {
                    state.selected.add(award.id);
                    log('info', `Selected award ${award.title}.`, { reactionid: award.id });
                } else {
                    state.selected.delete(award.id);
                    log('info', `Deselected award ${award.title}.`, { reactionid: award.id });
                }
                persistSelectedQueue();
                renderAwards();
                renderSummary();
            });

            const icon = document.createElement('span');
            icon.className = 'saq-award-icon';
            const fallbackIcon = document.createElement('span');
            fallbackIcon.className = 'saq-award-icon-fallback';
            fallbackIcon.textContent = award.title.slice(0, 1).toUpperCase();
            icon.appendChild(fallbackIcon);
            if (award.iconUrl) {
                const image = document.createElement('img');
                image.className = 'saq-award-icon-img';
                image.alt = '';
                image.loading = 'lazy';
                image.decoding = 'async';
                const markIconLoaded = () => {
                    icon.classList.add('saq-icon-loaded');
                };
                image.addEventListener('load', markIconLoaded, { once: true });
                image.addEventListener('error', () => {
                    icon.classList.add('saq-icon-failed');
                    log('warn', `Award icon failed to load for ${award.title}.`, { reactionid: award.id, iconUrl: award.iconUrl });
                }, { once: true });
                image.src = award.iconUrl;
                if (image.complete && image.naturalWidth > 0) {
                    markIconLoaded();
                }
                icon.appendChild(image);
            }

            const content = document.createElement('span');
            content.className = 'saq-award-content';

            const title = document.createElement('span');
            title.className = 'saq-award-title';
            title.textContent = award.title;

            const meta = document.createElement('span');
            meta.className = 'saq-award-meta';
            const receivedText = award.received > 0 ? `received ${award.received}` : 'not received';
            meta.textContent = `#${award.id} - ${award.cost.toLocaleString()} pts - ${receivedText}`;

            const desc = document.createElement('span');
            desc.className = 'saq-award-desc';
            desc.textContent = award.description;

            content.append(title, meta, desc);
            card.append(checkbox, icon, content);
            state.ui.awardGrid.appendChild(card);
        }

        const signature = state.awards.map(award => `${award.id}:${award.received}`).join('|');
        if (options.animate && signature !== state.awardMotionSignature) {
            state.awardMotionSignature = signature;
            animateAwardCards();
        }
    }

    function renderSummary() {
        const count = selectedSendList().length;
        const totalCost = selectedCost();
        const selectedRawCount = selectedAwards().length;
        const skipped = selectedRawCount - count;

        if (state.ui.selectionSummary) {
            const points = hasKnownPointBalance() ? `${state.availablePoints.toLocaleString()} pts available` : 'unknown balance';
            state.ui.selectionSummary.textContent = `${count} queued - ${totalCost.toLocaleString()} pts - ${points}${skipped ? ` - ${skipped} skipped` : ''}`;
            state.ui.selectionSummary.classList.toggle('saq-warn-text', !settings.dryRun && (!hasKnownPointBalance() || !canAffordSelection()));
        }

        const blockedByLiveBalance = !settings.dryRun && (!hasKnownPointBalance() || !canAffordSelection());
        if (state.ui.sendBtn) {
            state.ui.sendBtn.disabled = state.running || !state.loaded || !state.token || count === 0 || blockedByLiveBalance;
        }
        if (state.ui.sendOneBtn) {
            state.ui.sendOneBtn.disabled = state.running || !state.loaded || !state.token || count === 0 || blockedByLiveBalance;
        }
        if (state.ui.stopBtn) {
            state.ui.stopBtn.disabled = !state.running;
        }
    }

    function setStatus(message, tone = '') {
        if (state.ui.status) {
            state.ui.status.textContent = message;
            state.ui.status.className = `saq-status ${tone ? `saq-status-${tone}` : ''}`;
            pulseStatus();
        }
    }

    function setBusy(isBusy) {
        if (state.ui.refreshBtn) {
            state.ui.refreshBtn.disabled = isBusy || state.running;
        }
        if (state.ui.selfTestBtn) {
            state.ui.selfTestBtn.disabled = isBusy || state.running;
        }
        if (state.ui.selectRemainingBtn) {
            state.ui.selectRemainingBtn.disabled = isBusy || state.running || !state.loaded;
        }
        if (state.ui.clearBtn) {
            state.ui.clearBtn.disabled = isBusy || state.running || !state.loaded;
        }
        if (state.ui.diagnosticsBtn) {
            state.ui.diagnosticsBtn.disabled = isBusy || state.running || !state.loaded;
        }
        renderSummary();
    }

    async function sendQueue(limit = Infinity) {
        if (state.running) {
            log('warn', 'Send request ignored because a queue is already running.');
            return;
        }

        const fullQueue = selectedSendList();
        const queue = fullQueue.slice(0, limit);
        if (!queue.length) {
            setStatus('No awards selected.', 'bad');
            log('warn', 'Send clicked with empty queue.');
            return;
        }

        if (!state.token) {
            setStatus('Cannot send: Steam token is missing.', 'bad');
            log('error', 'Missing Steam loyalty token. Sign in to Steam and refresh the page.');
            return;
        }

        if (!settings.dryRun && !hasKnownPointBalance()) {
            setStatus('Cannot live send: point balance could not be verified.', 'bad');
            log('warn', 'Blocked live send because Steam point balance is unknown.');
            return;
        }

        if (!settings.dryRun && !canAffordSelection()) {
            setStatus('Selection costs more points than the current balance.', 'bad');
            log('warn', 'Blocked send because selected cost exceeds known point balance.', {
                selectedCost: selectedCost(),
                availablePoints: state.availablePoints,
            });
            return;
        }

        if (!settings.dryRun) {
            const cost = queue.reduce((sum, award) => sum + award.cost, 0);
            const ok = window.confirm(`Send ${queue.length} Steam profile award${queue.length === 1 ? '' : 's'} to ${state.targetName} for ${cost.toLocaleString()} Steam points?\n\nThis cannot be undone.`);
            if (!ok) {
                log('info', 'Live send cancelled at confirmation prompt.');
                return;
            }
        }

        state.running = true;
        state.stopRequested = false;
        setBusy(true);
        setStatus(settings.dryRun ? 'Dry run started.' : 'Sending awards...', 'busy');
        log('info', settings.dryRun ? 'Dry-run queue started.' : 'Live queue started.', {
            count: queue.length,
            target: shortSteamId(state.targetSteamId),
            cost: queue.reduce((sum, award) => sum + award.cost, 0),
            limitedFrom: fullQueue.length,
        });

        let sent = 0;
        let failed = 0;
        let skipped = 0;

        for (let index = 0; index < queue.length; index += 1) {
            if (state.stopRequested) {
                log('warn', 'Queue stopped by user.');
                break;
            }

            const award = queue[index];
            updateProgress(index, queue.length, award.title);

            if (settings.skipReceived && award.received > 0) {
                skipped += 1;
                log('info', `Skipped already received award ${award.title}.`, { reactionid: award.id });
                continue;
            }

            if (settings.dryRun) {
                sent += 1;
                log('info', `Dry run: would send ${award.title}.`, {
                    reactionid: award.id,
                    cost: award.cost,
                    target: shortSteamId(state.targetSteamId),
                });
                await sleep(120);
                continue;
            }

            try {
                await addReaction(award);
                sent += 1;
                markRecentlySent(award.id);
                state.selected.delete(award.id);
                persistSelectedQueue();
                log('info', `Sent ${award.title}.`, { reactionid: award.id, cost: award.cost });
            } catch (error) {
                failed += 1;
                log('error', `Failed to send ${award.title}.`, error);
                if (settings.stopOnError) {
                    log('warn', 'Stopping queue because Stop on error is enabled.');
                    break;
                }
            }

            await sleep(SEND_DELAY_MS);
        }

        updateProgress(queue.length, queue.length, 'Done');

        let refreshOk = true;
        if (!settings.dryRun && sent > 0) {
            setStatus('Refreshing award summary...', 'busy');
            await sleep(RELOAD_AFTER_SEND_DELAY_MS);
            refreshOk = await loadAwardData();
        }

        state.running = false;
        setBusy(false);
        const refreshText = refreshOk ? '' : ' Award summary refresh failed; click Refresh.';
        const finalTone = failed ? 'bad' : (refreshOk ? 'good' : 'busy');
        setStatus(`${settings.dryRun ? 'Dry run complete' : 'Queue complete'}: ${sent} sent, ${failed} failed, ${skipped} skipped.${refreshText}`, finalTone);
        log('info', 'Queue finished.', { sent, failed, skipped, dryRun: settings.dryRun, refreshOk });
    }

    async function addReaction(award) {
        const response = await apiPost('AddReaction', {
            access_token: state.token,
            target_type: String(PROFILE_TARGET_TYPE),
            targetid: state.targetSteamId,
            reactionid: String(award.id),
        });

        const eresultHeader = response.headers.match(/(?:^|\n)x-eresult:\s*([^\r\n]+)/i)?.[1]?.trim();
        if (eresultHeader && eresultHeader !== '1') {
            const errorMessage = response.headers.match(/(?:^|\n)x-error_message:\s*([^\r\n]+)/i)?.[1]?.trim();
            const error = new Error(`Steam returned x-eresult ${eresultHeader}${errorMessage ? `: ${errorMessage}` : ''}`);
            error.response = response.body;
            throw error;
        }

        const bodyFailure = readFailureMarker(response.body);
        if (bodyFailure) {
            const error = new Error(`Steam returned ${bodyFailure.path} ${bodyFailure.value}`);
            error.response = response.body;
            throw error;
        }

        return response.body;
    }

    function readFailureMarker(body) {
        const candidates = [
            ['eresult', body?.eresult],
            ['response.eresult', body?.response?.eresult],
            ['response.result', body?.response?.result],
            ['response.success', body?.response?.success],
            ['success', body?.success],
        ];

        for (const [path, rawValue] of candidates) {
            if (rawValue === undefined || rawValue === null || rawValue === '') {
                continue;
            }

            if (rawValue === false) {
                return { path, value: rawValue };
            }

            const numeric = Number(rawValue);
            if (Number.isFinite(numeric) && numeric !== 1) {
                return { path, value: rawValue };
            }
        }

        return null;
    }

    function recentSendKey(reactionId) {
        return `${state.targetSteamId}:${reactionId}`;
    }

    function loadRecentlySent() {
        const stored = GM_getValue(RECENT_SENDS_KEY, {});
        state.recentlySent = new Map(Object.entries(stored && typeof stored === 'object' ? stored : {}));
        pruneRecentlySent();
    }

    function persistRecentlySent() {
        GM_setValue(RECENT_SENDS_KEY, Object.fromEntries(state.recentlySent));
    }

    function markRecentlySent(reactionId) {
        state.recentlySent.set(recentSendKey(reactionId), Date.now());
        pruneRecentlySent();
        persistRecentlySent();
    }

    function wasRecentlySent(reactionId) {
        pruneRecentlySent();
        return state.recentlySent.has(recentSendKey(reactionId));
    }

    function pruneRecentlySent() {
        const now = Date.now();
        let changed = false;
        for (const [key, sentAt] of state.recentlySent) {
            if (now - Number(sentAt) > RECENT_SEND_TTL_MS) {
                state.recentlySent.delete(key);
                changed = true;
            }
        }
        if (changed) {
            persistRecentlySent();
        }
    }

    function updateProgress(current, total, label) {
        const percent = total ? Math.min(100, Math.round((current / total) * 100)) : 0;
        if (state.ui.progressBar) {
            state.ui.progressBar.style.width = `${percent}%`;
        }
        if (state.ui.progressLabel) {
            state.ui.progressLabel.textContent = `${current}/${total}${label ? ` - ${label}` : ''}`;
        }
    }

    function copyDiagnostics() {
        const diagnostics = {
            script: SCRIPT_NAME,
            version: SCRIPT_VERSION,
            url: window.location.href,
            target: {
                name: state.targetName,
                steamid: shortSteamId(state.targetSteamId),
            },
            loaded: state.loaded,
            hasToken: Boolean(state.token),
            running: state.running,
            dryRun: settings.dryRun,
            skipReceived: settings.skipReceived,
            stopOnError: settings.stopOnError,
            awardsLoaded: state.awards.length,
            selectedCount: selectedAwards().length,
            queuedCount: selectedSendList().length,
            selectedCost: selectedCost(),
            availablePoints: state.availablePoints,
            hasKnownPointBalance: hasKnownPointBalance(),
            canAffordSelection: canAffordSelection(),
            selectedAwards: selectedAwards().map(award => ({
                id: award.id,
                title: award.title,
                cost: award.cost,
                received: award.received,
            })),
            recentVisibleLogs: state.ui.log
                ? Array.from(state.ui.log.querySelectorAll('.saq-log-line')).slice(0, 30).map(node => node.textContent)
                : [],
        };

        const text = `${LOG_PREFIX} diagnostics\n${JSON.stringify(redactForLog(diagnostics), null, 2)}`;
        try {
            GM_setClipboard(text, 'text');
            setStatus('Diagnostics copied to clipboard.', 'good');
            log('info', 'Diagnostics copied to clipboard.');
        } catch (error) {
            window.prompt('Copy diagnostics:', text);
            log('warn', 'GM_setClipboard failed; opened prompt fallback.', error);
        }
    }

    async function runSelfTest() {
        if (state.running) {
            log('warn', 'Self-test ignored because a queue is already running.');
            return;
        }

        const previousDryRun = settings.dryRun;
        log('info', 'Self-test started.');
        settings.dryRun = true;
        if (state.ui.dryRunInput) {
            state.ui.dryRunInput.checked = true;
        }
        renderSummary();

        try {
            setStatus('Self-test loading award data...', 'busy');
            const loaded = await loadAwardData();
            if (!loaded) {
                setStatus('Self-test failed: award data did not load.', 'bad');
                copyDiagnostics();
                return;
            }

            const queue = selectedSendList();
            const checks = {
                hasTargetSteamId: Boolean(state.targetSteamId),
                hasToken: Boolean(state.token),
                awardsLoaded: state.awards.length,
                queuedCount: queue.length,
                selectedCost: selectedCost(),
                availablePoints: state.availablePoints,
                hasKnownPointBalance: hasKnownPointBalance(),
                canAffordSelection: canAffordSelection(),
            };
            log('info', 'Self-test checks completed.', checks);

            if (!checks.hasTargetSteamId) {
                setStatus('Self-test failed: no profile SteamID detected.', 'bad');
                copyDiagnostics();
                return;
            }
            if (!checks.hasToken) {
                setStatus('Self-test failed: Steam API token missing. Sign in and refresh.', 'bad');
                copyDiagnostics();
                return;
            }
            if (!checks.awardsLoaded) {
                setStatus('Self-test failed: no profile awards loaded.', 'bad');
                copyDiagnostics();
                return;
            }
            if (!checks.queuedCount) {
                setStatus('Self-test found no queued awards to dry-run.', 'bad');
                copyDiagnostics();
                return;
            }
            if (!checks.hasKnownPointBalance) {
                setStatus('Self-test failed: point balance could not be verified.', 'bad');
                copyDiagnostics();
                return;
            }
            if (!checks.canAffordSelection) {
                setStatus('Self-test failed: selected awards cost more than the known point balance.', 'bad');
                copyDiagnostics();
                return;
            }

            setStatus('Self-test running one dry-run award...', 'busy');
            await sendQueue(1);
            copyDiagnostics();
            setStatus('Self-test complete. Previous send mode restored and diagnostics were copied.', 'good');
            log('info', 'Self-test complete. Previous send mode restored.', { restoredDryRun: previousDryRun });
        } finally {
            settings.dryRun = previousDryRun;
            GM_setValue('dryRun', previousDryRun);
            if (state.ui.dryRunInput) {
                state.ui.dryRunInput.checked = previousDryRun;
            }
            renderSummary();
        }
    }

    function buildUi() {
        if (document.querySelector('#saq-panel')) {
            return;
        }

        GM_addStyle(`
            #saq-panel {
                position: fixed;
                right: 18px;
                bottom: 18px;
                z-index: 999999;
                width: min(456px, calc(100vw - 24px));
                max-height: min(760px, calc(100dvh - 36px));
                display: flex;
                flex-direction: column;
                overflow: hidden;
                color: #eef1f4;
                background: linear-gradient(180deg, #171a20 0%, #101318 100%);
                border: 1px solid rgba(238, 241, 244, 0.1);
                box-shadow: 0 22px 60px rgba(7, 9, 12, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.06);
                border-radius: 8px;
                color-scheme: dark;
                font: 13px/1.4 "Plus Jakarta Sans", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
                letter-spacing: 0;
                backdrop-filter: blur(18px);
                -webkit-backdrop-filter: blur(18px);
            }
            #saq-panel * { box-sizing: border-box; }
            #saq-panel button,
            #saq-panel label { -webkit-tap-highlight-color: transparent; }
            .saq-head {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 14px 14px 12px;
                background: linear-gradient(180deg, rgba(255, 255, 255, 0.045), rgba(255, 255, 255, 0.015));
                border-bottom: 1px solid rgba(238, 241, 244, 0.08);
            }
            .saq-title-wrap {
                min-width: 0;
                flex: 1;
            }
            .saq-title {
                color: #f7f8fa;
                font-size: 14px;
                font-weight: 760;
                letter-spacing: 0;
            }
            .saq-target {
                margin-top: 3px;
                color: #8f9aa8;
                font-size: 11px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .saq-icon-btn {
                display: inline-grid;
                place-items: center;
                width: 32px;
                height: 32px;
                border: 1px solid rgba(238, 241, 244, 0.12);
                border-radius: 8px;
                color: #dce3ea;
                background: rgba(255, 255, 255, 0.045);
                cursor: pointer;
                font-size: 17px;
                line-height: 1;
                transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), background 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-icon-btn:hover {
                background: rgba(255, 255, 255, 0.075);
                border-color: rgba(238, 241, 244, 0.2);
                transform: translate3d(0, -1px, 0);
            }
            .saq-icon-btn:active { transform: translate3d(0, 0, 0) scale(0.98); }
            .saq-body {
                padding: 12px;
                overflow: auto;
                scrollbar-color: rgba(217, 95, 90, 0.72) rgba(255, 255, 255, 0.04);
            }
            .saq-status {
                position: relative;
                min-height: 36px;
                padding: 9px 10px 9px 12px;
                margin-bottom: 10px;
                border: 1px solid rgba(122, 143, 164, 0.22);
                border-radius: 8px;
                color: #cfd7df;
                background: rgba(255, 255, 255, 0.035);
                box-shadow: inset 3px 0 0 rgba(122, 143, 164, 0.6);
            }
            .saq-status-good {
                color: #ffd8d5;
                border-color: rgba(217, 95, 90, 0.3);
                background: rgba(217, 95, 90, 0.095);
                box-shadow: inset 3px 0 0 #d95f5a;
            }
            .saq-status-bad {
                color: #ffd7d7;
                border-color: rgba(236, 86, 82, 0.34);
                background: rgba(236, 86, 82, 0.1);
                box-shadow: inset 3px 0 0 #ec5652;
            }
            .saq-status-busy {
                color: #ffd9ca;
                border-color: rgba(239, 138, 125, 0.34);
                background: rgba(239, 138, 125, 0.105);
                box-shadow: inset 3px 0 0 #ef8a7d;
            }
            .saq-controls {
                display: grid;
                gap: 7px;
                margin-bottom: 10px;
            }
            .saq-utility-controls {
                grid-template-columns: repeat(3, minmax(0, 1fr));
            }
            .saq-action-controls {
                grid-template-columns: 1.45fr 1fr 0.8fr;
            }
            .saq-options {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 7px;
                margin-bottom: 10px;
            }
            .saq-btn {
                min-height: 34px;
                padding: 0 11px;
                border: 1px solid rgba(217, 95, 90, 0.46);
                border-radius: 8px;
                color: #1a0f10;
                background: #d95f5a;
                cursor: pointer;
                font: inherit;
                font-size: 12px;
                font-weight: 760;
                white-space: nowrap;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.32);
                transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), background 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-btn:hover:not(:disabled) {
                background: #e7716b;
                transform: translate3d(0, -1px, 0);
            }
            .saq-btn:active:not(:disabled) { transform: translate3d(0, 0, 0) scale(0.985); }
            .saq-btn:disabled {
                cursor: not-allowed;
                color: #727c86;
                background: rgba(255, 255, 255, 0.045);
                border-color: rgba(238, 241, 244, 0.07);
                box-shadow: none;
                opacity: 1;
                transform: none;
            }
            .saq-btn-secondary {
                color: #dce3ea;
                background: rgba(255, 255, 255, 0.052);
                border-color: rgba(238, 241, 244, 0.1);
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
            }
            .saq-btn-secondary:hover:not(:disabled) {
                background: rgba(255, 255, 255, 0.082);
                border-color: rgba(238, 241, 244, 0.18);
            }
            .saq-btn-danger {
                color: #ffe2e2;
                background: rgba(236, 86, 82, 0.16);
                border-color: rgba(236, 86, 82, 0.34);
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
            }
            .saq-btn-danger:hover:not(:disabled) { background: rgba(236, 86, 82, 0.24); }
            .saq-option {
                display: grid;
                grid-template-columns: 30px minmax(0, 1fr);
                align-items: center;
                gap: 8px;
                min-height: 36px;
                padding: 5px 9px;
                border: 1px solid rgba(238, 241, 244, 0.1);
                border-radius: 8px;
                color: #d3d9df;
                background: rgba(255, 255, 255, 0.035);
                cursor: pointer;
                user-select: none;
                transition: background 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-option:hover {
                background: rgba(255, 255, 255, 0.06);
                border-color: rgba(238, 241, 244, 0.16);
            }
            .saq-option input {
                appearance: none;
                width: 30px;
                height: 18px;
                margin: 0;
                border-radius: 999px;
                border: 1px solid rgba(238, 241, 244, 0.16);
                background: rgba(255, 255, 255, 0.08);
                box-shadow: inset 0 1px 3px rgba(5, 7, 10, 0.34);
                position: relative;
                transition: background 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-option input::after {
                content: "";
                position: absolute;
                top: 2px;
                left: 2px;
                width: 12px;
                height: 12px;
                border-radius: 999px;
                background: #cbd4dd;
                transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), background 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-option input:checked {
                background: rgba(217, 95, 90, 0.26);
                border-color: rgba(217, 95, 90, 0.62);
            }
            .saq-option input:checked::after {
                transform: translate3d(12px, 0, 0);
                background: #d95f5a;
            }
            .saq-option span {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                font-size: 12px;
                font-weight: 650;
            }
            .saq-summary {
                margin: 2px 0 9px;
                color: #aeb8c3;
                font-size: 12px;
            }
            .saq-warn-text { color: #ef8a7d; }
            .saq-progress {
                height: 7px;
                overflow: hidden;
                border-radius: 999px;
                background: rgba(255, 255, 255, 0.07);
                margin: 9px 0 5px;
            }
            .saq-progress-fill {
                height: 100%;
                width: 0%;
                border-radius: inherit;
                background: linear-gradient(90deg, #d95f5a 0%, #ff8b7f 100%);
                transition: width 260ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-progress-label {
                min-height: 18px;
                color: #8f9aa8;
                font-size: 11px;
                margin-bottom: 10px;
            }
            .saq-awards {
                display: grid;
                grid-template-columns: 1fr;
                gap: 7px;
                max-height: 326px;
                overflow: auto;
                padding-right: 3px;
                scrollbar-color: rgba(217, 95, 90, 0.72) rgba(255, 255, 255, 0.04);
            }
            .saq-award {
                display: grid;
                grid-template-columns: 20px 38px minmax(0, 1fr);
                gap: 10px;
                align-items: center;
                min-height: 72px;
                padding: 10px;
                border: 1px solid rgba(238, 241, 244, 0.09);
                border-radius: 8px;
                background: rgba(255, 255, 255, 0.032);
                cursor: pointer;
                transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), background 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-award:hover {
                background: rgba(255, 255, 255, 0.052);
                border-color: rgba(217, 95, 90, 0.34);
                transform: translate3d(0, -1px, 0);
            }
            .saq-award.saq-selected {
                background: rgba(217, 95, 90, 0.12);
                border-color: rgba(217, 95, 90, 0.5);
            }
            .saq-award.saq-received:not(.saq-selected) { opacity: 0.72; }
            .saq-award input {
                appearance: none;
                width: 18px;
                height: 18px;
                border-radius: 6px;
                border: 1px solid rgba(238, 241, 244, 0.18);
                background: rgba(255, 255, 255, 0.04);
                margin: 0;
                display: grid;
                place-items: center;
            }
            .saq-award input:checked {
                border-color: rgba(217, 95, 90, 0.78);
                background: #d95f5a;
            }
            .saq-award input:checked::after {
                content: "";
                width: 8px;
                height: 5px;
                border-left: 2px solid #1a0f10;
                border-bottom: 2px solid #1a0f10;
                transform: rotate(-45deg) translate3d(1px, -1px, 0);
            }
            .saq-award-icon {
                display: inline-grid;
                place-items: center;
                width: 38px;
                height: 38px;
                position: relative;
                overflow: hidden;
                border-radius: 8px;
                color: #111611;
                background: radial-gradient(circle at 50% 35%, rgba(255, 255, 255, 0.1), rgba(217, 95, 90, 0.13) 42%, rgba(255, 255, 255, 0.035) 100%);
                font-size: 14px;
                font-weight: 800;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
            }
            .saq-award-icon-img {
                width: 34px;
                height: 34px;
                display: block;
                object-fit: contain;
                opacity: 0;
                transform: translate3d(0, 0, 0);
                transition: opacity 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-award-icon-fallback {
                position: absolute;
                inset: 0;
                display: grid;
                place-items: center;
                border-radius: inherit;
                background: linear-gradient(135deg, #ff8b7f, #d95f5a);
                opacity: 1;
                transition: opacity 220ms cubic-bezier(0.16, 1, 0.3, 1);
            }
            .saq-award-icon.saq-icon-loaded .saq-award-icon-img { opacity: 1; }
            .saq-award-icon.saq-icon-loaded .saq-award-icon-fallback { opacity: 0; }
            .saq-award-icon.saq-icon-failed .saq-award-icon-img { display: none; }
            .saq-award-icon.saq-icon-failed .saq-award-icon-fallback { opacity: 1; }
            .saq-award.saq-received:not(.saq-selected) .saq-award-icon-img {
                filter: saturate(0.88) brightness(0.92);
            }
            .saq-award-content {
                display: flex;
                min-width: 0;
                flex-direction: column;
                gap: 2px;
            }
            .saq-award-title {
                color: #f5f7f8;
                font-size: 13px;
                font-weight: 750;
            }
            .saq-award-meta {
                color: #8f9aa8;
                font: 11px/1.35 "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
            }
            .saq-award-desc {
                color: #c1c8cf;
                font-size: 12px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .saq-log {
                margin-top: 10px;
                max-height: 118px;
                overflow: auto;
                padding: 8px 9px;
                border-radius: 8px;
                background: rgba(8, 10, 14, 0.62);
                border: 1px solid rgba(238, 241, 244, 0.08);
                font: 11px/1.4 "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
                scrollbar-color: rgba(217, 95, 90, 0.72) rgba(255, 255, 255, 0.04);
            }
            .saq-log-line { margin-bottom: 4px; color: #aeb8c3; }
            .saq-log-error { color: #ffbdbd; }
            .saq-log-warn { color: #f0ca82; }
            .saq-log-info { color: #c8d3de; }
            .saq-empty {
                padding: 13px;
                color: #aeb8c3;
                border: 1px solid rgba(238, 241, 244, 0.08);
                border-radius: 8px;
                background: rgba(255, 255, 255, 0.035);
            }
            #saq-panel.saq-collapsed .saq-body { display: none; }
            #saq-panel.saq-collapsed { width: 292px; }
            .saq-native-entry { margin-left: 6px; }
            @media (max-width: 560px) {
                #saq-panel {
                    right: 10px;
                    bottom: 10px;
                    width: calc(100vw - 20px);
                    max-height: calc(100dvh - 20px);
                }
                .saq-controls,
                .saq-options {
                    grid-template-columns: 1fr;
                }
                .saq-awards { max-height: 278px; }
            }
            @media (prefers-reduced-motion: reduce) {
                #saq-panel *,
                #saq-panel *::before,
                #saq-panel *::after {
                    transition-duration: 0.001ms !important;
                    animation-duration: 0.001ms !important;
                }
            }
        `);

        const panel = document.createElement('section');
        panel.id = 'saq-panel';
        panel.setAttribute('aria-label', 'Steam profile multi award queue');

        const head = document.createElement('div');
        head.className = 'saq-head';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'saq-title-wrap';

        const title = document.createElement('div');
        title.className = 'saq-title';
        title.textContent = 'Profile Awards';

        const target = document.createElement('div');
        target.className = 'saq-target';
        target.textContent = 'Waiting for profile data...';

        const collapse = document.createElement('button');
        collapse.className = 'saq-icon-btn';
        collapse.type = 'button';
        collapse.title = 'Collapse panel';
        collapse.textContent = '-';
        collapse.addEventListener('click', () => {
            panel.classList.toggle('saq-collapsed');
            collapse.textContent = panel.classList.contains('saq-collapsed') ? '+' : '-';
            log('info', panel.classList.contains('saq-collapsed') ? 'Panel collapsed.' : 'Panel expanded.');
        });

        titleWrap.append(title, target);
        head.append(titleWrap, collapse);

        const body = document.createElement('div');
        body.className = 'saq-body';

        const status = document.createElement('div');
        status.className = 'saq-status';
        status.textContent = 'Initializing...';

        const controls = document.createElement('div');
        controls.className = 'saq-controls saq-utility-controls';

        const refreshBtn = makeButton('Refresh', 'saq-btn-secondary', () => {
            log('info', 'Refresh clicked.');
            loadAwardData();
        });
        const selfTestBtn = makeButton('Run self-test', 'saq-btn-secondary', () => {
            log('info', 'Run self-test clicked.');
            runSelfTest();
        });
        const selectRemainingBtn = makeButton('Select remaining', 'saq-btn-secondary', () => {
            log('info', 'Select remaining clicked.');
            selectRemainingAwards();
            renderAwards();
            renderSummary();
        });
        const clearBtn = makeButton('Clear', 'saq-btn-secondary', () => {
            log('info', 'Clear selection clicked.');
            state.selected.clear();
            persistSelectedQueue();
            renderAwards();
            renderSummary();
        });
        const diagnosticsBtn = makeButton('Copy diagnostics', 'saq-btn-secondary', () => {
            log('info', 'Copy diagnostics clicked.');
            copyDiagnostics();
        });
        controls.append(refreshBtn, selfTestBtn, selectRemainingBtn, clearBtn, diagnosticsBtn);

        const options = document.createElement('div');
        options.className = 'saq-options';
        const dryRunToggle = makeOption('Dry run', settings.dryRun, checked => {
            settings.dryRun = checked;
            GM_setValue('dryRun', checked);
            log('info', checked ? 'Dry run enabled.' : 'Live send mode enabled.');
            setStatus(checked ? 'Dry run enabled.' : 'Live mode enabled. Send will ask for confirmation.', checked ? '' : 'busy');
            renderSummary();
        });
        const skipReceivedToggle = makeOption('Skip received', settings.skipReceived, checked => {
            settings.skipReceived = checked;
            GM_setValue('skipReceived', checked);
            log('info', checked ? 'Skip received enabled.' : 'Skip received disabled.');
            renderSummary();
        });
        const stopOnErrorToggle = makeOption('Stop on error', settings.stopOnError, checked => {
            settings.stopOnError = checked;
            GM_setValue('stopOnError', checked);
            log('info', checked ? 'Stop on error enabled.' : 'Stop on error disabled.');
        });
        options.append(dryRunToggle, skipReceivedToggle, stopOnErrorToggle);

        const summary = document.createElement('div');
        summary.className = 'saq-summary';
        summary.textContent = 'No awards loaded.';

        const progress = document.createElement('div');
        progress.className = 'saq-progress';
        const progressBar = document.createElement('div');
        progressBar.className = 'saq-progress-fill';
        progress.append(progressBar);

        const progressLabel = document.createElement('div');
        progressLabel.className = 'saq-progress-label';
        progressLabel.textContent = '0/0';

        const actionControls = document.createElement('div');
        actionControls.className = 'saq-controls saq-action-controls';
        const sendBtn = makeButton('Send selected', '', () => {
            log('info', 'Send selected clicked.');
            sendQueue();
        });
        const sendOneBtn = makeButton('Send first', 'saq-btn-secondary', () => {
            log('info', 'Send first clicked.');
            sendQueue(1);
        });
        const stopBtn = makeButton('Stop', 'saq-btn-danger', () => {
            state.stopRequested = true;
            log('warn', 'Stop clicked. Queue will stop after the active request.');
        });
        actionControls.append(sendBtn, sendOneBtn, stopBtn);

        const awardGrid = document.createElement('div');
        awardGrid.className = 'saq-awards';

        const logBox = document.createElement('div');
        logBox.className = 'saq-log';

        body.append(status, controls, options, summary, progress, progressLabel, actionControls, awardGrid, logBox);
        panel.append(head, body);
        document.documentElement.appendChild(panel);
        animatePanelIn(panel);

        state.ui = {
            panel,
            status,
            target,
            refreshBtn,
            selfTestBtn,
            selectRemainingBtn,
            clearBtn,
            diagnosticsBtn,
            dryRunInput: dryRunToggle.querySelector('input'),
            sendBtn,
            sendOneBtn,
            stopBtn,
            selectionSummary: summary,
            progressBar,
            progressLabel,
            awardGrid,
            log: logBox,
        };

        injectNativeEntry();
    }

    function makeButton(text, extraClass, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `saq-btn ${extraClass || ''}`.trim();
        button.textContent = text;
        button.addEventListener('click', onClick);
        return button;
    }

    function makeOption(text, checked, onChange) {
        const label = document.createElement('label');
        label.className = 'saq-option';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = Boolean(checked);
        input.addEventListener('change', () => onChange(input.checked));

        const span = document.createElement('span');
        span.textContent = text;

        label.append(input, span);
        return label;
    }

    function injectNativeEntry() {
        const actionArea = document.querySelector('.profile_header_actions');
        if (!actionArea || document.querySelector('.saq-native-entry')) {
            return;
        }

        const nativeButton = document.createElement('button');
        nativeButton.type = 'button';
        nativeButton.className = 'btn_profile_action btn_medium saq-native-entry';
        nativeButton.innerHTML = '<span>Multi award</span>';
        nativeButton.addEventListener('click', () => {
            state.ui.panel?.classList.remove('saq-collapsed');
            state.ui.panel?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            log('info', 'Native profile action button clicked.');
        });
        actionArea.appendChild(nativeButton);
    }

    function init() {
        console.log(LOG_PREFIX, 'Script loaded.');
        buildUi();
        detectProfileTarget();
        if (state.ui.target) {
            state.ui.target.textContent = state.targetSteamId
                ? `${state.targetName} - ${shortSteamId(state.targetSteamId)}`
                : 'Open a Steam profile page';
        }
        setStatus('Ready. Loading awards...', '');
        loadAwardData();

        const observer = new MutationObserver(() => injectNativeEntry());
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    init();
})();
