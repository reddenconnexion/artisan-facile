import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, CheckCircle, ExternalLink, Loader2, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../utils/supabase';
import { Button } from '../../components/ui';

// Réglages › Mon entreprise : relier son compte Stripe pour que les clients
// règlent leurs factures par carte depuis le lien reçu (plan Pro).
// L'état vient de la fonction stripe-connect, qui le relit chez Stripe.
const CardPaymentSection = () => {
    const [status, setStatus] = useState(null);
    const [opening, setOpening] = useState(false);
    const sectionRef = useRef(null);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const back = params.get('stripe');
        if (back || window.location.hash === '#paiement-carte') {
            sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        let cancelled = false;
        supabase.functions.invoke('stripe-connect', { body: { action: 'status' } }).then(({ data, error }) => {
            if (cancelled) return;
            setStatus(error ? { error: true } : data);
            if (!error && back === 'retour' && data?.chargesEnabled) {
                toast.success('Compte Stripe relié : vos clients peuvent payer par carte.');
            }
        });
        return () => { cancelled = true; };
    }, []);

    const openStripe = async () => {
        setOpening(true);
        const { data, error } = await supabase.functions.invoke('stripe-connect', { body: { action: 'onboard' } });
        if (error || !data?.url) {
            setOpening(false);
            toast.error('Impossible d’ouvrir Stripe pour le moment, réessayez.');
            return;
        }
        window.location.href = data.url;
    };

    const ready = status?.chargesEnabled;
    const started = status?.connected && !ready;

    return (
        <div id="paiement-carte" ref={sectionRef} className="mt-8 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
            <div className="p-8">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2 flex items-center">
                    <CreditCard className="w-5 h-5 mr-2 text-blue-600" />
                    Paiement par carte
                    <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Pro</span>
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
                    Vos clients règlent la facture par carte, depuis le lien reçu par mail ou SMS, même devant vous à la fin du dépannage.
                    L’argent arrive sur votre compte Stripe, puis sur votre compte bancaire. La facture passe en « Payée » toute seule.
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">
                    Stripe prélève sa commission sur chaque paiement (environ 1,5 % + 0,25 € pour une carte européenne). Artisan Facile ne prend rien.
                </p>

                {status === null ? (
                    <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Vérification…</p>
                ) : status.error ? (
                    <p className="text-sm text-red-600">Impossible de vérifier votre compte Stripe pour le moment.</p>
                ) : !status.isPro ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4">
                        <p className="text-sm text-amber-800 flex-1">Le paiement par carte fait partie du plan Pro.</p>
                        <Link to="/app/subscription" className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 hover:underline">
                            <Crown className="w-4 h-4" /> Découvrir le Pro
                        </Link>
                    </div>
                ) : ready ? (
                    <div className="space-y-3">
                        <p className="text-sm font-semibold text-green-700 flex items-center gap-2">
                            <CheckCircle className="w-4 h-4" /> Activé : le bouton « Payer par carte » apparaît sur vos factures en ligne.
                        </p>
                        <a
                            href="https://dashboard.stripe.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm text-blue-700 hover:underline"
                        >
                            Voir mes paiements sur Stripe <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {started && (
                            <p className="text-sm text-amber-700">
                                Votre compte Stripe est créé, mais Stripe attend encore des informations (identité, IBAN…).
                            </p>
                        )}
                        <Button type="button" onClick={openStripe} disabled={opening}>
                            {opening ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CreditCard className="w-4 h-4 mr-2" />}
                            {started ? 'Terminer mon inscription Stripe' : 'Activer le paiement par carte'}
                        </Button>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Stripe vous demande votre SIRET, une pièce d’identité et l’IBAN où verser l’argent (5 minutes environ).
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
};

export default CardPaymentSection;
