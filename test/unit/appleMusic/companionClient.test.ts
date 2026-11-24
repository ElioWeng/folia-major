import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

// Test the parent-owned channel without starting Electron or loading an Apple account.
const require = createRequire(import.meta.url);
const { createCompanionClient: createClient } = require('../../../electron/appleMusic/companionClient.cjs');

// Isolate client request routing from the separately tested native pipe adapter.
const createCompanionClient = (options: Record<string, unknown>) => createClient({
    ...options, createNativeChannel: ({ spawnProcess }: { spawnProcess: unknown }) => spawnProcess,
});

class Child extends EventEmitter {
    connected = true;
    stdout = new EventEmitter();
    stderr = new EventEmitter();
    // The bridge records why its start failed; the client classifies the death by it.
    startErrorCode: string | null = null;
    reportEnvironmentFailed() { this.startErrorCode = 'companion-unsupported'; }
    send = vi.fn((_message: unknown, callback: (error?: Error) => void) => callback());
    disconnect = vi.fn(() => { this.connected = false; this.emit('disconnect'); });
}

describe('Apple Music companion client', () => {
    it('does not dispatch another attempt after busy exhausts the deadline', async () => {
        vi.useFakeTimers();
        try {
            const child = new Child();
            child.send = vi.fn((message: unknown, callback: (error?: Error) => void) => {
                callback();
                child.emit('message', { id: (message as { id: string }).id, ok: false, error: 'busy' });
            });
            const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 100 });
            const pending = client.request('pause');
            await vi.advanceTimersByTimeAsync(500);
            expect(await pending).toMatchObject({ ok: false, error: 'busy' });
            expect(child.send).toHaveBeenCalledTimes(1);
            client.close();
        } finally { vi.useRealTimers(); }
    });

    it('routes replies to their own requests over one private child', async () => {
        const child = new Child();
        const spawnProcess = vi.fn((_binary: string, _args: string[], _options: unknown) => child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess });
        const first = client.request('accountStatus');
        const second = client.request('search', { query: 'example' });
        expect(spawnProcess).toHaveBeenCalledTimes(1);
        expect(spawnProcess.mock.calls[0][1]).toEqual(['--user-data-dir=/profile']);
        const idOf = (operation: string) => {
            const call = child.send.mock.calls.find(([message]) => (message as { operation?: string }).operation === operation);
            return (call?.[0] as { id: string } | undefined)?.id;
        };
        child.emit('message', { id: idOf('search'), ok: true, data: { items: [] } });
        child.emit('message', { id: idOf('accountStatus'), ok: true, data: { authorized: true } });
        expect(await first).toMatchObject({ ok: true, data: { authorized: true } });
        expect(await second).toMatchObject({ ok: true, data: { items: [] } });
        client.close();
    });

    // A window rebuild that hands nothing on pauses the player nobody follows, and must not start a
    // companion that was not running just to pause it.
    it('pauses only a running companion', async () => {
        const spawnProcess = vi.fn();
        const idle = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess });
        expect(await idle.pauseIfRunning()).toBe(false);
        expect(spawnProcess).not.toHaveBeenCalled();

        const child = new Child();
        child.send = vi.fn((message: unknown, callback: (error?: Error) => void) => {
            callback();
            child.emit('message', { id: (message as { id: string }).id, ok: true, data: {} });
        });
        const running = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child });
        await running.request('accountStatus');
        expect(await running.pauseIfRunning()).toBe(true);
        expect(child.send.mock.calls.map(([message]) => (message as { operation: string }).operation)).toEqual(['accountStatus', 'pause']);
        running.close();
    });

    it('rejects invalid requests before starting a child', async () => {
        const spawnProcess = vi.fn();
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess });
        expect(await client.request('evaluate', { code: 'anything' })).toMatchObject({ ok: false, error: 'invalid-request' });
        expect(spawnProcess).not.toHaveBeenCalled();
    });

    it('resolves outstanding requests if the child exits or the parent closes', async () => {
        const child = new Child();
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child });
        const request = client.request('accountStatus');
        child.emit('exit', 1);
        expect(await request).toMatchObject({ ok: false, error: 'disconnected' });
        const child2 = new Child();
        const client2 = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child2 });
        const pending = client2.request('accountStatus');
        client2.close();
        expect(await pending).toMatchObject({ ok: false, error: 'disconnected' });
        expect(child2.disconnect).toHaveBeenCalledOnce();
    });

    it('does not start without absolute runtime and profile paths', async () => {
        const client = createCompanionClient({ nativeExecutablePath: '', profilePath: '/profile', spawnProcess: vi.fn() });
        expect(await client.request('accountStatus')).toMatchObject({ ok: false, error: 'runtime-unavailable' });
    });

    it.each(['not-ready', 'busy'])('asks again when the companion returns %s before execution', async (rejection) => {
        vi.useFakeTimers();
        try {
            const child = new Child();
            child.send = vi.fn((message: unknown, callback: (error?: Error) => void) => {
                callback();
                const id = (message as { id: string }).id;
                child.emit('message', id.endsWith('_1')
                    ? { id, ok: false, error: rejection }
                    : { id, ok: true, data: { ready: true } });
            });
            const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 5000 });
            const pending = client.request('accountStatus');
            await vi.advanceTimersByTimeAsync(300);
            expect(await pending).toMatchObject({ ok: true, data: { ready: true } });
            expect(child.send).toHaveBeenCalledTimes(2);
            client.close();
        } finally {
            vi.useRealTimers();
        }
    });

    it('times out a stalled child and ignores its late reply', async () => {
        vi.useFakeTimers();
        try {
            const child = new Child();
            const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 25 });
            const pending = client.request('accountStatus');
            await vi.advanceTimersByTimeAsync(25);
            expect(await pending).toMatchObject({ ok: false, error: 'timeout' });
            child.emit('message', { id: 'request_1', ok: true, data: { authorized: true } });
            client.close();
        } finally {
            vi.useRealTimers();
        }
    });

    it('starts hidden even for login and forwards later show/hide requests', async () => {
        const child = new Child();
        const spawnProcess = vi.fn((_binary: string, _args: string[], _options: unknown) => child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess });
        expect(await client.request('hideWindow')).toMatchObject({ ok: true });
        expect(spawnProcess).not.toHaveBeenCalled();
        const show = client.request('showWindow');
        expect(spawnProcess.mock.calls[0][1]).toEqual(['--user-data-dir=/profile']);
        const shown = child.send.mock.calls[0][0] as { id: string; operation: string };
        expect(shown.operation).toBe('showWindow');
        child.emit('message', { id: shown.id, ok: true, data: {} });
        await show;
        const hide = client.request('hideWindow');
        const hidden = child.send.mock.calls[1][0] as { id: string; operation: string };
        expect(hidden.operation).toBe('hideWindow');
        child.emit('message', { id: hidden.id, ok: true, data: {} });
        await hide;
        client.close();
    });

});

// Phase 1: the handshake, the health check, the supervisor and the exit cleanup.
const flush = () => new Promise(resolve => setImmediate(resolve));

// A child that speaks the hello protocol through waitForHello, like the real native bridge.
class HelloChild extends Child {
    helloTimer: ReturnType<typeof setTimeout> | null = null;
    helloResolve: ((value: { protocol: number; platform: string; version: string }) => void) | null = null;
    helloReject: ((error: Error) => void) | null = null;
    waitForHello = vi.fn((budgetMs: number) => new Promise<{ protocol: number; platform: string; version: string }>((resolve, reject) => {
        this.helloResolve = resolve;
        this.helloReject = reject;
        this.helloTimer = setTimeout(() => reject(Object.assign(new Error('companion-start-timeout'), { code: 'companion-start-timeout' })), budgetMs);
    }));
    sayHello() {
        if (this.helloTimer) clearTimeout(this.helloTimer);
        this.helloResolve?.({ protocol: 1, platform: 'darwin', version: '1' });
    }
    failHello(code: string) {
        if (this.helloTimer) clearTimeout(this.helloTimer);
        this.helloReject?.(Object.assign(new Error(code), { code }));
    }
}

// A child that answers every request at once, and drops pings when told to.
const answering = (child: Child, dropPing = false) => {
    child.send = vi.fn((message: unknown, callback: (error?: Error) => void) => {
        const operation = (message as { operation: string }).operation;
        if (operation === 'ping' && dropPing) { callback(new Error('gone')); return; }
        callback();
        child.emit('message', { id: (message as { id: string }).id, ok: true, data: {} });
    });
};

describe('Apple Music companion handshake', () => {
    it('holds requests until the companion says hello', async () => {
        const child = new HelloChild();
        answering(child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 5000 });
        const pending = client.request('accountStatus');
        await flush();
        expect(child.send).not.toHaveBeenCalled();
        child.sayHello();
        await expect(pending).resolves.toMatchObject({ ok: true });
        expect(child.send).toHaveBeenCalledTimes(1);
        client.close();
    });

    it('counts a death before hello once', async () => {
        const child = new HelloChild();
        answering(child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 5000 });
        const pending = client.request('accountStatus');
        await flush();
        // The real bridge settles hello (rejected) before it emits disconnect, so onClosed
        // runs first and the hello rejection must not count the same death a second time.
        child.failHello('disconnected');
        child.emit('disconnect');
        await flush();
        await expect(pending).resolves.toMatchObject({ ok: false, error: 'disconnected' });
        expect(client.status()).toMatchObject({ consecutiveFailures: 1, lastStartError: 'disconnected' });
        client.close();
    });

    it('refuses a companion on another protocol and does not send it work', async () => {
        const child = new HelloChild();
        answering(child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 5000 });
        const pending = client.request('accountStatus');
        await flush();
        child.failHello('protocol-mismatch');
        await expect(pending).resolves.toMatchObject({ ok: false, error: 'protocol-mismatch' });
        expect(child.send).not.toHaveBeenCalled();
        expect(child.disconnect).toHaveBeenCalled();
        client.close();
    });

    it('reports a silent companion as a start timeout', async () => {
        vi.useFakeTimers();
        try {
            const child = new HelloChild();
            answering(child);
            const client = createCompanionClient({
                nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child,
                timeoutMs: 5000, helloTimeoutMs: 30, supervisorMaxFailures: 1,
            });
            const pending = client.request('accountStatus');
            await vi.advanceTimersByTimeAsync(100);
            await expect(pending).resolves.toMatchObject({ ok: false, error: 'companion-start-timeout' });
            expect(child.send).not.toHaveBeenCalled();
            client.close();
        } finally { vi.useRealTimers(); }
    });

    it('classifies a missing binary instead of exposing the spawn error', async () => {
        const spawnProcess = vi.fn(() => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); });
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess });
        await expect(client.request('accountStatus')).resolves.toMatchObject({ ok: false, error: 'companion-not-found' });
        client.close();
    });
});

describe('Apple Music companion supervisor', () => {
    it('restarts a crashed companion with backoff and stops after repeated failures', async () => {
        vi.useFakeTimers();
        try {
            const children: HelloChild[] = [];
            const onCompanionCrash = vi.fn();
            const onSupervisorStopped = vi.fn();
            const spawnProcess = vi.fn(() => {
                const child = new HelloChild();
                answering(child);
                children.push(child);
                queueMicrotask(() => child.sayHello());
                return child;
            });
            const client = createCompanionClient({
                nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess,
                timeoutMs: 5000, supervisorBaseDelayMs: 100, supervisorMaxDelayMs: 400, supervisorMaxFailures: 3,
                onCompanionCrash, onSupervisorStopped,
            });
            const first = client.request('accountStatus');
            await vi.advanceTimersByTimeAsync(50);
            await expect(first).resolves.toMatchObject({ ok: true });
            expect(spawnProcess).toHaveBeenCalledTimes(1);

            children[0].emit('exit', 1);
            await vi.advanceTimersByTimeAsync(100);
            expect(spawnProcess).toHaveBeenCalledTimes(2);
            expect(onCompanionCrash).toHaveBeenCalledTimes(1);

            children[1].emit('exit', 1);
            await vi.advanceTimersByTimeAsync(200);
            expect(spawnProcess).toHaveBeenCalledTimes(3);

            children[2].emit('exit', 1);
            await vi.advanceTimersByTimeAsync(500);
            expect(spawnProcess).toHaveBeenCalledTimes(3);
            expect(onSupervisorStopped).toHaveBeenCalledTimes(1);
            expect(client.status()).toMatchObject({ supervisorStopped: true, lastStartError: 'disconnected' });
            await expect(client.request('accountStatus')).resolves.toMatchObject({ ok: false, error: 'companion-start-failed' });
            client.close();
        } finally { vi.useRealTimers(); }
    });

    it('does not let a successful health check erase crash history', async () => {
        vi.useFakeTimers();
        try {
            const children: HelloChild[] = [];
            const onSupervisorStopped = vi.fn();
            const spawnProcess = vi.fn(() => {
                const child = new HelloChild();
                answering(child);
                children.push(child);
                queueMicrotask(() => child.sayHello());
                return child;
            });
            const client = createCompanionClient({
                nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess,
                timeoutMs: 5000, supervisorBaseDelayMs: 100, supervisorMaxDelayMs: 400, supervisorMaxFailures: 5,
                healthCheckIntervalMs: 100, healthCheckIdleMs: 0, healthCheckMaxFailures: 3, healthCheckRetryMs: 50,
                onSupervisorStopped,
            });
            const first = client.request('accountStatus');
            await vi.advanceTimersByTimeAsync(50);
            await expect(first).resolves.toMatchObject({ ok: true });
            // Crash, restart, let a ping succeed, crash again: the count must keep growing,
            // because a ping answers at the host and proves nothing about the page.
            for (let crash = 1; crash <= 5; crash++) {
                children[children.length - 1].emit('exit', 1);
                expect(client.status().consecutiveFailures).toBe(crash);
                if (crash === 5) break;
                await vi.advanceTimersByTimeAsync(600);
                expect(client.status().consecutiveFailures).toBe(crash);
            }
            expect(onSupervisorStopped).toHaveBeenCalledTimes(1);
            expect(client.status()).toMatchObject({ supervisorStopped: true, lastStartError: 'disconnected' });
            expect(spawnProcess).toHaveBeenCalledTimes(5);
            await expect(client.request('accountStatus')).resolves.toMatchObject({ ok: false, error: 'companion-start-failed' });
            client.close();
        } finally { vi.useRealTimers(); }
    });

    it('stops at once when the environment fails after hello', async () => {
        const child = new HelloChild();
        answering(child);
        const onSupervisorStopped = vi.fn();
        const spawnProcess = vi.fn(() => child);
        const client = createCompanionClient({
            nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess,
            timeoutMs: 5000, supervisorMaxFailures: 5, onSupervisorStopped,
        });
        const first = client.request('accountStatus');
        queueMicrotask(() => child.sayHello());
        await expect(first).resolves.toMatchObject({ ok: true });
        // Windows says hello before it builds the WebView2 environment, so the verdict
        // arrives after hello: the death that follows must classify as unsupported, not
        // as a crash to retry five times.
        child.reportEnvironmentFailed();
        child.emit('exit', 1);
        expect(client.status()).toMatchObject({ consecutiveFailures: 1, supervisorStopped: true, lastStartError: 'companion-unsupported' });
        expect(onSupervisorStopped).toHaveBeenCalledTimes(1);
        expect(spawnProcess).toHaveBeenCalledTimes(1);
        await expect(client.request('accountStatus')).resolves.toMatchObject({ ok: false, error: 'companion-start-failed' });
        client.close();
    });

    it('restarts an unresponsive companion after three missed health checks', async () => {
        vi.useFakeTimers();
        try {
            const child = new HelloChild();
            answering(child, true);
            const onCompanionCrash = vi.fn();
            const spawnProcess = vi.fn(() => child);
            const client = createCompanionClient({
                nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess,
                timeoutMs: 5000, helloTimeoutMs: 1000, healthCheckIntervalMs: 100, healthCheckIdleMs: 0,
                healthCheckMaxFailures: 3, healthCheckRetryMs: 50, supervisorBaseDelayMs: 1000, supervisorMaxFailures: 5,
                onCompanionCrash,
            });
            const first = client.request('accountStatus');
            queueMicrotask(() => child.sayHello());
            await vi.advanceTimersByTimeAsync(50);
            await expect(first).resolves.toMatchObject({ ok: true });
            // Three pings, each dropped at once: the third one drops the child.
            await vi.advanceTimersByTimeAsync(100);
            await vi.advanceTimersByTimeAsync(50);
            await vi.advanceTimersByTimeAsync(50);
            expect(child.disconnect).toHaveBeenCalled();
            expect(onCompanionCrash).toHaveBeenCalledTimes(1);
            client.close();
        } finally { vi.useRealTimers(); }
    });

    it('pauses before closing on shutdown, and holds no quit when idle', async () => {
        const child = new HelloChild();
        answering(child);
        const client = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: () => child, timeoutMs: 5000 });
        const pending = client.request('accountStatus');
        queueMicrotask(() => child.sayHello());
        await expect(pending).resolves.toMatchObject({ ok: true });
        await client.shutdown();
        const operations = child.send.mock.calls.map(([message]) => (message as { operation: string }).operation);
        expect(operations).toContain('pause');
        expect(child.disconnect).toHaveBeenCalledTimes(1);

        const idle = createCompanionClient({ nativeExecutablePath: '/runtime', profilePath: '/profile', spawnProcess: vi.fn() });
        expect(idle.shutdown()).toBeNull();
        idle.close();
    });
});
