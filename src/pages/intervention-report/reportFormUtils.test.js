import { describe, it, expect } from 'vitest';
import { reportFromInvoice, pickDraftFields } from './reportFormUtils';

describe('reportFromInvoice', () => {
    it('reprend client, lieu, objet et réserves de la facture, et s\'y rattache', () => {
        const fields = reportFromInvoice({
            id: 502,
            title: 'Dépannage d\'urgence du samedi 14 novembre ',
            client_id: 204,
            client_name: 'Client Test',
            intervention_address: ' 4 lieu-dit Exemple',
            intervention_postal_code: '33350',
            intervention_city: 'Pujols',
            work_object: 'Dépannage d\'urgence : logement privé d\'électricité',
            notes: 'RÉSERVES ET CONSTATS\n\n1. …',
        });
        expect(fields).toEqual({
            invoice_id: 502,
            title: 'Dépannage d\'urgence du samedi 14 novembre',
            client_id: '204',
            client_name: 'Client Test',
            intervention_address: '4 lieu-dit Exemple',
            intervention_postal_code: '33350',
            intervention_city: 'Pujols',
            description: 'Dépannage d\'urgence : logement privé d\'électricité',
            notes: 'RÉSERVES ET CONSTATS\n\n1. …',
        });
    });

    it('n\'écrase rien par du vide', () => {
        expect(reportFromInvoice({ id: 7, title: 'Panne', notes: null, client_id: null })).toEqual({ invoice_id: 7, title: 'Panne' });
    });

    it('le rattachement survit au brouillon local', () => {
        expect(pickDraftFields({ invoice_id: 502, title: 'x', status: 'draft' })).toEqual({ invoice_id: 502, title: 'x' });
    });
});
