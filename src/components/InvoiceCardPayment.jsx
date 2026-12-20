import { useEffect, useState } from 'react';
import { CreditCard, Loader2, CheckCircle } from 'lucide-react';
import { toast } from 'sonner';

const LABELS = {
    fr: {
        title: 'Réglez cette facture par carte',
        subtitle: 'Paiement sécurisé par Stripe, en moins d’une minute.',
        pay: (amount) => `Payer ${amount} par carte`,
        unavailable: 'Le paiement par carte est momentanément indisponible. Réessayez dans un instant.',
        paidTitle: 'Merci, votre paiement est bien reçu.',
        paidText: (name) => `${name} est prévenu. La facture apparaîtra comme acquittée d’ici quelques instants.`,
        cancelled: 'Paiement annulé : vous pouvez réessayer quand vous voulez.',
    },
    en: {
        title: 'Pay this invoice by card',
        subtitle: 'Secure payment by Stripe, in under a minute.',
        pay: (amount) => `Pay ${amount} by card`,
        unavailable: 'Card payment is temporarily unavailable. Please try again shortly.',
        paidTitle: 'Thank you, your payment has been received.',
        paidText: (name) => `${name} has been notified. The invoice will show as paid in a few moments.`,
        cancelled: 'Payment cancelled: you can try again whenever you like.',
    },
};

/**
 * Bandeau « Payer par carte » d'une facture ouverte depuis le lien public.
 * N'apparaît que si la fonction invoice-card-payment confirme que la facture
 * est réglable (artisan Pro avec un compte Stripe actif, facture non payée).
 * Au retour de Stripe (?paiement=ok), affiche le remerciement.
 */
const InvoiceCardPayment = ({ supabase, token, amountLabel, artisanName, lang = 'fr', onPaid }) => {
    const L = LABELS[lang] || LABELS.fr;
    const params = new URLSearchParams(window.location.search);
    const returned = params.get('paiement');
    const [available, setAvailable] = useState(false);
    const [opening, setOpening] = useState(false);

    useEffect(() => {
        if (returned === 'ok') {
            onPaid?.();
            return undefined;
        }
        if (returned === 'annule') toast.info(L.cancelled);
        let cancelled = false;
        supabase.functions
            .invoke('invoice-card-payment', { body: { token, action: 'check' } })
            .then(({ data }) => { if (!cancelled) setAvailable(Boolean(data?.available)); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token]);

    const pay = async () => {
        setOpening(true);
        const { data, error } = await supabase.functions.invoke('invoice-card-payment', {
            body: { token, action: 'pay', lang },
        });
        if (error || !data?.url) {
            setOpening(false);
            toast.error(L.unavailable);
            return;
        }
        window.location.href = data.url;
    };

    if (returned === 'ok') {
        return (
            <div className="bg-green-50 border-b border-green-200">
                <div className="max-w-4xl mx-auto px-4 py-4 flex items-start gap-3">
                    <CheckCircle className="w-6 h-6 text-green-600 shrink-0" />
                    <div>
                        <p className="text-sm font-semibold text-green-800">{L.paidTitle}</p>
                        <p className="text-sm text-green-700 mt-0.5">{L.paidText(artisanName)}</p>
                    </div>
                </div>
            </div>
        );
    }

    if (!available) return null;

    return (
        <div className="bg-blue-50 border-b border-blue-100">
            <div className="max-w-4xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-blue-900">{L.title}</p>
                    <p className="text-xs text-blue-700 mt-0.5">{L.subtitle}</p>
                </div>
                <button
                    type="button"
                    onClick={pay}
                    disabled={opening}
                    className="flex items-center justify-center gap-2 min-h-[44px] px-5 bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-70 text-sm font-bold rounded-xl shadow-sm transition-colors"
                >
                    {opening ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                    {L.pay(amountLabel)}
                </button>
            </div>
        </div>
    );
};

export default InvoiceCardPayment;
