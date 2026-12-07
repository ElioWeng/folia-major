import React from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { RELEASE_HISTORY } from './newFeaturesRelease';

// 在这里编辑新功能介绍：发新版时在 newFeaturesRelease.ts 的 RELEASE_HISTORY 最前面加一条，不要替换整个列表；
// 同时把 src/components/modal/userGuideContent.ts 中的 USER_GUIDE_AUTO_OPEN_VERSION 改成新版本号。
// The history, newest first, every section expanded. A major update carries a tag above its
// intro with its codename. It is drawn with the settings kit's variables, so it goes inside a
// sheet (ReleaseNotesDialog) or the settings window.
export const NewFeaturesIntro: React.FC = () => {
    const { t } = useTranslation();

    return (
        <>
            {RELEASE_HISTORY.map(({ version, i18nKey, features, majorUpdate }, index) => (
                <section key={version} data-testid="release-history-entry" className={index === 0 ? undefined : 'mt-6'}>
                    <h3 className="text-sm font-bold leading-6 text-[color:var(--st-t1)]">{`v${version}`}</h3>
                    {majorUpdate && (
                        <span
                            data-testid="release-major-update"
                            className="mb-2.5 mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-[var(--st-fill)] px-2.5 py-0.5 text-xs font-semibold leading-5 text-[color:var(--st-accent)]"
                        >
                            <Sparkles size={13} aria-hidden="true" />
                            {majorUpdate.servicePack
                                ? t('help.servicePackLabel', { codename: majorUpdate.codename, servicePack: majorUpdate.servicePack })
                                : t('help.majorUpdateLabel', { codename: majorUpdate.codename })}
                        </span>
                    )}
                    <p className="mt-1 text-[13px] leading-[21px] text-[color:var(--st-t1)]">{t(`${i18nKey}.intro`)}</p>
                    <div className="st-card mt-3.5 overflow-hidden rounded-xl bg-[var(--st-card)] shadow-[0_0_0_1px_var(--st-line)]">
                        {features.map(({ id, icon: Icon }) => (
                            <div key={id} className="st-row relative flex gap-3.5 px-4 py-3">
                                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--st-fill)]">
                                    <Icon size={16} />
                                </span>
                                <div className="min-w-0">
                                    <div className="text-sm font-semibold leading-5">{t(`${i18nKey}.${id}.title`)}</div>
                                    <div className="mt-0.5 text-xs leading-[19px] text-[color:var(--st-t2)]">{t(`${i18nKey}.${id}.description`)}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            ))}
        </>
    );
};
