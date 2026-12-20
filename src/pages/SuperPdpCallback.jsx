// Retour de SUPER PDP après l'autorisation : on termine la connexion côté
// serveur (échange du code), puis on revient aux réglages.
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, CheckCircle, XCircle } from 'lucide-react';
import { superpdpConnect } from '../utils/superpdpClient';
import { useSuperPdpConnection } from '../hooks/useSuperPdpConnection';

const SuperPdpCallback = () => {
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const { refresh } = useSuperPdpConnection();
    const [state, setState] = useState(() => (params.get('error')
        ? { phase: 'error', message: params.get('error_description') || 'Connexion annulée sur SUPER PDP.' }
        : { phase: 'working', message: null }));
    const started = useRef(false);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        if (params.get('error')) return;
        superpdpConnect('callback', { code: params.get('code'), state: params.get('state') })
            .then(async (res) => {
                await refresh();
                const note = res?.directory && !res.directory.ok
                    ? " Votre inscription à l'annuaire n'a pas pu être faite (souvent parce qu'une autre plateforme vous y a déjà inscrit) : vos envois fonctionnent, la réception sera activée dès que ce sera réglé."
                    : '';
                setState({ phase: 'done', message: `Entreprise connectée : ${res?.company_name || 'SUPER PDP'}.${note}` });
                setTimeout(() => navigate('/app/settings', { replace: true }), note ? 6000 : 2000);
            })
            .catch((err) => setState({ phase: 'error', message: err.message }));
    }, [params, navigate, refresh]);

    return (
        <div className="max-w-lg mx-auto mt-16 p-8 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 text-center space-y-4">
            {state.phase === 'working' && (<><Loader2 className="w-8 h-8 mx-auto animate-spin text-indigo-600" /><p>Connexion à SUPER PDP en cours…</p></>)}
            {state.phase === 'done' && (<><CheckCircle className="w-8 h-8 mx-auto text-green-600" /><p>{state.message}</p></>)}
            {state.phase === 'error' && (
                <>
                    <XCircle className="w-8 h-8 mx-auto text-red-600" />
                    <p className="text-red-700">{state.message}</p>
                    <button type="button" onClick={() => navigate('/app/settings')} className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm">
                        Retour aux réglages
                    </button>
                </>
            )}
        </div>
    );
};

export default SuperPdpCallback;
