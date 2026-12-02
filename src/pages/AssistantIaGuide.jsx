import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
    Bot, ArrowLeft, Copy, ChevronRight, Eye, PenLine, ShieldCheck, Ban, MessageSquare, Settings, HelpCircle,
} from 'lucide-react';
import { MCP_URL, MCP_SETTINGS_PATH, MCP_PUBLIC_GUIDE_PATH } from '../constants/mcp';
import { usePageMeta } from '../hooks/usePageMeta';
import { ROUTE_META } from '../content/publicPages';

// Page d'aide « Assistant IA » : brancher Artisan Facile sur Claude, ChatGPT…
// (serveur MCP, voir docs/mcp.md). Écrite pour un artisan, sans jargon.

const CAN_READ = [
    'Vos clients et leurs fiches',
    'Vos devis, avenants et factures, ligne par ligne',
    'Les factures impayées et leur retard',
    'Votre agenda de rendez-vous et de chantiers',
    'Votre chiffre d’affaires encaissé, mois par mois',
    'Votre bibliothèque de prix',
];

const CAN_PREPARE = [
    'Créer un nouveau client (sans doublon)',
    'Ajouter un rendez-vous dans l’agenda',
    'Préparer un devis en brouillon, chiffré avec vos prix',
];

const NEVER = [
    'Envoyer quoi que ce soit à vos clients',
    'Modifier ou supprimer un devis, une facture ou un client',
    'Voir les données d’un autre artisan',
];

const EXAMPLES = [
    { q: 'Qui ne m’a pas encore payé ?', a: 'La liste des factures en attente, avec le nombre de jours de retard.' },
    { q: 'Qu’est-ce que j’ai demain ?', a: 'Vos rendez-vous et chantiers, avec les adresses.' },
    { q: 'Quels devis attendent une réponse ?', a: 'Les devis envoyés non signés, et quand le client les a ouverts.' },
    { q: 'Combien j’ai encaissé en novembre ?', a: 'Votre chiffre d’affaires, main-d’œuvre et fournitures séparées.' },
    { q: 'Rappelle-moi ce que j’avais chiffré chez M. Dupont.', a: 'Le détail du devis, ligne par ligne.' },
    {
        q: 'Crée le client Jean Martin, 06 12 34 56 78 à Coutras, et prépare-lui un devis pour 3 prises et un disjoncteur 20 A.',
        a: 'Le client est créé, le devis est préparé en brouillon avec vos tarifs, et vous recevez le lien pour le relire.',
    },
    { q: 'Mets-moi une visite chez Mme Durand jeudi à 14 h.', a: 'Le rendez-vous apparaît dans votre agenda, avec son adresse.' },
];

const FAQ = [
    {
        q: 'Quels assistants IA sont compatibles ?',
        a: 'Tous ceux qui acceptent les connecteurs « MCP », comme Claude. D’autres assistants, comme ChatGPT, le proposent selon l’abonnement. Le principe est toujours le même : ajouter un connecteur avec l’adresse ci-dessus.',
    },
    {
        q: 'Est-ce que ça coûte quelque chose ?',
        a: 'Poser des questions à votre assistant (impayés, agenda, devis, prix) est gratuit. Lui faire créer des clients, des rendez-vous et des brouillons de devis fait partie de la formule Pro. L’abonnement à votre assistant IA, si vous en avez un, reste à votre charge.',
    },
    {
        q: 'Mes données sont-elles en sécurité ?',
        a: 'L’assistant se connecte avec votre propre compte et ne voit que vos données. Ce qu’il lit est ensuite traité par l’éditeur de l’assistant que vous avez choisi, selon ses conditions. Vous pouvez couper l’accès à tout moment.',
    },
    {
        q: 'L’assistant peut-il se tromper ?',
        a: 'Oui, comme tout assistant IA. C’est pour cela qu’il ne prépare que des brouillons : relisez toujours un devis avant de l’envoyer.',
    },
    {
        q: 'La connexion a échoué, que faire ?',
        a: 'Vérifiez que vous êtes connecté à Artisan Facile dans le même navigateur, que les fenêtres pop-up ne sont pas bloquées, puis relancez « Se connecter » dans votre assistant.',
    },
];

const Card = ({ icon: Icon, color, title, children }) => (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 p-5 mb-4">
        <h3 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-3">
            <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${color}`}>
                <Icon className="w-4 h-4 text-white" />
            </span>
            {title}
        </h3>
        {children}
    </div>
);

const List = ({ items, mark, markClass }) => (
    <ul className="space-y-1.5">
        {items.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                <span className={`mt-0.5 font-bold ${markClass}`}>{mark}</span>
                {item}
            </li>
        ))}
    </ul>
);

const Step = ({ number, title, children }) => (
    <div className="flex items-start gap-3 py-2">
        <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">
            {number}
        </div>
        <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-gray-900 dark:text-white">{title}</p>
            {children && <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{children}</div>}
        </div>
    </div>
);

// `publicView` : même contenu servi sans compte à /assistant-ia (documentation
// publique du connecteur) ; les liens vers l'appli deviennent des liens d'inscription.
const AssistantIaGuide = ({ publicView = false }) => {
    usePageMeta(publicView ? { ...ROUTE_META[MCP_PUBLIC_GUIDE_PATH], path: MCP_PUBLIC_GUIDE_PATH } : {});
    const copyUrl = async () => {
        try {
            await navigator.clipboard.writeText(MCP_URL);
            toast.success('Adresse copiée');
        } catch {
            toast.error('Copie impossible : sélectionnez l’adresse à la main.');
        }
    };

    return (
        <div className={publicView ? 'min-h-screen bg-gray-50 px-4 py-8' : ''}>
        <div className="max-w-2xl mx-auto pb-12">
            <Link to={publicView ? '/' : '/app/guide'} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 mb-4">
                <ArrowLeft className="w-4 h-4" /> {publicView ? 'Artisan Facile' : 'Guide de l’application'}
            </Link>

            <div className="mb-6">
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Bot className="w-7 h-7 text-blue-600" />
                    Artisan Facile dans votre assistant IA
                    <span className="text-xs font-semibold text-blue-700 bg-blue-100 rounded-full px-2 py-0.5">Nouveau</span>
                </h2>
                <p className="text-gray-500 dark:text-gray-400 mt-1">
                    Parlez à votre assistant IA comme à une secrétaire : il vous répond avec vos vrais chiffres
                    et vous prépare clients, rendez-vous et devis.
                </p>
            </div>

            {/* Exemple de conversation */}
            <div className="bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl p-5 mb-6 text-white space-y-3">
                <div className="flex justify-end">
                    <p className="bg-white text-gray-900 text-sm rounded-2xl rounded-br-sm px-4 py-2 max-w-[85%]">
                        Qui ne m’a pas encore payé ?
                    </p>
                </div>
                <div className="flex justify-start">
                    <p className="bg-white/15 text-sm rounded-2xl rounded-bl-sm px-4 py-2 max-w-[85%]">
                        Deux factures attendent : {'480\u00a0€'} pour un dépannage (échéance le 15) et {'1\u00a0250\u00a0€'} d’acompte
                        matériel, <strong>en retard de 5 jours</strong>. Voulez-vous que je vous prépare un message de relance ?
                    </p>
                </div>
                <p className="text-xs text-blue-100 text-center pt-1">Exemple : l’assistant répond avec les données de votre compte.</p>
            </div>

            <Card icon={Eye} color="bg-green-600" title="Ce que l’assistant peut lire">
                <List items={CAN_READ} mark="✓" markClass="text-green-600" />
            </Card>

            <Card icon={PenLine} color="bg-violet-600" title="Ce qu’il peut préparer pour vous (formule Pro)">
                <List items={CAN_PREPARE} mark="✓" markClass="text-violet-600" />
                <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                    Il vous résume ce qu’il va créer et vous demande votre accord avant.
                </p>
            </Card>

            <Card icon={Ban} color="bg-red-500" title="Ce qu’il ne fera jamais">
                <List items={NEVER} mark="✕" markClass="text-red-500" />
                <p className="mt-3 flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                    Les devis restent en brouillon : c’est vous qui les relisez et les envoyez, depuis Artisan Facile.
                </p>
            </Card>

            <Card icon={Settings} color="bg-blue-600" title="L’installer (2 minutes, une seule fois)">
                <Step number="1" title="Copiez l’adresse du connecteur">
                    <div className="flex gap-2 items-center mt-1.5">
                        <code className="flex-1 min-w-0 truncate text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-gray-700 dark:text-gray-300">
                            {MCP_URL}
                        </code>
                        <button
                            type="button"
                            onClick={copyUrl}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                        >
                            <Copy className="w-3.5 h-3.5" /> Copier
                        </button>
                    </div>
                </Step>
                <Step number="2" title="Ajoutez un connecteur dans votre assistant">
                    Dans Claude : Paramètres › Connecteurs › Ajouter un connecteur personnalisé. Nom : « Artisan Facile »,
                    adresse : celle copiée à l’étape 1.
                </Step>
                <Step number="3" title="Cliquez sur « Se connecter »">
                    Une fenêtre s’ouvre sur Artisan Facile : connectez-vous si besoin.
                </Step>
                <Step number="4" title="Cliquez sur « Autoriser »">
                    C’est prêt : posez votre première question.
                </Step>
                {publicView ? (
                    <Link to="/register" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline">
                        Pas encore de compte ? Créez-le gratuitement <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                ) : (
                    <Link to={MCP_SETTINGS_PATH} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline">
                        Voir les assistants autorisés ou couper l’accès <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                )}
            </Card>

            <Card icon={MessageSquare} color="bg-amber-500" title="Exemples de questions">
                <div className="space-y-3">
                    {EXAMPLES.map(({ q, a }) => (
                        <div key={q}>
                            <p className="text-sm font-medium text-gray-900 dark:text-white">« {q} »</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">→ {a}</p>
                        </div>
                    ))}
                </div>
            </Card>

            <Card icon={HelpCircle} color="bg-gray-500" title="Questions fréquentes">
                <div className="space-y-4">
                    {FAQ.map(({ q, a }) => (
                        <div key={q} className="border-b border-gray-50 dark:border-gray-800 pb-4 last:border-0 last:pb-0">
                            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-1">{q}</p>
                            <p className="text-sm text-gray-600 dark:text-gray-400">{a}</p>
                        </div>
                    ))}
                </div>
            </Card>

            <p className="text-xs text-gray-500 dark:text-gray-400 text-center mt-6">
                Une question, un souci de connexion ? Écrivez à{' '}
                <a href="mailto:contact@artisanfacile.fr" className="underline">contact@artisanfacile.fr</a>.{' '}
                <Link to="/politique-confidentialite" className="underline">Politique de confidentialité</Link>
            </p>
        </div>
        </div>
    );
};

export default AssistantIaGuide;
