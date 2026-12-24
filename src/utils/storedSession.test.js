import { describe, expect, it } from 'vitest';
import { hasAuthParams, readStoredSession } from './storedSession';

const storageWith = (entries) => {
    const keys = Object.keys(entries);
    return { length: keys.length, key: (i) => keys[i], getItem: (k) => entries[k] };
};
const jwt = (claims) => `h.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_')}.s`;
const session = ({ aal = 'aal1', factors } = {}) => JSON.stringify({
    access_token: jwt({ aal, sub: 'u1' }), refresh_token: 'r', user: { id: 'u1', factors },
});

describe('readStoredSession', () => {
    it('lit la session gardée, même jeton expiré', () => {
        expect(readStoredSession(storageWith({ autre: 'x', 'sb-ref-auth-token': session() })))
            .toEqual({ userId: 'u1', mfaRequired: false });
    });
    it('exige toujours le code quand la double authentification est active', () => {
        const factors = [{ status: 'verified' }];
        expect(readStoredSession(storageWith({ 'sb-ref-auth-token': session({ factors }) })).mfaRequired).toBe(true);
        expect(readStoredSession(storageWith({ 'sb-ref-auth-token': session({ aal: 'aal2', factors }) })).mfaRequired).toBe(false);
        expect(readStoredSession(storageWith({ 'sb-ref-auth-token': session({ factors: [{ status: 'unverified' }] }) })).mfaRequired).toBe(false);
    });
    it('null sans session ou si elle est illisible', () => {
        expect(readStoredSession(storageWith({}))).toBeNull();
        expect(readStoredSession(storageWith({ 'sb-ref-auth-token': '{cassé' }))).toBeNull();
        expect(readStoredSession(storageWith({ 'sb-ref-auth-token': '{"access_token":"x"}' }))).toBeNull();
    });
});

describe('hasAuthParams', () => {
    it('reconnaît un retour de lien de connexion', () => {
        expect(hasAuthParams({ hash: '#access_token=a&type=signup' })).toBe(true);
        expect(hasAuthParams({ search: '?code=abc' })).toBe(true);
        expect(hasAuthParams({ search: '?source=pwa', hash: '' })).toBe(false);
    });
});
