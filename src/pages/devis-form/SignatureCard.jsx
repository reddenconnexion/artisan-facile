import { useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../utils/supabase';
import { formatDate } from '../../utils/format';
import { generateSignatureCertificate } from '../../utils/pdfGenerator';

/**
 * Signature du client sur la fiche devis, avec son certificat à télécharger.
 * Les devis signés avant l'enregistrement des preuves n'en ont pas : on le dit,
 * plutôt que de proposer un bouton qui échoue.
 */
const SignatureCard = ({ quoteId, signature, signedAt, renderQuotePdf }) => {
    const [proofState, setProofState] = useState('loading'); // 'loading' | 'ready' | 'none' | 'error'
    const [downloading, setDownloading] = useState(false);

    useEffect(() => {
        if (!quoteId || quoteId === 'new') return undefined;
        let active = true;
        supabase
            .from('signature_proofs')
            .select('id')
            .eq('quote_id', quoteId)
            .limit(1)
            .then(({ data, error }) => {
                if (!active) return;
                if (error) setProofState('error');
                else setProofState(data?.length ? 'ready' : 'none');
            });
        return () => { active = false; };
    }, [quoteId, signedAt]);

    const download = async () => {
        setDownloading(true);
        try {
            const { data: proof, error } = await supabase.rpc('get_signature_proof', { p_quote_id: Number(quoteId) });
            if (error) throw error;
            if (!proof) throw new Error('Preuve introuvable');
            const blob = await generateSignatureCertificate(proof, renderQuotePdf);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `certificat_signature_devis_${proof.snapshot.quote.quote_number || quoteId}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (err) {
            console.error('Signature certificate error:', err);
            toast.error("Le certificat n'a pas pu être créé. Réessayez.");
        } finally {
            setDownloading(false);
        }
    };

    return (
        <div className="border-t border-gray-100 dark:border-gray-800 pt-6 mt-6">
            <h4 className="text-sm font-medium text-gray-900 dark:text-white mb-2">Signature du client</h4>
            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-lg border border-gray-200 dark:border-gray-700 inline-block">
                <img src={signature} alt="Signature Client" className="h-24 object-contain" />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                    Signé le {formatDate(signedAt)}
                </p>
            </div>
            {proofState === 'ready' && (
                <div className="mt-3">
                    <button
                        type="button"
                        onClick={download}
                        disabled={downloading}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg disabled:opacity-60"
                    >
                        {downloading
                            ? <Loader2 className="w-4 h-4 animate-spin" />
                            : <ShieldCheck className="w-4 h-4 text-green-600" />}
                        Télécharger le certificat de signature
                    </button>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">
                        Date, mention, appareil et empreinte, suivis du devis signé. À archiver en cas de contestation.
                    </p>
                </div>
            )}
            {proofState === 'none' && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                    Pas de certificat pour ce devis : il a été signé avant l&apos;ajout de cette fonction.
                </p>
            )}
        </div>
    );
};

export default SignatureCard;
