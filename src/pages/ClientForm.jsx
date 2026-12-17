import { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { ArrowLeft, Save, Globe, MapPin, Navigation, History, Users, FileText, Palette, Mail, Phone, MessageSquare, Calendar, Trash2, Sparkles, FilePlus, Zap, ExternalLink, Trash, Tags, Loader2, RefreshCw, Ban, Copy, CheckCircle, Clock } from 'lucide-react';
import { toastError } from '../utils/supabaseErrorHandler';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { toast } from 'sonner';
// import { useVoice } from '../hooks/useVoice'; // Removed direct hook usage
import SmartVoiceModal from '../components/SmartVoiceModal';
import ClientHistory from '../components/ClientHistory';
import ClientContacts from '../components/ClientContacts';
import ClientReferences from '../components/ClientReferences';
import ClientStats from '../components/ClientStats';
import { Input, Field, OverflowMenu } from '../components/ui';
import CivilityPicker from '../components/CivilityPicker';
import { parseClientBlock, parseClientSms } from '../utils/addressParser';
import { formatDate, formatDateTime } from '../utils/format';
import ClientReviewsLeft from '../components/ClientReviewsLeft';
import AcquisitionSourcePicker from '../components/AcquisitionSourcePicker';
import { normalizeAcquisitionSource, isMissingAcquisitionColumn } from '../utils/acquisitionSource';

// ProjectPhotos pulls in react-zoom-pan-pinch + react-easy-crop + heavy
// canvas compositing logic (~80 KB). Only edit-mode users with photos
// actually need it, so we ship it as a separate chunk loaded on demand.
const ProjectPhotos = lazy(() => import('../components/ProjectPhotos'));

const ProjectPhotosFallback = () => (
    <div className="flex items-center justify-center py-8 text-gray-400 text-sm gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Chargement de la galerie photos…
    </div>
);

// ── Plans électriques d'un client ────────────────────────────────────────────
const ClientPlans = ({ clientId, clientName }) => {
    const navigate = useNavigate();
    const confirm = useConfirm();
    const [plans, setPlans] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchPlans = async () => {
        setLoading(true);
        const { data } = await supabase
            .from('client_plans')
            .select('id, name, thumbnail, created_at, updated_at')
            .eq('client_id', clientId)
            .order('updated_at', { ascending: false });
        setPlans(data || []);
        setLoading(false);
    };

    useEffect(() => { fetchPlans(); }, [clientId]);

    const handleDelete = async (planId) => {
        const ok = await confirm({ title: 'Supprimer ce plan ?', message: 'Ce plan électrique sera définitivement supprimé.', confirmLabel: 'Supprimer', danger: true });
        if (!ok) return;
        await supabase.from('client_plans').delete().eq('id', planId);
        setPlans(prev => prev.filter(p => p.id !== planId));
    };

    if (loading) return <div className="text-sm text-gray-400 dark:text-gray-500 py-4 text-center">Chargement...</div>;

    return (
        <div>
            <div className="flex items-center justify-between mb-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">Plans électriques sauvegardés pour ce client.</p>
                <button
                    onClick={() => navigate(`/app/outils?client_id=${clientId}`)}
                    className="flex items-center gap-2 px-3 py-1.5 bg-yellow-500 text-black rounded-lg text-sm font-semibold hover:bg-yellow-400 transition-colors"
                >
                    <Zap className="w-4 h-4" />
                    Nouveau plan
                </button>
            </div>

            {plans.length === 0 ? (
                <div className="text-center py-10 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-2xl">
                    <Zap className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-2" />
                    <p className="text-sm text-gray-400 dark:text-gray-500">Aucun plan sauvegardé pour ce client.</p>
                    <button
                        onClick={() => navigate(`/app/outils?client_id=${clientId}`)}
                        className="mt-3 text-sm text-yellow-600 font-medium hover:underline"
                    >
                        Créer le premier plan →
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {plans.map(plan => (
                        <div key={plan.id} className="border border-gray-200 dark:border-gray-700 rounded-2xl overflow-hidden hover:shadow-md transition-shadow group">
                            {/* Miniature */}
                            <div className="h-36 bg-gray-900 relative overflow-hidden">
                                {plan.thumbnail ? (
                                    <img src={plan.thumbnail} alt={plan.name} className="w-full h-full object-cover" />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                        <Zap className="w-10 h-10 text-yellow-500/40" />
                                    </div>
                                )}
                                {/* Overlay actions */}
                                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                                    <button
                                        onClick={() => navigate(`/app/outils?plan_id=${plan.id}`)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-yellow-500 text-black rounded-lg text-xs font-bold hover:bg-yellow-400"
                                    >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                        Ouvrir
                                    </button>
                                    <button
                                        onClick={() => handleDelete(plan.id)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-500"
                                    >
                                        <Trash className="w-3.5 h-3.5" />
                                        Supprimer
                                    </button>
                                </div>
                            </div>
                            {/* Infos */}
                            <div className="p-3 bg-white dark:bg-gray-900">
                                <p className="font-semibold text-gray-800 dark:text-gray-100 text-sm truncate">{plan.name}</p>
                                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                                    Modifié le {formatDateTime(plan.updated_at, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                </p>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// ── Étiquettes de tableau d'un client ────────────────────────────────────────
const ClientEtiquettes = ({ clientId }) => {
    const navigate = useNavigate();
    const confirm = useConfirm();
    const [sets, setSets] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        supabase
            .from('client_etiquettes')
            .select('id, name, data, updated_at')
            .eq('client_id', clientId)
            .order('updated_at', { ascending: false })
            .then(({ data }) => {
                if (cancelled) return;
                setSets(data || []);
                setLoading(false);
            });
        return () => { cancelled = true; };
    }, [clientId]);

    const handleDelete = async (setId) => {
        const ok = await confirm({ title: 'Supprimer ces étiquettes ?', message: 'Ce jeu d\'étiquettes sera définitivement supprimé.', confirmLabel: 'Supprimer', danger: true });
        if (!ok) return;
        const { error } = await supabase.from('client_etiquettes').delete().eq('id', setId);
        if (error) { toastError(error); return; }
        setSets(prev => prev.filter(s => s.id !== setId));
    };

    const createNew = () => navigate(`/app/etiquettes-tableau?client_id=${clientId}`);

    if (loading) return <div className="text-sm text-gray-400 dark:text-gray-500 py-4 text-center">Chargement...</div>;

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">Étiquettes de tableau électrique de ce client.</p>
                <button
                    onClick={createNew}
                    className="flex items-center gap-2 px-3 py-1.5 bg-amber-500 text-white rounded-lg text-sm font-semibold hover:bg-amber-600 transition-colors"
                >
                    <Tags className="w-4 h-4" />
                    Nouvelles étiquettes
                </button>
            </div>

            {sets.length === 0 ? (
                <div className="text-center py-10 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-2xl">
                    <Tags className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-2" />
                    <p className="text-sm text-gray-400 dark:text-gray-500">Aucune étiquette enregistrée pour ce client.</p>
                    <button onClick={createNew} className="mt-3 text-sm text-amber-600 font-medium hover:underline">
                        Créer les étiquettes du tableau →
                    </button>
                </div>
            ) : (
                <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl overflow-hidden">
                    {sets.map(set => {
                        const count = (set.data?.circuits || []).filter(c => !c.isSpacer).length;
                        return (
                            <div key={set.id} className="flex items-center gap-3 p-3 bg-white dark:bg-gray-900">
                                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300">
                                    <Tags className="w-5 h-5" />
                                </div>
                                <button
                                    onClick={() => navigate(`/app/etiquettes-tableau?etiquettes_id=${set.id}`)}
                                    className="flex-1 min-w-0 text-left"
                                >
                                    <p className="font-semibold text-gray-800 dark:text-gray-100 text-sm truncate">{set.name}</p>
                                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                                        {count} circuit{count > 1 ? 's' : ''} · modifié le {formatDateTime(set.updated_at, { day: '2-digit', month: 'short', year: 'numeric' })}
                                    </p>
                                </button>
                                <button
                                    onClick={() => navigate(`/app/etiquettes-tableau?etiquettes_id=${set.id}`)}
                                    className="tap-target flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 text-white rounded-lg text-xs font-bold hover:bg-amber-600"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    Ouvrir
                                </button>
                                <button
                                    onClick={() => handleDelete(set.id)}
                                    className="tap-target flex items-center justify-center p-2 text-gray-400 hover:text-red-600 rounded-lg"
                                    title="Supprimer"
                                    aria-label="Supprimer ces étiquettes"
                                >
                                    <Trash className="w-4 h-4" />
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

/* ─── Gestion du lien portail client ───────────────────────────────────────── */
const PortalTokenManager = ({ clientId, token, expiresAt, revoked, onUpdate }) => {
    const confirm = useConfirm();
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);

    if (!token) return null;

    const url = `${window.location.origin}/p/${token}`;
    const isExpired = expiresAt && new Date(expiresAt) < new Date();
    const daysLeft = expiresAt
        ? Math.ceil((new Date(expiresAt) - new Date()) / (1000 * 60 * 60 * 24))
        : null;

    let statusBadge;
    if (revoked) {
        statusBadge = <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 bg-red-50 dark:bg-red-900/20 px-2 py-0.5 rounded-full"><Ban className="w-3 h-3" />Révoqué</span>;
    } else if (isExpired) {
        statusBadge = <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 bg-red-50 dark:bg-red-900/20 px-2 py-0.5 rounded-full"><Clock className="w-3 h-3" />Expiré</span>;
    } else if (daysLeft !== null && daysLeft <= 30) {
        statusBadge = <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 bg-amber-50 dark:bg-amber-900/20 px-2 py-0.5 rounded-full"><Clock className="w-3 h-3" />Expire dans {daysLeft}j</span>;
    } else {
        statusBadge = <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-600 bg-green-50 dark:bg-green-900/20 px-2 py-0.5 rounded-full"><CheckCircle className="w-3 h-3" />Actif</span>;
    }

    const expireText = expiresAt
        ? `jusqu'au ${formatDate(expiresAt, { day: 'numeric', month: 'long', year: 'numeric' })}`
        : 'sans expiration';

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Impossible de copier le lien');
        }
    };

    const handleRegenerate = async () => {
        const ok = await confirm({
            title: 'Régénérer le lien portail ?',
            message: 'L\'ancien lien deviendra immédiatement invalide. Vous devrez renvoyer le nouveau lien à votre client.',
            confirmLabel: 'Régénérer',
        });
        if (!ok) return;
        setBusy(true);
        const { data, error } = await supabase.rpc('regenerate_client_portal_token', { p_client_id: clientId });
        setBusy(false);
        if (error || !data?.success) {
            return toastError(error || data, 'Impossible de régénérer le lien.');
        }
        toast.success('Nouveau lien portail généré.', { description: `Valide ${expireText.replace("jusqu'au", "jusqu'au ").includes('sans') ? '1 an' : 'à nouveau 1 an'}.` });
        onUpdate({ portal_token: data.token, portal_token_expires_at: data.expires_at, portal_token_revoked: false });
    };

    const handleRevoke = async () => {
        const ok = await confirm({
            title: 'Révoquer le lien portail ?',
            message: 'Le lien deviendra immédiatement invalide. Le client n\'aura plus accès à son espace tant que vous ne régénérerez pas un nouveau lien.',
            confirmLabel: 'Révoquer',
            danger: true,
        });
        if (!ok) return;
        setBusy(true);
        const { data, error } = await supabase.rpc('revoke_client_portal_token', { p_client_id: clientId });
        setBusy(false);
        if (error || !data?.success) {
            return toastError(error || data, 'Impossible de révoquer le lien.');
        }
        toast.success('Lien portail révoqué.');
        onUpdate({ portal_token_revoked: true });
    };

    return (
        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800/40 rounded-2xl p-4 mb-6">
            <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
                <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-blue-600" />
                    <span className="font-semibold text-sm text-blue-900">Espace client partagé</span>
                    {statusBadge}
                </div>
                <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
                >
                    <ExternalLink className="w-3 h-3" />
                    Ouvrir
                </a>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-blue-100 dark:border-blue-800/40 rounded-lg px-3 py-2 flex items-center gap-2 mb-3">
                <input
                    readOnly
                    value={url}
                    onClick={(e) => e.target.select()}
                    className="flex-1 min-w-0 text-xs font-mono text-gray-700 dark:text-gray-300 bg-transparent border-0 focus:outline-none truncate"
                />
                <button
                    type="button"
                    onClick={handleCopy}
                    className={`p-1.5 rounded-md transition-colors flex-shrink-0 ${copied ? 'text-green-600 bg-green-50 dark:bg-green-900/20' : 'text-gray-400 dark:text-gray-500 hover:text-blue-600 hover:bg-blue-50'}`}
                    title="Copier le lien"
                >
                    {copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
            </div>

            <p className="text-xs text-blue-700 mb-3">
                {revoked
                    ? 'Ce lien a été révoqué — régénérez-en un nouveau pour redonner l\'accès au client.'
                    : isExpired
                        ? 'Ce lien est expiré — régénérez-en un nouveau pour redonner l\'accès au client.'
                        : `Lien valide ${expireText}. Partagez-le par email ou SMS avec votre client.`}
            </p>

            <div className="flex items-center gap-2 flex-wrap">
                <button
                    type="button"
                    onClick={handleRegenerate}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 bg-white dark:bg-gray-900 border border-blue-200 dark:border-blue-800/40 hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    {revoked || isExpired ? 'Générer un nouveau lien' : 'Régénérer'}
                </button>
                {!revoked && !isExpired && (
                    <button
                        type="button"
                        onClick={handleRevoke}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 bg-white dark:bg-gray-900 border border-red-200 dark:border-red-800/40 hover:bg-red-50 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                    >
                        <Ban className="w-3.5 h-3.5" />
                        Révoquer
                    </button>
                )}
            </div>
        </div>
    );
};

const ClientForm = () => {
    const navigate = useNavigate();
    const { id } = useParams();
    const location = useLocation();
    const { user } = useAuth();
    const isEditing = !!id && id !== 'new';
    const confirm = useConfirm();
    const [loading, setLoading] = useState(false);

    // const { isListening, transcript, startListening, stopListening, resetTranscript } = useVoice(); // Removed
    // location.state.tab : retour direct sur un onglet (ex. depuis les étiquettes).
    // Un client existant s'ouvre sur son historique, la donnée la plus consultée ;
    // un nouveau client, sur le formulaire.
    const [activeTab, setActiveTab] = useState(() => location.state?.tab || (isEditing ? 'history' : 'info')); // 'history', 'info', 'plans', 'contacts', 'materials'
    const [showVoiceModal, setShowVoiceModal] = useState(false);
    // Pilote automatique : hors du formulaire (enregistré au clic), pour que
    // l'enregistrement de la fiche ne dépende pas de cette colonne.
    const [autopilotPaused, setAutopilotPaused] = useState(undefined);
    // Avis déjà laissés (null tant que la fiche n'est pas chargée).
    const [reviewsLeft, setReviewsLeft] = useState(null);

    const [formData, setFormData] = useState({
        civility: '',
        name: '',
        email: '',
        phone: '',
        address: '',
        postal_code: '',
        city: '',
        notes: '',
        status: 'lead',
        type: 'individual',
        acquisition_source: null,
        siren: '',
        tva_intracom: '',
        portal_token: null,
        portal_token_expires_at: null,
        portal_token_revoked: false,
        contacts: []
    });

    // Handle Voice Data from Navigation
    useEffect(() => {
        if (location.state?.voiceData) {
            const { name, email, phone, address } = location.state.voiceData;
            setFormData(prev => ({
                ...prev,
                name: name || prev.name,
                email: email || prev.email,
                phone: phone || prev.phone,
                address: address || prev.address
            }));
            // Clear state
            window.history.replaceState({}, document.title);
        }
    }, [location.state]);

    // Handle Voice Result from Smart Modal
    const handleVoiceResult = (data) => {
        setFormData(prev => ({
            ...prev,
            name: data.name || prev.name,
            // Only update if found to avoid erasing existing data accidentally?
            // Actually, if user dictates, they likely want to fill.
            // But let's be safe: override if non-empty.
            email: data.email || prev.email,
            phone: data.phone || prev.phone,
            address: data.address || prev.address,
            notes: data.notes ? (prev.notes ? prev.notes + '\n' + data.notes : data.notes) : prev.notes
        }));
    };

    useEffect(() => {
        if (isEditing && user) {
            fetchClient();
        }
    }, [id, user]);

    const fetchClient = async () => {
        try {
            const { data, error } = await supabase
                .from('clients')
                .select('*')
                .eq('id', id)
                .single();

            if (error) throw error;
            if (data) {
                setFormData({
                    civility: data.civility || '',
                    name: data.name,
                    email: data.email || '',
                    phone: data.phone || '',
                    address: data.address || '',
                    postal_code: data.postal_code || '',
                    city: data.city || '',
                    notes: data.notes || '',
                    status: data.status || 'lead',
                    portal_token: data.portal_token,
                    portal_token_expires_at: data.portal_token_expires_at || null,
                    portal_token_revoked: data.portal_token_revoked || false,
                    type: data.type || 'professional',
                    acquisition_source: normalizeAcquisitionSource(data.acquisition_source),
                    siren: data.siren || '',
                    tva_intracom: data.tva_intracom || '',
                    contacts: data.contacts || []
                });
                setAutopilotPaused(data.autopilot_paused);
                setReviewsLeft(Array.isArray(data.reviews_left) ? data.reviews_left : []);
            }
        } catch (error) {
            toast.error('Erreur lors du chargement du client');
            console.error('Error fetching client:', error);
            navigate('/app/clients');
        }
    };

    const handleContactAction = async (type, value) => {
        if (!value) {
            toast.error(`Aucun ${type === 'email' ? 'email' : 'numéro'} défini`);
            return;
        }

        if (isEditing) {
            try {
                const { error } = await supabase.from('client_interactions').insert([{
                    user_id: user.id,
                    client_id: id,
                    type: type,
                    date: new Date(),
                    details: 'Action depuis fiche client'
                }]);

                if (!error && (type === 'call' || type === 'sms')) {
                    toast.success('Interaction enregistrée');
                }
            } catch (err) {
                console.error('Log interaction error', err);
            }
        }

        if (type === 'email') {
            window.location.href = `mailto:${value}`;
        } else if (type === 'call') {
            window.location.href = `tel:${value}`;
        } else if (type === 'sms') {
            window.location.href = `sms:${value}`;
        }
    };

    const handleDelete = async () => {
        const ok = await confirm({ title: 'Supprimer ce client', message: 'Toutes les données associées seront supprimées. Cette action est irréversible.', confirmLabel: 'Supprimer', danger: true });
        if (!ok) return;

        try {
            const { error } = await supabase
                .from('clients')
                .delete()
                .eq('id', id);

            if (error) throw error;
            toast.success('Client supprimé avec succès');
            navigate('/app/clients');
        } catch (error) {
            console.error('Error deleting client:', error);
            toast.error('Erreur lors de la suppression du client');
        }
    };

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    // Code postal complet (5 chiffres) → ville pré-remplie si une seule commune
    // correspond et que la ville est encore vide (API publique geo.api.gouv.fr).
    useEffect(() => {
        const cp = formData.postal_code;
        if (!/^\d{5}$/.test(cp) || formData.city) return;
        const controller = new AbortController();
        fetch(`https://geo.api.gouv.fr/communes?codePostal=${cp}&fields=nom`, { signal: controller.signal })
            .then(r => (r.ok ? r.json() : []))
            .then(list => {
                if (Array.isArray(list) && list.length === 1) {
                    setFormData(prev => (prev.postal_code === cp && !prev.city ? { ...prev, city: list[0].nom } : prev));
                }
            })
            .catch(() => {});
        return () => controller.abort();
    }, [formData.postal_code, formData.city]);

    // Collage intelligent (champs « Nom » et « Adresse ») : un bloc complet
    // collé depuis un SMS (« Jean Dupont 13 rue X 33230 Ville 06 12 34 56 78
    // jean@mail.fr », sur une ou plusieurs lignes) est réparti entre nom, rue,
    // code postal, ville, téléphone et email. Sans rien d'exploitable détecté,
    // le collage reste normal. Les champs déjà saisis ne sont jamais écrasés.
    const handleAddressPaste = (e) => {
        const parsed = parseClientBlock(e.clipboardData?.getData('text'));
        if (!parsed) return;
        e.preventDefault();
        setFormData(prev => ({
            ...prev,
            name: prev.name || parsed.name || '',
            address: parsed.address || prev.address,
            postal_code: parsed.postal_code || prev.postal_code,
            city: parsed.city || prev.city,
            phone: prev.phone || parsed.phone || '',
            email: prev.email || parsed.email || '',
        }));
        toast.success('Coordonnées du client réparties automatiquement');
    };

    // Champ dédié « SMS du client » (nouveau client) : le message est collé
    // tel quel, même rédigé en phrases, et les champs reconnus sont remplis
    // (en écrasant la saisie, l'action étant explicite). Le SMS est gardé dans
    // les notes internes pour conserver la demande du client.
    const [smsText, setSmsText] = useState('');
    const fillFromSms = (text) => {
        const parsed = parseClientSms(text);
        if (!parsed) {
            toast.error('Aucune coordonnée reconnue dans ce message');
            return;
        }
        const sms = text.trim();
        setFormData(prev => ({
            ...prev,
            name: parsed.name || prev.name,
            address: parsed.address || prev.address,
            postal_code: parsed.postal_code || prev.postal_code,
            city: parsed.city || prev.city,
            phone: parsed.phone || prev.phone,
            email: parsed.email || prev.email,
            notes: prev.notes.includes(sms) ? prev.notes : [prev.notes, `SMS du client :\n${sms}`].filter(Boolean).join('\n\n'),
        }));
        const found = [
            parsed.name && 'nom',
            parsed.address && 'adresse',
            (parsed.postal_code || parsed.city) && 'ville',
            parsed.phone && 'téléphone',
            parsed.email && 'email',
        ].filter(Boolean);
        toast.success(`Champs remplis : ${found.join(', ')}`);
    };

    // Contacts : sur une fiche existante, chaque ajout / modification /
    // suppression est enregistré tout de suite (seule la colonne `contacts`
    // est touchée). Sur un nouveau client, ils partent avec « Enregistrer ».
    const handleContactsChange = async (newContacts) => {
        setFormData(prev => ({ ...prev, contacts: newContacts }));
        if (!isEditing) return;
        try {
            const { data, error } = await supabase
                .from('clients')
                .update({ contacts: newContacts, updated_at: new Date() })
                .eq('id', id)
                .select('id');
            if (error) throw error;
            if (!data || data.length === 0) {
                throw new Error("L'enregistrement a échoué (client introuvable ou permissions insuffisantes).");
            }
        } catch (error) {
            toastError(error, "Contacts non enregistrés — appuyez sur « Enregistrer les contacts » pour réessayer");
            console.error('Error saving contacts:', error);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);

        try {
            const clientData = {
                ...formData,
                civility: formData.civility || null,
                acquisition_source: normalizeAcquisitionSource(formData.acquisition_source),
                user_id: user.id
            };

            const saveClient = async (payload) => {
                if (isEditing) {
                    // For updates, we don't need to resend user_id, and we should add updated_at
                    const { user_id, ...updateData } = payload;
                    const { data, error: updateError } = await supabase
                        .from('clients')
                        .update({ ...updateData, updated_at: new Date() })
                        .eq('id', id)
                        .select();

                    if (!updateError && (!data || data.length === 0)) {
                        throw new Error("L'enregistrement a échoué (client introuvable ou permissions insuffisantes).");
                    }
                    return updateError;
                }
                const { error: insertError } = await supabase
                    .from('clients')
                    .insert([payload])
                    .select();
                return insertError;
            };

            let error = await saveClient(clientData);
            // Base pas encore à jour (colonne « origine » absente) : la fiche
            // s'enregistre quand même, sans l'origine.
            if (isMissingAcquisitionColumn(error)) {
                const withoutSource = { ...clientData };
                delete withoutSource.acquisition_source;
                error = await saveClient(withoutSource);
            }

            if (error) throw error;

            toast.success(isEditing ? 'Client modifié avec succès' : 'Client créé avec succès');
            navigate('/app/clients');
        } catch (error) {
            toastError(error, 'Erreur lors de la sauvegarde');
            console.error('Error saving client:', error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div>
            <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4">
                <div className="flex items-center">
                    <button
                        onClick={() => navigate('/app/clients')}
                        className="mr-4 p-2 text-gray-400 dark:text-gray-500 hover:text-gray-600 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700"
                    >
                        <ArrowLeft className="w-6 h-6" />
                    </button>
                    {/* Fiche existante : le nom du client sert de titre (on arrive
                        ici pour le consulter bien plus souvent que pour le modifier). */}
                    <h1 className={`min-w-0 break-words ${isEditing && formData.name ? 'text-2xl sm:text-[34px] font-bold tracking-tight leading-tight text-gray-900 dark:text-white' : 'ios-title'}`}>
                        {isEditing ? (formData.name || 'Modifier le client') : 'Nouveau client'}
                    </h1>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {/* Création : l'assistant IA aide à remplir la fiche, on le garde
                        en vue. Fiche existante : il rejoint le menu « ⋯ ». */}
                    {!isEditing && (
                        <button
                            type="button"
                            onClick={() => setShowVoiceModal(true)}
                            className="flex items-center px-3 py-2 text-sm font-medium text-white bg-gradient-to-r from-indigo-500 to-purple-600 rounded-lg hover:from-indigo-600 hover:to-purple-700 shadow-sm"
                        >
                            <Sparkles className="w-4 h-4 mr-2" />
                            <span className="hidden sm:inline">IA Assistant</span>
                        </button>
                    )}
                    {isEditing && (
                        <button
                            type="button"
                            onClick={() => navigate('/app/devis/new', {
                                state: {
                                    client_id: id
                                }
                            })}
                            className="flex items-center px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 dark:bg-blue-900/20 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/40"
                        >
                            <FilePlus className="w-4 h-4 mr-2" />
                            <span>Créer devis</span>
                        </button>
                    )}
                    {isEditing && (
                        <button
                            type="button"
                            onClick={() => navigate('/app/agenda', {
                                state: {
                                    prefill: {
                                        client_id: id,
                                        client_name: formData.name,
                                        address: [formData.address, formData.postal_code, formData.city].filter(Boolean).join(', ')
                                    }
                                }
                            })}
                            className="flex items-center px-3 py-2 text-sm font-medium text-purple-700 bg-purple-50 dark:bg-purple-900/20 rounded-lg hover:bg-purple-100"
                        >
                            <Calendar className="w-4 h-4 mr-2" />
                            <span>RDV</span>
                        </button>
                    )}
                    {isEditing && (
                        <OverflowMenu
                            label="Plus d'actions"
                            items={[
                                {
                                    label: 'Assistant IA vocal',
                                    description: 'Dicter les infos du client pour compléter la fiche',
                                    icon: Sparkles,
                                    iconClassName: 'text-indigo-500',
                                    onClick: () => setShowVoiceModal(true),
                                },
                                { divider: true },
                                {
                                    label: 'Supprimer le client',
                                    icon: Trash2,
                                    danger: true,
                                    onClick: handleDelete,
                                },
                            ]}
                        />
                    )}
                </div>
            </div>

            {isEditing && <ClientStats clientId={id} onOpenHistory={() => setActiveTab('history')} />}

            {/* Onglets : l'historique d'abord (c'est lui qu'on consulte), puis la
                fiche et les plans. Contacts et matériaux, rarement utilisés,
                restent accessibles en fin de barre, en plus discret. */}
            <div className="flex items-end gap-4 mb-6 border-b border-gray-200 dark:border-gray-700 overflow-x-auto pb-0.5">
                {[
                    isEditing && { id: 'history', label: 'Historique', Icon: History },
                    { id: 'info', label: 'Informations', Icon: FileText },
                    isEditing && { id: 'plans', label: 'Plans & étiquettes', Icon: Zap, accent: 'yellow' },
                ].filter(Boolean).map(({ id: tabId, label, Icon, accent }) => (
                    <button
                        key={tabId}
                        type="button"
                        onClick={() => setActiveTab(tabId)}
                        className={`pb-2 px-1 text-sm font-medium transition-colors relative whitespace-nowrap flex-shrink-0 ${activeTab === tabId ? (accent === 'yellow' ? 'text-yellow-600' : 'text-blue-600') : 'text-gray-500 dark:text-gray-400 hover:text-gray-700'}`}
                    >
                        <div className="flex items-center gap-2">
                            <Icon className="w-4 h-4" />
                            {label}
                        </div>
                        {activeTab === tabId && <div className={`absolute bottom-0 left-0 w-full h-0.5 rounded-t-full ${accent === 'yellow' ? 'bg-yellow-500' : 'bg-ios'}`} />}
                    </button>
                ))}
                <div className="flex items-end gap-3 ml-auto pl-3 border-l border-gray-200 dark:border-gray-700 flex-shrink-0">
                    {[
                        { id: 'contacts', label: 'Contacts', Icon: Users },
                        isEditing && { id: 'materials', label: 'Matériaux', Icon: Palette },
                    ].filter(Boolean).map(({ id: tabId, label, Icon }) => (
                        <button
                            key={tabId}
                            type="button"
                            onClick={() => setActiveTab(tabId)}
                            className={`pb-2 px-1 text-xs transition-colors relative whitespace-nowrap flex-shrink-0 ${activeTab === tabId ? 'text-blue-600 font-medium' : 'text-gray-400 dark:text-gray-500 hover:text-gray-600'}`}
                        >
                            <div className="flex items-center gap-1.5">
                                <Icon className="w-3.5 h-3.5" />
                                {label}
                            </div>
                            {activeTab === tabId && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-ios rounded-t-full" />}
                        </button>
                    ))}
                </div>
            </div>

            {activeTab === 'info' && (
                <>
                    {isEditing && formData.portal_token && (
                        <PortalTokenManager
                            clientId={parseInt(id, 10)}
                            token={formData.portal_token}
                            expiresAt={formData.portal_token_expires_at}
                            revoked={formData.portal_token_revoked}
                            onUpdate={(updates) => setFormData(prev => ({ ...prev, ...updates }))}
                        />
                    )}
                <form onSubmit={handleSubmit} className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6 space-y-6">
                    {!isEditing && (
                        <div className="rounded-xl border border-blue-100 dark:border-blue-900/50 bg-blue-50/60 dark:bg-blue-900/10 p-4">
                            <label htmlFor="client-sms" className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                <MessageSquare className="w-4 h-4 text-blue-600" />
                                SMS du client
                            </label>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                                Collez le message en entier : nom, adresse, code postal, ville, téléphone et email sont remplis automatiquement.
                            </p>
                            <Input
                                as="textarea"
                                id="client-sms"
                                rows={3}
                                placeholder="Ex : Bonjour, je suis Jean Dupont, 13 rue du Port 33230 Coutras, 06 12 34 56 78. Plus de courant dans la cuisine…"
                                value={smsText}
                                onChange={(e) => setSmsText(e.target.value)}
                                onPaste={(e) => {
                                    const pasted = e.clipboardData?.getData('text');
                                    // Champ vide : le collage est le SMS complet, on remplit
                                    // directement sans attendre le bouton.
                                    if (pasted && !smsText.trim()) fillFromSms(pasted);
                                }}
                            />
                            <div className="flex justify-end mt-2">
                                <button
                                    type="button"
                                    onClick={() => fillFromSms(smsText)}
                                    disabled={!smsText.trim()}
                                    className="flex items-center px-3 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <Sparkles className="w-4 h-4 mr-2" />
                                    Remplir les champs
                                </button>
                            </div>
                        </div>
                    )}
                    <div>
                        <div className="mb-3">
                            <span id="civility-label" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                Civilité
                            </span>
                            <CivilityPicker
                                value={formData.civility}
                                onChange={(civility) => setFormData(prev => ({ ...prev, civility }))}
                            />
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                Pour la salutation des mails : « Bonjour Mme Lafitte ».
                            </p>
                        </div>
                        <div className="flex justify-between items-center mb-1">
                            <label htmlFor="name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                Nom complet / Entreprise *
                            </label>
                            <span className="text-xs text-gray-400 dark:text-gray-500 hidden sm:inline">
                                Collez le SMS du client : nom, adresse et téléphone se répartissent seuls
                            </span>
                        </div>
                        <Input
                            type="text"
                            id="name"
                            name="name"
                            required
                            autoFocus={!isEditing}
                            placeholder="Ex : Jean Martin — ou collez le message du client"
                            value={formData.name}
                            onChange={handleChange}
                            onPaste={handleAddressPaste}
                        />
                        <div className="mt-3">
                            <label htmlFor="type" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                Type de client
                            </label>
                            <select
                                id="type"
                                name="type"
                                className="block w-full sm:w-64 px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-ios focus:border-ios"
                                value={formData.type}
                                onChange={handleChange}
                            >
                                <option value="individual">Particulier</option>
                                <option value="professional">Professionnel / Entreprise</option>
                            </select>
                        </div>
                    </div>

                    {formData.type === 'professional' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <Field label="SIREN (9 chiffres)" htmlFor="siren">
                                <Input
                                    type="text"
                                    inputMode="numeric"
                                    id="siren"
                                    name="siren"
                                    maxLength={9}
                                    placeholder="Ex: 123456789"
                                    value={formData.siren}
                                    onChange={(e) => {
                                        const val = e.target.value.replace(/\D/g, '').slice(0, 9);
                                        setFormData(prev => ({ ...prev, siren: val }));
                                    }}
                                />
                            </Field>
                            <Field label="Numéro de TVA Intracom." htmlFor="tva_intracom">
                                <Input
                                    type="text"
                                    id="tva_intracom"
                                    name="tva_intracom"
                                    placeholder="Ex: FR00123456789"
                                    value={formData.tva_intracom}
                                    onChange={(e) => setFormData(prev => ({ ...prev, tva_intracom: e.target.value.toUpperCase() }))}
                                />
                            </Field>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                            <div className="flex justify-between items-center mb-1">
                                <div className="flex items-center gap-2">
                                    <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                        Email
                                    </label>
                                    {isEditing && formData.email && (
                                        <button
                                            type="button"
                                            onClick={() => handleContactAction('email', formData.email)}
                                            className="p-2.5 -m-1.5 text-blue-600 hover:bg-blue-50 rounded-full"
                                            title="Envoyer un email"
                                        >
                                            <Mail className="w-4 h-4" />
                                        </button>
                                    )}
                                </div>
                            </div>
                            <Input
                                type="email"
                                inputMode="email"
                                autoComplete="email"
                                id="email"
                                name="email"
                                value={formData.email}
                                onChange={handleChange}
                            />
                        </div>
                        <div>
                            <div className="flex justify-between items-center mb-1">
                                <div className="flex items-center gap-2">
                                    <label htmlFor="phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                        Téléphone
                                    </label>
                                    {isEditing && formData.phone && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => handleContactAction('call', formData.phone)}
                                                className="p-2.5 -m-1.5 text-green-600 hover:bg-green-50 rounded-full"
                                                title="Appeler"
                                            >
                                                <Phone className="w-4 h-4" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleContactAction('sms', formData.phone)}
                                                className="p-2.5 -m-1.5 text-blue-600 hover:bg-blue-50 rounded-full"
                                                title="Envoyer un SMS"
                                            >
                                                <MessageSquare className="w-4 h-4" />
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                            <Input
                                type="tel"
                                inputMode="tel"
                                autoComplete="tel"
                                id="phone"
                                name="phone"
                                value={formData.phone}
                                onChange={handleChange}
                            />
                        </div>
                    </div>

                    <div>
                        <div className="flex justify-between items-center mb-1">
                            <label htmlFor="address" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                Adresse
                            </label>
                            <div className="flex items-center gap-2">
                                {(formData.address || formData.postal_code || formData.city) && (
                                    <>
                                        <a
                                            href={`https://www.waze.com/ul?q=${encodeURIComponent([formData.address, formData.postal_code, formData.city].filter(Boolean).join(' '))}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="p-2.5 -m-1.5 text-blue-500 hover:bg-blue-50 rounded-full"
                                            title="Ouvrir avec Waze"
                                        >
                                            <Navigation className="w-4 h-4" />
                                        </a>
                                        <a
                                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([formData.address, formData.postal_code, formData.city].filter(Boolean).join(' '))}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="p-2.5 -m-1.5 text-green-600 hover:bg-green-50 rounded-full"
                                            title="Ouvrir avec Google Maps"
                                        >
                                            <MapPin className="w-4 h-4" />
                                        </a>
                                    </>
                                )}
                            </div>
                        </div>
                        <Input
                            id="address"
                            name="address"
                            type="text"
                            autoComplete="street-address"
                            placeholder="N° et rue — ou collez l'adresse complète du SMS"
                            value={formData.address}
                            onChange={handleChange}
                            onPaste={handleAddressPaste}
                        />
                        <div className="grid grid-cols-3 gap-2 mt-2">
                            <div>
                                <Input
                                    name="postal_code"
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={5}
                                    autoComplete="postal-code"
                                    placeholder="Code postal"
                                    value={formData.postal_code}
                                    onChange={handleChange}
                                />
                            </div>
                            <div className="col-span-2">
                                <Input
                                    name="city"
                                    type="text"
                                    autoComplete="address-level2"
                                    placeholder="Ville"
                                    value={formData.city}
                                    onChange={handleChange}
                                />
                            </div>
                        </div>
                    </div>

                    <div>
                        <span id="acquisition-source-label" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Comment ce client vous a-t-il connu ?
                        </span>
                        <AcquisitionSourcePicker
                            value={formData.acquisition_source}
                            onChange={(acquisition_source) => setFormData(prev => ({ ...prev, acquisition_source }))}
                        />
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Un appui suffit. Vous verrez ensuite, sur la page Clients, quel canal vous rapporte le plus de chantiers signés.
                        </p>
                    </div>

                    {isEditing && typeof autopilotPaused === 'boolean' && (
                        <label className="flex items-start gap-3 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2.5 cursor-pointer">
                            <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4"
                                checked={!autopilotPaused}
                                onChange={async (e) => {
                                    const paused = !e.target.checked;
                                    setAutopilotPaused(paused);
                                    const { error } = await supabase.from('clients').update({ autopilot_paused: paused }).eq('id', id);
                                    if (error) {
                                        setAutopilotPaused(!paused);
                                        toast.error("Réglage non enregistré : " + error.message);
                                    } else {
                                        toast.success(paused ? "Ce client ne sera plus relancé automatiquement." : 'Relances automatiques réactivées pour ce client.');
                                    }
                                }}
                            />
                            <span>
                                <span className="block text-sm font-medium text-gray-700 dark:text-gray-300">Relances automatiques</span>
                                <span className="block text-xs text-gray-500 dark:text-gray-400">
                                    Avec le pilote automatique (Pro), l'appli peut relancer ce client pour ses devis, ses factures et un avis (Google, Facebook ou PagesJaunes). Décochez pour ne jamais le relancer.
                                </span>
                            </span>
                        </label>
                    )}

                    {isEditing && Array.isArray(reviewsLeft) && (
                        <ClientReviewsLeft key={id} clientId={id} initial={reviewsLeft} />
                    )}

                    <div>
                        <div className="flex justify-between items-center mb-1">
                            <label htmlFor="notes" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                Notes internes
                            </label>
                            <span className="text-xs text-gray-400 dark:text-gray-500 italic">Visible uniquement par vous</span>
                        </div>
                        <Input
                            as="textarea"
                            id="notes"
                            name="notes"
                            rows={2}
                            value={formData.notes}
                            onChange={handleChange}
                        />
                    </div>

                    <div className="sticky bottom-0 z-10 -mx-1 flex gap-3 justify-end px-1 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
                        <button
                            type="button"
                            onClick={() => navigate('/app/clients')}
                            className="tap-target px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800"
                        >
                            Annuler
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="tap-target flex flex-1 sm:flex-none items-center justify-center px-4 py-2 text-sm font-medium text-white bg-ios rounded-lg hover:bg-ios-dark disabled:opacity-50"
                        >
                            <Save className="w-4 h-4 mr-2" />
                            {loading ? 'Enregistrement...' : 'Enregistrer'}
                        </button>
                    </div>
                </form>
                </>
            )}

            {activeTab === 'contacts' && (
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6">
                    <ClientContacts
                        contacts={formData.contacts}
                        onChange={handleContactsChange}
                        saveHint={isEditing
                            ? 'Chaque changement est enregistré automatiquement.'
                            : 'Les contacts seront enregistrés avec la fiche client.'}
                    />
                    <div className="sticky bottom-0 z-10 flex justify-end pt-3 mt-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={loading}
                            className="tap-target flex flex-1 sm:flex-none items-center justify-center px-4 py-2 text-sm font-medium text-white bg-ios rounded-lg hover:bg-ios-dark disabled:opacity-50"
                        >
                            <Save className="w-4 h-4 mr-2" />
                            {loading ? 'Enregistrement...' : 'Enregistrer les contacts'}
                        </button>
                    </div>
                </div>
            )}

            {activeTab === 'materials' && isEditing && (
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6">
                    <ClientReferences clientId={id} />
                </div>
            )}

            {activeTab === 'history' && isEditing && (
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6">
                    <ClientHistory clientId={id} />
                </div>
            )}

            {activeTab === 'plans' && isEditing && (
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6">
                    <h3 className="font-semibold text-gray-900 dark:text-white mb-3">Plans électriques</h3>
                    <ClientPlans clientId={id} clientName={formData.name} />
                </div>
            )}

            {activeTab === 'plans' && isEditing && (
                <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 p-6">
                    <h3 className="font-semibold text-gray-900 dark:text-white mb-3">Étiquettes de tableau</h3>
                    <ClientEtiquettes clientId={id} />
                </div>
            )}

            {isEditing && (
                <Suspense fallback={<ProjectPhotosFallback />}>
                    <ProjectPhotos clientId={id} />
                </Suspense>
            )}

            <SmartVoiceModal
                isOpen={showVoiceModal}
                onClose={() => setShowVoiceModal(false)}
                onResult={handleVoiceResult}
                context="client"
            />
        </div>
    );
};

export default ClientForm;
