import { Fragment, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { CheckCircle, ArrowRight, Shield, Zap, Smartphone, Calendar, FileText, Users, Loader2, X, Radio, Building2, BadgeCheck, Bot, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { toast } from 'sonner';
import { useFounderSpots } from '../hooks/useFounderSpots';
import { PRO_BENEFITS, TRIAL_DAYS, proOffer, spotsLabel } from '../utils/founderOffer';
import { PUBLIC_PAGE_LINKS, ROUTE_META } from '../content/publicPages';
import { usePageMeta } from '../hooks/usePageMeta';

const LandingPage = () => {
    const founderSpots = useFounderSpots();
    const proPlan = proOffer(founderSpots, 'month');
    const proSpots = proPlan.founder ? spotsLabel(founderSpots) : null;
    const { user, loading, loginAsDemo } = useAuth();
    const navigate = useNavigate();
    const [demoLoading, setDemoLoading] = useState(false);
    usePageMeta({ ...ROUTE_META['/'], path: '/' });

    const handleDemoLogin = async () => {
        if (demoLoading) return;
        setDemoLoading(true);
        try {
            await loginAsDemo();
            toast.success("Bienvenue sur la démo — compte Électricité Moreau prêt !");
            navigate('/app');
        } catch (error) {
            console.error(error);
            toast.error("La démo est momentanément indisponible.", {
                description: error?.code === 'anonymous_provider_disabled'
                    ? "Les connexions démo sont désactivées sur le serveur. Créez un compte gratuit pour essayer l'application."
                    : 'Réessayez dans un instant ou créez un compte gratuit.',
            });
        } finally {
            setDemoLoading(false);
        }
    };

    if (loading) {
        return <div className="flex items-center justify-center h-screen">Chargement...</div>;
    }

    if (user) {
        return <Navigate to="/app" />;
    }

    return (
        <div className="min-h-screen bg-white">
            {/* Barre de certification — Facture électronique */}
            <div className="bg-gradient-to-r from-blue-900 via-blue-800 to-blue-900 text-white text-center py-2.5 px-4">
                <div className="flex items-center justify-center gap-2 flex-wrap">
                    <BadgeCheck className="w-4 h-4 text-amber-400 flex-shrink-0" />
                    <span className="text-sm font-semibold tracking-wide">
                        Compatible facture électronique — Factur-X 1.08
                    </span>
                    <span className="hidden sm:inline text-blue-300 text-xs">·</span>
                    <span className="hidden sm:inline text-xs text-blue-200 font-medium">
                        Réforme obligatoire dès septembre 2026 — déjà intégré, il suffit de renseigner votre SIRET
                    </span>
                </div>
            </div>

            {/* Header */}
            <header className="sticky top-0 bg-white/80 backdrop-blur-md z-50 border-b border-gray-100">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between items-center h-16">
                        <div className="flex items-center">
                            <img src="/logo-bleu.svg" alt="Logo Artisan Facile" className="w-8 h-8 rounded-md mr-2" />
                            <span className="text-lg sm:text-2xl font-bold text-blue-600 whitespace-nowrap">Artisan Facile</span>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-4">
                            {user ? (
                                <Link
                                    to="/app"
                                    className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors font-medium"
                                >
                                    Tableau de bord
                                </Link>
                            ) : (
                                <>
                                    <Link to="/login" className="text-gray-600 hover:text-blue-600 font-medium transition-colors whitespace-nowrap text-sm sm:text-base py-2">
                                        <span className="sm:hidden">Connexion</span>
                                        <span className="hidden sm:inline">Se connecter</span>
                                    </Link>
                                    <Link
                                        to="/register"
                                        className="bg-blue-600 text-white px-3 sm:px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors font-medium whitespace-nowrap text-sm sm:text-base"
                                    >
                                        S'inscrire
                                    </Link>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            </header>

            {/* Hero Section */}
            <section className="pt-12 pb-16 px-4 sm:px-6 lg:px-8 bg-gradient-to-br from-blue-50 via-white to-white">
                <div className="max-w-6xl mx-auto">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">

                        {/* Colonne gauche : texte */}
                        <div>
                            <div className="flex flex-wrap items-center gap-2 mb-6">
                                <div className="inline-flex items-center gap-2 bg-blue-100 text-blue-700 px-4 py-1.5 rounded-full text-sm font-semibold">
                                    Pour les artisans qui se lancent
                                </div>
                                <div className="inline-flex items-center gap-1.5 bg-amber-100 text-amber-700 px-3 py-1.5 rounded-full text-xs font-bold border border-amber-200">
                                    <BadgeCheck className="w-3.5 h-3.5" />
                                    Conforme réforme 2026
                                </div>
                                <a
                                    href="#assistant-ia"
                                    className="inline-flex items-center gap-1.5 bg-violet-100 text-violet-700 px-3 py-1.5 rounded-full text-xs font-bold border border-violet-200 hover:bg-violet-200 transition-colors"
                                >
                                    <Bot className="w-3.5 h-3.5" />
                                    Nouveau : dans votre assistant IA
                                </a>
                            </div>

                            <h1 className="text-4xl md:text-5xl font-extrabold text-gray-900 leading-tight mb-5">
                                Votre premier devis professionnel{' '}
                                <span className="text-blue-600">en 2 minutes.</span>
                            </h1>

                            <p className="text-lg text-gray-600 leading-relaxed mb-8">
                                Artisan Facile vous guide pas à pas — sans formation, sans comptable.
                                Un outil simple, pensé pour les artisans qui démarrent.
                            </p>

                            <ul className="space-y-3 mb-10">
                                <li className="flex items-center gap-3 text-gray-700">
                                    <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0" />
                                    Toutes les mentions légales incluses automatiquement
                                </li>
                                <li className="flex items-center gap-3 text-gray-700">
                                    <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0" />
                                    Votre logo, vos tarifs, votre signature électronique
                                </li>
                                <li className="flex items-center gap-3 text-gray-700">
                                    <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0" />
                                    100% gratuit pour démarrer — sans carte bancaire
                                </li>
                            </ul>

                            {user ? (
                                <Link
                                    to="/app"
                                    className="inline-flex items-center justify-center px-7 py-4 text-base font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-all shadow-lg hover:shadow-xl"
                                >
                                    Accéder à mon espace
                                    <ArrowRight className="ml-2 w-5 h-5" />
                                </Link>
                            ) : (
                                <div className="flex flex-col sm:flex-row gap-3">
                                    <div className="flex flex-col gap-1">
                                        <Link
                                            to="/register"
                                            className="inline-flex items-center justify-center px-7 py-4 text-base font-bold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-all shadow-lg hover:shadow-xl"
                                        >
                                            Créer mon compte gratuit
                                            <ArrowRight className="ml-2 w-5 h-5" />
                                        </Link>
                                        <span className="text-xs text-gray-400 text-center">Sans carte bancaire · Sans engagement</span>
                                    </div>
                                    <button
                                        onClick={handleDemoLogin}
                                        disabled={demoLoading}
                                        className="inline-flex items-center justify-center px-7 py-4 text-base font-semibold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60 shadow-sm"
                                    >
                                        {demoLoading ? (
                                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                        ) : null}
                                        Voir la démo
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Colonne droite : aperçu devis */}
                        <div className="relative">
                            <div className="absolute -inset-4 bg-blue-100 rounded-3xl opacity-30 blur-2xl" />
                            <div className="relative bg-white rounded-2xl shadow-2xl overflow-hidden border border-gray-100">
                                {/* En-tête du devis */}
                                <div className="p-6">
                                    <div className="flex justify-between items-start mb-5">
                                        <div>
                                            <div className="w-9 h-9 bg-blue-600 rounded-lg flex items-center justify-center mb-2">
                                                <span className="text-white font-bold">E</span>
                                            </div>
                                            <p className="font-bold text-gray-900 text-sm">Électricité Moreau</p>
                                            <p className="text-xs text-gray-400">14 av. Berthelot, 69007 Lyon</p>
                                            <p className="text-xs text-gray-400">SIRET : 812 345 678 00019</p>
                                        </div>
                                        <div className="text-right">
                                            <p className="text-xl font-extrabold text-blue-600">DEVIS</p>
                                            <p className="text-xs text-gray-400 mt-0.5">N° DEV-2026-0012</p>
                                            <p className="text-xs text-gray-400">02/04/2026</p>
                                            <span className="inline-block mt-1.5 px-2 py-0.5 bg-amber-100 text-amber-700 text-xs font-semibold rounded-full">En attente</span>
                                        </div>
                                    </div>

                                    <div className="bg-gray-50 rounded-lg p-3 mb-4 text-xs">
                                        <p className="font-semibold text-gray-800 mb-0.5">Client</p>
                                        <p className="text-gray-600">M. Dupont Bernard — 8 allée des Roses, 69006 Lyon</p>
                                        <p className="text-gray-400">bernard.dupont@email.fr</p>
                                    </div>

                                    {/* Titre et objet des travaux, comme sur le PDF réel */}
                                    <p className="text-sm font-bold text-gray-900 mb-1">
                                        Objet : Remplacement du tableau électrique et création de prises en cuisine
                                    </p>
                                    <p className="text-xs text-gray-500 leading-relaxed mb-4">
                                        Remplacement du tableau existant par un tableau neuf avec protections différentielles 30 mA,
                                        et création de 6 prises sur plan de travail. Les circuits créés ou remplacés sont réalisés
                                        selon la norme NF C 15-100 ; le reste de l'installation reste en l'état.
                                    </p>

                                    <table className="w-full text-xs mb-4">
                                        <thead>
                                            <tr className="border-b border-gray-200 text-gray-400">
                                                <th className="text-left pb-2 font-medium">Description</th>
                                                <th className="text-right pb-2 font-medium">Qté</th>
                                                <th className="text-right pb-2 font-medium">P.U.</th>
                                                <th className="text-right pb-2 font-medium">Total</th>
                                            </tr>
                                        </thead>
                                        <tbody className="text-gray-700">
                                            {[
                                                {
                                                    section: "A — Main d'œuvre",
                                                    lines: [
                                                        { label: 'Dépose de l\'ancien tableau, pose et raccordement du nouveau', detail: 'Repérage et étiquetage de chaque circuit, contrôle des serrages', qty: '6 h', pu: '55,00 €', total: '330,00 €' },
                                                        { label: 'Création de 6 prises sur plan de travail', detail: 'Saignées, câble 2,5 mm² sous gaine, rebouchage au plâtre', qty: '4 h', pu: '55,00 €', total: '220,00 €' },
                                                        { label: 'Essais, mesures et mise en service', detail: 'Test des différentiels, mesure de la terre, schéma remis au client', qty: '1 h', pu: '55,00 €', total: '55,00 €' },
                                                    ],
                                                },
                                                {
                                                    section: 'B — Fournitures',
                                                    lines: [
                                                        { label: 'Tableau électrique 3 rangées 39 modules', detail: 'Coffret avec porte, bornier de terre et peignes de raccordement', qty: '1', pu: '189,00 €', total: '189,00 €' },
                                                        { label: 'Interrupteur différentiel 40 A 30 mA type A', detail: 'Un par rangée, protège cuisson et lave-linge', qty: '2', pu: '72,00 €', total: '144,00 €' },
                                                        { label: 'Disjoncteur divisionnaire courbe C 10 à 32 A', detail: 'Un par circuit, calibré selon la section du câble', qty: '10', pu: '12,50 €', total: '125,00 €' },
                                                        { label: 'Prise 2P+T 16 A encastrée', detail: "Boîte d'encastrement et plaque de finition comprises", qty: '6', pu: '16,00 €', total: '96,00 €' },
                                                    ],
                                                },
                                            ].map(({ section, lines }) => (
                                                <Fragment key={section}>
                                                    <tr>
                                                        <td colSpan={4} className="pt-2.5 pb-1">
                                                            <span className="block bg-blue-50 text-blue-700 font-semibold text-[11px] uppercase tracking-wide px-2 py-1 rounded">
                                                                {section}
                                                            </span>
                                                        </td>
                                                    </tr>
                                                    {lines.map((line) => (
                                                        <tr key={line.label} className="border-b border-gray-100 align-top">
                                                            <td className="py-1.5 pr-2">
                                                                <p className="font-medium text-gray-800">{line.label}</p>
                                                                <p className="text-[11px] text-gray-400 leading-snug">{line.detail}</p>
                                                            </td>
                                                            <td className="text-right py-1.5 whitespace-nowrap">{line.qty}</td>
                                                            <td className="text-right py-1.5 whitespace-nowrap pl-2">{line.pu}</td>
                                                            <td className="text-right py-1.5 whitespace-nowrap pl-2 font-medium">{line.total}</td>
                                                        </tr>
                                                    ))}
                                                </Fragment>
                                            ))}
                                        </tbody>
                                    </table>

                                    <div className="flex justify-end mb-4">
                                        <div className="w-52 text-xs space-y-1">
                                            <div className="flex justify-between text-gray-500">
                                                <span>Main d'œuvre</span>
                                                <span>605,00 €</span>
                                            </div>
                                            <div className="flex justify-between text-gray-500">
                                                <span>Fournitures</span>
                                                <span>554,00 €</span>
                                            </div>
                                            <div className="flex justify-between font-bold text-gray-900 text-sm border-t border-gray-200 pt-1">
                                                <span>Total à payer</span>
                                                <span className="text-blue-600">1 159,00 €</span>
                                            </div>
                                            <p className="text-[11px] text-gray-400 text-right">TVA non applicable, art. 293 B du CGI</p>
                                            <div className="flex justify-between text-gray-500 pt-1">
                                                <span>Acompte à la signature</span>
                                                <span>554,00 €</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Réserves : ce qui protège l'artisan, comme sur un vrai devis */}
                                    <div className="bg-gray-50 rounded-lg p-3 mb-4 text-xs">
                                        <p className="font-semibold text-gray-800 mb-1">Réserves</p>
                                        <ul className="list-disc pl-4 space-y-0.5 text-gray-500 leading-snug">
                                            <li>Devis établi sous réserve de l'état des supports et des réseaux existants, non visibles avant démontage.</li>
                                            <li>Seuls les circuits créés ou remplacés sont mis en conformité.</li>
                                            <li>Peinture et finitions après saignées non comprises.</li>
                                            <li>Tout travail supplémentaire fera l'objet d'un avenant signé avant exécution.</li>
                                        </ul>
                                    </div>

                                    <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                                        <p className="text-xs text-gray-400">Valable 30 jours · Solde à la fin des travaux</p>
                                        <div className="flex items-center gap-2">
                                            <div className="w-20 h-6 border border-dashed border-gray-300 rounded flex items-center justify-center">
                                                <span className="text-xs text-gray-400">Signature</span>
                                            </div>
                                            <div className="w-6 h-6 bg-green-500 rounded-full flex items-center justify-center">
                                                <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                </svg>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-blue-600 px-6 py-2.5 text-center">
                                    <span className="text-white text-xs font-medium">
                                        Voici ce que reçoit votre client — en 2 minutes chrono
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* Nouveauté : Artisan Facile dans l'assistant IA (serveur MCP) */}
            <section id="assistant-ia" className="py-20 bg-gradient-to-br from-violet-50 via-white to-blue-50 border-b border-gray-100 scroll-mt-16">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
                        <div>
                            <span className="inline-flex items-center gap-2 px-4 py-1.5 bg-violet-100 text-violet-700 rounded-full text-sm font-bold mb-5">
                                <Bot className="w-4 h-4" /> Nouveau
                            </span>
                            <h2 className="text-3xl sm:text-4xl font-extrabold text-gray-900 mb-4">
                                Parlez à votre IA,<br />
                                <span className="text-violet-600">elle connaît vos chantiers.</span>
                            </h2>
                            <p className="text-gray-600 text-lg leading-relaxed mb-6">
                                Reliez Artisan Facile à votre assistant IA (Claude, et les autres assistants compatibles)
                                et posez-lui vos questions comme à une secrétaire. Il répond avec vos vrais chiffres
                                et vous prépare clients, rendez-vous et devis.
                            </p>
                            <ul className="space-y-3 mb-8">
                                {[
                                    '« Qui ne m’a pas encore payé ? » : vos factures en retard, en 3 secondes',
                                    '« Qu’est-ce que j’ai demain ? » : vos rendez-vous et leurs adresses',
                                    '« Prépare un devis pour 3 prises » : un brouillon chiffré avec vos prix',
                                ].map((item) => (
                                    <li key={item} className="flex items-start gap-3 text-gray-700">
                                        <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                                        {item}
                                    </li>
                                ))}
                            </ul>
                            <p className="flex items-start gap-2 text-sm text-gray-500 mb-8">
                                <ShieldCheck className="w-5 h-5 text-violet-600 flex-shrink-0" />
                                Vous gardez la main : l’IA ne voit que votre compte, n’envoie rien à vos clients
                                et ses devis restent en brouillon jusqu’à ce que vous les validiez.
                            </p>
                            <Link
                                to={user ? '/app/guide/assistant-ia' : '/register'}
                                className="inline-flex items-center gap-2 px-6 py-3 bg-violet-600 text-white font-semibold rounded-xl hover:bg-violet-700 transition-colors"
                            >
                                {user ? 'Activer mon assistant IA' : 'Créer mon compte et essayer'}
                                <ArrowRight className="w-4 h-4" />
                            </Link>
                            <p className="text-xs text-gray-500 mt-3">
                                Poser vos questions : gratuit. Faire préparer clients, rendez-vous et devis : formule Pro.{' '}
                                <Link to="/assistant-ia" className="underline hover:text-violet-700">Comment ça marche</Link>
                            </p>
                        </div>

                        {/* Exemple de conversation */}
                        <div className="bg-white rounded-2xl shadow-xl border border-gray-100 p-6 space-y-4">
                            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
                                <div className="w-8 h-8 bg-violet-600 rounded-lg flex items-center justify-center">
                                    <Bot className="w-4 h-4 text-white" />
                                </div>
                                <span className="text-sm font-semibold text-gray-900">Votre assistant IA</span>
                                <span className="ml-auto text-[11px] text-gray-400">connecté à Artisan Facile</span>
                            </div>
                            <div className="flex justify-end">
                                <p className="bg-blue-600 text-white text-sm rounded-2xl rounded-br-sm px-4 py-2 max-w-[85%]">
                                    Qui ne m’a pas encore payé ?
                                </p>
                            </div>
                            <div className="flex justify-start">
                                <p className="bg-gray-100 text-gray-800 text-sm rounded-2xl rounded-bl-sm px-4 py-2 max-w-[90%]">
                                    Deux factures attendent : <strong>{'480\u00a0€'}</strong> pour un dépannage (échéance le 15)
                                    et <strong>{'1\u00a0250\u00a0€'}</strong> d’acompte matériel, en retard de 5 jours.
                                </p>
                            </div>
                            <div className="flex justify-end">
                                <p className="bg-blue-600 text-white text-sm rounded-2xl rounded-br-sm px-4 py-2 max-w-[85%]">
                                    Mets-moi une visite chez Mme Durand jeudi à 14 h.
                                </p>
                            </div>
                            <div className="flex justify-start">
                                <p className="bg-gray-100 text-gray-800 text-sm rounded-2xl rounded-bl-sm px-4 py-2 max-w-[90%]">
                                    C’est noté dans votre agenda : jeudi 14 h, visite chez Mme Durand, 12 rue des Lilas.
                                </p>
                            </div>
                            <p className="text-[11px] text-gray-400 text-center pt-1">Exemple de conversation</p>
                        </div>
                    </div>
                </div>
            </section>

            {/* Comment ça marche — 3 étapes */}
            <section className="py-20 bg-white border-b border-gray-100">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-14">
                        <span className="inline-block px-4 py-1.5 bg-blue-100 text-blue-700 rounded-full text-sm font-bold mb-4">
                            Aucune formation requise
                        </span>
                        <h2 className="text-3xl sm:text-4xl font-extrabold text-gray-900">
                            De zéro à votre premier devis envoyé<br />
                            <span className="text-blue-600">en moins de 10 minutes</span>
                        </h2>
                        <p className="mt-4 text-lg text-gray-500">Vraiment. Voici comment ça se passe.</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-[1fr,auto,1fr,auto,1fr] gap-6 items-start">
                        {/* Étape 1 */}
                        <div className="flex flex-col items-center text-center">
                            <div className="w-20 h-20 bg-blue-600 text-white rounded-2xl flex flex-col items-center justify-center shadow-lg mb-5">
                                <span className="text-[10px] font-bold uppercase tracking-wide opacity-70 -mb-1">Étape</span>
                                <span className="text-4xl font-extrabold leading-none">1</span>
                            </div>
                            <span className="inline-block bg-blue-50 text-blue-700 text-xs font-bold px-3 py-1 rounded-full mb-3">30 secondes</span>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">Créez votre compte</h3>
                            <p className="text-gray-600 text-sm leading-relaxed">
                                Votre email, votre métier, un mot de passe. C'est tout.
                                Pas de carte bancaire, pas de formulaire interminable — le SIRET se renseigne ensuite dans votre profil.
                            </p>
                        </div>

                        {/* Flèche 1→2 */}
                        <div className="hidden md:flex items-center justify-center pt-10">
                            <ArrowRight className="w-7 h-7 text-blue-200" />
                        </div>

                        {/* Étape 2 */}
                        <div className="flex flex-col items-center text-center">
                            <div className="w-20 h-20 bg-blue-600 text-white rounded-2xl flex flex-col items-center justify-center shadow-lg mb-5">
                                <span className="text-[10px] font-bold uppercase tracking-wide opacity-70 -mb-1">Étape</span>
                                <span className="text-4xl font-extrabold leading-none">2</span>
                            </div>
                            <span className="inline-block bg-blue-50 text-blue-700 text-xs font-bold px-3 py-1 rounded-full mb-3">2 minutes</span>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">Rédigez votre devis</h3>
                            <p className="text-gray-600 text-sm leading-relaxed">
                                Choisissez vos prestations dans la bibliothèque, ajoutez les quantités.
                                TVA, mentions légales, logo : tout se génère automatiquement.
                            </p>
                        </div>

                        {/* Flèche 2→3 */}
                        <div className="hidden md:flex items-center justify-center pt-10">
                            <ArrowRight className="w-7 h-7 text-blue-200" />
                        </div>

                        {/* Étape 3 */}
                        <div className="flex flex-col items-center text-center">
                            <div className="w-20 h-20 bg-green-500 text-white rounded-2xl flex flex-col items-center justify-center shadow-lg mb-5">
                                <span className="text-[10px] font-bold uppercase tracking-wide opacity-70 -mb-1">Étape</span>
                                <span className="text-4xl font-extrabold leading-none">3</span>
                            </div>
                            <span className="inline-block bg-green-50 text-green-700 text-xs font-bold px-3 py-1 rounded-full mb-3">Instantané</span>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">Envoyez &amp; faites-vous payer</h3>
                            <p className="text-gray-600 text-sm leading-relaxed">
                                Votre client reçoit le devis par email, le signe depuis son téléphone.
                                Transformez-le en facture en 1 clic dès la fin du chantier.
                            </p>
                        </div>
                    </div>

                    {/* Encart de réassurance + CTA */}
                    <div className="mt-14 bg-blue-50 rounded-2xl p-8 text-center border border-blue-100">
                        <p className="text-lg font-semibold text-gray-800 mb-1">
                            Pas besoin d'être à l'aise avec les logiciels.
                        </p>
                        <p className="text-gray-600 mb-6">
                            Si vous savez utiliser WhatsApp, vous saurez utiliser Artisan Facile.
                        </p>
                        <div className="flex flex-col sm:flex-row justify-center items-center gap-4">
                            <Link
                                to="/register"
                                className="inline-flex items-center justify-center gap-2 bg-blue-600 text-white font-bold px-7 py-3.5 rounded-xl hover:bg-blue-700 transition-colors shadow text-base"
                            >
                                Je démarre maintenant — c'est gratuit
                                <ArrowRight className="w-4 h-4" />
                            </Link>
                            <button
                                onClick={handleDemoLogin}
                                disabled={demoLoading}
                                className="inline-flex items-center gap-1.5 text-gray-500 hover:text-blue-600 transition-colors text-sm font-medium disabled:opacity-60 underline underline-offset-2"
                            >
                                {demoLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                Voir la démo sans inscription
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            {/* Avant / Avec Artisan Facile */}
            <section className="py-20 bg-gray-50 border-b border-gray-100">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-14">
                        <h2 className="text-3xl sm:text-4xl font-extrabold text-gray-900">
                            Votre quotidien,{' '}
                            <span className="text-blue-600">avant et après</span>
                        </h2>
                        <p className="mt-4 text-lg text-gray-500">
                            Ce que vivent la plupart des artisans qui se lancent — et ce que vous évitez.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 rounded-2xl overflow-hidden shadow-xl border border-gray-200">
                        {/* Colonne AVANT */}
                        <div className="bg-red-50 p-8 md:p-10">
                            <div className="flex items-center gap-3 mb-8">
                                <div className="w-8 h-8 bg-red-200 rounded-lg flex items-center justify-center flex-shrink-0">
                                    <X className="w-5 h-5 text-red-600" />
                                </div>
                                <h3 className="text-base font-extrabold text-red-600 uppercase tracking-widest">Avant</h3>
                            </div>
                            <ul className="space-y-6">
                                {[
                                    { text: 'Devis griffonné à la main ou bricolé sur Word', sub: 'Le client doute de votre sérieux' },
                                    { text: 'Soirées entières sur la paperasse', sub: 'Fatigue, erreurs, week-end gâché' },
                                    { text: '"Est-ce que ce client m\'a payé ?"', sub: 'Impayés oubliés, argent perdu' },
                                    { text: 'Peur d\'oublier la TVA ou une mention légale', sub: 'Risque de litige avec le client' },
                                    { text: 'Attendre des jours pour avoir une signature', sub: 'Le chantier part à la concurrence' },
                                ].map(({ text, sub }, i) => (
                                    <li key={i} className="flex items-start gap-3">
                                        <div className="w-5 h-5 rounded-full bg-red-200 flex items-center justify-center flex-shrink-0 mt-0.5">
                                            <X className="w-3 h-3 text-red-500" />
                                        </div>
                                        <div>
                                            <p className="font-semibold text-gray-800 text-sm leading-snug">{text}</p>
                                            <p className="text-xs text-red-400 mt-0.5">{sub}</p>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        {/* Colonne AVEC */}
                        <div className="bg-green-50 p-8 md:p-10 border-t md:border-t-0 md:border-l border-gray-200">
                            <div className="flex items-center gap-3 mb-8">
                                <div className="w-8 h-8 bg-green-200 rounded-lg flex items-center justify-center flex-shrink-0">
                                    <CheckCircle className="w-5 h-5 text-green-600" />
                                </div>
                                <h3 className="text-base font-extrabold text-green-700 uppercase tracking-widest">Avec Artisan Facile</h3>
                            </div>
                            <ul className="space-y-6">
                                {[
                                    { text: 'Devis pro en 2 minutes, depuis votre téléphone', sub: 'Logo, SIRET, TVA : tout est inclus automatiquement' },
                                    { text: '10 minutes d\'admin par semaine, pas plus', sub: 'Devis → Facture en 1 clic' },
                                    { text: 'Tableau de bord : qui vous doit quoi, d\'un coup d\'œil', sub: 'Relance d\'un clic — ou automatique avec le pilote (Pro)' },
                                    { text: 'Mentions légales et TVA générées automatiquement', sub: 'Zéro risque d\'oubli, zéro prise de tête' },
                                    { text: 'Le client signe en ligne depuis son téléphone', sub: 'Chantier bloqué en quelques minutes' },
                                ].map(({ text, sub }, i) => (
                                    <li key={i} className="flex items-start gap-3">
                                        <div className="w-5 h-5 rounded-full bg-green-200 flex items-center justify-center flex-shrink-0 mt-0.5">
                                            <CheckCircle className="w-3 h-3 text-green-600" />
                                        </div>
                                        <div>
                                            <p className="font-semibold text-gray-800 text-sm leading-snug">{text}</p>
                                            <p className="text-xs text-green-600 mt-0.5">{sub}</p>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </div>
            </section>

            {/* Features Grid */}
            <section className="py-20 bg-gray-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-16">
                        <h2 className="text-3xl font-bold text-gray-900 sm:text-4xl">
                            Tous les outils d'un vrai artisan.<br />
                            <span className="text-blue-600">Prêts à l'emploi dès votre inscription.</span>
                        </h2>
                        <p className="mt-4 text-lg text-gray-500">
                            Pas de configuration, pas de formation. Tout est là, pensé pour aller vite.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {[
                            {
                                icon: <FileText className="w-6 h-6 text-blue-600 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-blue-100 group-hover:bg-blue-600',
                                title: 'Devis en 2 minutes, sur chantier',
                                description: 'Vous êtes chez un client qui veut un prix. Sélectionnez vos prestations, ajustez les quantités — votre devis est prêt, avec logo, SIRET et mentions légales. Envoyé par email avant de remonter dans votre camion.',
                                proof: 'Le client peut signer en ligne depuis son téléphone',
                            },
                            {
                                icon: <Users className="w-6 h-6 text-green-600 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-green-100 group-hover:bg-green-600',
                                title: 'Suivi des impayés sans effort',
                                description: 'Un tableau vous dit en un coup d\'œil qui doit payer, combien, et depuis combien de jours. Plus besoin de fouiller dans vos emails. Relancez d\'un clic, sans gêne, au bon moment.',
                                proof: 'Factures en retard signalées automatiquement',
                            },
                            {
                                icon: <Calendar className="w-6 h-6 text-purple-600 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-purple-100 group-hover:bg-purple-600',
                                title: 'Planning clair, rendez-vous et chantiers',
                                description: 'Ajoutez vos rendez-vous en quelques secondes, en vue mois ou en vue semaine. Vos chantiers s\'alignent sur le planning, et le tableau de bord vous rappelle le prochain rendez-vous chaque fois que vous ouvrez l\'appli.',
                                proof: 'Vue mois ou semaine, sur mobile et ordinateur',
                            },
                            {
                                icon: <Zap className="w-6 h-6 text-orange-600 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-orange-100 group-hover:bg-orange-600',
                                title: 'Tarifs enregistrés une fois pour toutes',
                                description: 'Renseignez votre main d\'œuvre et vos fournitures avec leur prix. La prochaine fois, vous sélectionnez depuis la liste — pas besoin de recalculer ou de retrouver vos tarifs dans un carnet.',
                                proof: 'Une base de prix de départ selon votre métier, à compléter à votre main',
                            },
                            {
                                icon: <Smartphone className="w-6 h-6 text-red-500 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-red-100 group-hover:bg-red-500',
                                title: 'Ça tient le coup sans réseau',
                                description: 'Sur un chantier en zone blanche ? Vous consultez vos devis, clients et rendez-vous déjà ouverts, vous prenez vos photos et vous rédigez votre devis. Au retour du réseau, le devis s\'enregistre et les photos partent tout seuls, même si vous avez fermé l\'appli entre-temps.',
                                proof: 'Devis et photos hors ligne enregistrés seuls au retour du réseau',
                            },
                            {
                                icon: <Shield className="w-6 h-6 text-teal-600 group-hover:text-white transition-colors" />,
                                iconBg: 'bg-teal-100 group-hover:bg-teal-600',
                                title: 'Vos données toujours récupérables',
                                description: 'Devis, factures, contacts clients — tout est sauvegardé automatiquement. Même si vous cassez ou perdez votre téléphone, vous retrouvez tout en vous reconnectant sur n\'importe quel appareil.',
                                proof: 'Hébergé en Europe · Enregistré à chaque modification',
                            },
                        ].map(({ icon, iconBg, title, description, proof }) => (
                            <div key={title} className="p-7 bg-white rounded-2xl shadow-sm hover:shadow-md transition-all group border border-gray-100 flex flex-col gap-4">
                                <div className={`w-12 h-12 ${iconBg} rounded-xl flex items-center justify-center transition-colors flex-shrink-0`}>
                                    {icon}
                                </div>
                                <div className="flex-1">
                                    <h3 className="text-lg font-bold text-gray-900 mb-2">{title}</h3>
                                    <p className="text-gray-600 text-sm leading-relaxed">{description}</p>
                                </div>
                                <p className="text-xs text-blue-600 font-semibold border-t border-gray-100 pt-3">{proof}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Réforme facture électronique */}
            <section className="py-20 bg-gradient-to-br from-slate-900 to-blue-950 border-b border-blue-900">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-14">
                        <span className="inline-flex items-center gap-2 px-4 py-1.5 bg-amber-400 text-amber-900 rounded-full text-sm font-bold mb-6">
                            ⚡ Réforme obligatoire — Facture électronique B2B dès septembre 2026
                        </span>
                        <h2 className="text-3xl sm:text-4xl font-extrabold text-white mb-4">
                            Artisan Facile est déjà prêt.<br />
                            <span className="text-blue-300">Vous n'avez rien à configurer.</span>
                        </h2>
                        <p className="text-blue-200 text-lg max-w-2xl mx-auto">
                            La loi impose à toutes les entreprises françaises de recevoir des factures
                            électroniques dès septembre 2026. Votre application est conforme au format
                            officiel <strong className="text-white">Factur-X 1.08</strong> — sans abonnement supplémentaire, sans démarche.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-14">
                        {[
                            {
                                icon: <FileText className="w-6 h-6 text-blue-300" />,
                                title: 'Factur-X 1.08',
                                desc: 'Vos factures PDF embarquent un fichier XML au profil EN 16931 de Factur-X, le format lisible par les plateformes agréées.',
                            },
                            {
                                icon: <Radio className="w-6 h-6 text-blue-300" />,
                                title: 'Réception automatique',
                                desc: 'Vos fournisseurs vous envoient leurs factures directement dans l\'appli, via notre plateforme agréée partenaire. Zéro email, zéro PDF à saisir.',
                            },
                            {
                                icon: <Building2 className="w-6 h-6 text-blue-300" />,
                                title: 'Annuaire DGFIP',
                                desc: 'Votre SIREN est enregistré automatiquement dans l\'annuaire officiel de la DGFIP dès que vous renseignez votre SIRET dans votre profil.',
                            },
                            {
                                icon: <Shield className="w-6 h-6 text-blue-300" />,
                                title: 'Transmission tracée',
                                desc: 'Vos factures aux clients professionnels se transmettent en un clic à la plateforme agréée. Chaque envoi est tracé — envoyé, accusé de réception ou rejeté — et le statut s\'affiche dans votre liste de factures.',
                            },
                        ].map(({ icon, title, desc }) => (
                            <div key={title} className="bg-white/5 border border-white/10 rounded-2xl p-6 flex flex-col gap-3 hover:bg-white/10 transition-colors">
                                <div className="w-11 h-11 bg-blue-500/20 rounded-xl flex items-center justify-center">
                                    {icon}
                                </div>
                                <h3 className="font-bold text-white text-base">{title}</h3>
                                <p className="text-blue-200 text-sm leading-relaxed">{desc}</p>
                            </div>
                        ))}
                    </div>

                    {/* Timeline */}
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-8">
                        <h3 className="text-white font-bold text-lg mb-6 text-center">Calendrier de la réforme</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                            {[
                                {
                                    date: 'Janvier 2026',
                                    label: 'Grandes entreprises',
                                    desc: 'Obligation d\'émettre et de recevoir des factures électroniques pour les grandes entreprises.',
                                    done: true,
                                },
                                {
                                    date: 'Septembre 2026',
                                    label: 'Toutes les entreprises',
                                    desc: 'Toutes les entreprises — y compris les artisans et auto-entrepreneurs — doivent pouvoir recevoir des factures électroniques.',
                                    done: false,
                                    highlight: true,
                                },
                                {
                                    date: '2027',
                                    label: 'Emission obligatoire',
                                    desc: 'Les PME et micro-entreprises devront aussi émettre leurs factures au format électronique.',
                                    done: false,
                                },
                            ].map(({ date, label, desc, done, highlight }) => (
                                <div key={date} className={`rounded-xl p-5 border ${highlight ? 'bg-amber-400/10 border-amber-400/40' : 'bg-white/5 border-white/10'}`}>
                                    <div className={`text-xs font-bold uppercase tracking-wider mb-1 ${highlight ? 'text-amber-400' : done ? 'text-green-400' : 'text-blue-300'}`}>
                                        {done ? '✓ ' : ''}{date}
                                    </div>
                                    <div className="text-white font-semibold text-sm mb-2">{label}</div>
                                    <div className="text-blue-200 text-xs leading-relaxed">{desc}</div>
                                    {highlight && (
                                        <div className="mt-3 inline-flex items-center gap-1.5 bg-amber-400 text-amber-900 text-xs font-bold px-2.5 py-1 rounded-full">
                                            <CheckCircle className="w-3 h-3" />
                                            Artisan Facile prêt
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* Pour votre métier */}
            <section className="py-20 bg-white border-b border-gray-100">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-12">
                        <h2 className="text-3xl sm:text-4xl font-extrabold text-gray-900">
                            Fait pour <span className="text-blue-600">votre métier</span>
                        </h2>
                        <p className="mt-4 text-lg text-gray-500 max-w-2xl mx-auto">
                            Artisan Facile s'adapte à tous les corps de métier du bâtiment et des services.
                            Quel que soit votre activité, vous êtes au bon endroit.
                        </p>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                        {[
                            { label: 'Électricien',       emoji: '⚡', href: '/logiciel-devis-electricien' },
                            { label: 'Plombier',          emoji: '🔧', href: '/logiciel-devis-plombier' },
                            { label: 'Maçon',             emoji: '🧱', href: '/logiciel-devis-macon' },
                            { label: 'Peintre',           emoji: '🖌️', href: '/logiciel-devis-peintre' },
                            { label: 'Menuisier',         emoji: '🪚', href: '/logiciel-devis-menuisier' },
                            { label: 'Carreleur',         emoji: '🟫', href: '/logiciel-devis-carreleur' },
                            { label: 'Couvreur',          emoji: '🏠', href: '/logiciel-devis-charpentier-couvreur' },
                            { label: 'Chauffagiste',      emoji: '🔥', href: '/logiciel-devis-chauffagiste' },
                            { label: 'Paysagiste',        emoji: '🌿', href: '/logiciel-devis-paysagiste' },
                            { label: 'Serrurier',         emoji: '🔑' },
                            { label: 'Climaticien',       emoji: '❄️' },
                            { label: 'Multi-services',    emoji: '🛠️' },
                        ].map(({ label, emoji, href }) => {
                            const className = `flex items-center gap-3 bg-gray-50 hover:bg-blue-50 border border-gray-100 hover:border-blue-200 rounded-xl px-4 py-3.5 transition-colors group ${href ? '' : 'cursor-default'}`;
                            const inner = (
                                <>
                                    <span className="text-2xl flex-shrink-0">{emoji}</span>
                                    <span className="text-sm font-semibold text-gray-700 group-hover:text-blue-700 transition-colors">{label}</span>
                                </>
                            );
                            // Les métiers qui ont leur page dédiée y mènent (maillage interne).
                            return href
                                ? <Link key={label} to={href} className={className}>{inner}</Link>
                                : <div key={label} className={className}>{inner}</div>;
                        })}
                    </div>

                    <p className="text-center text-sm text-gray-400 mt-8">
                        Vous ne voyez pas votre métier ? Artisan Facile fonctionne pour tout artisan indépendant.
                    </p>
                </div>
            </section>

            {/* Pricing / Offer Section */}
            <section className="py-20 bg-blue-600">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-12">
                        <h2 className="text-3xl font-bold text-white sm:text-4xl">
                            Démarrez gratuitement.<br />Évoluez quand vous êtes prêt.
                        </h2>
                        <p className="mt-4 text-blue-100 text-lg max-w-2xl mx-auto">
                            Pas de mauvaise surprise. Tout ce qu'il faut pour lancer votre activité est 100% gratuit, pour toujours.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                        {/* Free Plan */}
                        <div className="bg-white rounded-2xl p-8 relative">
                            <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                                <span className="bg-green-500 text-white text-xs font-bold px-4 py-1 rounded-full">RECOMMANDÉ POUR DÉMARRER</span>
                            </div>
                            <div className="mb-6">
                                <p className="text-lg font-semibold text-gray-700 mb-1">Plan Essentiel</p>
                                <div className="flex items-end gap-1">
                                    <span className="text-5xl font-extrabold text-gray-900">0€</span>
                                    <span className="text-gray-500 mb-2">/mois, pour toujours</span>
                                </div>
                                <p className="text-sm text-green-700 font-medium mt-1">Aucune carte bancaire requise</p>
                            </div>
                            <ul className="space-y-3 mb-8">
                                {[
                                    'Devis & factures illimités',
                                    'Bibliothèque de prix (base de départ par métier)',
                                    'Agenda & planification chantiers',
                                    'CRM clients intégré',
                                    'Tableau de bord des impayés',
                                    'Signature électronique des devis',
                                    'Devis et photos hors ligne, enregistrés au retour du réseau',
                                    'Accès depuis mobile, tablette, PC',
                                    'Factur-X 1.08 — Compatible réforme 2026',
                                ].map((f) => (
                                    <li key={f} className="flex items-center gap-3 text-gray-700 text-sm">
                                        <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0" />
                                        {f}
                                    </li>
                                ))}
                            </ul>
                            <Link
                                to="/register"
                                className="block w-full text-center bg-blue-600 text-white font-bold py-3 rounded-xl hover:bg-blue-700 transition-colors"
                            >
                                Commencer gratuitement
                            </Link>
                        </div>

                        {/* Pro Plan */}
                        <div className="bg-white/10 rounded-2xl p-8 border-2 border-amber-300 text-white relative">
                            {proPlan.founder && (
                                <div className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap">
                                    <span className="bg-amber-400 text-gray-900 text-xs font-bold px-4 py-1 rounded-full">
                                        OFFRE MEMBRE FONDATEUR{proSpots ? ` · ${proSpots.toUpperCase()}` : ''}
                                    </span>
                                </div>
                            )}
                            <div className="mb-6">
                                <p className="text-lg font-semibold text-blue-100 mb-1">Plan Pro</p>
                                <div className="flex items-end gap-2 flex-wrap">
                                    <span className="text-5xl font-extrabold">{proPlan.priceLabel.replace('/mois', '')}</span>
                                    <span className="text-blue-100 mb-2">/mois{proPlan.founder ? ', à vie' : ''}</span>
                                    {proPlan.founder && (
                                        <span className="text-blue-200 line-through mb-2">{proPlan.standardLabel}</span>
                                    )}
                                </div>
                                <p className="text-sm text-amber-200 font-medium mt-1">
                                    {TRIAL_DAYS} jours gratuits · Annulable en 2 clics · Satisfait ou remboursé
                                </p>
                            </div>
                            <ul className="space-y-3 mb-8">
                                {[
                                    'Tout du plan Essentiel, plus le pilote automatique :',
                                    ...PRO_BENEFITS.map((b) => b.title),
                                    ...(proPlan.founder ? [
                                        'Visio de 30 min avec Denis, électricien depuis 25 ans, pour démarrer',
                                        'Tarif fondateur bloqué à vie',
                                    ] : []),
                                    '1er mois remboursé s\'il ne vous convient pas',
                                ].map((f, i) => (
                                    <li key={f} className={`flex items-center gap-3 text-sm ${i === 0 ? 'font-semibold text-white' : 'text-blue-100'}`}>
                                        <CheckCircle className="w-5 h-5 flex-shrink-0 text-amber-300" />
                                        {f}
                                    </li>
                                ))}
                            </ul>
                            <Link
                                to="/register"
                                className="block w-full text-center bg-amber-400 text-gray-900 font-bold py-3 rounded-xl hover:bg-amber-300 transition-colors"
                            >
                                Essayer {TRIAL_DAYS} jours gratuitement
                            </Link>
                            <p className="text-xs text-blue-200 text-center mt-2">
                                Créez votre compte gratuit, puis activez l'essai Pro depuis l'appli.
                            </p>
                        </div>
                    </div>
                </div>
            </section>

            {/* FAQ Section - SEO */}
            <section className="py-20 bg-white border-b border-gray-100">
                <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="text-center mb-12">
                        <h2 className="text-3xl font-bold text-gray-900 sm:text-4xl">
                            Questions fréquentes
                        </h2>
                        <p className="mt-4 text-xl text-gray-600">
                            Tout ce que vous devez savoir sur Artisan Facile
                        </p>
                    </div>
                    <dl className="space-y-6">
                        {[
                            {
                                question: "Artisan Facile est-il vraiment gratuit ?",
                                answer: "Oui — et pas seulement en période d'essai. Le plan Essentiel est gratuit pour toujours, sans carte bancaire, sans engagement. Il inclut les devis et factures illimités, l'agenda, le CRM clients, la bibliothèque de prix et le travail hors ligne. Le plan Pro ajoute le pilote automatique : l'appli relance seule vos devis non signés et vos factures en retard, demande vos avis Google et vous fait le point chaque soir. Il s'essaie 30 jours gratuitement."
                            },
                            {
                                question: "Je démarre mon activité d'artisan, est-ce fait pour moi ?",
                                answer: "Absolument. Artisan Facile a été conçu spécialement pour les artisans en début d'activité et les auto-entrepreneurs. L'interface est simple et en français, aucune formation n'est nécessaire. Vous êtes opérationnel en moins de 5 minutes et vous créez votre premier devis professionnel dès le premier jour."
                            },
                            {
                                question: "Pour quels corps de métier est conçu Artisan Facile ?",
                                answer: "Artisan Facile convient à tous les corps de métier : plombier, électricien, maçon, menuisier, peintre, carreleur, couvreur, chauffagiste, paysagiste et tout artisan du bâtiment ou des services à domicile. L'outil s'adapte aussi bien aux auto-entrepreneurs qui démarrent qu'aux artisans avec une équipe."
                            },
                            {
                                question: "Combien de temps faut-il pour créer un devis ?",
                                answer: "Moins de 2 minutes une fois vos tarifs en place. Grâce à votre bibliothèque de prix (une base de départ selon votre métier, enrichie automatiquement de chaque ligne que vous saisissez), vous sélectionnez vos prestations, ajoutez vos quantités et envoyez le devis directement depuis votre téléphone sur le chantier. Votre client peut signer en ligne instantanément."
                            },
                            {
                                question: "Est-ce que ça fonctionne sans connexion internet ?",
                                answer: "Pour l'essentiel, oui. Sans réseau, vous consultez tout ce que vous avez déjà ouvert (devis, clients, agenda), vous prenez vos photos de chantier et vous rédigez vos devis. Au retour du réseau, les devis s'enregistrent et les photos partent automatiquement, même si l'appli a été fermée entre-temps. La création de clients, de rendez-vous et de factures demande encore une connexion."
                            },
                            {
                                question: "Artisan Facile est-il compatible avec la réforme de la facturation électronique 2026 ?",
                                answer: "Oui. Artisan Facile génère des factures au format Factur-X 1.08, la norme officielle française basée sur la norme européenne EN 16931. Dès que vous renseignez votre SIRET dans votre profil, votre SIREN est automatiquement enregistré dans l'annuaire DGFIP via notre plateforme agréée — vos fournisseurs peuvent vous envoyer des factures électroniques sans que vous ayez rien à configurer. À partir de septembre 2026 (obligation de réception pour toutes les entreprises), vous serez déjà en conformité."
                            }
                        ].map(({ question, answer }, i) => (
                            <div key={i} className="bg-gray-50 rounded-2xl p-6 border border-gray-100">
                                <dt className="text-lg font-semibold text-gray-900 mb-2">{question}</dt>
                                <dd className="text-gray-600 leading-relaxed">{answer}</dd>
                            </div>
                        ))}
                    </dl>
                </div>
            </section>

            {/* CTA Section */}
            <section className="py-20 bg-gray-900">
                <div className="max-w-4xl mx-auto text-center px-4">
                    <div className="inline-flex items-center gap-2 bg-green-500/20 text-green-400 px-4 py-1.5 rounded-full text-sm font-bold mb-6 border border-green-500/30">
                        <CheckCircle className="w-4 h-4" />
                        Gratuit — sans carte bancaire — sans engagement
                    </div>
                    <h2 className="text-3xl md:text-4xl font-extrabold text-white mb-5">
                        Vous lancez votre activité ?<br />
                        Commencez à zéro. Progressez sans limites.
                    </h2>
                    <p className="text-gray-400 text-lg mb-10 max-w-2xl mx-auto">
                        Rejoignez les artisans débutants qui gèrent leur activité avec Artisan Facile.
                        Devis, facturation, agenda, clients — tout en un, gratuit, depuis votre téléphone.
                    </p>
                    <div className="flex flex-col sm:flex-row justify-center items-center gap-4">
                        <Link
                            to="/register"
                            className="inline-flex items-center justify-center gap-2 bg-blue-600 text-white font-bold px-8 py-4 rounded-xl hover:bg-blue-500 transition-colors shadow-lg text-lg"
                        >
                            Créer mon compte gratuit
                            <ArrowRight className="w-5 h-5" />
                        </Link>
                        <button
                            onClick={handleDemoLogin}
                            disabled={demoLoading}
                            className="inline-flex items-center gap-1.5 text-gray-400 hover:text-white transition-colors text-sm underline underline-offset-2 disabled:opacity-60"
                        >
                            {demoLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            Tester sans inscription
                        </button>
                    </div>
                    <p className="mt-5 text-xs text-gray-600">
                        Aucune carte bancaire requise · Inscription en 1 minute · Données hébergées en Europe
                    </p>
                </div>
            </section>

            {/* Footer */}
            <footer className="bg-gray-900 text-gray-400 py-12">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex flex-col md:flex-row justify-between items-center">
                        <div className="mb-6 md:mb-0">
                            <div className="flex items-center gap-2">
                                <img src="/logo-bleu.svg" alt="Logo Artisan Facile" className="w-8 h-8 rounded-md" />
                                <span className="text-2xl font-bold text-white">Artisan Facile</span>
                            </div>
                            <p className="mt-2 text-sm max-w-xs">
                                Le logiciel de gestion tout-en-un pour artisans : devis, facturation, agenda, CRM et comptabilité.
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-x-6 gap-y-2 justify-center md:justify-end max-w-xl">
                            {PUBLIC_PAGE_LINKS.map((l) => (
                                <Link key={l.href} to={l.href} className="hover:text-white transition-colors">{l.label}</Link>
                            ))}
                            <Link to="/mentions-legales" className="hover:text-white transition-colors">Mentions légales</Link>
                            <Link to="/politique-confidentialite" className="hover:text-white transition-colors">Confidentialité</Link>
                            <a href="mailto:contact@artisanfacile.fr" className="hover:text-white transition-colors">Contact</a>
                        </div>
                    </div>
                    <div className="mt-8 text-center text-sm border-t border-gray-800 pt-8">
                        © {new Date().getFullYear()} Artisan Facile. Tous droits réservés. — Logiciel de gestion pour artisans, auto-entrepreneurs et TPE du bâtiment.
                    </div>
                </div>
            </footer>
        </div>
    );
};

export default LandingPage;
