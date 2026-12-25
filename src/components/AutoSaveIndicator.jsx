import { useEffect, useState } from 'react';
import { Check, Loader2, Smartphone } from 'lucide-react';

const formatRelative = (date) => {
    const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
    if (seconds < 5) return "à l'instant";
    if (seconds < 60) return `il y a ${seconds}s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `il y a ${minutes} min`;
    return `à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};

/**
 * `localOnly` : gardé dans la mémoire du téléphone, pas encore dans la base.
 * Sur petit écran le libellé complet est masqué : la distinction doit donc
 * aussi se lire dans le texte court, sinon « Enregistré » ment.
 */
const AutoSaveIndicator = ({ lastSaved, saving = false, label = 'Brouillon sauvegardé', localOnly = false }) => {
    const [, setTick] = useState(0);

    useEffect(() => {
        if (!lastSaved) return undefined;
        const id = setInterval(() => setTick((t) => t + 1), 15_000);
        return () => clearInterval(id);
    }, [lastSaved]);

    if (saving) {
        return (
            <span
                className="inline-flex items-center gap-1.5 text-xs text-gray-500"
                aria-live="polite"
            >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="hidden min-[480px]:inline">Sauvegarde…</span>
            </span>
        );
    }

    if (!lastSaved) return null;

    const Icon = localOnly ? Smartphone : Check;

    return (
        <span
            className={`inline-flex items-center gap-1.5 text-xs ${localOnly ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600'}`}
            title={`${label} à ${lastSaved.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`}
            aria-live="polite"
        >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            {/* Sur téléphone, l'heure visible rassure : l'artisan n'a plus besoin
                de générer un PDF « pour garder » son travail (rapport du 19 déc.,
                un artisan mobile : 17 abandons, 4 PDF, 0 enregistrement). */}
            <span className="min-[480px]:hidden">{localOnly ? 'Sur ce téléphone' : 'Enregistré'} {lastSaved.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
            <span className="hidden min-[480px]:inline">{label} <span className="text-gray-400">{formatRelative(lastSaved)}</span></span>
        </span>
    );
};

export default AutoSaveIndicator;
