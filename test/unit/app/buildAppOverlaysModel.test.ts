import { describe, expect, it, vi } from 'vitest';
import { buildAppOverlaysModel } from '../../../src/components/app/overlays/buildAppOverlaysModel';

// test/unit/app/buildAppOverlaysModel.test.ts
// 试听模式进场自动暂停的接线：App 传进来的 onPauseAppPlayback 必须原样（同一引用）
// 落在 searchOverlay 里。SearchWorkspace 与 AppleMusicEmbedPlayer 的这个 prop 都是
// 可选的，model 里漏传时类型检查不会报错，自动暂停会静默失效——这条断言就是守这条线的。

type ModelInput = Parameters<typeof buildAppOverlaysModel>[0];

const modelWithPause = (onPauseAppPlayback: () => void) => buildAppOverlaysModel({
    currentView: 'home',
    onPauseAppPlayback,
} as unknown as ModelInput);

describe('buildAppOverlaysModel searchOverlay', () => {
    it('passes onPauseAppPlayback through to searchOverlay by the same reference', () => {
        const onPauseAppPlayback = vi.fn();
        const model = modelWithPause(onPauseAppPlayback);
        expect(model.searchOverlay?.onPauseAppPlayback).toBe(onPauseAppPlayback);
    });
});
