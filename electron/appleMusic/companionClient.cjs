'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { validateRequest } = require('./companionRequests.cjs');

// How long a fresh host has to say hello before its start counts as failed. A host speaks
// first, before it builds its WebView, so 10 s is far above a normal start and far below
// the 25 s a single request may take.
const HELLO_TIMEOUT_MS = 10000;
// Health check (Phase 1.2): an idle companion is pinged every 15 s, and only when no request
// ran in the last 5 s, so a ping never competes with real work. Three unanswered pings in a
// row count as a crash. 15 s sits inside the 25 s request timeout, so a hung companion is
// caught before a user's request would time out twice.
const HEALTH_CHECK_INTERVAL_MS = 15000;
const HEALTH_CHECK_IDLE_MS = 5000;
const HEALTH_CHECK_MAX_FAILURES = 3;
const HEALTH_CHECK_RETRY_MS = 5000;
const HEALTH_CHECK_TIMEOUT_MS = 5000;
// Supervisor (Phase 1.3): a crash is followed by a restart after 1 s, then 2 s, 4 s, … up to
// 30 s. Five consecutive failures stop the restarts: the companion is not coming back on its
// own, and the next request reports 'companion-start-failed' instead of spawning forever.
// The latch resets only when the app restarts (a fresh client); a later manual retry is a
// desktop follow-up, not a silent respawn.
const SUPERVISOR_BASE_DELAY_MS = 1000;
const SUPERVISOR_MAX_DELAY_MS = 30000;
const SUPERVISOR_MAX_FAILURES = 5;
// Exit (Phase 1.5): a quit waits at most 2.5 s for the pause to land before closing anyway,
// inside the 3 s ceiling the before-quit hold allows the other bridges.
const SHUTDOWN_PAUSE_BUDGET_MS = 2500;

// Start failures the parent classifies instead of exposing a native stack (Phase 1.4).
const START_ERRORS = new Set(['companion-not-found', 'companion-unsupported', 'companion-start-timeout', 'protocol-mismatch', 'companion-start-failed']);

// Both hosts use a private parent-owned channel; neither opens a network listener.
function createCompanionClient({ nativeExecutablePath = '', profilePath, spawnProcess = spawn, createNativeChannel = require('./nativeSpawn.cjs').createNativeSpawn, timeoutMs = 25000, onCompanionCrash, onSupervisorStopped, helloTimeoutMs = HELLO_TIMEOUT_MS, healthCheckIntervalMs = HEALTH_CHECK_INTERVAL_MS, healthCheckIdleMs = HEALTH_CHECK_IDLE_MS, healthCheckMaxFailures = HEALTH_CHECK_MAX_FAILURES, healthCheckRetryMs = HEALTH_CHECK_RETRY_MS, supervisorBaseDelayMs = SUPERVISOR_BASE_DELAY_MS, supervisorMaxDelayMs = SUPERVISOR_MAX_DELAY_MS, supervisorMaxFailures = SUPERVISOR_MAX_FAILURES, shutdownPauseBudgetMs = SHUTDOWN_PAUSE_BUDGET_MS }) {
    const spawnNative = createNativeChannel({ spawnProcess });
    let child = null;
    let sequence = 0;
    let healthSequence = 0;
    const pending = new Map();
    let closed = false;
    // The hello wait for the current child; null on channels without one (test doubles that
    // bypass nativeSpawn — production always goes through it, so the gate always applies).
    let helloPromise = null;
    let consecutiveFailures = 0;
    let supervisorStopped = false;
    let lastStartError = null;
    let restartTimer = null;
    let healthTimer = null;
    let lastActivityAt = 0;
    let consecutivePingFailures = 0;
    let pingInFlight = false;
    // Best-effort only: true after a play/resume answer, false after a pause/logout. The
    // supervisor reports it so the crash log says whether sound may have stopped.
    let maybePlaying = false;

    const sleep = ms => new Promise(resolve => {
        const timer = setTimeout(resolve, ms);
        timer.unref?.();
    });

    // A lost child invalidates every outstanding request without exposing raw process errors.
    function failPending(error) {
        for (const entry of pending.values()) {
            clearTimeout(entry.timer);
            entry.resolve({ ok: false, error });
        }
        pending.clear();
    }

    function stopHealthChecks() {
        if (healthTimer) clearTimeout(healthTimer);
        healthTimer = null;
    }

    function scheduleHealthCheck(delayMs) {
        stopHealthChecks();
        healthTimer = setTimeout(() => { healthTimer = null; void checkHealth(); }, delayMs);
        healthTimer.unref?.();
    }

    function startHealthChecks() {
        if (closed || supervisorStopped || healthTimer) return;
        scheduleHealthCheck(healthCheckIntervalMs);
    }

    function scheduleRestart() {
        if (closed || supervisorStopped || restartTimer) return;
        const delayMs = Math.min(supervisorMaxDelayMs, supervisorBaseDelayMs * (2 ** (consecutiveFailures - 1)));
        restartTimer = setTimeout(() => {
            restartTimer = null;
            if (closed || supervisorStopped || child?.connected) return;
            if (!start()) noteFailure(lastStartError ?? 'runtime-unavailable');
        }, delayMs);
        restartTimer.unref?.();
    }

    // One consecutive failure, whether a crash or a start that never said hello. At the limit
    // the supervisor stops and the readable error sticks until the app restarts.
    function noteFailure(error) {
        if (closed) return;
        consecutiveFailures += 1;
        lastStartError = error;
        stopHealthChecks();
        // An environment verdict never heals by retrying: stop at once instead of spending
        // five restarts on a system that cannot run the companion.
        if (error === 'companion-unsupported' || consecutiveFailures >= supervisorMaxFailures) {
            supervisorStopped = true;
            console.error('[AppleMusic] Companion failed repeatedly; restarts stopped', { consecutiveFailures, error });
            onSupervisorStopped?.({ consecutiveFailures, error });
            return;
        }
        scheduleRestart();
    }

    function start() {
        if (child?.connected) return true;
        if (closed || supervisorStopped) return false;
        if (!path.isAbsolute(nativeExecutablePath || '') || !path.isAbsolute(profilePath || '')) return false;
        let instance;
        try {
            instance = spawnNative(nativeExecutablePath, [`--user-data-dir=${profilePath}`]);
        } catch (error) {
            // The spawn itself threw: a missing binary (ENOENT) is classified, anything else
            // stays a plain runtime failure. No native message reaches the UI.
            lastStartError = error?.code === 'ENOENT' ? 'companion-not-found' : 'runtime-unavailable';
            return false;
        }
        child = instance;
        lastActivityAt = Date.now();
        instance.on('message', message => {
            if (instance !== child || !message || typeof message !== 'object' || typeof message.id !== 'string') return;
            const entry = pending.get(message.id);
            if (!entry || typeof message.ok !== 'boolean') return;
            clearTimeout(entry.timer);
            pending.delete(message.id);
            entry.resolve(message);
        });
        const onClosed = () => {
            if (child !== instance) return;
            child = null;
            helloPromise = null;
            stopHealthChecks();
            failPending('disconnected');
            if (closed) return;
            // The hello wait already counted this start failure and scheduled the restart.
            if (instance.__helloFailed) return;
            const wasPlaying = maybePlaying;
            maybePlaying = false;
            consecutivePingFailures = 0;
            pingInFlight = false;
            // The bridge records why its start failed (a missing binary, an environment
            // verdict); a death carrying one is that start failure, not a plain crash.
            const startError = typeof instance.startErrorCode === 'string' && START_ERRORS.has(instance.startErrorCode) ? instance.startErrorCode : null;
            onCompanionCrash?.({ maybePlaying: wasPlaying, consecutiveFailures: consecutiveFailures + 1, error: startError ?? 'disconnected' });
            console.warn('[AppleMusic] Companion crashed; the supervisor restarts it', { maybePlaying: wasPlaying });
            // The hello wait settles right after this death (the bridge rejects it before
            // emitting disconnect), so mark the failure counted: the hello rejection must
            // not count the same death a second time.
            instance.__deathCounted = true;
            noteFailure(startError ?? 'disconnected');
        };
        instance.once('error', onClosed);
        instance.once('exit', onClosed);
        instance.once('disconnect', onClosed);
        if (typeof instance.waitForHello === 'function') {
            helloPromise = instance.waitForHello(helloTimeoutMs);
            helloPromise.then(
                () => {
                    if (instance !== child || closed) return;
                    // A hello proves the host started, not that it serves: the failure count
                    // only resets when a real request answers (see request()), so a companion
                    // that starts, crashes, starts and crashes again still reaches the limit.
                    lastStartError = null;
                    startHealthChecks();
                },
                error => {
                    if (closed) return;
                    const code = typeof error?.code === 'string' && START_ERRORS.has(error.code) ? error.code : 'disconnected';
                    lastStartError = code;
                    if (instance === child) {
                        // Closing the child fires onClosed, which skips counting: this failure
                        // is counted once, below, and the restart is scheduled there.
                        instance.__helloFailed = true;
                        if (instance.connected) instance.disconnect();
                    }
                    console.warn('[AppleMusic] Companion did not say hello', { error: code });
                    // The child already died before hello settled: onClosed counted this
                    // start failure once, so the rejection only keeps the classified code.
                    if (instance.__deathCounted) return;
                    noteFailure(code);
                },
            );
        } else {
            helloPromise = null;
        }
        return true;
    }

    // One attempt on the current child. A companion that is still starting, or whose page is
    // moving to the account's storefront, answers `not-ready`; that is not a failure of the call.
    const sendOnce = (request, deadline) => new Promise(resolve => {
        const instance = child;
        if (!instance?.connected) {
            resolve({ ok: false, error: 'runtime-unavailable' });
            return;
        }
        const budgetMs = Math.max(1, deadline - Date.now());
        const timer = setTimeout(() => {
            pending.delete(request.id);
            resolve({ ok: false, error: 'timeout' });
        }, budgetMs);
        pending.set(request.id, { resolve, timer });
        try {
            instance.send(request, error => {
                if (!error) return;
                const entry = pending.get(request.id);
                if (!entry) return;
                clearTimeout(entry.timer);
                pending.delete(request.id);
                resolve({ ok: false, error: 'disconnected' });
            });
        } catch {
            const entry = pending.get(request.id);
            if (entry) { clearTimeout(entry.timer); pending.delete(request.id); }
            resolve({ ok: false, error: 'runtime-unavailable' });
        }
    });

    // The hello gate: resolves null once the current child has said hello, or the classified
    // start error when it never does. Never waits past this request's own deadline.
    const waitForHelloBefore = async deadline => {
        if (!helloPromise) return null;
        let timer;
        const timedOut = new Promise(resolve => {
            timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), Math.max(0, deadline - Date.now()));
            timer.unref?.();
        });
        const settled = await Promise.race([
            helloPromise.then(() => null, error => ({ ok: false, error: error?.code || 'disconnected' })),
            timedOut,
        ]);
        clearTimeout(timer);
        return settled;
    };

    // A health check answers 'ping' without starting a child: a dead companion counts as a
    // missed ping, and the supervisor owns the restart. Never respawns here.
    async function checkHealth() {
        if (closed || supervisorStopped) return;
        if (!child?.connected) { startHealthChecks(); return; }
        if (Date.now() - lastActivityAt < healthCheckIdleMs) { scheduleHealthCheck(healthCheckIntervalMs); return; }
        if (pingInFlight) { scheduleHealthCheck(healthCheckIntervalMs); return; }
        pingInFlight = true;
        let answer;
        try {
            answer = await sendOnce({ id: `health_${++healthSequence}`, operation: 'ping', params: {} }, Date.now() + HEALTH_CHECK_TIMEOUT_MS);
        } catch {
            answer = { ok: false, error: 'disconnected' };
        }
        pingInFlight = false;
        if (closed || !child?.connected) return;
        if (answer.ok) {
            // A ping answers at the host and never touches the page, so it clears only the
            // ping streak: the crash count resets when a real request answers (see request()).
            consecutivePingFailures = 0;
            scheduleHealthCheck(healthCheckIntervalMs);
            return;
        }
        consecutivePingFailures += 1;
        console.warn('[AppleMusic] Companion health check failed', { consecutivePingFailures, error: answer.error });
        if (consecutivePingFailures >= healthCheckMaxFailures) {
            // Three unanswered pings: the process is wedged, not busy. Drop it and let the
            // supervisor bring a new one up; onClosed counts the crash once.
            consecutivePingFailures = 0;
            const instance = child;
            if (instance?.connected) instance.disconnect();
            return;
        }
        scheduleHealthCheck(healthCheckRetryMs);
    }

    return {
        async request(operation, params = {}) {
            const validated = validateRequest({ id: 'request_0', operation, params });
            if (!validated) return { ok: false, error: 'invalid-request' };
            // Login is the only visible surface; development follows the same background behavior.
            if (operation === 'hideWindow' && !child?.connected) return { ok: true, data: {} };
            if (pending.size >= 16) return { ok: false, error: 'busy' };
            if (supervisorStopped) return { ok: false, error: 'companion-start-failed' };
            const deadline = Date.now() + timeoutMs;
            let result = { ok: false, error: 'runtime-unavailable' };
            for (let attempt = 1; attempt <= 200; attempt++) {
                if (Date.now() >= deadline) return result;
                if (!child?.connected) {
                    if (restartTimer) {
                        // The supervisor is already bringing a new companion up; wait for it
                        // instead of spawning a second one, then ask again within the deadline.
                        await sleep(Math.min(250, Math.max(0, deadline - Date.now())));
                        result = { ok: false, error: 'not-ready' };
                        continue;
                    }
                    if (!start()) {
                        return { ok: false, error: lastStartError ?? 'runtime-unavailable' };
                    }
                }
                if (helloPromise) {
                    const helloResult = await waitForHelloBefore(deadline);
                    if (helloResult) return helloResult;
                }
                if (!child?.connected) { result = { ok: false, error: 'disconnected' }; continue; }
                if (operation !== 'ping') lastActivityAt = Date.now();
                result = await sendOnce({ ...validated, id: `request_${++sequence}_${attempt}` }, deadline);
                if (result.ok) {
                    consecutiveFailures = 0;
                    if (operation !== 'ping') {
                        lastActivityAt = Date.now();
                        if (['playSong', 'playStation', 'resume'].includes(operation)) maybePlaying = true;
                        if (['pause', 'logout'].includes(operation)) maybePlaying = false;
                    }
                }
                // The first request of a run is always early, and a storefront move makes the page
                // not-ready for a moment: ask again until this call's own time is up.
                // `busy` is a rejection before execution, so retrying cannot duplicate a write.
                // Keep retries within this request's original deadline.
                if (!['not-ready', 'busy'].includes(result.error) || Date.now() >= deadline) {
                    if (operation === 'setRepeatOne') {
                        console.info('[AppleMusic] single repeat', { asked: params.enabled === true, ok: result.ok, repeatMode: result.data?.repeatMode ?? null, error: result.error });
                    }
                    const elapsedMs = Date.now() - (deadline - timeoutMs);
                    if (elapsedMs >= 1000) console.info('[AppleMusic] Companion request settled', { operation, elapsedMs, attempts: attempt, ok: result.ok });
                    return result;
                }
                await sleep(Math.min(250, Math.max(0, deadline - Date.now())));
            }
            return result;
        },
        // Pauses the player when the companion runs; a companion that does not run sounds nothing,
        // and asking it would start one. False when there was nothing to pause or the pause failed.
        async pauseIfRunning() {
            if (!child?.connected) return false;
            const result = await this.request('pause');
            return result.ok === true;
        },
        // Phase 1.5: stop the sound before the companion goes away. Answers null when nothing
        // runs (no work, so a quit is not held); otherwise a promise that settles within the
        // pause budget and then closes. Matches the before-quit bridge contract in main.cjs.
        shutdown() {
            if (!child?.connected) return null;
            const pause = this.pauseIfRunning().catch(() => false);
            const budget = new Promise(resolve => {
                const timer = setTimeout(() => resolve(false), shutdownPauseBudgetMs);
                timer.unref?.();
            });
            return Promise.race([pause, budget]).then(() => { this.close(); }).catch(() => { this.close(); });
        },
        // Disconnecting the parent channel makes the companion exit and clears pending work.
        close() {
            closed = true;
            if (restartTimer) clearTimeout(restartTimer);
            restartTimer = null;
            stopHealthChecks();
            const instance = child;
            child = null;
            helloPromise = null;
            failPending('disconnected');
            if (instance?.connected) instance.disconnect();
        },
        // Diagnostics for logs and tests: whether the supervisor gave up, and on what error.
        status() {
            return { running: Boolean(child?.connected), consecutiveFailures, supervisorStopped, lastStartError, maybePlaying };
        },
    };
}

module.exports = { createCompanionClient, COMPANION_START_ERRORS: START_ERRORS };
