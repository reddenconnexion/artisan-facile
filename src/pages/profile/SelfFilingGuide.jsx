// Formule Essentiel : l'artisan dépose lui-même ses factures sur un compte
// SUPER PDP gratuit (envoi aux clients pros seulement : SUPER PDP ne fait
// l'e-reporting qu'en API, réponse du 21/12/2026). Le PDF d'Artisan Facile contient déjà le Factur-X
// conforme à la réforme (validé par le validateur SUPER PDP).
import { ExternalLink } from 'lucide-react';

const STEPS = [
    {
        title: 'Créez votre compte SUPER PDP',
        text: 'Sur superpdp.tech, cliquez sur « Créer un compte », puis ajoutez votre entreprise avec votre SIREN. SUPER PDP vérifie votre identité de chef d’entreprise.',
    },
    {
        title: 'Téléchargez la facture depuis Artisan Facile',
        text: 'Ouvrez la facture et téléchargez le PDF. Il contient la facture électronique (Factur-X) au format demandé par la réforme : n’y touchez pas.',
    },
    {
        title: 'Déposez-la sur SUPER PDP',
        text: 'Dans SUPER PDP, ouvrez « Factures de vente », cliquez sur « Envoyer… » et choisissez le PDF. Votre client pro la reçoit sur sa plateforme.',
    },
    {
        title: 'Indiquez le paiement',
        text: 'Quand le client a payé, ouvrez la facture dans SUPER PDP, cliquez sur « Envoyer un statut… » et choisissez « Encaissée ».',
    },
];

const SelfFilingGuide = () => (
    <details className="group rounded-lg border border-gray-200 dark:border-gray-700 px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-gray-800 dark:text-gray-200">
            Le faire vous-même, gratuitement
        </summary>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
            Vos factures Artisan Facile sont déjà conformes à la réforme. Avec un compte gratuit chez SUPER PDP,
            vous pouvez les envoyer vous-même à vos clients professionnels, facture par facture.
        </p>
        <p className="mt-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Ventes aux particuliers : l’e-reporting (obligatoire au 1er septembre 2027) ne peut pas se faire depuis un
            compte gratuit SUPER PDP. Il est fait automatiquement avec la formule Pro.
        </p>
        <ol className="mt-3 space-y-3">
            {STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-3 text-sm">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-semibold text-xs">
                        {i + 1}
                    </span>
                    <span>
                        <span className="block font-medium text-gray-900 dark:text-gray-100">{step.title}</span>
                        <span className="text-gray-600 dark:text-gray-300">{step.text}</span>
                    </span>
                </li>
            ))}
        </ol>
        <a
            href="https://www.superpdp.tech/app/users/create"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
            Créer mon compte SUPER PDP
            <ExternalLink className="w-3.5 h-3.5" />
        </a>
    </details>
);

export default SelfFilingGuide;
