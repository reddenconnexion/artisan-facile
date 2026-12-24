import { useEffect, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { isShowingSavedCopy } from '../utils/savedCopy';

const DELAY_MS = 1500;

/**
 * Réseau lent : l'écran montre la dernière copie gardée sur le téléphone
 * pendant que les données à jour arrivent. On le dit, pour qu'un montant pas
 * encore rafraîchi ne passe pas pour le bon.
 */
const StaleDataNotice = () => {
    const waiting = useIsFetching({ predicate: isShowingSavedCopy }) > 0;
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const t = setTimeout(() => setVisible(waiting), waiting ? DELAY_MS : 0);
        return () => clearTimeout(t);
    }, [waiting]);

    if (!waiting || !visible) return null;
    return (
        <div role="status" className="fixed top-2 left-1/2 -translate-x-1/2 z-[55] flex items-center gap-2 whitespace-nowrap rounded-full bg-gray-900/90 px-3 py-1.5 text-xs font-semibold text-white shadow-lg pointer-events-none">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Réseau lent : mise à jour en cours…
        </div>
    );
};

export default StaleDataNotice;
