import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Copy, Trash2, BookOpen } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../utils/supabase';
import { Button } from '../../components/ui';
import { useConfirm } from '../../context/ConfirmContext';
import { formatDate } from '../../utils/format';
import { MCP_URL, MCP_GUIDE_PATH } from '../../constants/mcp';

// Réglages › Application : brancher Artisan Facile sur son assistant IA
// (Claude, ChatGPT…) et voir / couper les accès déjà accordés.
const ConnectedAiSection = ({ user }) => {
    const confirm = useConfirm();
    const [grants, setGrants] = useState(null);
    const sectionRef = useRef(null);

    // Lien direct depuis la page d'aide : …?tab=application#assistant-ia
    useEffect(() => {
        if (window.location.hash === '#assistant-ia') {
            sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }, []);

    const load = useCallback(() => supabase.auth.oauth.listGrants().then(({ data, error }) => {
        setGrants(error ? [] : (data || []));
    }), []);

    useEffect(() => {
        let cancelled = false;
        supabase.auth.oauth.listGrants().then(({ data, error }) => {
            if (!cancelled) setGrants(error ? [] : (data || []));
        });
        return () => { cancelled = true; };
    }, []);

    if (user?.is_anonymous) return null;

    const copyUrl = async () => {
        try {
            await navigator.clipboard.writeText(MCP_URL);
            toast.success('Adresse copiée');
        } catch {
            toast.error('Copie impossible : sélectionnez l’adresse à la main.');
        }
    };

    const revoke = async (grant) => {
        const ok = await confirm({
            title: `Couper l’accès de ${grant.client?.name || 'cet assistant'} ?`,
            message: 'L’assistant ne pourra plus lire vos données. Vous pourrez le reconnecter plus tard.',
            confirmLabel: 'Couper l’accès',
            danger: true,
        });
        if (!ok) return;
        const { error } = await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
        if (error) {
            toast.error('Impossible de couper l’accès, réessayez.');
            return;
        }
        toast.success('Accès coupé');
        load();
    };

    return (
        <div id="assistant-ia" ref={sectionRef} className="mt-8 scroll-mt-20 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
            <div className="p-8">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1 flex items-center">
                    <Bot className="w-5 h-5 mr-2 text-blue-600" />
                    Assistant IA
                    <span className="ml-3 text-xs font-semibold text-blue-700 bg-blue-100 rounded-full px-2 py-0.5">Bêta</span>
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                    Reliez Artisan Facile à votre assistant IA (Claude, ChatGPT…) pour lui poser des questions sur vos clients,
                    devis, factures et agenda (gratuit), et lui faire préparer clients, rendez-vous et brouillons de devis (formule Pro). Rien n’est envoyé à vos clients sans vous.
                </p>

                <p className="text-sm font-medium text-gray-900 dark:text-white mb-1">Adresse du connecteur</p>
                <div className="flex gap-2 items-center max-w-xl">
                    <code className="flex-1 min-w-0 truncate text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-gray-700 dark:text-gray-300">
                        {MCP_URL}
                    </code>
                    <Button variant="secondary" size="sm" onClick={copyUrl}><Copy className="w-4 h-4" /> Copier</Button>
                </div>
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    Dans votre assistant, ajoutez un connecteur personnalisé avec cette adresse, puis connectez-vous avec votre compte Artisan Facile.
                </p>
                <Link to={MCP_GUIDE_PATH} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    <BookOpen className="w-4 h-4" /> Comment ça marche, pas à pas
                </Link>

                {grants && grants.length > 0 && (
                    <div className="mt-6">
                        <p className="text-sm font-medium text-gray-900 dark:text-white mb-2">Assistants autorisés</p>
                        <ul className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-100 dark:border-gray-800 rounded-xl">
                            {grants.map((g) => (
                                <li key={g.client?.id} className="flex items-center justify-between gap-3 px-4 py-3">
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{g.client?.name || 'Assistant IA'}</p>
                                        {g.granted_at && <p className="text-xs text-gray-500">Autorisé le {formatDate(g.granted_at)}</p>}
                                    </div>
                                    <Button variant="plain" size="sm" className="text-red-600" onClick={() => revoke(g)}>
                                        <Trash2 className="w-4 h-4" /> Couper l’accès
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </div>
    );
};

export default ConnectedAiSection;
