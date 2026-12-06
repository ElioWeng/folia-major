import React, { useState } from 'react';
import { Cookie } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useQishuiCookieStore } from '../../../../../stores/useQishuiCookieStore';
import { Button, Row, Status, TextField } from '../../kit';
import { O } from './options';

// src/components/modal/settings/pages/integration/QishuiCookieRows.tsx
// The Qishui rows of the 连接与集成 page: the account sign-in by pasting a Cookie.
// The QR sign-in page upstream is gone (404), so there is no QR flow here: the user copies the
// Cookie out of a Qishui client request header (packet capture) and pastes it. The field is a
// password field, the saved value is never shown back (only “bound” and the last 4 masked
// characters), and clearing signs out by deleting the whole stored key.

export const QishuiCookieRows: React.FC = () => {
    const { t } = useTranslation();
    const bound = useQishuiCookieStore(state => state.bound);
    const boundMask = useQishuiCookieStore(state => state.boundMask);
    const saveQishuiCookie = useQishuiCookieStore(state => state.saveQishuiCookie);
    const clearQishuiCookie = useQishuiCookieStore(state => state.clearQishuiCookie);
    // The pasted text lives only in this form until Save: the store never sees a draft.
    const [draft, setDraft] = useState('');
    const [invalid, setInvalid] = useState(false);

    const save = () => {
        if (saveQishuiCookie(draft)) {
            setDraft('');
            setInvalid(false);
        } else {
            setInvalid(true);
        }
    };

    return (
        <>
            <Row option={O.qishuiCookie} hint={t('qishui.cookieLoginDesc')}>
                {bound
                    ? <Status tone="ok">{t('qishui.cookieBound')}{boundMask ? ` · ${boundMask}` : ''}</Status>
                    : <Status>{t('qishui.cookieAnonymous')}</Status>}
                {bound && <Button onClick={clearQishuiCookie}>{t('qishui.cookieClear')}</Button>}
            </Row>
            <Row sub option={O.qishuiCookieField}>
                <TextField
                    type="password"
                    value={draft}
                    onChange={value => { setDraft(value); setInvalid(false); }}
                    placeholder={t('qishui.cookiePlaceholder')}
                />
                <Button variant="primary" icon={Cookie} onClick={save} disabled={!draft.trim()}>
                    {t('qishui.cookieSave')}
                </Button>
            </Row>
            {invalid && <Row sub notice={t('qishui.cookieInvalid')} />}
        </>
    );
};

export default QishuiCookieRows;
