import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, Check, X, ShieldCheck, Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui';

// Ce que l'assistant pourra faire (serveur MCP, version 2).
const ACCESS_LIST = [
    'Lire vos clients, devis, factures, agenda et chiffre d’affaires',
    'Consulter votre bibliothèque de prix',
    'Créer des clients et des rendez-vous (formule Pro)',
    'Préparer des devis en brouillon, que vous relisez avant tout envoi (formule Pro)',
];

// Page d'autorisation OAuth : Supabase Auth y renvoie l'artisan quand un
// assistant IA (Claude, ChatGPT…) demande à se connecter à son compte via le
// serveur MCP. L'artisan est déjà connecté (route protégée) ; il accepte ou
// refuse, puis on le renvoie vers l'assistant.
const OAuthConsent = () => {
    const [params] = useSearchParams();
    const authorizationId = params.get('authorization_id');
    const { user } = useAuth();
    const [details, setDetails] = useState(null);
    const [requestError, setError] = useState('');
    const error = authorizationId
        ? requestError
        : 'Lien d’autorisation incomplet. Relancez la connexion depuis votre assistant IA.';
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!authorizationId) return;
        let cancelled = false;
        supabase.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error: err }) => {
            if (cancelled) return;
            if (err || !data) {
                setError('Cette demande d’autorisation est invalide ou a expiré. Relancez la connexion depuis votre assistant IA.');
                return;
            }
            // Déjà autorisé auparavant : on renvoie directement vers l'assistant.
            if (!('authorization_id' in data) && data.redirect_url) {
                window.location.assign(data.redirect_url);
                return;
            }
            setDetails(data);
        });
        return () => { cancelled = true; };
    }, [authorizationId]);

    const decide = async (approve) => {
        setBusy(true);
        const call = approve ? supabase.auth.oauth.approveAuthorization : supabase.auth.oauth.denyAuthorization;
        const { data, error: err } = await call.call(supabase.auth.oauth, authorizationId, { skipBrowserRedirect: true });
        if (err || !data?.redirect_url) {
            setBusy(false);
            setError('Impossible d’enregistrer votre choix. Relancez la connexion depuis votre assistant IA.');
            return;
        }
        window.location.assign(data.redirect_url);
    };

    const isDemo = user?.is_anonymous;
    const clientName = details?.client?.name || 'Un assistant IA';

    return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950 py-12 px-4">
            <div className="max-w-md w-full bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-8">
                <div className="w-14 h-14 bg-blue-100 dark:bg-blue-900/40 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Bot className="w-7 h-7 text-blue-600" />
                </div>

                {error ? (
                    <div className="text-center space-y-4">
                        <p className="text-gray-700 dark:text-gray-300">{error}</p>
                        <Link to="/app" className="text-blue-600 hover:text-blue-500 text-sm font-medium">
                            Retour à Artisan Facile
                        </Link>
                    </div>
                ) : isDemo ? (
                    <div className="text-center space-y-4">
                        <p className="text-gray-700 dark:text-gray-300">
                            Un compte de démonstration ne peut pas être relié à un assistant IA. Créez votre compte pour utiliser cette fonction.
                        </p>
                        <Link to="/register" className="text-blue-600 hover:text-blue-500 text-sm font-medium">Créer mon compte</Link>
                    </div>
                ) : !details ? (
                    <div className="flex justify-center py-6">
                        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                    </div>
                ) : (
                    <>
                        <h1 className="text-xl font-bold text-gray-900 dark:text-white text-center">
                            {clientName} souhaite accéder à votre compte Artisan Facile
                        </h1>
                        {details.client?.uri && (
                            <p className="mt-1 text-xs text-gray-500 text-center break-all">{details.client.uri}</p>
                        )}
                        <p className="mt-4 text-sm text-gray-600 dark:text-gray-400 text-center">
                            Compte : <span className="font-medium text-gray-900 dark:text-gray-100">{details.user?.email || user?.email}</span>
                        </p>

                        <div className="mt-6">
                            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">L’assistant pourra :</p>
                            <ul className="space-y-1.5">
                                {ACCESS_LIST.map((item) => (
                                    <li key={item} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                                        <Check className="w-4 h-4 mt-0.5 text-green-600 shrink-0" />
                                        {item}
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-4 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-400">
                                <ShieldCheck className="w-4 h-4 mt-0.5 text-blue-600 shrink-0" />
                                Il ne peut rien modifier, rien supprimer, ni rien envoyer à vos clients : les devis restent en brouillon jusqu’à ce que vous les envoyiez vous-même.
                                Vous pouvez couper l’accès à tout moment dans Réglages › Application.
                            </p>
                        </div>

                        <div className="mt-8 flex gap-3">
                            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => decide(false)}>
                                <X className="w-4 h-4" /> Refuser
                            </Button>
                            <Button className="flex-1" disabled={busy} onClick={() => decide(true)}>
                                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Autoriser
                            </Button>
                        </div>
                        <p className="mt-4 text-xs text-gray-400 text-center">
                            N’autorisez que les assistants que vous avez vous-même connectés.
                        </p>
                    </>
                )}
            </div>
        </div>
    );
};

export default OAuthConsent;
