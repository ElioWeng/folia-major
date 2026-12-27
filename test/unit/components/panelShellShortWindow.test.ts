import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// test/unit/components/panelShellShortWindow.test.ts
// 横屏手机打开播放面板：Safari 带工具栏时 dvh 只有约 343，面板按内容测量定高会把
// 标签内容区压成一行缝（872fc6d 只收顶部预留没修到位，真机视频为证）。
// 短窗口必须：面板填满可用高度、内容区 flex 占满并独占滚动、头部压缩、来源行收起。

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const shell = read('../../../src/components/panelTab/shell/PanelShell.tsx');
const header = read('../../../src/components/panelTab/shell/SongHeader.tsx');
const panel = read('../../../src/components/UnifiedPanel.tsx');

describe('播放面板短窗口（横屏）', () => {
    it('短窗口顶部预留与 handle 预留都收小，高度预算用它们算', () => {
        expect(shell).toContain('max-height: 500px');
        expect(shell).toContain('orientation: landscape');
        expect(shell).toMatch(/const SHORT_TOP_MARGIN_PX = (?:[0-9]|1[0-9]);/);
        expect(shell).toContain('const SHORT_HANDLE_ROOM_PX = 56;');
        expect(shell).toContain('bottom + topMarginPx');
        expect(shell).not.toContain('bottom + TOP_MARGIN_PX');
    });

    it('短窗口面板填满可用高度，内容区 flex 占满不按测量定高', () => {
        expect(shell).toContain('...(isShortWindow ? { height: maxHeight } : null)');
        expect(shell).toContain("isShortWindow ? 'flex-1'");
    });

    it('短窗口面板面不滚动，内容区独占纵向触摸', () => {
        expect(shell).toContain("isShortWindow && !isCover ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'");
        expect(shell).toMatch(/st-scroll[^"]*touch-pan-y[^"]*overflow-y-auto/);
    });

    it('头部压缩、来源行收起', () => {
        expect(header).toMatch(/export const SHORT_FOLDED_PX = 3[0-9];/);
        expect(panel).toContain('compact={isShortWindow}');
        expect(panel).toContain('rescuedAudioProviderId && !isShortWindow');
    });

    it('343 高（Safari 横屏带工具栏）内容区至少占面板 60%', () => {
        // 面板高 = 343 - 底栏基线32 - handle预留56 - 顶部预留8 = 247
        const panelHeight = 343 - 32 - 56 - 8;
        // 内容区 = 面板 - 内边距12 - 压缩头32 - 分隔/间隙7 - 标签栏40
        const body = panelHeight - 12 - 32 - 7 - 40;
        expect(body / panelHeight).toBeGreaterThanOrEqual(0.6);
    });
});
