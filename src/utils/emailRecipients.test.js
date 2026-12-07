import { describe, it, expect } from 'vitest';
import { splitRecipients, invalidRecipients } from './emailRecipients';

describe('splitRecipients', () => {
    it('coupe sur le point-virgule comme sur la virgule', () => {
        expect(splitRecipients('gestion@agence.fr;tutrice@gmail.com')).toEqual(['gestion@agence.fr', 'tutrice@gmail.com']);
        expect(splitRecipients('a@x.fr, b@y.fr ; c@z.fr')).toEqual(['a@x.fr', 'b@y.fr', 'c@z.fr']);
    });

    it('ignore les entrées vides et les espaces', () => {
        expect(splitRecipients('  a@x.fr ;; ,')).toEqual(['a@x.fr']);
        expect(splitRecipients('')).toEqual([]);
        expect(splitRecipients(undefined)).toEqual([]);
    });
});

describe('invalidRecipients', () => {
    it('ne signale rien pour des adresses correctes', () => {
        expect(invalidRecipients('gestion@agence.fr;tutrice@gmail.com')).toEqual([]);
    });

    it('signale les adresses mal formées', () => {
        expect(invalidRecipients('a@x.fr, pasunmail, b@y')).toEqual(['pasunmail', 'b@y']);
    });
});
