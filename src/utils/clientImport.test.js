import { describe, it, expect } from 'vitest';
import {
    guessField,
    normalizePhone,
    normalizePostalCode,
    normalizeSiren,
    normalizeCivility,
    normalizeClient,
    decodeText,
    csvToGrid,
    gridToTable,
    tableToClients,
    parseVCards,
    detectDuplicates,
    toClientRow,
    TEMPLATE_COLUMNS,
    TEMPLATE_ROWS,
} from './clientImport';
import { buildCsv } from './csvExport';

const importCsv = (text) => tableToClients(gridToTable(csvToGrid(text)));

describe('guessField', () => {
    it.each([
        ['Nom', 'name'],
        ['Nom du client', 'name'],
        ['NOM Prénom', 'name'],
        ['Prénom', 'first_name'],
        ['First Name', 'first_name'],
        ['Last Name', 'last_name'],
        ['Nom de famille', 'last_name'],
        ['Raison sociale', 'company'],
        ['Nom de la société', 'company'],
        ['Organization Name', 'company'],
        ['Civilité', 'civility'],
        ['E-mail', 'email'],
        ['Adresse e-mail', 'email'],
        ['E-mail 1 - Value', 'email'],
        ['Tél. portable', 'phone'],
        ['Téléphone fixe', 'phone'],
        ['Phone 1 - Value', 'phone'],
        ['Mobile Phone', 'phone'],
        ['Adresse', 'address'],
        ["Complément d'adresse", 'address'],
        ['Address 1 - Street', 'address'],
        ['Code postal', 'postal_code'],
        ['CP', 'postal_code'],
        ['Address 1 - Postal Code', 'postal_code'],
        ['Ville', 'city'],
        ['Address 1 - City', 'city'],
        ['SIRET', 'siren'],
        ['N° TVA intracommunautaire', 'tva_intracom'],
        ['Remarques', 'notes'],
    ])('%s → %s', (header, field) => {
        expect(guessField(header)).toBe(field);
    });

    it.each([
        'Code client', 'N°', 'Réf.', 'Créé le', 'Fax', 'Pays', 'Phone 1 - Label',
        'Address 1 - Formatted', 'Adresse de livraison', 'Taux TVA', 'Job Title', '',
    ])('ignore « %s »', (header) => {
        expect(guessField(header)).toBe('');
    });
});

describe('normalisation des valeurs', () => {
    it('remet les téléphones français au format habituel', () => {
        expect(normalizePhone('0612345678')).toBe('06 12 34 56 78');
        expect(normalizePhone('06.12.34.56.78')).toBe('06 12 34 56 78');
        expect(normalizePhone('+33 6 12 34 56 78')).toBe('06 12 34 56 78');
        expect(normalizePhone('+33 (0)6 12 34 56 78')).toBe('06 12 34 56 78');
        expect(normalizePhone('0033612345678')).toBe('06 12 34 56 78');
        expect(normalizePhone('33612345678')).toBe('06 12 34 56 78');
    });

    it('répare le zéro de tête mangé par Excel', () => {
        expect(normalizePhone(612345678)).toBe('06 12 34 56 78');
        expect(normalizePostalCode(1000)).toBe('01000');
        expect(normalizePostalCode('33230.0')).toBe('33230');
    });

    it('garde un numéro étranger tel quel et écarte ce qui n’est pas un numéro', () => {
        expect(normalizePhone('+32 475 12 34 56')).toBe('+32 475 12 34 56');
        expect(normalizePhone('néant')).toBe('');
        expect(normalizePhone('')).toBe('');
    });

    it('ramène un SIRET à son SIREN', () => {
        expect(normalizeSiren('123 456 789 00012')).toBe('123456789');
        expect(normalizeSiren('123456789')).toBe('123456789');
        expect(normalizeSiren('12345')).toBe('');
    });

    it('reconnaît les civilités', () => {
        expect(normalizeCivility('M.')).toBe('m');
        expect(normalizeCivility('Monsieur')).toBe('m');
        expect(normalizeCivility('Mme')).toBe('mme');
        expect(normalizeCivility('Mlle')).toBe('mme');
        expect(normalizeCivility('M. et Mme')).toBe('m_et_mme');
        expect(normalizeCivility('Mr & Mme')).toBe('m_et_mme');
        expect(normalizeCivility('Docteur')).toBe('');
    });
});

describe('normalizeClient', () => {
    it('recompose « Prénom Nom » depuis deux colonnes', () => {
        expect(normalizeClient({ name: 'DUPONT', first_name: 'Jean' }).name).toBe('Jean DUPONT');
    });

    it('ne double pas le prénom quand le nom complet le contient déjà', () => {
        expect(normalizeClient({ name: 'Jean-Pierre Dupont', first_name: 'Jean-Pierre', last_name: 'Dupont' }).name)
            .toBe('Jean-Pierre Dupont');
    });

    it('extrait la civilité collée devant le nom', () => {
        expect(normalizeClient({ name: 'M. DUPONT Jean' })).toMatchObject({ name: 'DUPONT Jean', civility: 'm' });
        expect(normalizeClient({ name: 'Mme Martin' })).toMatchObject({ name: 'Martin', civility: 'mme' });
        expect(normalizeClient({ name: 'M. et Mme Durand' })).toMatchObject({ name: 'Durand', civility: 'm_et_mme' });
        // Un « M » sans point peut être une initiale : on n'y touche pas.
        expect(normalizeClient({ name: 'M Électricité' })).toMatchObject({ name: 'M Électricité', civility: '' });
    });

    it('fait de la société le client et de la personne son interlocuteur', () => {
        const client = normalizeClient({ name: 'Martin', first_name: 'Paul', company: 'Boulangerie Martin', civility: 'M.' });
        expect(client).toMatchObject({ name: 'Boulangerie Martin', type: 'professional', civility: '' });
        expect(client.contacts).toEqual([{ id: 1, name: 'Paul Martin', role: '', email: '', phone: '' }]);
    });

    it('garde la personne comme client pour un contact de téléphone', () => {
        const client = normalizeClient({ name: 'Paul Martin', company: 'Boulangerie Martin', companyIsClient: false });
        expect(client).toMatchObject({ name: 'Paul Martin', type: 'individual', notes: 'Société : Boulangerie Martin' });
    });

    it('préfère le portable et garde les autres numéros en note', () => {
        const client = normalizeClient({ name: 'Dupont', phones: ['05 57 00 00 00', '0612345678 / 0557000000'] });
        expect(client.phone).toBe('06 12 34 56 78');
        expect(client.notes).toBe('Autre tél. : 05 57 00 00 00');
    });

    it('découpe une adresse complète tenue dans une seule cellule', () => {
        expect(normalizeClient({ name: 'Dupont', addressParts: ['13 rue Robert Boulin 33230 Saint-Médard-de-Guizières'] }))
            .toMatchObject({ address: '13 rue Robert Boulin', postal_code: '33230', city: 'Saint-Médard-de-Guizières' });
    });

    it('sépare « 33230 Ville » rangé dans la colonne Ville', () => {
        expect(normalizeClient({ name: 'Dupont', city: '33500 Libourne' }))
            .toMatchObject({ postal_code: '33500', city: 'Libourne' });
    });

    it('classe en professionnel dès qu’il y a un SIREN', () => {
        expect(normalizeClient({ name: 'Dupont', siren: '123 456 789 00012' }))
            .toMatchObject({ type: 'professional', siren: '123456789' });
    });

    it('écarte une ligne sans nom', () => {
        expect(normalizeClient({ emails: ['a@b.fr'], phones: ['0612345678'] })).toBeNull();
    });
});

describe('decodeText', () => {
    it('lit un CSV Excel en Windows-1252 sans massacrer les accents', () => {
        const bytes = Uint8Array.from([0x4d, 0xe9, 0x64, 0x61, 0x72, 0x64]); // « Médard »
        expect(decodeText(bytes.buffer)).toBe('Médard');
    });

    it('lit l’UTF-8', () => {
        expect(decodeText(new TextEncoder().encode('Médard').buffer)).toBe('Médard');
    });
});

describe('import d’un tableau', () => {
    it('lit l’export d’un autre logiciel de facturation', () => {
        const { clients, skipped } = importCsv([
            'Code client;Civilité;Nom;Prénom;Société;Adresse;Code postal;Ville;Tél. portable;Tél. fixe;E-mail;SIRET',
            'C001;M.;DUPONT;Jean;;13 rue Robert Boulin;33230;Saint-Médard-de-Guizières;612345678;0557000000;Jean.Dupont@Exemple.fr;',
            'C002;;MARTIN;Paul;Boulangerie Martin;2 place de la Mairie;33500;Libourne;;05 57 11 11 11;contact@martin.fr;12345678900012',
            'C003;;;;;;;;;;;',
        ].join('\n'));

        expect(skipped).toBe(1);
        expect(clients).toHaveLength(2);
        expect(clients[0]).toMatchObject({
            name: 'Jean DUPONT',
            civility: 'm',
            email: 'jean.dupont@exemple.fr',
            phone: '06 12 34 56 78',
            address: '13 rue Robert Boulin',
            postal_code: '33230',
            city: 'Saint-Médard-de-Guizières',
            type: 'individual',
            notes: 'Autre tél. : 05 57 00 00 00',
        });
        expect(clients[1]).toMatchObject({ name: 'Boulangerie Martin', type: 'professional', siren: '123456789' });
        expect(clients[1].contacts[0].name).toBe('Paul MARTIN');
    });

    it('relit l’export CSV d’Artisan Facile', () => {
        const csv = buildCsv(
            [{ name: 'Jean Dupont', email: 'jean@exemple.fr', phone: '06 12 34 56 78', address: '13 rue Robert Boulin', city: 'Libourne', postal_code: '33500', siren: '', created_at: '2026-01-05' }],
            [
                { key: 'name', label: 'Nom' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Téléphone' },
                { key: 'address', label: 'Adresse' }, { key: 'city', label: 'Ville' }, { key: 'postal_code', label: 'Code postal' },
                { key: 'siren', label: 'SIREN' }, { key: 'created_at', label: 'Créé le' },
            ]
        );
        expect(importCsv(csv).clients[0]).toMatchObject({
            name: 'Jean Dupont', email: 'jean@exemple.fr', phone: '06 12 34 56 78',
            address: '13 rue Robert Boulin', postal_code: '33500', city: 'Libourne',
        });
    });

    it('relit le modèle à télécharger', () => {
        const { clients } = importCsv(buildCsv(TEMPLATE_ROWS, TEMPLATE_COLUMNS));
        expect(clients.map((c) => c.name)).toEqual(['Jean Dupont', 'Boulangerie Martin']);
        expect(clients[1].type).toBe('professional');
    });

    it('lit un export Google Contacts (virgules, en-têtes anglais)', () => {
        const { clients } = importCsv([
            'Name,Given Name,Family Name,Organization Name,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - Formatted,Address 1 - Street,Address 1 - City,Address 1 - Postal Code,Address 1 - Country',
            'Jean Dupont,Jean,Dupont,,* Home,jean@exemple.fr,Mobile,+33 6 12 34 56 78,"13 rue Robert Boulin\n33230 Ville",13 rue Robert Boulin,Ville,33230,FR',
        ].join('\n'));
        expect(clients).toEqual([expect.objectContaining({
            name: 'Jean Dupont', email: 'jean@exemple.fr', phone: '06 12 34 56 78',
            address: '13 rue Robert Boulin', postal_code: '33230', city: 'Ville',
        })]);
    });

    it('saute les lignes de titre placées avant les en-têtes', () => {
        const table = gridToTable(csvToGrid('Liste des clients;;\n;;\nNom;Téléphone;Ville\nDupont;0612345678;Libourne'));
        expect(table.headerless).toBe(false);
        expect(table.headers).toEqual(['Nom', 'Téléphone', 'Ville']);
        expect(table.rows).toHaveLength(1);
    });

    it('devine les colonnes d’un tableau sans en-têtes', () => {
        const table = gridToTable(csvToGrid([
            'Jean Dupont;13 rue Robert Boulin;33230;Saint-Médard;06 12 34 56 78;jean@exemple.fr',
            'Entreprise Martin;2 place de la Mairie;33500;Libourne;05 57 00 00 00;contact@martin.fr',
        ].join('\n')));
        expect(table.headerless).toBe(true);
        expect(table.mapping).toEqual(['name', 'address', 'postal_code', 'city', 'phone', 'email']);
        expect(tableToClients(table).clients).toHaveLength(2);
    });

    it('ne prend pas une ligne de données pour des en-têtes', () => {
        const table = gridToTable(csvToGrid('Entreprise Martin;Libourne\nEntreprise Durand;Coutras'));
        expect(table.headerless).toBe(true);
        expect(table.rows).toHaveLength(2);
    });

    it('applique une correspondance corrigée à la main', () => {
        const table = gridToTable(csvToGrid('Qui;Où\nDupont;Libourne'), { hasHeader: true });
        expect(table.headers).toEqual(['Qui', 'Où']);
        expect(tableToClients({ ...table, mapping: ['name', 'city'] }).clients[0])
            .toMatchObject({ name: 'Dupont', city: 'Libourne' });
    });

    it('garde une ligne de titres inconnus quand la suite porte des valeurs', () => {
        const table = gridToTable(csvToGrid('Qui;Portable\nDupont;0612345678\nMartin;0611111111'));
        expect(table.headerless).toBe(false);
        expect(table.mapping).toEqual(['name', 'phone']);
        expect(tableToClients(table).clients.map((c) => c.name)).toEqual(['Dupont', 'Martin']);
    });

    it('lit la première ligne comme des données si on le demande', () => {
        const table = gridToTable(csvToGrid('Nom;Ville\nDupont;Libourne'), { hasHeader: false });
        expect(table.headerless).toBe(true);
        expect(table.rows).toHaveLength(2);
    });

    it('ne prend pas un code client à 4 chiffres pour un code postal', () => {
        const table = gridToTable(csvToGrid('Code client;Nom\n1001;Dupont\n1002;Martin'));
        expect(table.mapping).toEqual(['', 'name']);
    });

    it('accepte les cellules typées d’un fichier Excel', () => {
        const table = gridToTable([['Nom', 'Téléphone', 'Code postal'], ['Dupont', 612345678, 1000], [null, null, null]]);
        expect(tableToClients(table).clients[0]).toMatchObject({ phone: '06 12 34 56 78', postal_code: '01000' });
    });
});

describe('parseVCards', () => {
    it('lit un export iPhone (vCard 3.0)', () => {
        const { clients } = parseVCards([
            'BEGIN:VCARD',
            'VERSION:3.0',
            'N:Dupont;Jean;;M.;',
            'FN:Jean Dupont',
            'ORG:Garage du Centre;',
            'item1.EMAIL;type=INTERNET;type=pref:jean@exemple.fr',
            'TEL;type=HOME;type=VOICE:05 57 00 00 00',
            'TEL;type=CELL;type=VOICE;type=pref:+33 6 12 34 56 78',
            'TEL;type=WORK;type=FAX:05 57 99 99 99',
            'item2.ADR;type=HOME;type=pref:;;13 rue Robert Boulin;Saint-Médard-de-Guizières;;33230;France',
            'NOTE:Portail vert\\, sonner deux fois',
            'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD',
            ' /2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a',
            'END:VCARD',
        ].join('\r\n'));

        expect(clients).toEqual([expect.objectContaining({
            name: 'Jean Dupont',
            civility: 'm',
            email: 'jean@exemple.fr',
            phone: '06 12 34 56 78',
            address: '13 rue Robert Boulin',
            postal_code: '33230',
            city: 'Saint-Médard-de-Guizières',
            type: 'individual',
            notes: 'Société : Garage du Centre\nPortail vert, sonner deux fois\nAutre tél. : 05 57 00 00 00',
        })]);
    });

    it('lit un export Android (vCard 2.1, quoted-printable)', () => {
        const { clients } = parseVCards([
            'BEGIN:VCARD',
            'VERSION:2.1',
            'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:L=C3=A9ger;Andr=C3=A9;;;',
            'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Andr=C3=A9 L=C3=A9ger',
            'TEL;CELL:0612345678',
            'ADR;HOME;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;;2 all=C3=A9e des Ch=C3=AAnes;Lib=',
            'ourne;;33500;',
            'END:VCARD',
        ].join('\n'));
        expect(clients[0]).toMatchObject({
            name: 'André Léger', phone: '06 12 34 56 78',
            address: '2 allée des Chênes', city: 'Libourne', postal_code: '33500',
        });
    });

    it('reconnaît une fiche d’entreprise', () => {
        const { clients } = parseVCards('BEGIN:VCARD\nVERSION:3.0\nN:;;;;\nFN:Boulangerie Martin\nORG:Boulangerie Martin\nTEL:0557000000\nEND:VCARD');
        expect(clients[0]).toMatchObject({ name: 'Boulangerie Martin', type: 'professional', notes: '' });
    });

    it('lit plusieurs fiches et compte celles sans nom', () => {
        const { clients, skipped } = parseVCards([
            'BEGIN:VCARD', 'FN:Alice Petit', 'END:VCARD',
            'BEGIN:VCARD', 'TEL:0612345678', 'END:VCARD',
            'BEGIN:VCARD', 'N:Grand;Bob', 'END:VCARD',
        ].join('\n'));
        expect(clients.map((c) => c.name)).toEqual(['Alice Petit', 'Bob Grand']);
        expect(skipped).toBe(1);
    });
});

describe('detectDuplicates', () => {
    const existing = [
        { name: 'Jean Dupont', email: 'jean@exemple.fr', phone: '06 12 34 56 78', postal_code: '33230' },
        { name: 'Paul Martin', email: null, phone: null, postal_code: '33500' },
    ];
    const check = (client) => detectDuplicates([{ postal_code: '', email: '', phone: '', ...client }], existing)[0].duplicate;

    it('reconnaît un client déjà enregistré à son e-mail', () => {
        expect(check({ name: 'J. Dupont', email: 'JEAN@exemple.fr' })).toEqual({ source: 'existing', name: 'Jean Dupont' });
    });

    it('… à son téléphone, quel que soit le format', () => {
        expect(check({ name: 'Dupont', phone: '+33612345678' })).toEqual({ source: 'existing', name: 'Jean Dupont' });
    });

    it('… à son nom, dans un ordre ou dans l’autre', () => {
        expect(check({ name: 'DUPONT Jean' })).toEqual({ source: 'existing', name: 'Jean Dupont' });
    });

    it('ne confond pas deux homonymes de communes différentes', () => {
        expect(check({ name: 'Paul Martin', postal_code: '24000' })).toBeNull();
        expect(check({ name: 'Paul Martin', postal_code: '33500' })).not.toBeNull();
    });

    it('laisse passer un nouveau client', () => {
        expect(check({ name: 'Alice Petit', email: 'alice@exemple.fr', phone: '07 00 00 00 00' })).toBeNull();
    });

    it('repère les lignes en double dans le fichier lui-même', () => {
        const results = detectDuplicates([
            { name: 'Alice Petit', email: 'alice@exemple.fr', phone: '', postal_code: '' },
            { name: 'Petit Alice', email: '', phone: '', postal_code: '' },
            { name: 'Bob Grand', email: '', phone: '', postal_code: '' },
        ], existing);
        expect(results.map((r) => r.duplicate)).toEqual([null, { source: 'file', name: 'Alice Petit' }, null]);
    });
});

describe('toClientRow', () => {
    it('produit une ligne conforme à la table clients', () => {
        const client = normalizeClient({ name: 'Martin', first_name: 'Paul', company: 'Boulangerie Martin', siren: '123456789' });
        expect(toClientRow(client, 'user-1', 1000)).toEqual({
            user_id: 'user-1',
            name: 'Boulangerie Martin',
            civility: null,
            email: '',
            phone: '',
            address: '',
            postal_code: '',
            city: '',
            notes: '',
            status: 'lead',
            type: 'professional',
            siren: '123456789',
            tva_intracom: '',
            contacts: [{ id: 1000, name: 'Paul Martin', role: '', email: '', phone: '' }],
        });
    });
});
