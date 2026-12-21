// Connexion de l'entreprise de l'artisan à SUPER PDP, la Plateforme Agréée
// d'Artisan Facile : factures électroniques vers les pros, e-reporting des
// ventes aux particuliers, réception des factures fournisseurs.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Send, CheckCircle, AlertTriangle, Loader2, Link2, RefreshCw, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { useSuperPdpConnection } from '../../hooks/useSuperPdpConnection';
import { usePlanLimits } from '../../hooks/usePlanLimits';
import SelfFilingGuide from './SelfFilingGuide';
import { superpdpConnect, superpdpSyncNow, VAT_REGIME_OPTIONS } from '../../utils/superpdpClient';

const fieldClass = 'block w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 text-sm';

const formatDateTime = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : null);

const SuperPdpSection = () => {
    const { connection, connected, loading, refresh } = useSuperPdpConnection();
    const { isPro, loading: planLoading } = usePlanLimits();
    const [busy, setBusy] = useState(null);
    const [vatNumber, setVatNumber] = useState(null);

    const run = async (key, fn, success) => {
        setBusy(key);
        try {
            await fn();
            if (success) toast.success(success);
            await refresh();
        } catch (err) {
            toast.error(err.message);
        } finally {
            setBusy(null);
        }
    };

    const startConnection = () => run('connect', async () => {
        const { url } = await superpdpConnect('start');
        window.location.assign(url);
    });

    const saveRegime = (vat_regime) => run('regime', () => superpdpConnect('settings', { vat_regime }), 'Régime de TVA enregistré.');
    const saveVatNumber = () => run('vat', () => superpdpConnect('settings', { seller_vat_number: vatNumber ?? '' }), 'N° de TVA enregistré.');
    const syncNow = () => run('sync', superpdpSyncNow, 'Synchronisation faite.');
    const disconnect = () => run('disconnect', () => superpdpConnect('disconnect'), 'Compte SUPER PDP déconnecté.');

    return (
        <div className="mt-8 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
            <div className="p-8">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1 flex items-center">
                    <Send className="w-5 h-5 mr-2 text-indigo-600" />
                    Facturation électronique et e-reporting
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                    Reliez votre entreprise à SUPER PDP, la Plateforme Agréée utilisée par Artisan Facile. Ensuite, chaque facture émise part
                    toute seule : en facture électronique vers vos clients pros, et en e-reporting pour vos clients particuliers
                    (obligatoire au 1er septembre 2027 pour les micro-entreprises). Les factures de vos fournisseurs arrivent dans
                    « Factures reçues ». Inclus dans la formule Pro.
                </p>

                {loading || planLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                ) : !isPro ? (
                    <div className="space-y-3 max-w-lg">
                        {connected && (
                            <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                                <span>Votre abonnement Pro a pris fin : vos factures ne partent plus vers SUPER PDP. Réabonnez-vous pour reprendre les envois.</span>
                            </div>
                        )}
                        <p className="text-sm text-gray-600 dark:text-gray-300">
                            Les ventes aux particuliers devront être déclarées en e-reporting à partir du 1er septembre 2027.
                            Vos factures sont déjà conformes : pour vos clients pros, vous pouvez les déposer vous-même, gratuitement (voir ci-dessous).
                            Avec la formule Pro, Artisan Facile s'en charge pour vous, automatiquement.
                        </p>
                        <Link
                            to="/app/subscription"
                            className="inline-flex px-4 py-2 bg-violet-600 text-white rounded-lg hover:bg-violet-700 font-medium text-sm items-center gap-2"
                        >
                            <Crown className="w-4 h-4" />
                            Passer à la formule Pro
                        </Link>
                        <SelfFilingGuide />
                    </div>
                ) : !connected ? (
                    <div className="space-y-3 max-w-lg">
                        {connection?.status === 'error' && (
                            <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                                <span>La connexion à SUPER PDP a expiré ou a été retirée. Reconnectez votre compte pour reprendre les envois.</span>
                            </div>
                        )}
                        <p className="text-sm text-gray-600 dark:text-gray-300">
                            Vous allez être redirigé vers SUPER PDP pour créer votre accès (gratuit) et autoriser Artisan Facile.
                            Votre SIRET doit être renseigné dans « Mon entreprise ».
                        </p>
                        <button
                            type="button"
                            onClick={startConnection}
                            disabled={busy === 'connect'}
                            className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 font-medium text-sm transition-colors flex items-center gap-2"
                        >
                            {busy === 'connect' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                            Connecter mon entreprise à SUPER PDP
                        </button>
                    </div>
                ) : (
                    <div className="space-y-4 max-w-lg">
                        <div className="flex items-center gap-2 text-sm text-green-700 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800/40 rounded-lg px-3 py-2">
                            <CheckCircle className="w-4 h-4 flex-shrink-0" />
                            <span>
                                Connecté : {connection.company_name || 'votre entreprise'}
                                {connection.company_number ? ` (SIREN ${connection.company_number})` : ''}
                                {connection.env === 'sandbox' ? ' — bac à sable' : ''}
                            </span>
                        </div>
                        {connection.last_error && (
                            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{connection.last_error}</p>
                        )}

                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Régime de TVA</label>
                            <select
                                value={connection.vat_regime || ''}
                                onChange={(e) => saveRegime(e.target.value)}
                                disabled={busy === 'regime'}
                                className={fieldClass}
                            >
                                <option value="" disabled>Choisissez votre régime</option>
                                {VAT_REGIME_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                            <p className="text-xs text-gray-500 mt-1">Il fixe le rythme des déclarations e-reporting (tous les 2 mois en franchise).</p>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">N° de TVA intracommunautaire (facultatif)</label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={vatNumber ?? connection.seller_vat_number ?? ''}
                                    onChange={(e) => setVatNumber(e.target.value)}
                                    placeholder="FR00123456789"
                                    className={fieldClass}
                                />
                                <button
                                    type="button"
                                    onClick={saveVatNumber}
                                    disabled={busy === 'vat' || vatNumber === null}
                                    className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 text-sm"
                                >
                                    Enregistrer
                                </button>
                            </div>
                            <p className="text-xs text-gray-500 mt-1">Sans numéro, votre SIREN est utilisé (cas des micro-entreprises en franchise).</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                                type="button"
                                onClick={syncNow}
                                disabled={busy === 'sync'}
                                className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 text-sm flex items-center gap-2"
                            >
                                <RefreshCw className={`w-4 h-4 ${busy === 'sync' ? 'animate-spin' : ''}`} />
                                Synchroniser maintenant
                            </button>
                            <button
                                type="button"
                                onClick={disconnect}
                                disabled={busy === 'disconnect'}
                                className="px-3 py-2 bg-white dark:bg-gray-900 border border-red-200 dark:border-red-800/40 text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-50 text-sm"
                            >
                                Déconnecter
                            </button>
                            {connection.last_synced_at && (
                                <span className="text-xs text-gray-500">Dernière synchro : {formatDateTime(connection.last_synced_at)}</span>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default SuperPdpSection;
