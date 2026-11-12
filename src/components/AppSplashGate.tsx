import React from 'react';
import { hideAppSplash } from '../utils/appSplash';
import { isMainAppSurface } from '../utils/appSurface';
import CinematicIntro from './cinematicIntro/CinematicIntro';
import { shouldSkipCinematicIntro } from './cinematicIntro/cinematicIntroTimeline';

// src/components/AppSplashGate.tsx
// 包在根组件树外层：首帧挂载完成后（useEffect 在浏览器绘制之后触发）移除首屏加载遮罩，
// 保证遮罩淡出时下面已经是渲染好的界面，而不是空白。
//
// 电影级开场动画挂在这里：内联 #app-splash 按原样淡出移除（不透明 #09090b，与 Intro
// 同色，无缝衔接），Intro 只是盖在上面的覆盖层 —— 播放器在下面照常初始化、预热照常跑，
// Intro 结束/跳过/异常时卸载，下面已是渲染好的播放器。OBS / splash=0 / 非主窗口直接跳过。

const AppSplashGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [introActive, setIntroActive] = React.useState(() => !shouldSkipCinematicIntro({
        search: window.location.search,
        pathname: window.location.pathname,
        isMainApp: isMainAppSurface,
    }));

    React.useEffect(() => {
        hideAppSplash();
    }, []);

    return (
        <>
            {introActive ? <CinematicIntro onDone={() => setIntroActive(false)} /> : null}
            {children}
        </>
    );
};

export default AppSplashGate;
