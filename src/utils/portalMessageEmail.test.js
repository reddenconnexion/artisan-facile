import { describe, it, expect } from 'vitest';
import { buildNewMessageEmail } from './portalMessageEmail';

describe('buildNewMessageEmail', () => {
    const base = { clientName: 'Dupont', civility: 'm', artisanName: 'Red Den Connexion', portalUrl: 'https://app.test/p/abc?onglet=messages' };

    it('rédige objet, texte et HTML avec le lien de l\'espace client', () => {
        const { subject, text, html } = buildNewMessageEmail({ ...base, content: 'Je passe jeudi à 9h.' });
        expect(subject).toBe('Nouveau message de Red Den Connexion');
        expect(text).toMatch(/^Bonjour M\. Dupont,/);
        expect(text).toContain('« Je passe jeudi à 9h. »');
        expect(text).toContain('ouvrez votre espace client :\nhttps://app.test/p/abc?onglet=messages');
        // Encart « espace client » avec bouton dans la version HTML, libellé texte non doublé.
        expect(html).toContain('href="https://app.test/p/abc?onglet=messages"');
        expect(html).toContain('Lire et répondre');
        expect(html).not.toContain('ouvrez votre espace client :');
    });

    it('tronque les messages longs et reste poli sans nom', () => {
        const { text } = buildNewMessageEmail({ ...base, clientName: '', civility: null, content: 'a'.repeat(500) });
        expect(text).toMatch(/^Bonjour,/);
        expect(text).toContain(`« ${'a'.repeat(400)}… »`);
    });
});
