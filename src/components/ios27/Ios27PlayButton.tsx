import React from 'react';
import { Pause, Play } from 'lucide-react';
import { Button } from '@ios27_design_system/react';

// src/components/ios27/Ios27PlayButton.tsx
// 播放条上那颗圆的播放 / 暂停键：尺寸收成 Folia 原来的圆盘（展开态 48px，
// 紧凑态 40px），图标继续用 lucide。底盘全透明（内联样式压掉设计系统
// liquid-glass 的底色与模糊），只留极细边 + 图标，与全透明底部胶囊一致。
// iOS 27 Button 本身是圆角矩形（large 最小 50px 高、左右 20px 内边距），圆盘
// 形状和触摸目标靠内联尺寸定死——内联样式压得过组件的圆角和内边距。

interface Ios27PlayButtonProps {
    isPlaying: boolean;
    disabled?: boolean;
    /** 大盘 48px（展开态）或小盘 40px（紧凑态）。 */
    size?: 'sm' | 'lg';
    /** 外层排布（grid 位置）要用的类，由调用方传进来，拼在组件自己的类后面。 */
    className?: string;
    label: string;
    onTogglePlay: () => void;
}

const PLAY_BUTTON_PX = { sm: 40, lg: 48 } as const;
const PLAY_ICON_PX = { sm: 17, lg: 20 } as const;

const Ios27PlayButton: React.FC<Ios27PlayButtonProps> = ({
    isPlaying,
    disabled = false,
    size = 'lg',
    className,
    label,
    onTogglePlay,
}) => {
    const px = PLAY_BUTTON_PX[size];
    return (
        <Button
            type="button"
            variant="liquid-glass"
            size="large"
            disabled={disabled}
            aria-label={label}
            title={label}
            // shrink-0：圆盘定死 48/40px，窄行里不被 flex 压扁（原来两处按钮都有它）。
            // dock-play-btn（bottomDock.css）：极细边 + 内亮线 + 焦点环走类，
            // 内联只压底色/模糊，免得内联 boxShadow 盖掉设计系统的焦点指示。
            className={className ? `dock-play-btn shrink-0 ${className}` : 'dock-play-btn shrink-0'}
            style={{
                width: px,
                height: px,
                minHeight: px,
                padding: 0,
                borderRadius: 9999,
                backgroundColor: 'transparent',
                backgroundImage: 'none',
                backdropFilter: 'none',
                WebkitBackdropFilter: 'none',
            }}
            onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
            }}
        >
            {isPlaying
                ? <Pause size={PLAY_ICON_PX[size]} fill="currentColor" />
                : <Play size={PLAY_ICON_PX[size]} fill="currentColor" className={size === 'lg' ? 'ml-1' : 'ml-0.5'} />}
        </Button>
    );
};

export default Ios27PlayButton;
