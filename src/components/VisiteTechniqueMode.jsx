import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useInvalidateCache } from '../hooks/useDataCache';
import { mergeAiPreferences } from '../utils/aiPreferences';
import { useConfirm } from '../context/ConfirmContext';
import { useUserProfile, usePriceLibrary } from '../hooks/useDataCache';
import { answeredPairs, buildSitePhotoPrompts } from '../utils/quoteMethod';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import { generateQuoteFromSiteVisit, extractSurveyFromVisit, summarizeVisitForQuote } from '../utils/aiService';
import { imageFileToBase64, compressImageFile } from '../utils/mediaConverters';
import { fetchStoredPhoto } from '../utils/storagePhoto';
import { photoPublicUrl, removeQueuedPhoto, savePhotos } from '../utils/photoOutbox';
import { useQueuedPhotos } from '../hooks/useQueuedPhotos';
import { transcribeBlob } from '../utils/transcribeAudio';
import { buildVisitRecord, buildClientPhotoRows, visitPhotoPath, visitAudioPath, visitReportNumber } from '../utils/visitArchive';
import { buildPredevisReport, findMissingEssentials } from '../utils/predevisReport';
import { getSurveyTemplate } from '../constants/surveyTemplates';
import {
    createEmptySurvey, buildSurveyText, hasSurveyContent, mergeSurveyFill, extractVisitIdentity, countSurveyValues,
} from '../utils/surveyText';
import { zonedTranscripts, photoFindings, zonedLine, keepPhotoNotes, untranscribedNotes } from '../utils/devisBrief';
import DevisBriefSheet from './DevisBriefSheet';
import SurveyForm from './SurveyForm';
import VisitQuestionsCard from './VisitQuestionsCard';
import VisiteExpressMode, { ExpressActionPad } from './VisiteExpressMode';
import LiveCameraSheet from './LiveCameraSheet';
import PhotoLightbox from './PhotoLightbox';
import { isInPageCameraSupported, openCameraStream, cameraErrorMessage } from '../utils/cameraCapture';
import { readAudioInput, rememberAudioInput, readCaptureStyle, rememberCaptureStyle } from '../utils/audioInput';
import { useVisitRecorder } from '../hooks/useVisitRecorder';
import {
    createCapture, addZoneChange, addCount, addVoice, removeVoice, addPhoto, addFlag,
    undoLast, reinsertEntry, hasCaptureContent, ensureSurveyZone, bumpSurveyCounter,
    buildTimelineLines, photoZones, rezoneVoice,
} from '../utils/visitCapture';
import { detectSpokenZone } from '../utils/spokenZone';
import { departureChecklist, toggleQuickValue, setContexteText, stopSpokenAliases } from '../utils/visitStops';
import VisitDepartureSheet from './VisitDepartureSheet';
import { surveyCompleteness } from '../utils/predevisReport';
import {
    loadVisitDraft, saveVisitDraft, clearVisitDraft, draftAgeLabel, draftPhotos, restoreDraftPhotos,
    draftVoiceNotes, restoreDraftVoiceNotes, draftFromVisitRecord, freshestDraft, isVisitToFinish,
} from '../utils/visitDraft';
import {
    formatDuration,
    fmtEur,
    PROCESSING_STEPS,
    PHASE_ORDER,
    CONFIDENCE_STYLES,
    CONFIDENCE_LABELS,
} from '../utils/siteVisitConfig';
import { toast } from 'sonner';
import {
    ArrowLeft, Mic, MicOff, Camera, Image as ImageIcon, Trash2,
    Loader2, CheckCircle2, AlertCircle, Sparkles, Clock, ChevronDown,
    X, TrendingUp, MapPin, AlignLeft, FilePlus, FileText, ChevronUp, Lightbulb,
    ClipboardList, History, Zap, Wand2,
} from 'lucide-react';

// Brouillon de visite exploitable retrouvé sur l'appareil, ou null.
const readPendingDraft = () => {
    const draft = loadVisitDraft();
    const usable = draft && (draft.clientName?.trim() || hasSurveyContent(draft.survey) || hasCaptureContent(draft.capture)
        || draft.photos?.length || draft.voiceNotes?.length || Object.keys(draft.transcripts || {}).length);
    return usable ? draft : null;
};

// Photos prêtes à l'emploi : identifiant stable pour que le fil de visite
// puisse les référencer (et les retirer en cas d'annulation).
const buildPhotos = (files) => Array.from(files).map((file, i) => ({
    id: `ph-${Date.now()}-${i}-${Math.round(Math.random() * 1e6)}`,
    file,
    preview: URL.createObjectURL(file),
    mediaType: file.type || 'image/jpeg',
}));

// Photo reprise d'un brouillon : le fichier local n'existe plus, on la
// recharge depuis le stockage quand l'analyse en a besoin.
const photoAsFile = async (photo) => {
    if (photo.file) return photo.file;
    const blob = await fetchStoredPhoto(photo.url);
    return new File([blob], photo.name || 'photo.jpg', { type: blob.type || 'image/jpeg' });
};

// Analyse des photos : quelques appels en parallèle, pas dix d'un coup (le
// serveur limite le débit) ni un par un (dix photos = plus d'une minute).
const PHOTO_ANALYSIS_CONCURRENCY = 3;
const runPool = async (items, worker, size) => {
    let next = 0;
    const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
        while (next < items.length) {
            const item = items[next];
            next += 1;
            await worker(item);
        }
    });
    await Promise.all(runners);
};

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Remet un élément à sa place d'origine (ou en fin de liste). */
const insertAt = (list, index, item) => {
    if (list.some(x => x.id === item.id)) return list;
    const at = index >= 0 && index <= list.length ? index : list.length;
    return [...list.slice(0, at), item, ...list.slice(at)];
};
// Délai pendant lequel une photo ou une dictée annulée peut être rétablie.
const UNDO_GRACE_MS = 5000;
const omitKey = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== String(key)));

// Horloge du fil de visite. Impure : appelée depuis les gestionnaires
// d'événements, jamais pendant le rendu.
const nowMs = () => Date.now();

// Horloge et identifiants : impurs, donc hors du composant.
const nowDate = () => new Date();
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const makeReportNumber = (date) => visitReportNumber(date, Date.now().toString().slice(-4));

// ── Component ──────────────────────────────────────────────────────────────

const VisiteTechniqueMode = ({ onBack, resumeVisitId = null }) => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const confirm = useConfirm();
    const { data: profile } = useUserProfile();
    const { data: priceLibrary } = usePriceLibrary();
    const { invalidateProfile } = useInvalidateCache();

    const [step, setStep] = useState('capture'); // 'capture' | 'processing' | 'result'
    const [mode, setMode] = useState('express'); // 'express' (visite en cours) | 'detail' (mise au propre)

    // Fil de la visite : ce qui s'est passé, dans l'ordre, pièce par pièce.
    const [capture, setCapture] = useState(createCapture);
    const [cameraStream, setCameraStream] = useState(null);
    const nativePhotoInputRef = useRef(null);

    // Client
    const [clientId, setClientId] = useState(null);
    const [clientName, setClientName] = useState('');
    const [clients, setClients] = useState([]);
    const [showClientList, setShowClientList] = useState(false);

    // Relevé details
    const [address, setAddress] = useState('');
    const [textNotes, setTextNotes] = useState('');

    // Media
    const [voiceNotes, setVoiceNotes] = useState([]);
    const [photos, setPhotos] = useState([]);
    // Visite reprise : une photo encore en attente s'affiche depuis le téléphone.
    const { srcOf } = useQueuedPhotos();

    // Processing & result
    const [activePhase, setActivePhase] = useState(null);
    const [result, setResult] = useState(null);
    const [savedReportId, setSavedReportId] = useState(null);
    // Entrées du dernier chiffrage : l'affinage (réponses aux questions de
    // l'IA) les réutilise sans retranscrire ni réanalyser les photos.
    const quoteInputsRef = useRef(null);
    const [refining, setRefining] = useState(false);
    const [error, setError] = useState(null);

    // Tips panel
    const [showTips, setShowTips] = useState(false);

    // Trame de relevé structurée (optionnelle), adaptée au métier du profil
    const surveyTemplate = getSurveyTemplate(profile?.trade);
    const [survey, setSurvey] = useState(createEmptySurvey);
    const [showSurvey, setShowSurvey] = useState(true);
    // Pré-remplissage de la trame par l'IA (voir runAutoFill) : true pendant
    // l'extraction, avec l'étape en cours pour l'affichage.
    const [extractingSurvey, setExtractingSurvey] = useState(false);
    const [fillStage, setFillStage] = useState('');
    const autoFillingRef = useRef(false);

    // Constats lus sur chaque photo : { [idPhoto]: texte }. Analysée une
    // fois, une photo sert au remplissage du relevé, au résumé et au
    // chiffrage sans repasser par l'IA vision.
    const [photoNotes, setPhotoNotes] = useState({});
    const photoNotesRef = useRef(photoNotes);
    useEffect(() => { photoNotesRef.current = photoNotes; }, [photoNotes]);

    // Résumé prêt pour devis, à coller dans le projet Claude de chiffrage.
    const [devisBrief, setDevisBrief] = useState('');
    const [briefOpen, setBriefOpen] = useState(false);
    const [briefLoading, setBriefLoading] = useState(false);

    const [voiceTranscripts, setVoiceTranscripts] = useState({}); // { [idNoteVocale]: texte }
    // Avancement de la transcription de chaque note : { [id]: { state, error, retryable } }
    const [voiceStatus, setVoiceStatus] = useState({});
    // Photo ouverte en grand (index dans `photos`) ; null = visionneuse fermée
    const [photoViewer, setPhotoViewer] = useState(null);
    // Rapport d'intervention qui archive cette visite, créé au premier compte rendu
    const [visitReportId, setVisitReportId] = useState(null);
    // Copie synchrone de visitReportId : deux enregistrements rapprochés ne
    // doivent jamais créer deux rapports pour la même visite.
    const visitReportIdRef = useRef(null);
    const visitDateRef = useRef(null);

    // Brouillon repéré au démarrage (visite interrompue)
    const [pendingDraft, setPendingDraft] = useState(readPendingDraft);

    const { isRecording, duration, startRecording, stopRecording, cancelRecording, isSupported } = useAudioRecorder();
    const galleryInputRef = useRef(null);
    const cameraInputRef = useRef(null);

    useEffect(() => {
        if (!user) return;
        supabase.from('clients')
            .select('id, name')
            .order('created_at', { ascending: false })
            .limit(100)
            .then(({ data }) => setClients(data || []));
    }, [user]);

    useEffect(() => {
        return () => {
            photos.forEach(p => p.preview && URL.revokeObjectURL(p.preview));
        };
    }, []);

    // ── Brouillon : une visite ne se perd pas ──────────────────────────────
    // Appel entrant, mise en veille, onglet recyclé par le téléphone : le
    // relevé saisi est relu au démarrage (voir readPendingDraft) et proposé
    // à la reprise ; il est réécrit à chaque modification.
    // Ce qui a déjà été mis à l'abri survit à une reprise : les photos
    // envoyées, l'audio pas encore transcrit, les notes déjà transcrites et
    // le rapport archivé. Le même brouillon part sur le téléphone et dans le
    // rapport de visite (voir saveVisit), pour finir au bureau.
    const buildDraft = () => ({
        clientId, clientName, address, textNotes, survey, capture,
        photos: draftPhotos(photos),
        voiceNotes: draftVoiceNotes(voiceNotes),
        transcripts: voiceTranscripts,
        photoNotes: keepPhotoNotes(photoNotes, photos.filter(p => p.path)),
        devisBrief,
        visitReportId,
        visitDate: visitDateRef.current ? visitDateRef.current.toISOString() : null,
    });
    const hasVisitContent = Boolean(clientName.trim() || address.trim() || textNotes.trim()
        || hasSurveyContent(survey) || hasCaptureContent(capture)
        || photos.some(p => p.path) || voiceNotes.some(n => n.dbId)
        || Object.values(voiceTranscripts).some(t => String(t ?? '').trim()));

    useEffect(() => {
        if (step !== 'capture') return undefined;
        if (!hasVisitContent) return undefined;
        const timer = setTimeout(() => saveVisitDraft(buildDraft()), 600);
        return () => clearTimeout(timer);
    }, [step, clientId, clientName, address, textNotes, survey, capture, photos, voiceNotes, voiceTranscripts, visitReportId, photoNotes, devisBrief]);

    // ── Visites à finir, enregistrées sur le serveur ───────────────────────
    // Commencée sur le téléphone, finie sur l'ordinateur du bureau : les
    // visites pas encore chiffrées sont proposées à la reprise, quel que soit
    // l'appareil. Une visite ouverte depuis la liste des rapports
    // (resumeVisitId) est reprise directement.
    const [remoteDrafts, setRemoteDrafts] = useState([]);
    const [remoteLoaded, setRemoteLoaded] = useState(false);
    const autoResumedRef = useRef(false);
    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        supabase.from('intervention_reports')
            .select('id, client_id, client_name, intervention_address, notes, photos, status, report_type, created_at, updated_at')
            .eq('report_type', 'site_visit')
            .eq('status', 'draft')
            .order('updated_at', { ascending: false })
            .limit(20)
            .then(({ data }) => {
                if (cancelled) return;
                const drafts = (data || []).map(draftFromVisitRecord).filter(Boolean);
                // Même visite que le brouillon du téléphone : on ne garde que
                // la version la plus récente, proposée une seule fois.
                setPendingDraft((local) => {
                    const twin = local?.visitReportId && drafts.find(d => d.visitReportId === local.visitReportId);
                    return twin ? freshestDraft(local, twin) : local;
                });
                setRemoteDrafts(drafts);
                setRemoteLoaded(true);
            }, () => {});
        // Brouillon du téléphone dont la visite a été chiffrée ou supprimée
        // depuis le bureau : le reprendre réécrirait par-dessus. On l'oublie.
        const localId = readPendingDraft()?.visitReportId;
        if (localId) {
            supabase.from('intervention_reports')
                .select('id, notes, status, report_type')
                .eq('id', localId)
                .maybeSingle()
                .then(({ data, error: fetchErr }) => {
                    if (cancelled || fetchErr) return;
                    if (!data || !isVisitToFinish(data)) {
                        clearVisitDraft();
                        setPendingDraft((d) => (d?.visitReportId === localId ? null : d));
                    }
                }, () => {});
        }
        return () => { cancelled = true; };
    }, [user]);

    const otherRemoteDrafts = remoteDrafts.filter(d =>
        d.visitReportId !== pendingDraft?.visitReportId && d.visitReportId !== visitReportId);

    const restoreDraft = (draft = pendingDraft) => {
        if (!draft) return;
        setClientId(draft.clientId ?? null);
        setClientName(draft.clientName || '');
        setAddress(draft.address || '');
        setTextNotes(draft.textNotes || '');
        if (draft.survey) setSurvey({ ...createEmptySurvey(), ...draft.survey });
        // Le fil revient sans ses médias : l'audio et les photos ne survivent
        // pas à la fermeture de l'onglet, le texte du déroulé si.
        if (draft.capture) setCapture({ ...createCapture(), ...draft.capture });
        // Photos déjà enregistrées et notes déjà transcrites : on les
        // retrouve.
        const restoredPhotos = restoreDraftPhotos(draft.photos);
        if (restoredPhotos.length) {
            setPhotos(restoredPhotos);
            uploadedPhotosRef.current = restoredPhotos.map(p => ({ url: p.url, path: p.path, name: p.name || 'photo.jpg' }));
        }
        if (draft.transcripts && typeof draft.transcripts === 'object') setVoiceTranscripts(draft.transcripts);
        if (draft.photoNotes && typeof draft.photoNotes === 'object') setPhotoNotes(draft.photoNotes);
        if (typeof draft.devisBrief === 'string') setDevisBrief(draft.devisBrief);
        if (draft.visitReportId) {
            setVisitReportId(draft.visitReportId);
            visitReportIdRef.current = draft.visitReportId;
        }
        // La visite garde sa date d'origine, même finie le lendemain au bureau.
        const visitDate = draft.visitDate ? new Date(draft.visitDate) : null;
        if (visitDate && !Number.isNaN(visitDate.getTime())) visitDateRef.current = visitDate;
        // Audio mis à l'abri avant la coupure : le Blob a disparu avec
        // l'onglet, mais le fichier est encore dans le stockage — on le
        // retélécharge pour relancer sa transcription si elle n'a pas abouti.
        const restoredVoiceNotes = restoreDraftVoiceNotes(draft.voiceNotes);
        let pendingRedownload = 0;
        if (restoredVoiceNotes.length) {
            setVoiceNotes(prev => [...prev, ...restoredVoiceNotes]);
            const stillPending = restoredVoiceNotes.filter(n => String(draft.transcripts?.[n.id] ?? '').trim() === '');
            pendingRedownload = stillPending.length;
            if (stillPending.length) redownloadAndRetry(stillPending);
        }
        setPendingDraft(null);
        setRemoteDrafts(prev => prev.filter(d => d.visitReportId !== draft.visitReportId));
        const parts = [
            restoredPhotos.length ? `${restoredPhotos.length} photo${restoredPhotos.length > 1 ? 's' : ''}` : '',
            pendingRedownload ? `${pendingRedownload} note${pendingRedownload > 1 ? 's' : ''} vocale${pendingRedownload > 1 ? 's' : ''} à retranscrire` : '',
        ].filter(Boolean);
        toast.success(parts.length ? `Relevé repris — ${parts.join(', ')} retrouvée(s)` : 'Relevé repris');
    };

    // « Repartir de zéro » oublie le brouillon du téléphone ; la visite déjà
    // enregistrée sur le serveur reste dans les rapports d'intervention.
    const discardDraft = () => {
        clearVisitDraft();
        setPendingDraft(null);
    };

    // Ouverture depuis un rapport de visite : reprise immédiate.
    useEffect(() => {
        if (!resumeVisitId || autoResumedRef.current || !remoteLoaded) return;
        autoResumedRef.current = true;
        const target = remoteDrafts.find(d => String(d.visitReportId) === String(resumeVisitId));
        if (!target) {
            toast.error('Cette visite est déjà chiffrée ou introuvable — elle reste consultable dans les rapports.');
            return;
        }
        const local = pendingDraft?.visitReportId === target.visitReportId ? pendingDraft : null;
        restoreDraft(freshestDraft(local, target));
    }, [resumeVisitId, remoteDrafts, remoteLoaded]);

    // ── Transcription au fil de la visite ──────────────────────────────────
    // Chaque segment part en transcription dès qu'il se ferme, pendant que
    // le micro continue. Tout transcrire d'un bloc à la fin obligeait à
    // garder l'écran allumé plusieurs minutes : dès que le téléphone se
    // verrouillait, les appels restants étaient perdus. Un seul appel à la
    // fois, dans l'ordre ; les échecs réessayables repartent au retour du
    // réseau ou d'un tap sur « Réessayer ».

    const voiceNotesRef = useRef(voiceNotes);
    useEffect(() => { voiceNotesRef.current = voiceNotes; }, [voiceNotes]);
    const voiceStatusRef = useRef(voiceStatus);
    useEffect(() => { voiceStatusRef.current = voiceStatus; }, [voiceStatus]);
    const voiceTranscriptsRef = useRef(voiceTranscripts);
    useEffect(() => { voiceTranscriptsRef.current = voiceTranscripts; }, [voiceTranscripts]);
    const transcribeQueueRef = useRef([]);
    const transcribingRef = useRef(false);
    // Rangement d'une dictée d'après le lieu annoncé (défini plus bas, avec
    // l'état de la visite) : la file de transcription l'appelle par cette ref.
    const routeDictationRef = useRef(null);

    /**
     * Met un segment audio à l'abri dans le bucket privé `visit-audio` et
     * crée sa ligne `voice_memos` avant même de tenter la transcription :
     * un onglet recyclé pendant l'appel de transcription ne doit plus faire
     * disparaître le seul exemplaire de l'audio. Best-effort — si la mise à
     * l'abri échoue (réseau coupé), la transcription est tentée quand même
     * avec le Blob en mémoire, comme avant.
     */
    const persistVoiceNote = useCallback(async (note) => {
        if (!user) return note;
        try {
            const bareType = note.mimeType.split(';')[0].trim() || 'audio/webm';
            const ext = bareType.includes('ogg') ? 'ogg' : bareType.includes('mp4') ? 'm4a' : 'webm';
            const path = visitAudioPath(user.id, note.id, ext);
            const { error: upErr } = await supabase.storage
                .from('visit-audio')
                .upload(path, note.blob, { contentType: bareType });
            if (upErr) throw upErr;
            const { data: memo, error: memoErr } = await supabase.from('voice_memos')
                .insert({
                    user_id: user.id,
                    source: 'visit_segment',
                    status: 'pending',
                    audio_path: path,
                    zone: note.zone || null,
                    duration_seconds: note.duration || null,
                    mime_type: note.mimeType,
                })
                .select('id')
                .single();
            if (memoErr) throw memoErr;
            const enriched = { ...note, dbId: memo.id, path };
            setVoiceNotes(prev => prev.map(n => (n.id === note.id ? enriched : n)));
            return enriched;
        } catch (err) {
            console.warn('Audio non mis à l\'abri — la transcription se poursuit sans filet :', err.message);
            return note;
        }
    }, [user]);

    /** Termine le suivi d'un segment persisté : transcrit, l'audio n'a plus de raison de rester. */
    const markVoiceNoteDone = (note) => {
        if (!note.dbId) return;
        supabase.from('voice_memos').update({ status: 'done', audio_path: null }).eq('id', note.dbId)
            .then(() => {}, () => {});
        if (note.path) supabase.storage.from('visit-audio').remove([note.path]).then(() => {}, () => {});
    };

    /** Échec définitif ou transitoire : l'audio reste en place pour une nouvelle tentative. */
    const markVoiceNoteFailed = (note) => {
        if (!note.dbId) return;
        supabase.from('voice_memos').update({ status: 'error' }).eq('id', note.dbId).then(() => {}, () => {});
    };

    const runTranscriptionQueue = useCallback(async () => {
        if (transcribingRef.current) return;
        transcribingRef.current = true;
        try {
            while (transcribeQueueRef.current.length) {
                const note = transcribeQueueRef.current.shift();
                // Note supprimée entre-temps : rien à transcrire.
                if (!voiceNotesRef.current.some(n => n.id === note.id)) continue;
                setVoiceStatus(s => ({ ...s, [note.id]: { state: 'transcribing' } }));
                try {
                    const { transcript } = await transcribeBlob(note.blob, note.mimeType, { memoId: note.dbId, kind: note.kind });
                    setVoiceTranscripts(prev => ({ ...prev, [note.id]: transcript }));
                    setVoiceStatus(s => ({ ...s, [note.id]: { state: 'done' } }));
                    markVoiceNoteDone(note);
                    routeDictationRef.current?.(note, transcript);
                } catch (err) {
                    console.warn('Transcription en échec :', err);
                    setVoiceStatus(s => ({
                        ...s,
                        [note.id]: { state: 'failed', error: err.message, retryable: err.retryable !== false },
                    }));
                    markVoiceNoteFailed(note);
                }
            }
        } finally {
            transcribingRef.current = false;
        }
    }, []);

    const enqueueTranscription = useCallback((notes) => {
        const fresh = notes.filter(n => n?.blob && !transcribeQueueRef.current.some(q => q.id === n.id));
        if (!fresh.length) return;
        transcribeQueueRef.current.push(...fresh);
        setVoiceStatus(s => fresh.reduce((acc, n) => ({ ...acc, [n.id]: { state: 'pending' } }), { ...s }));
        runTranscriptionQueue();
    }, [runTranscriptionQueue]);

    /**
     * Retélécharge l'audio d'un segment repris d'un brouillon (Blob perdu
     * avec l'onglet, fichier encore dans `visit-audio`) et relance sa
     * transcription. Sans audio retrouvable, l'échec est définitif.
     */
    const redownloadAndRetry = useCallback(async (notes) => {
        setVoiceStatus(s => notes.reduce((acc, n) => ({ ...acc, [n.id]: { state: 'pending' } }), { ...s }));
        for (const note of notes) {
            try {
                const { data, error } = await supabase.storage.from('visit-audio').createSignedUrl(note.path, 60);
                if (error) throw error;
                const blob = await (await fetch(data.signedUrl)).blob();
                enqueueTranscription([{ ...note, blob }]);
            } catch (err) {
                console.warn('Audio introuvable en stockage :', err);
                setVoiceStatus(s => ({
                    ...s,
                    [note.id]: { state: 'failed', error: 'Audio introuvable — impossible de retranscrire cette note.', retryable: false },
                }));
            }
        }
    }, [enqueueTranscription]);

    /** Relance les notes en échec (bouton « Réessayer »). */
    const retryFailedTranscriptions = useCallback(() => {
        const failed = voiceNotesRef.current.filter(n => voiceStatusRef.current[n.id]?.state === 'failed');
        const withBlob = failed.filter(n => n.blob);
        const needsRedownload = failed.filter(n => !n.blob && n.dbId && n.path);
        if (withBlob.length) enqueueTranscription(withBlob);
        if (needsRedownload.length) redownloadAndRetry(needsRedownload);
    }, [enqueueTranscription, redownloadAndRetry]);

    // Retour du réseau : on rattrape ce qui a échoué pour cause de coupure.
    useEffect(() => {
        const retry = () => {
            const failed = voiceNotesRef.current.filter(n => {
                const st = voiceStatusRef.current[n.id];
                return st?.state === 'failed' && st.retryable;
            });
            const withBlob = failed.filter(n => n.blob);
            const needsRedownload = failed.filter(n => !n.blob && n.dbId && n.path);
            if (withBlob.length) enqueueTranscription(withBlob);
            if (needsRedownload.length) redownloadAndRetry(needsRedownload);
        };
        window.addEventListener('online', retry);
        return () => window.removeEventListener('online', retry);
    }, [enqueueTranscription, redownloadAndRetry]);

    // ── Mode express : le micro tourne, les taps complètent ────────────────

    // Pièce courante lue par l'enregistreur à l'ouverture de chaque segment,
    // pour rattacher l'audio à la bonne pièce même s'il se ferme plus tard.
    const captureZoneRef = useRef('');
    useEffect(() => { captureZoneRef.current = capture.zone; }, [capture.zone]);

    // Dictée pièce par pièce (par défaut) ou conversation entière. En
    // continu, la transcription charriait surtout du bavardage à filtrer ;
    // une dictée courte se transcrit bien et ne contient que l'utile.
    const [captureStyle, setCaptureStyle] = useState(readCaptureStyle);
    const captureStyleRef = useRef(captureStyle);
    useEffect(() => { captureStyleRef.current = captureStyle; }, [captureStyle]);
    const dictationTopics = surveyTemplate.dictationTopics || [];
    const isDictationTopic = (name) => dictationTopics.some((t) => t.toLowerCase() === String(name ?? '').trim().toLowerCase());

    // Segments en cours d'envoi : quitter la visite les attend (voir handleBack).
    const persistingSegmentsRef = useRef(new Set());
    const handleSegment = useCallback(async ({ blob, mimeType, duration, index, startedAt, meta }) => {
        const id = `seg-${startedAt}-${index}`;
        const zone = meta?.zone || '';
        const kind = meta?.kind === 'dictation' ? 'dictation' : undefined;
        // Tap trop bref sur « Dicter » : rien à transcrire.
        if (kind && duration < 1) return;
        const note = { id, blob, mimeType, duration, zone, ...(kind ? { kind } : {}) };
        setVoiceNotes(prev => [...prev, note]);
        setCapture(c => addVoice(c, { mediaId: id, duration, at: startedAt, zone, kind }));
        // L'audio est mis à l'abri avant d'être transcrit : si l'appli est
        // recyclée pendant l'appel de transcription, le fichier survit sur
        // le serveur et pourra être retransmis plus tard.
        const persisting = persistVoiceNote(note);
        persistingSegmentsRef.current.add(persisting);
        const persisted = await persisting;
        persistingSegmentsRef.current.delete(persisting);
        enqueueTranscription([persisted]);
    }, [enqueueTranscription, persistVoiceNote]);

    const getSegmentMeta = useCallback(() => ({
        zone: captureZoneRef.current,
        ...(captureStyleRef.current === 'dictation' ? { kind: 'dictation' } : {}),
    }), []);

    // Micro retenu d'une visite à l'autre : un micro-cravate branché reste
    // sélectionné, sans avoir à y penser au démarrage suivant.
    const [micId, setMicId] = useState(readAudioInput);
    const visitRecorder = useVisitRecorder({ onSegment: handleSegment, getSegmentMeta, deviceId: micId });

    const handlePickMic = (id) => {
        setMicId(id);
        rememberAudioInput(id);
        visitRecorder.switchInput(id); // sans effet hors enregistrement
    };

    const startVisit = async () => {
        const started = await visitRecorder.start();
        if (started && captureStyleRef.current !== 'dictation') toast.success('Visite enregistrée — prévenez le client.');
    };

    const stopVisit = () => {
        visitRecorder.stop();
        if (captureStyleRef.current !== 'dictation') toast.success('Enregistrement terminé.');
    };

    const handleCaptureStyle = (style) => {
        if (visitRecorder.isRecording) return;
        setCaptureStyle(style);
        rememberCaptureStyle(style);
    };

    /** Dictée ratée : on la retire pour la refaire. */
    const handleDeleteDictation = async (id) => {
        const ok = await confirm({
            title: 'Supprimer cette dictée ?',
            message: 'Le texte et l\'enregistrement seront retirés de la visite.',
            confirmLabel: 'Supprimer',
            danger: true,
        });
        if (!ok) return;
        handleDeleteVoice(id);
        setCapture(c => removeVoice(c, id));
    };

    // Une pièce doit exister pour porter un comptage : si rien n'a encore été
    // désigné, on en ouvre une, renommable ensuite dans l'onglet « Détaillé ».
    const currentZoneName = () => capture.zone || `Pièce ${(survey.zones?.length || 0) + 1}`;

    const handleZoneChange = (name) => {
        visitRecorder.rotateSegment(); // l'audio suivant appartient à la nouvelle pièce
        // « Général », « Tableau électrique » : un poste dicté, pas une pièce du relevé.
        if (!isDictationTopic(name)) setSurvey(s => ensureSurveyZone(s, name));
        setCapture(c => addZoneChange(c, name, nowMs()));
    };

    const handleCount = (counterKey, delta) => {
        if (isDictationTopic(capture.zone)) return;
        const zone = currentZoneName();
        setSurvey(s => bumpSurveyCounter(s, zone, counterKey, delta));
        setCapture(c => {
            const withZone = c.zone ? c : addZoneChange(c, zone, nowMs());
            return addCount(withZone, { counterKey, delta, at: nowMs() });
        });
    };

    const handleFlag = () => setCapture(c => addFlag(c, { at: nowMs() }));

    // ── Points de passage et « Avant de partir » ───────────────────────────

    const handleQuickToggle = (spec, value) => setSurvey(s => toggleQuickValue(s, spec, value));

    const [departureOpen, setDepartureOpen] = useState(false);
    // Une fois la liste consultée, « Terminer » ne la représente plus.
    const departureSeenRef = useRef(false);
    const openDeparture = () => {
        departureSeenRef.current = true;
        setDepartureOpen(true);
    };

    const handleGoToStop = (label) => {
        setDepartureOpen(false);
        setMode('express');
        handleZoneChange(label);
    };

    const handleDictateStop = async (label) => {
        handleGoToStop(label);
        // Le micro s'ouvre dans la foulée : le poste doit être connu de
        // l'enregistreur avant le prochain rendu.
        captureZoneRef.current = label;
        await startVisit();
    };

    // Le flux caméra est ouvert ici, dans le geste de l'utilisateur : plusieurs
    // navigateurs refusent la caméra à un appel différé (effet, promesse).
    // En cas d'échec on bascule sur l'appareil photo du téléphone plutôt que
    // de laisser l'artisan sans photo.
    const handleOpenCamera = async () => {
        try {
            setCameraStream(await openCameraStream('environment'));
        } catch (err) {
            toast.error(cameraErrorMessage(err));
            nativePhotoInputRef.current?.click();
        }
    };

    const handleCloseCamera = () => {
        cameraStream?.getTracks().forEach(t => t.stop());
        setCameraStream(null);
    };

    // Photos prises dans la page : l'enregistrement continue, rien à couper.
    const handleCameraCapture = (file) => {
        const [added] = buildPhotos([file]);
        setPhotos(prev => [...prev, added]);
        setCapture(c => addPhoto(c, { mediaId: added.id, at: nowMs() }));
        uploadPhotos([added]);
    };

    // Repli sur l'appareil photo du téléphone (caméra inaccessible dans la
    // page) : il prend le micro, on ferme donc proprement le segment en cours.
    const handleExpressPhotos = (files) => {
        if (!files?.length) return;
        visitRecorder.rotateSegment();
        const added = buildPhotos(files);
        const at = nowMs();
        setPhotos(prev => [...prev, ...added]);
        setCapture(c => added.reduce((acc, ph) => addPhoto(acc, { mediaId: ph.id, at }), c));
        uploadPhotos(added);
    };

    // « Annuler » sur une photo ou une dictée : elle quitte la visite tout de
    // suite, mais n'est effacée du stockage qu'à la fin du toast « Rétablir ».
    // Un appui raté avec des gants ne coûte plus la photo du tableau.
    const pendingPurgesRef = useRef(new Map());
    useEffect(() => {
        const pending = pendingPurgesRef.current;
        return () => {
            pending.forEach(({ timer, purge }) => { clearTimeout(timer); purge(); });
            pending.clear();
        };
    }, []);

    const deferPurge = (key, message, purge, restore) => {
        const timer = setTimeout(() => {
            pendingPurgesRef.current.delete(key);
            purge();
        }, UNDO_GRACE_MS);
        pendingPurgesRef.current.set(key, { timer, purge });
        toast(message, {
            duration: UNDO_GRACE_MS,
            action: {
                label: 'Rétablir',
                onClick: () => {
                    const pending = pendingPurgesRef.current.get(key);
                    if (!pending) return;
                    clearTimeout(pending.timer);
                    pendingPurgesRef.current.delete(key);
                    restore();
                },
            },
        });
    };

    const handleUndo = () => {
        const { capture: next, undone } = undoLast(capture);
        if (!undone) return;
        const restoreEntry = () => setCapture(c => reinsertEntry(c, undone));
        if (undone.type === 'count') {
            setSurvey(s => bumpSurveyCounter(s, undone.zone, undone.counterKey, -undone.delta));
        } else if (undone.type === 'photo') {
            const index = photos.findIndex(p => p.id === undone.mediaId);
            const gone = photos[index];
            setPhotos(prev => prev.filter(p => p.id !== undone.mediaId));
            if (gone) {
                // Hors de l'archive pendant le délai : « Terminer » ne l'emporte pas.
                const stored = gone.path ? uploadedPhotosRef.current.find(p => p.path === gone.path) : null;
                if (stored) uploadedPhotosRef.current = uploadedPhotosRef.current.filter(p => p !== stored);
                deferPurge(
                    undone.mediaId,
                    'Photo retirée de la visite.',
                    () => {
                        if (gone.preview?.startsWith('blob:')) URL.revokeObjectURL(gone.preview);
                        if (gone.path) forgetStoredPhoto(gone);
                    },
                    () => {
                        setPhotos(prev => insertAt(prev, index, gone));
                        if (stored && !uploadedPhotosRef.current.some(p => p.path === stored.path)) {
                            uploadedPhotosRef.current = [...uploadedPhotosRef.current, stored];
                        }
                        restoreEntry();
                    },
                );
            }
        } else if (undone.type === 'voice') {
            const id = undone.mediaId;
            const index = voiceNotesRef.current.findIndex(n => n.id === id);
            const note = voiceNotesRef.current[index];
            const transcript = voiceTranscriptsRef.current[id];
            const status = voiceStatusRef.current[id];
            hideVoiceNote(id);
            deferPurge(
                id,
                undone.kind === 'dictation' ? 'Dictée retirée de la visite.' : 'Enregistrement retiré de la visite.',
                () => purgeVoiceNote(note),
                () => {
                    if (note) {
                        voiceNotesRef.current = insertAt(voiceNotesRef.current, index, note);
                        setVoiceNotes(prev => insertAt(prev, index, note));
                    }
                    if (transcript !== undefined) setVoiceTranscripts(prev => ({ ...prev, [id]: transcript }));
                    if (status) setVoiceStatus(prev => (prev[id] ? prev : { ...prev, [id]: status }));
                    // Retirée avant son tour : la file l'a sautée, on la remet.
                    if (note?.blob && transcript === undefined && status?.state === 'pending') enqueueTranscription([note]);
                    restoreEntry();
                },
            );
        }
        setCapture(next);
    };

    // ── Archivage de la visite ─────────────────────────────────────────────
    // Le compte rendu ne vivait que dans le presse-papier : trois semaines
    // plus tard il ne restait rien. Chaque visite est donc enregistrée dans
    // Interventions, photos comprises. L'audio, lui, n'est jamais conservé :
    // il produit la transcription puis il est oublié.

    const uploadedPhotosRef = useRef([]);
    const uploadingIdsRef = useRef(new Set());
    const linkedPhotoPathsRef = useRef(new Set());

    /**
     * Met les photos à l'abri dès la prise de vue, sans attendre le compte
     * rendu : sur chantier on peut fermer l'application, perdre la page ou
     * simplement passer à autre chose, et une photo restée en mémoire est
     * une photo perdue. Chaque photo porte son état (en cours / enregistrée
     * / échouée) pour que ce soit visible à l'écran.
     */
    const uploadPhotos = async (list) => {
        // Une photo déjà en cours d'envoi n'est pas renvoyée : la sauvegarde
        // automatique repassait toutes les secondes sur les photos sans
        // chemin et chacune partait en plusieurs exemplaires.
        const todo = list.filter(p => p && !p.path && !uploadingIdsRef.current.has(p.id));
        if (!todo.length || !user) return uploadedPhotosRef.current;
        const ids = new Set(todo.map(p => p.id));
        ids.forEach(id => uploadingIdsRef.current.add(id));
        setPhotos(prev => prev.map(p => (ids.has(p.id) ? { ...p, uploading: true, failed: false } : p)));
        try {
            const files = await Promise.all(
                todo.map(p => compressImageFile(p.file, { maxDim: 1600, quality: 0.8 }))
            );
            // Gardées sur le téléphone puis envoyées en arrière-plan : on
            // n'attend pas le réseau pour les considérer à l'abri.
            const items = files.map(blob => ({ path: visitPhotoPath(user.id, newId()), blob }));
            const results = await savePhotos(items, { waitMs: 0 });
            const saved = new Map();
            items.forEach(({ path }, i) => {
                if (results[i].status !== 'failed') saved.set(todo[i].id, { path, url: photoPublicUrl(path) });
            });
            uploadedPhotosRef.current = [
                ...uploadedPhotosRef.current,
                ...todo.filter(p => saved.has(p.id)).map(p => ({ ...saved.get(p.id), name: p.file?.name || 'photo.jpg' })),
            ];
            // L'adresse publique accompagne le chemin : sans elle, la photo
            // n'entrait pas dans le brouillon (voir draftPhotos) et une
            // visite reprise plus tard réécrivait le rapport sans ses photos.
            setPhotos(prev => prev.map(ph => (saved.has(ph.id) ? { ...ph, ...saved.get(ph.id), uploading: false } : ph)));
            const failure = results.find(r => r.status === 'failed');
            if (failure) throw failure.error;
        } catch (err) {
            // Ni gardée sur le téléphone ni envoyée : elle reste en mémoire et
            // sera réessayée au retour du réseau ou à l'ouverture du compte
            // rendu. On le dit plutôt que de laisser croire que c'est fait.
            setPhotos(prev => prev.map(p => (ids.has(p.id) && !p.path ? { ...p, uploading: false, failed: true } : p)));
            toast.error(err.message || 'Photos pas encore enregistrées — nouvelle tentative plus tard.');
        } finally {
            ids.forEach(id => uploadingIdsRef.current.delete(id));
        }
        return uploadedPhotosRef.current;
    };

    // Filet de sécurité avant d'écrire le rapport : on repasse sur ce qui n'est
    // pas encore parti.
    const uploadPendingPhotos = () => uploadPhotos(photos.filter(p => !p.path));

    // Retour du réseau : on rattrape les photos restées en carafe.
    const photosRef = useRef(photos);
    useEffect(() => { photosRef.current = photos; }, [photos]);
    useEffect(() => {
        const retry = () => {
            const stuck = photosRef.current.filter(p => !p.path);
            if (stuck.length) uploadPhotos(stuck);
        };
        window.addEventListener('online', retry);
        return () => window.removeEventListener('online', retry);
    });

    // Un seul enregistrement à la fois, dans l'ordre : la sauvegarde
    // automatique et le chiffrage peuvent se croiser, et le premier crée le
    // rapport que le suivant doit mettre à jour.
    const saveChainRef = useRef(Promise.resolve());
    const quotedRef = useRef(false);
    const saveVisit = (date, textOverride, options) => {
        const run = saveChainRef.current.then(() => saveVisitNow(date, textOverride, options));
        saveChainRef.current = run.then(() => {}, () => {});
        return run;
    };

    const saveVisitNow = async (date, textOverride, { silent = false } = {}) => {
        if (!user) return null;
        visitDateRef.current = visitDateRef.current || date;
        date = visitDateRef.current;
        const signature = visitSignature();
        try {
            const uploaded = await uploadPendingPhotos();
            const meta = { ...reportMeta, date, photoCount: photos.length };
            const record = buildVisitRecord({
                userId: user.id,
                clientId,
                clientName,
                address,
                reportText: textOverride ?? buildPredevisReport({ survey, template: surveyTemplate, meta }),
                survey: hasSurveyContent(survey) ? survey : null,
                timelineLines: meta.timelineLines,
                transcripts: voiceTranscripts,
                photos: uploaded,
                date,
                reportNumber: makeReportNumber(date),
                // Une fois chiffrée, la visite n'est plus « à finir ».
                draft: quotedRef.current
                    ? undefined
                    : { ...buildDraft(), visitReportId: visitReportIdRef.current, savedAt: Date.now() },
            });

            // Photos aussi dans la fiche client, quand la visite en a une :
            // elles rejoignent son dossier photo en « avant travaux », sans
            // second téléversement — la même image, une entrée de plus.
            if (clientId) {
                let fresh = uploaded.filter(p => !linkedPhotoPathsRef.current.has(p.path));
                // La mémoire de ce qui est déjà versé ne survit pas à une
                // reprise (autre appareil, onglet rouvert) : sans ce contrôle
                // en base, toute la visite repartait en double dans le dossier.
                if (fresh.length) {
                    const { data: linked, error: linkedErr } = await supabase
                        .from('project_photos')
                        .select('photo_url')
                        .eq('user_id', user.id)
                        .eq('client_id', clientId)
                        .in('photo_url', fresh.map(p => p.url));
                    if (linkedErr) {
                        // Dans le doute on ne verse rien : la sauvegarde
                        // suivante réessaiera, la visite elle-même part.
                        console.error('Dossier photo du client illisible :', linkedErr);
                        fresh = [];
                    } else {
                        const linkedUrls = new Set((linked || []).map(r => r.photo_url));
                        fresh.filter(p => linkedUrls.has(p.url)).forEach(p => linkedPhotoPathsRef.current.add(p.path));
                        fresh = fresh.filter(p => !linkedUrls.has(p.url));
                    }
                }
                if (fresh.length) {
                    const zonesByPhotoId = photoZones(capture);
                    const zoneByPhotoPath = Object.fromEntries(
                        photos.filter(p => p.path).map(p => [p.path, zonesByPhotoId[p.id] || ''])
                    );
                    const rows = buildClientPhotoRows({
                        userId: user.id, clientId, photos: fresh, date, zoneByPhotoPath,
                    });
                    const { error: photoErr } = await supabase.from('project_photos').insert(rows);
                    if (photoErr) console.error('Copie des photos dans la fiche client impossible :', photoErr);
                    else fresh.forEach(p => linkedPhotoPathsRef.current.add(p.path));
                }
            }

            let reportId = visitReportIdRef.current;
            if (reportId) {
                // Le numéro de rapport reste celui de la création.
                const changes = { ...record };
                delete changes.report_number;
                const { error } = await supabase.from('intervention_reports').update(changes).eq('id', reportId);
                if (error) throw error;
            } else {
                const { data, error } = await supabase.from('intervention_reports')
                    .insert(record).select('id').single();
                if (error) throw error;
                if (data?.id) {
                    reportId = data.id;
                    visitReportIdRef.current = data.id;
                    setVisitReportId(data.id);
                }
            }
            // Relie les segments audio déjà persistés à leur rapport, pour
            // pouvoir retrouver un échec resté en base a posteriori.
            const dbIds = voiceNotesRef.current.map(n => n.dbId).filter(Boolean);
            if (reportId && dbIds.length) {
                supabase.from('voice_memos').update({ visit_report_id: reportId }).in('id', dbIds)
                    .then(() => {}, () => {});
            }
            lastSavedSignatureRef.current = signature;
            return reportId;
        } catch (err) {
            console.error('Enregistrement de la visite impossible :', err);
            if (!silent) toast.error("Visite non enregistrée — réessayez dans un instant.");
            return null;
        }
    };

    // Le compte rendu archivé suit la visite : chaque transcription reçue,
    // chaque photo enregistrée ou retirée après l'ouverture du compte rendu y
    // est reportée. Avant, il n'était écrit qu'à l'ouverture et au « Copier » :
    // une visite transcrite après coup restait archivée « non transcrite »,
    // et les photos prises ensuite n'y figuraient pas.
    const visitSignature = () => JSON.stringify({
        transcripts: voiceTranscripts,
        photos: photos.filter(p => p.path).map(p => p.path),
        voiceNotes: voiceNotes.map(n => n.dbId).filter(Boolean),
        entries: (capture.entries || []).length,
        survey,
        textNotes,
        clientId,
        clientName,
        address,
        photoNotes,
        devisBrief,
    });
    const lastSavedSignatureRef = useRef(null);
    const saveVisitRef = useRef(saveVisit);
    useEffect(() => { saveVisitRef.current = saveVisit; });
    const currentSignature = visitSignature();
    // Dès la première photo enregistrée ou la première note transcrite, la
    // visite existe sur le serveur — plus seulement sur le téléphone. Elle se
    // retrouve au bureau, sur l'ordinateur, sans rien avoir rempli d'autre.
    const shouldAutosave = Boolean(user) && (Boolean(visitReportId) || (step === 'capture' && hasVisitContent));
    useEffect(() => {
        if (!shouldAutosave) return undefined;
        if (currentSignature === lastSavedSignatureRef.current) return undefined;
        const timer = setTimeout(() => {
            saveVisitRef.current(visitDateRef.current || nowDate(), undefined, { silent: true });
        }, 1500);
        return () => clearTimeout(timer);
    }, [shouldAutosave, currentSignature]);

    /** Retire une photo déjà envoyée : du stockage, de l'archive et de la fiche client. */
    const forgetStoredPhoto = async (photo) => {
        uploadedPhotosRef.current = uploadedPhotosRef.current.filter(p => p.path !== photo.path);
        linkedPhotoPathsRef.current.delete(photo.path);
        await removeQueuedPhoto(photo.path);
        const { error } = await supabase.storage.from('project-photos').remove([photo.path]);
        if (error) console.error('Suppression du fichier impossible :', error);
        if (photo.url && user) {
            await supabase.from('project_photos').delete().eq('photo_url', photo.url).eq('user_id', user.id);
        }
    };

    // ── Remplissage automatique du relevé ──────────────────────────────────
    // Ce que l'artisan a dit et photographié remplit la trame : il ne
    // ressaisit pas au bureau ce que l'enregistrement contient déjà.

    // Dernier état connu, pour les traitements longs (attente des
    // transcriptions, appels IA) qui ne doivent pas travailler sur un
    // relevé vieux d'une minute.
    const latestRef = useRef({});
    useEffect(() => {
        latestRef.current = { survey, textNotes, address, clientName, capture };
    }, [survey, textNotes, address, clientName, capture]);

    // ── Dictée rangée toute seule ──────────────────────────────────────────
    // « Cuisine, … », « Tableau, … » : le lieu dit en premier range la dictée,
    // sans chercher de pastille avant de parler.

    /**
     * Range un enregistrement dans une pièce ou un poste. `follow` : la
     * visite suit (pièce en cours, photos prises dans la foulée).
     */
    const moveVoiceToZone = (id, zoneName, { follow = false } = {}) => {
        const zone = String(zoneName ?? '').trim();
        const current = latestRef.current.capture || capture;
        const { voiceIds } = rezoneVoice(current, id, zone, { follow });
        if (!voiceIds.length) return false;
        if (!isDictationTopic(zone)) setSurvey(s => ensureSurveyZone(s, zone));
        setCapture(c => rezoneVoice(c, id, zone, { follow }).capture);
        setVoiceNotes(prev => prev.map(n => (voiceIds.includes(n.id) ? { ...n, zone } : n)));
        const dbIds = voiceNotesRef.current.filter(n => voiceIds.includes(n.id) && n.dbId).map(n => n.dbId);
        if (dbIds.length) supabase.from('voice_memos').update({ zone }).in('id', dbIds).then(() => {}, () => {});
        return true;
    };

    const routeDictation = (note, transcript) => {
        if (note?.kind !== 'dictation') return;
        const spoken = detectSpokenZone(transcript, {
            zones: (latestRef.current.survey?.zones || []).map(z => z.name),
            topics: dictationTopics,
            presets: surveyTemplate.zonePresets,
            aliases: stopSpokenAliases(surveyTemplate),
        });
        if (spoken) moveVoiceToZone(note.id, spoken, { follow: true });
    };
    useEffect(() => { routeDictationRef.current = routeDictation; });

    const transcriptionsBusy = () => transcribingRef.current
        || transcribeQueueRef.current.length > 0
        || voiceNotesRef.current.some((n) => ['pending', 'transcribing'].includes(voiceStatusRef.current[n.id]?.state));

    /**
     * Attend la fin des transcriptions en cours : le dernier segment se ferme
     * à l'arrêt du micro, juste avant « Terminer ». Sans cette attente, le
     * remplissage partait sans lui — souvent la partie la plus utile.
     * @returns {Promise<boolean>} true si tout est transcrit
     */
    const waitForTranscriptions = async (timeoutMs = 90000) => {
        if (visitRecorder.isRecording) await visitRecorder.stop();
        await Promise.all([...persistingSegmentsRef.current]);
        await wait(50); // laisse la note fraîchement persistée rejoindre la file
        const started = nowMs();
        while (transcriptionsBusy() && nowMs() - started < timeoutMs) {
            await wait(400);
        }
        return !transcriptionsBusy();
    };

    /**
     * Lit les photos pas encore analysées (constats utiles au devis) et
     * garde le résultat : chaque photo ne passe qu'une fois par l'IA vision.
     * @returns {Promise<{findings: {zone: string, text: string}[], failed: number, failure: string}>}
     */
    const analyzePhotos = async (list = photosRef.current) => {
        const known = photoNotesRef.current;
        const todo = list.filter((p) => known[p.id] === undefined);
        const fresh = {};
        let failed = 0;
        let failure = '';
        await runPool(todo, async (photo) => {
            try {
                const imageBase64 = await imageFileToBase64(await photoAsFile(photo));
                const { data, error: fnErr } = await supabase.functions.invoke('plan-vision', {
                    body: {
                        imageBase64,
                        mediaType: photo.mediaType,
                        ...buildSitePhotoPrompts(profile?.trade),
                    },
                });
                if (fnErr || data?.error) throw new Error(data?.error || fnErr.message);
                fresh[photo.id] = String(data?.text ?? '').trim();
            } catch (photoErr) {
                failed += 1;
                failure = failure || photoErr?.message || '';
                console.warn('Analyse de photo impossible :', photoErr?.message || photoErr);
            }
        }, PHOTO_ANALYSIS_CONCURRENCY);
        const all = { ...known, ...fresh };
        if (Object.keys(fresh).length) {
            photoNotesRef.current = all;
            setPhotoNotes(all);
        }
        return { findings: photoFindings(list, all, photoZones(latestRef.current.capture)), failed, failure };
    };

    /**
     * Remplit la trame à partir de tout ce que la visite contient : notes
     * vocales (rattachées à leur pièce), notes tapées, constats photo. Ne
     * complète que les champs encore vides — ce que l'artisan a saisi garde
     * la main (voir mergeSurveyFill).
     */
    const runAutoFill = async () => {
        if (autoFillingRef.current) return;
        autoFillingRef.current = true;
        setExtractingSurvey(true);
        try {
            setFillStage('Transcription des derniers enregistrements…');
            const allTranscribed = await waitForTranscriptions();
            setFillStage('Lecture des photos…');
            const { findings, failed, failure } = await analyzePhotos(photosRef.current);
            const transcripts = zonedTranscripts(voiceNotesRef.current, voiceTranscriptsRef.current);
            const { textNotes: typed, survey: current } = latestRef.current;
            if (!transcripts.length && !findings.length && !String(typed ?? '').trim()) {
                toast.info(allTranscribed
                    ? 'Rien à analyser pour l\'instant — enregistrez une note vocale ou prenez une photo.'
                    : 'Les notes vocales sont encore en cours de transcription — réessayez dans un instant.');
                return;
            }
            setFillStage('Lecture de la visite et remplissage du relevé (jusqu’à une minute)…');
            const extracted = await extractSurveyFromVisit(transcripts, findings, surveyTemplate, typed, {
                knownZones: (current.zones || []).map((z) => z.name),
            });
            if (!extracted) return;

            const before = latestRef.current.survey;
            const merged = mergeSurveyFill(before, extracted, surveyTemplate);
            setSurvey(merged);
            const identity = extractVisitIdentity(extracted);
            if (identity.adresse && !String(latestRef.current.address ?? '').trim()) setAddress(identity.adresse);
            if (identity.nom && !String(latestRef.current.clientName ?? '').trim()) setClientName(identity.nom);

            const added = Math.max(0, countSurveyValues(merged) - countSurveyValues(before));
            const missing = findMissingEssentials(merged, surveyTemplate);
            toast.success(
                added > 0
                    ? `${added} information${added > 1 ? 's' : ''} reportée${added > 1 ? 's' : ''} dans le relevé — vérifiez avant de chiffrer.`
                    : 'Relevé déjà à jour avec la visite.',
                missing.length ? { description: `Encore à compléter : ${missing.map((m) => m.label).join(', ')}.` } : undefined,
            );
            if (!allTranscribed) toast.warning('Des notes vocales sont encore en cours de transcription — relancez « Remplir le relevé » quand elles sont prêtes.');
            if (failed) {
                toast.warning(`${failed} photo${failed > 1 ? 's' : ''} non analysée${failed > 1 ? 's' : ''} — le relevé est rempli sans elle${failed > 1 ? 's' : ''}.`,
                    failure ? { description: failure } : undefined);
            }
        } catch (err) {
            console.warn('Pré-remplissage du relevé impossible :', err.message);
            toast.error("Le relevé n'a pas pu être pré-rempli automatiquement — réessayez ou complétez-le à la main.");
        } finally {
            autoFillingRef.current = false;
            setExtractingSurvey(false);
            setFillStage('');
        }
    };

    /**
     * Fin de la visite express : bascule sur « Mise au propre » et remplit
     * la trame à partir de la visite. Le chiffrage (handleAnalyze) reste un
     * geste volontaire, après vérification.
     */
    const handleFinishVisit = async ({ force = false } = {}) => {
        if (!canAnalyze) {
            if (visitRecorder.isRecording) visitRecorder.stop();
            toast.error('Rien à analyser — ajoutez une note vocale, une photo ou du texte.');
            return;
        }
        // Encore sur place : ce qui manque se règle maintenant, pas au bureau.
        // Présenté une fois ; ensuite « Terminer » termine.
        const { missing, unseenStops } = departureChecklist({ template: surveyTemplate, survey, capture });
        if (!force && !departureSeenRef.current && (missing.length || unseenStops.length)) {
            openDeparture();
            return;
        }
        setDepartureOpen(false);
        setMode('detail');
        await runAutoFill();
    };

    // ── Résumé pour devis ──────────────────────────────────────────────────

    const handleBuildBrief = async () => {
        setBriefOpen(true);
        if (briefLoading) return;
        setBriefLoading(true);
        try {
            if (transcriptionsBusy()) toast.info('Des notes vocales sont encore en cours de transcription : elles ne figureront pas dans ce résumé.');
            const { findings } = await analyzePhotos(photosRef.current);
            const { survey: current, textNotes: typed, clientName: name, address: addr } = latestRef.current;
            const text = await summarizeVisitForQuote({
                surveyText: buildSurveyText(current, surveyTemplate),
                transcripts: zonedTranscripts(voiceNotesRef.current, voiceTranscriptsRef.current),
                photoAnalyses: findings,
                textNotes: typed,
                missing: findMissingEssentials(current, surveyTemplate),
                untranscribed: untranscribedNotes(voiceNotesRef.current, voiceTranscriptsRef.current),
                meta: { clientName: name, address: addr },
            });
            setDevisBrief(text);
        } catch (err) {
            console.warn('Résumé pour devis impossible :', err.message);
            toast.error(err.message || 'Résumé impossible — réessayez dans un instant.');
        } finally {
            setBriefLoading(false);
        }
    };

    const claudeProjectUrl = profile?.ai_preferences?.claude_project_url || '';
    const handleSaveProjectUrl = async (url) => {
        if (!user) return;
        await mergeAiPreferences(user.id, { claude_project_url: url || null });
        invalidateProfile();
    };

    const filteredClients = clients.filter(c =>
        !clientName || c.name.toLowerCase().includes(clientName.toLowerCase())
    );

    // ── Voice ──────────────────────────────────────────────────────────────

    const handleStopRecording = async () => {
        const res = await stopRecording();
        if (res?.blob) {
            const note = { id: `note-${Date.now()}`, blob: res.blob, mimeType: res.mimeType, duration: res.duration };
            setVoiceNotes(prev => [...prev, note]);
            enqueueTranscription([note]);
            toast.success(`Note vocale ajoutée (${formatDuration(res.duration)})`);
        }
    };

    /** Retire une note de la visite, sans toucher au stockage. */
    const hideVoiceNote = (id) => {
        setVoiceNotes(prev => prev.filter(n => n.id !== id));
        setVoiceTranscripts(prev => omitKey(prev, id));
        setVoiceStatus(prev => omitKey(prev, id));
    };

    /** Efface l'audio et sa ligne `voice_memos`. */
    const purgeVoiceNote = (note) => {
        if (note?.path) supabase.storage.from('visit-audio').remove([note.path]).then(() => {}, () => {});
        if (note?.dbId) supabase.from('voice_memos').delete().eq('id', note.dbId).then(() => {}, () => {});
    };

    const handleDeleteVoice = (id) => {
        const note = voiceNotesRef.current.find(n => n.id === id);
        hideVoiceNote(id);
        purgeVoiceNote(note);
    };

    // ── Photos ─────────────────────────────────────────────────────────────

    const handlePhotosSelected = (files) => {
        if (!files?.length) return;
        const added = buildPhotos(files);
        setPhotos(prev => [...prev, ...added]);
        uploadPhotos(added);
    };

    const handleDeletePhoto = async (id) => {
        const photo = photos.find(x => x.id === id);
        if (!photo) return false;
        const ok = await confirm({
            title: 'Supprimer cette photo ?',
            message: 'Elle sera retirée de la visite et du stockage.',
            confirmLabel: 'Supprimer',
            danger: true,
        });
        if (!ok) return false;
        if (photo.preview?.startsWith('blob:')) URL.revokeObjectURL(photo.preview);
        setPhotos(prev => prev.filter(x => x.id !== id));
        // Le fil de visite ne doit plus compter cette photo.
        setCapture(c => ({ ...c, entries: (c.entries || []).filter(e => !(e.type === 'photo' && e.mediaId === id)) }));
        if (photo.path) await forgetStoredPhoto(photo);
        return true;
    };

    // ── Analysis ───────────────────────────────────────────────────────────

    const canAnalyze = voiceNotes.length > 0 || photos.length > 0 || textNotes.trim().length > 0
        || hasSurveyContent(survey) || hasCaptureContent(capture);

    const handleAnalyze = async () => {
        setStep('processing');
        setError(null);
        try {
            // Notes encore sans texte : transcrites ici, une dernière fois.
            const collected = {};
            const missingText = voiceNotes.filter((n) => voiceTranscripts[n.id] === undefined && n.blob);
            if (missingText.length > 0) {
                setActivePhase('voice');
                for (const note of missingText) {
                    try {
                        const { transcript } = await transcribeBlob(note.blob, note.mimeType, { memoId: note.dbId, kind: note.kind });
                        collected[note.id] = transcript;
                        markVoiceNoteDone(note);
                    } catch (noteErr) {
                        console.warn('Transcription en échec, note ignorée :', noteErr.message);
                        markVoiceNoteFailed(note);
                    }
                }
                if (Object.keys(collected).length) setVoiceTranscripts(prev => ({ ...prev, ...collected }));
            }

            // Chaque note garde sa pièce : « trois prises ici » n'a de sens
            // qu'avec la pièce où c'est dit.
            const transcripts = zonedTranscripts(voiceNotes, { ...voiceTranscripts, ...collected }).map(zonedLine);
            if (textNotes.trim()) transcripts.push(textNotes.trim());

            // Photos déjà lues au remplissage du relevé : pas de second passage.
            let photoAnalyses = [];
            if (photos.length > 0) {
                setActivePhase('photos');
                const { findings } = await analyzePhotos(photos);
                photoAnalyses = findings.map(zonedLine);
            }

            setActivePhase('quote');
            const surveyText = buildSurveyText(survey, surveyTemplate);
            const context = {
                hourlyRate: profile?.ai_hourly_rate || '',
                instructions: profile?.ai_instructions || '',
                customSystemPrompt: profile?.ai_preferences?.quote_system_prompt || profile?.quote_system_prompt || '',
                trade: profile?.trade || '',
                priceLibrary: priceLibrary || [],
                surveyText,
            };
            const quoteResult = await generateQuoteFromSiteVisit(transcripts, photoAnalyses, context);
            quoteInputsRef.current = { transcripts, photoAnalyses, context };

            setActivePhase('done');
            setResult(quoteResult);
            quotedRef.current = true;

            // Le chiffrage complète la visite : elle est d'abord archivée
            // (photos, relevé, transcriptions — comme le fait la sauvegarde
            // automatique), puis la ligne reçoit en plus le résultat du
            // chiffrage. C'est le seul chemin d'archivage désormais : il ne
            // doit donc jamais laisser les photos de côté, contrairement à
            // l'ancien insert direct qui les ignorait.
            if (user) {
                try {
                    const reportId = await saveVisit(nowDate());
                    if (reportId) {
                        await supabase.from('intervention_reports')
                            .update({
                                title: quoteResult.title,
                                notes: JSON.stringify(quoteReportNotes(quoteResult)),
                                materials_used: quoteResult.items,
                            })
                            .eq('id', reportId);
                        setSavedReportId(reportId);
                    }
                } catch (saveErr) {
                    console.error('Error saving site visit:', saveErr);
                }
            }

            setStep('result');
        } catch (err) {
            console.error('Analysis error:', err);
            setError(err.message || "Erreur lors de l'analyse. Veuillez réessayer.");
            setStep('capture');
            setActivePhase(null);
        }
    };

    const quoteReportNotes = (quoteResult, precisions = []) => ({
        suggestions: quoteResult.suggestions,
        price_range: quoteResult.price_range,
        estimated_duration: quoteResult.estimated_duration,
        confidence: quoteResult.confidence,
        ...(precisions.length ? { precisions } : {}),
        ...(hasSurveyContent(survey) ? { survey } : {}),
    });

    // Second et dernier passage : le devis est recalculé avec les réponses de
    // l'artisan aux questions posées par l'IA au premier chiffrage.
    const handleRefine = async (answers) => {
        const inputs = quoteInputsRef.current;
        if (!inputs) return;
        setRefining(true);
        try {
            const refined = await generateQuoteFromSiteVisit(inputs.transcripts, inputs.photoAnalyses, { ...inputs.context, answers });
            setResult(refined);
            toast.success('Devis affiné avec vos précisions');
            if (user && savedReportId) {
                await supabase.from('intervention_reports')
                    .update({
                        title: refined.title,
                        notes: JSON.stringify(quoteReportNotes(refined, answeredPairs(answers))),
                        materials_used: refined.items,
                    })
                    .eq('id', savedReportId);
            }
        } catch (err) {
            console.error('Refine error:', err);
            toast.error(err.message || "Impossible d'affiner le devis. Réessayez.");
        } finally {
            setRefining(false);
        }
    };

    const handleCreateDevis = (isPredevis = false) => {
        if (!result) return;
        clearVisitDraft(); // la visite a produit un devis : le brouillon a fait son temps
        photos.forEach(p => URL.revokeObjectURL(p.preview));
        navigate('/app/devis/new', {
            state: {
                siteVisitItems: result.items,
                siteVisitTitle: isPredevis ? `ESTIMATIF - ${result.title}` : result.title,
                siteVisitWorkObject: result.work_object || '',
                ...(clientId ? { client_id: clientId } : {}),
            }
        });
    };

    const handleBack = async () => {
        if (leaving) return;
        const unsaved = photos.filter(p => !p.path).length;
        if (unsaved > 0) {
            const ok = await confirm({
                title: `${unsaved} photo${unsaved > 1 ? 's' : ''} pas encore enregistrée${unsaved > 1 ? 's' : ''}`,
                message: "Pas encore envoyées (réseau ?) : elles seront perdues si vous quittez maintenant. Attendez le retour du réseau.",
                confirmLabel: 'Quitter quand même',
                danger: true,
            });
            if (!ok) return;
        }
        if (isRecording) cancelRecording();
        handleCloseCamera();
        // Quitter ne ferme pas la visite : le dernier morceau d'audio est mis
        // à l'abri, puis la visite est enregistrée telle quelle (voir l'effet
        // `leaving`) et reste à finir, sur le téléphone comme au bureau.
        if (step === 'capture' && user) {
            setLeaving(true);
            if (visitRecorder.isRecording) await visitRecorder.stop();
            await Promise.all([...persistingSegmentsRef.current]);
            setLeaving('ready');
            return;
        }
        if (visitRecorder.isRecording) visitRecorder.stop();
        photos.forEach(p => URL.revokeObjectURL(p.preview));
        onBack();
    };

    // Enregistrement de sortie, après le rendu qui porte le dernier segment
    // audio : la sauvegarde lit alors l'état à jour.
    const [leaving, setLeaving] = useState(false);
    useEffect(() => {
        if (leaving !== 'ready') return;
        let done = false;
        (async () => {
            if (hasVisitContent) {
                const savedId = await saveVisitRef.current(visitDateRef.current || nowDate(), undefined, { silent: true });
                if (savedId) toast.success("Visite enregistrée — à finir plus tard, depuis le téléphone ou l'ordinateur.");
                else toast.error('Pas de réseau : la visite est gardée sur ce téléphone. Rouvrez-la ici avec du réseau pour la retrouver au bureau.');
            }
            if (done) return;
            photosRef.current.forEach(p => p.preview?.startsWith('blob:') && URL.revokeObjectURL(p.preview));
            onBack();
        })();
        return () => { done = true; };
    }, [leaving]);

    // ── Derived ────────────────────────────────────────────────────────────

    const completeness = surveyCompleteness(survey, surveyTemplate);
    const departure = departureChecklist({ template: surveyTemplate, survey, capture });
    const transcribedCount = voiceNotes.filter((n) => String(voiceTranscripts[n.id] ?? '').trim()).length;

    // Assemblé à chaque rendu : quelques concaténations sur des données de
    // taille modeste, et une identité stable ne servirait qu'à mémoïser un
    // texte de compte rendu déjà instantané à produire.
    const reportMeta = {
        clientName,
        address,
        // Les notes tapées sur place partent aussi dans le compte rendu :
        // elles n'alimentaient que le chiffrage direct, jamais l'archive.
        textNotes,
        companyName: profile?.company_name,
        artisanName: profile?.full_name,
        photoCount: photos.length,
        voiceNotesCount: voiceNotes.length,
        // Déroulé chronologique du mode express : il porte déjà les
        // transcriptions, pièce par pièce, à l'heure où elles ont été dites.
        timelineLines: hasCaptureContent(capture)
            ? buildTimelineLines(capture, { template: surveyTemplate, transcripts: voiceTranscripts })
            : [],
        // Repli hors mode express : les transcriptions à plat, préfixées de leur pièce.
        voiceTranscripts: voiceNotes
            .map((n) => {
                const text = String(voiceTranscripts[n.id] ?? '').trim();
                return text ? `${n.zone ? `${n.zone} — ` : ''}${text}` : '';
            })
            .filter(Boolean),
        // Ce que l'IA a lu sur les photos : archivé avec la visite.
        photoNotes: photoFindings(photos, photoNotes, photoZones(capture)).map(zonedLine),
        // Le résumé pour devis, s'il a été fait, ouvre le compte rendu.
        summaryText: devisBrief,
    };

    const photoZonesById = photoZones(capture);

    // Les options (conseil hors total) ne comptent pas dans le total estimé.
    const totalHT = result?.items?.filter((item) => !item.is_optional).reduce(
        (sum, item) => sum + (parseFloat(item.price) || 0) * (parseFloat(item.quantity) || 1), 0
    ) || 0;

    const phaseIdx = activePhase ? (PHASE_ORDER[activePhase] ?? -1) : -1;

    const STEPS = ['capture', 'processing', 'result'];

    // ── Render ─────────────────────────────────────────────────────────────

    return (
        <div className="fixed inset-0 z-50 bg-gray-50 flex flex-col font-sans overflow-hidden">

            {/* Header */}
            <div className="shrink-0 bg-white border-b border-gray-200 shadow-sm px-3 py-3 flex items-center gap-3 safe-area-top">
                <button
                    onClick={handleBack}
                    disabled={Boolean(leaving)}
                    className="p-2 -ml-1 text-gray-500 hover:text-gray-800 rounded-xl active:bg-gray-100"
                    aria-label="Retour"
                >
                    {leaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowLeft className="w-5 h-5" />}
                </button>
                <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 text-base leading-tight">Visite technique</p>
                    <p className="text-xs text-gray-500 truncate">
                        {step === 'capture' ? 'Relevé prédevis — compte rendu prêt à envoyer'
                            : step === 'processing' ? 'Analyse IA en cours…'
                            : 'Résultat — créez le prédevis ou le devis'}
                    </p>
                </div>
                {/* Avancement du relevé */}
                {step === 'capture' && departure.total > 0 && (
                    <button
                        type="button"
                        onClick={openDeparture}
                        className={`flex-shrink-0 text-xs font-bold px-2.5 py-1.5 rounded-full tabular-nums active:scale-95 ${
                            departure.done === departure.total
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-amber-100 text-amber-700'
                        }`}
                        aria-label={`Avant de partir : ${departure.done} points clés renseignés sur ${departure.total}`}
                    >
                        {departure.done}/{departure.total}
                    </button>
                )}
                {/* Step dots */}
                <div className="flex gap-1.5 items-center flex-shrink-0">
                    {STEPS.map((s) => (
                        <div key={s} className={`rounded-full transition-all ${
                            step === s ? 'w-5 h-2.5 bg-violet-600' :
                            STEPS.indexOf(step) > STEPS.indexOf(s) ? 'w-2.5 h-2.5 bg-violet-300' :
                            'w-2.5 h-2.5 bg-gray-200'
                        }`} />
                    ))}
                </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto">

                {/* ══ CAPTURE ══════════════════════════════════════════════ */}
                {step === 'capture' && (
                    <div className="p-4 pb-0 space-y-4">

                        {pendingDraft && (
                            <div className="p-3 bg-blue-50 border border-blue-200 rounded-2xl">
                                <p className="text-sm font-semibold text-blue-900 flex items-center gap-1.5">
                                    <History className="w-4 h-4 flex-shrink-0" />
                                    Visite en cours retrouvée
                                </p>
                                <p className="text-xs text-blue-700 mt-0.5">
                                    {[pendingDraft.clientName || 'Client non renseigné', draftAgeLabel(pendingDraft.savedAt)].filter(Boolean).join(' — ')}
                                    {' '}· photos, transcriptions et audio pas encore transcrit sont retrouvés.
                                </p>
                                <div className="flex gap-2 mt-2">
                                    <button
                                        onClick={() => restoreDraft()}
                                        className="flex-1 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors"
                                    >
                                        Reprendre
                                    </button>
                                    <button
                                        onClick={discardDraft}
                                        className="px-3 py-2 border border-blue-200 text-blue-700 text-sm font-semibold rounded-xl hover:bg-blue-100 transition-colors"
                                    >
                                        Repartir de zéro
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Visites enregistrées, pas encore chiffrées : commencées
                            sur le téléphone, elles se finissent ici, au bureau. */}
                        {!visitReportId && !hasVisitContent && otherRemoteDrafts.length > 0 && (
                            <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl">
                                <p className="text-sm font-semibold text-amber-900 flex items-center gap-1.5">
                                    <ClipboardList className="w-4 h-4 flex-shrink-0" />
                                    Visites à finir ({otherRemoteDrafts.length})
                                </p>
                                <ul className="mt-2 space-y-1.5">
                                    {otherRemoteDrafts.slice(0, 5).map((d) => (
                                        <li key={d.visitReportId}>
                                            <button
                                                onClick={() => restoreDraft(d)}
                                                className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-white border border-amber-200 rounded-xl text-left hover:bg-amber-100 transition-colors"
                                            >
                                                <span className="min-w-0">
                                                    <span className="block text-sm font-medium text-gray-900 truncate">
                                                        {d.clientName || d.address || 'Client non renseigné'}
                                                    </span>
                                                    <span className="block text-xs text-gray-500">
                                                        {[
                                                            draftAgeLabel(d.savedAt),
                                                            d.photos?.length ? `${d.photos.length} photo${d.photos.length > 1 ? 's' : ''}` : '',
                                                            d.voiceNotes?.length ? `${d.voiceNotes.length} enregistrement${d.voiceNotes.length > 1 ? 's' : ''}` : '',
                                                        ].filter(Boolean).join(' · ')}
                                                    </span>
                                                </span>
                                                <span className="text-sm font-semibold text-amber-700 flex-shrink-0">Reprendre</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {error && (
                            <div className="flex items-start gap-2 p-3 bg-red-50 text-red-700 rounded-xl text-sm">
                                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                                <span>{error}</span>
                            </div>
                        )}

                        {/* Client */}
                        <div>
                            <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Client</p>
                            <div className="relative flex gap-2">
                                <input
                                    type="text"
                                    value={clientName}
                                    onChange={e => { setClientName(e.target.value); setClientId(null); }}
                                    onFocus={() => setShowClientList(true)}
                                    onBlur={() => setTimeout(() => setShowClientList(false), 200)}
                                    placeholder="Nom du client"
                                    className="flex-1 px-4 py-3.5 bg-white border border-gray-200 rounded-2xl text-base focus:ring-2 focus:ring-violet-500 focus:border-transparent"
                                />
                                {clients.length > 0 && (
                                    <button
                                        type="button"
                                        onMouseDown={() => setShowClientList(v => !v)}
                                        className="px-3 bg-white border border-gray-200 rounded-2xl text-gray-400"
                                    >
                                        <ChevronDown className="w-4 h-4" />
                                    </button>
                                )}
                            </div>
                            {showClientList && filteredClients.length > 0 && (
                                <div className="mt-1 bg-white rounded-2xl border border-gray-200 shadow-xl max-h-52 overflow-y-auto relative z-20">
                                    {filteredClients.map(c => (
                                        <button
                                            key={c.id}
                                            onMouseDown={() => { setClientId(c.id); setClientName(c.name); setShowClientList(false); }}
                                            className="w-full text-left px-4 py-3 hover:bg-violet-50 text-sm font-medium text-gray-800 border-b border-gray-50 last:border-0 first:rounded-t-2xl last:rounded-b-2xl"
                                        >
                                            {c.name}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Onglets : la visite d'abord, la mise au propre ensuite */}
                        <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-2xl">
                            {[
                                { key: 'express', Icon: Zap, label: 'Visite en cours' },
                                { key: 'detail', Icon: ClipboardList, label: 'Mise au propre' },
                            ].map((tab) => (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => setMode(tab.key)}
                                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                                        mode === tab.key ? 'bg-white text-violet-700 shadow-sm' : 'text-gray-500'
                                    }`}
                                >
                                    <tab.Icon className="w-4 h-4" />
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {step === 'capture' && mode === 'express' && (
                    <VisiteExpressMode
                        template={surveyTemplate}
                        survey={survey}
                        capture={capture}
                        onZoneChange={handleZoneChange}
                        isRecording={visitRecorder.isRecording}
                        elapsed={visitRecorder.elapsed}
                        segmentCount={visitRecorder.segmentCount}
                        level={visitRecorder.level}
                        isSilent={visitRecorder.isSilent}
                        micId={micId}
                        micLabel={visitRecorder.inputLabel}
                        micInputs={visitRecorder.inputs}
                        onPickMic={handlePickMic}
                        photos={photos}
                        onRetryPhotos={() => uploadPhotos(photos.filter(p => !p.path))}
                        onOpenPhoto={setPhotoViewer}
                        voiceNotes={voiceNotes}
                        transcripts={voiceTranscripts}
                        voiceStatus={voiceStatus}
                        onRetryTranscriptions={retryFailedTranscriptions}
                        captureStyle={captureStyle}
                        onCaptureStyleChange={handleCaptureStyle}
                        dictationTopics={dictationTopics}
                        onDeleteVoice={handleDeleteDictation}
                        onMoveVoice={moveVoiceToZone}
                        onQuickToggle={handleQuickToggle}
                        departure={departure}
                        onOpenDeparture={openDeparture}
                    />
                )}

                {step === 'capture' && mode === 'detail' && (
                    <div className="p-4 space-y-5 pb-28">
                        {/* La visite remplit le relevé, puis se résume pour le devis */}
                        <div className="p-3 bg-white border border-violet-200 rounded-2xl space-y-2">
                            {extractingSurvey ? (
                                <div className="flex items-center gap-2 py-1 text-sm font-semibold text-violet-700">
                                    <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                                    {fillStage || 'Analyse de la visite…'}
                                </div>
                            ) : (
                                <p className="text-xs text-gray-500">
                                    {[
                                        `${transcribedCount}/${voiceNotes.length} note${voiceNotes.length > 1 ? 's' : ''} transcrite${transcribedCount > 1 ? 's' : ''}`,
                                        `${photos.length} photo${photos.length > 1 ? 's' : ''}`,
                                        `relevé ${completeness.done}/${completeness.total}`,
                                    ].join(' · ')}
                                </p>
                            )}
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={runAutoFill}
                                    disabled={extractingSurvey || !canAnalyze}
                                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50"
                                >
                                    <Wand2 className="w-4 h-4 flex-shrink-0" />
                                    Remplir le relevé
                                </button>
                                <button
                                    type="button"
                                    onClick={() => (devisBrief && !briefLoading ? setBriefOpen(true) : handleBuildBrief())}
                                    disabled={extractingSurvey || !canAnalyze}
                                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 border border-violet-300 text-violet-700 text-sm font-semibold rounded-xl hover:bg-violet-50 disabled:opacity-50"
                                >
                                    <FileText className="w-4 h-4 flex-shrink-0" />
                                    Résumé pour devis
                                </button>
                            </div>
                        </div>

                        {/* Address */}
                        <div>
                            <div className="flex items-center gap-1.5 mb-1.5">
                                <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Adresse du chantier</p>
                                <span className="text-xs text-gray-400 font-normal normal-case">(optionnel)</span>
                            </div>
                            <input
                                type="text"
                                value={address}
                                onChange={e => setAddress(e.target.value)}
                                placeholder="Rue, ville…"
                                className="w-full px-4 py-3.5 bg-white border border-gray-200 rounded-2xl text-base focus:ring-2 focus:ring-violet-500 focus:border-transparent"
                            />
                        </div>

                        {/* Trame de relevé structurée */}
                        <div>
                            <button
                                onClick={() => setShowSurvey(v => !v)}
                                className="w-full flex items-center gap-2 px-3 py-3 bg-violet-50 border border-violet-200 rounded-2xl text-sm font-semibold text-violet-700 hover:bg-violet-100 transition-colors"
                            >
                                <ClipboardList className="w-4 h-4 flex-shrink-0" />
                                <span className="flex-1 text-left">
                                    Trame de relevé — {surveyTemplate.label}
                                    <span className="block text-xs text-violet-400 font-normal">
                                        Contexte, pièce par pièce, tableau : la base du compte rendu
                                    </span>
                                </span>
                                {hasSurveyContent(survey) && (
                                    <span className="text-violet-700 bg-violet-200 text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0">
                                        {survey.zones.length > 0
                                            ? `${survey.zones.length} pièce${survey.zones.length > 1 ? 's' : ''}`
                                            : 'remplie'}
                                    </span>
                                )}
                                {showSurvey ? <ChevronUp className="w-4 h-4 flex-shrink-0" /> : <ChevronDown className="w-4 h-4 flex-shrink-0" />}
                            </button>
                            {showSurvey && (
                                <div className="mt-2 p-3 bg-violet-50/50 border border-violet-100 rounded-2xl">
                                    <SurveyForm template={surveyTemplate} survey={survey} onChange={setSurvey} />
                                </div>
                            )}
                        </div>

                        {/* Voice notes */}
                        <div>
                            <div className="flex items-center gap-1.5 mb-2">
                                <Mic className="w-3.5 h-3.5 text-gray-400" />
                                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Notes vocales</p>
                                {voiceNotes.length > 0 && (
                                    <span className="ml-auto text-violet-600 bg-violet-50 text-xs font-semibold px-2 py-0.5 rounded-full">
                                        {voiceNotes.length}
                                    </span>
                                )}
                            </div>

                            {/* Tips panel */}
                            <button
                                onClick={() => setShowTips(v => !v)}
                                className="w-full flex items-center gap-2 px-3 py-2 mb-2 bg-amber-50 border border-amber-200 rounded-xl text-xs font-semibold text-amber-700 hover:bg-amber-100 transition-colors"
                            >
                                <Lightbulb className="w-3.5 h-3.5 flex-shrink-0" />
                                <span className="flex-1 text-left">Comment bien dicter pour l'IA ?</span>
                                {showTips ? <ChevronUp className="w-3.5 h-3.5 flex-shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 flex-shrink-0" />}
                            </button>

                            {showTips && (
                                <div className="mb-3 bg-amber-50 border border-amber-200 rounded-2xl overflow-hidden">
                                    {/* Example */}
                                    <div className="px-4 pt-3 pb-2">
                                        <p className="text-xs font-bold text-amber-800 mb-2 uppercase tracking-wide">Exemple de bonne note vocale</p>
                                        <div className="bg-white border border-amber-200 rounded-xl p-3 text-sm text-gray-700 leading-relaxed font-mono">
                                            <span className="text-violet-600 font-semibold not-italic">[Lieu]</span>{' '}
                                            "Salle de bain, 1er étage.{' '}
                                            <span className="text-blue-600 font-semibold">[Constat]</span>{' '}
                                            Carrelage mural décollé côté douche, environ 1m².{' '}
                                            <span className="text-orange-600 font-semibold">[Matériaux]</span>{' '}
                                            Carreaux 20×20 beige à remplacer, même teinte.{' '}
                                            <span className="text-green-600 font-semibold">[Action]</span>{' '}
                                            Dépose des carreaux, traitement anti-humidité, repose et rejointoiement. 2m² au total."
                                        </div>
                                    </div>

                                    {/* Rules */}
                                    <div className="px-4 pb-3 pt-1 space-y-2">
                                        <p className="text-xs font-bold text-amber-800 uppercase tracking-wide">Les 4 règles</p>
                                        {[
                                            { color: 'bg-violet-500', label: '1. Commencez par le lieu', tip: 'Pièce, étage, façade… l\'IA structure le devis par zone.' },
                                            { color: 'bg-blue-500', label: '2. Décrivez ce que vous constatez', tip: 'État actuel, défaut, anomalie. Soyez précis.' },
                                            { color: 'bg-orange-500', label: '3. Citez les matériaux & dimensions', tip: '"parquet chêne 120cm", "peinture lessivable", "3m de linéaire".' },
                                            { color: 'bg-green-500', label: '4. Terminez par l\'action à faire', tip: '"à déposer", "à reprendre", "à remplacer entièrement".' },
                                        ].map(({ color, label, tip }) => (
                                            <div key={label} className="flex gap-2.5">
                                                <div className={`w-2 h-2 rounded-full ${color} flex-shrink-0 mt-1.5`} />
                                                <div>
                                                    <p className="text-xs font-semibold text-gray-800">{label}</p>
                                                    <p className="text-xs text-gray-500">{tip}</p>
                                                </div>
                                            </div>
                                        ))}
                                        <p className="text-xs text-amber-700 bg-amber-100 rounded-lg px-3 py-2 mt-1">
                                            💡 <strong>Astuce :</strong> faites une note par pièce ou par poste de travail. L'IA génère une ligne de devis par sujet distinct.
                                        </p>
                                    </div>
                                </div>
                            )}

                            {isSupported ? (
                                <button
                                    onClick={isRecording ? handleStopRecording : startRecording}
                                    className={`w-full py-5 rounded-2xl flex flex-col items-center gap-2 transition-all active:scale-[0.97] select-none ${
                                        isRecording
                                            ? 'bg-red-500 text-white shadow-lg shadow-red-200'
                                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                    }`}
                                >
                                    {isRecording ? (
                                        <>
                                            <span className="relative flex h-10 w-10 items-center justify-center">
                                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-50" />
                                                <MicOff className="relative w-6 h-6" />
                                            </span>
                                            <span className="text-sm font-bold tabular-nums">{formatDuration(duration)} — Appuyer pour arrêter</span>
                                        </>
                                    ) : (
                                        <>
                                            <Mic className="w-8 h-8" />
                                            <span className="text-sm font-medium">Appuyer pour enregistrer</span>
                                        </>
                                    )}
                                </button>
                            ) : (
                                <div className="p-3 bg-amber-50 text-amber-700 rounded-xl text-sm text-center">
                                    Microphone non disponible sur cet appareil
                                </div>
                            )}
                            {voiceNotes.length > 0 && (
                                <div className="mt-2 space-y-2">
                                    {voiceNotes.map((note, i) => (
                                        <div key={note.id} className="flex items-center gap-3 p-3 bg-violet-50 rounded-xl">
                                            <div className="w-8 h-8 bg-violet-100 rounded-full flex items-center justify-center flex-shrink-0">
                                                <Mic className="w-4 h-4 text-violet-600" />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-sm font-medium text-gray-800">Note {i + 1}</p>
                                                <p className="text-xs text-gray-500 flex items-center gap-1">
                                                    <Clock className="w-3 h-3" />
                                                    {formatDuration(note.duration)}
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => handleDeleteVoice(note.id)}
                                                className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Photos */}
                        <div>
                            <div className="flex items-center gap-1.5 mb-2">
                                <Camera className="w-3.5 h-3.5 text-gray-400" />
                                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Photos du chantier</p>
                                {photos.length > 0 && (
                                    <span className="ml-auto text-violet-600 bg-violet-50 text-xs font-semibold px-2 py-0.5 rounded-full">
                                        {photos.length}
                                    </span>
                                )}
                            </div>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => cameraInputRef.current?.click()}
                                    className="flex-1 py-4 bg-gray-100 rounded-2xl flex flex-col items-center gap-2 text-gray-700 hover:bg-gray-200 transition-colors active:scale-[0.97]"
                                >
                                    <Camera className="w-7 h-7" />
                                    <span className="text-xs font-medium">Prendre une photo</span>
                                </button>
                                <button
                                    onClick={() => galleryInputRef.current?.click()}
                                    className="flex-1 py-4 bg-gray-100 rounded-2xl flex flex-col items-center gap-2 text-gray-700 hover:bg-gray-200 transition-colors active:scale-[0.97]"
                                >
                                    <ImageIcon className="w-7 h-7" />
                                    <span className="text-xs font-medium">Depuis la galerie</span>
                                </button>
                            </div>
                            {photos.length > 0 && (
                                <div className="mt-2 grid grid-cols-3 gap-2">
                                    {photos.map(photo => (
                                        <div key={photo.id} className="relative aspect-square rounded-xl overflow-hidden bg-gray-100">
                                            <button
                                                type="button"
                                                onClick={() => setPhotoViewer(photos.indexOf(photo))}
                                                className="w-full h-full"
                                                aria-label="Agrandir la photo"
                                            >
                                                <img src={srcOf(photo.preview)} alt="" className="w-full h-full object-cover" />
                                            </button>
                                            <button
                                                onClick={() => handleDeletePhoto(photo.id)}
                                                className="absolute top-1 right-1 w-6 h-6 bg-black/60 rounded-full flex items-center justify-center text-white hover:bg-red-500 transition-colors"
                                            >
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {/* Sans capture, ce bouton ouvrait la galerie au lieu de l'appareil photo. */}
                            <input
                                ref={cameraInputRef}
                                type="file" accept="image/*" capture="environment"
                                className="hidden"
                                onChange={e => { handlePhotosSelected(e.target.files); e.target.value = ''; }}
                            />
                            <input
                                ref={galleryInputRef}
                                type="file" accept="image/*" multiple
                                className="hidden"
                                onChange={e => { handlePhotosSelected(e.target.files); e.target.value = ''; }}
                            />
                        </div>

                        {/* Text notes */}
                        <div>
                            <div className="flex items-center gap-1.5 mb-1.5">
                                <AlignLeft className="w-3.5 h-3.5 text-gray-400" />
                                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Notes texte</p>
                                <span className="text-xs text-gray-400 font-normal normal-case">(optionnel)</span>
                            </div>
                            <textarea
                                rows={3}
                                value={textNotes}
                                onChange={e => setTextNotes(e.target.value)}
                                placeholder="Observations, mesures, matériaux repérés…"
                                className="w-full px-4 py-3.5 bg-white border border-gray-200 rounded-2xl text-base focus:ring-2 focus:ring-violet-500 focus:border-transparent resize-none"
                            />
                        </div>
                    </div>
                )}

                {/* ══ PROCESSING ═══════════════════════════════════════════ */}
                {step === 'processing' && (
                    <div className="py-12 px-6 space-y-8">
                        {PROCESSING_STEPS.map((ps) => {
                            if (ps.key === 'voice' && voiceNotes.length === 0 && !textNotes.trim()) return null;
                            if (ps.key === 'photos' && photos.length === 0) return null;
                            const stepIdx = PHASE_ORDER[ps.key];
                            const isActive = activePhase === ps.key;
                            const isDone = phaseIdx > stepIdx;
                            const isPending = !isActive && !isDone;
                            const { Icon } = ps;
                            return (
                                <div key={ps.key} className={`flex items-center gap-4 transition-opacity ${isPending ? 'opacity-40' : ''}`}>
                                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 ${
                                        isDone ? 'bg-green-100' : isActive ? 'bg-violet-100' : 'bg-gray-100'
                                    }`}>
                                        {isDone ? <CheckCircle2 className="w-6 h-6 text-green-600" />
                                            : isActive ? <Loader2 className="w-6 h-6 text-violet-600 animate-spin" />
                                            : <Icon className="w-6 h-6 text-gray-400" />}
                                    </div>
                                    <div>
                                        <p className={`text-sm font-semibold ${
                                            isDone ? 'text-green-700' : isActive ? 'text-violet-700' : 'text-gray-500'
                                        }`}>{ps.label}</p>
                                        <p className={`text-xs mt-0.5 ${
                                            isDone ? 'text-green-600' : isActive ? 'text-violet-500' : 'text-gray-400'
                                        }`}>
                                            {isDone ? 'Terminé' : isActive ? 'En cours…' : 'En attente'}
                                        </p>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* ══ RESULT ═══════════════════════════════════════════════ */}
                {step === 'result' && result && (
                    <div className="p-4 space-y-4 pb-40">

                        {/* Title */}
                        <div className="p-4 bg-violet-50 rounded-2xl">
                            <p className="text-xs font-semibold text-violet-600 mb-1 uppercase tracking-wide">Titre du devis</p>
                            <p className="font-bold text-gray-900 text-base">{result.title}</p>
                            {clientName && <p className="text-xs text-gray-500 mt-1">Client : {clientName}</p>}
                            {address && <p className="text-xs text-gray-400 mt-0.5">{address}</p>}
                        </div>

                        {/* Price cards */}
                        <div className="grid grid-cols-2 gap-3">
                            <div className="p-4 bg-white border border-gray-100 rounded-2xl">
                                <p className="text-xs text-gray-500 mb-1">Total estimé HT</p>
                                <p className="text-2xl font-bold text-gray-900">{fmtEur(totalHT)}</p>
                            </div>
                            {result.price_range && (
                                <div className="p-4 bg-white border border-gray-100 rounded-2xl">
                                    <p className="text-xs text-gray-500 mb-1">Fourchette</p>
                                    <p className="text-sm font-bold text-gray-900 leading-snug">
                                        {fmtEur(result.price_range.min)}<br />
                                        <span className="text-gray-400 font-normal">–</span> {fmtEur(result.price_range.max)}
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Meta */}
                        <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
                            <span className="flex items-center gap-1.5">
                                <TrendingUp className="w-4 h-4" />
                                {result.items.length} ligne{result.items.length > 1 ? 's' : ''}
                            </span>
                            {result.estimated_duration && (
                                <span className="flex items-center gap-1.5">
                                    <Clock className="w-4 h-4" />
                                    {result.estimated_duration}
                                </span>
                            )}
                            {result.confidence && (
                                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${CONFIDENCE_STYLES[result.confidence] || ''}`}>
                                    {CONFIDENCE_LABELS[result.confidence]}
                                </span>
                            )}
                        </div>

                        {/* Items preview */}
                        <div className="rounded-2xl border border-gray-100 overflow-hidden">
                            <div className="px-4 py-2 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                                Aperçu des lignes
                            </div>
                            <div className="divide-y divide-gray-100 max-h-48 overflow-y-auto">
                                {result.items.map((item, i) => (
                                    <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-3">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${item.type === 'material' ? 'bg-orange-400' : 'bg-violet-400'}`} />
                                            <div className="min-w-0">
                                                <p className="text-sm text-gray-700 truncate">
                                                    {item.is_optional && <span className="mr-1.5 px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 text-[10px] font-semibold uppercase">Option</span>}
                                                    {item.description}
                                                </p>
                                                {item.option_reason && <p className="text-xs text-gray-400 truncate">{item.option_reason}</p>}
                                            </div>
                                        </div>
                                        <span className="text-sm font-medium text-gray-900 flex-shrink-0 tabular-nums">
                                            {fmtEur((parseFloat(item.price) || 0) * (parseFloat(item.quantity) || 1))}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <VisitQuestionsCard questions={result.questions} onSubmit={handleRefine} loading={refining} />

                        {/* Suggestions */}
                        {result.suggestions?.length > 0 && (
                            <div className="p-3 bg-amber-50 rounded-xl border border-amber-100">
                                <p className="text-xs font-semibold text-amber-700 mb-2">À ne pas oublier :</p>
                                <ul className="space-y-1">
                                    {result.suggestions.map((s, i) => (
                                        <li key={i} className="text-xs text-amber-800 flex items-start gap-1.5">
                                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0 mt-1" />
                                            {s}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {savedReportId && (
                            <div className="flex items-center justify-center gap-1.5 text-xs text-gray-500">
                                <CheckCircle2 className="w-3.5 h-3.5 text-green-500" />
                                Visite sauvegardée
                                <button
                                    onClick={() => navigate(`/app/interventions/${savedReportId}`)}
                                    className="text-violet-600 underline ml-1"
                                >
                                    Voir le rapport
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Footer */}
            <div className="shrink-0 bg-white border-t border-gray-200 p-4">
                {step === 'capture' && mode === 'express' && (
                    <ExpressActionPad
                        template={surveyTemplate}
                        survey={survey}
                        capture={capture}
                        isRecording={visitRecorder.isRecording}
                        isSupported={visitRecorder.isSupported}
                        hasCaptured={hasCaptureContent(capture)}
                        captureStyle={captureStyle}
                        isTopic={isDictationTopic(capture.zone)}
                        onStart={startVisit}
                        onStop={stopVisit}
                        onCount={handleCount}
                        onFlag={handleFlag}
                        onUndo={handleUndo}
                        onPhotos={handleExpressPhotos}
                        onOpenCamera={handleOpenCamera}
                        cameraSupported={isInPageCameraSupported()}
                        onFinish={() => handleFinishVisit()}
                    />
                )}
                {step === 'capture' && mode === 'detail' && (
                    <button
                        onClick={handleAnalyze}
                        disabled={!canAnalyze || isRecording}
                        className="w-full flex items-center justify-center gap-2 px-4 py-3.5 bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]"
                    >
                        <Sparkles className="w-5 h-5" />
                        Générer le devis
                        {canAnalyze && (
                            <span className="text-violet-200 text-sm font-normal">
                                ({[
                                    hasSurveyContent(survey) && 'trame',
                                    voiceNotes.length > 0 && `${voiceNotes.length} note${voiceNotes.length > 1 ? 's' : ''}`,
                                    photos.length > 0 && `${photos.length} photo${photos.length > 1 ? 's' : ''}`,
                                    textNotes.trim() && 'notes texte',
                                ].filter(Boolean).join(', ')})
                            </span>
                        )}
                    </button>
                )}
                {step === 'processing' && (
                    <div className="flex items-center justify-center gap-2 text-gray-500 text-sm py-1">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Analyse en cours, merci de patienter…
                    </div>
                )}
                {step === 'result' && (
                    <div className="space-y-3">
                        <button
                            onClick={() => (devisBrief && !briefLoading ? setBriefOpen(true) : handleBuildBrief())}
                            className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-violet-300 text-violet-700 font-semibold rounded-xl hover:bg-violet-50 transition-colors active:scale-[0.98]"
                        >
                            <ClipboardList className="w-5 h-5" />
                            Résumé pour mon projet devis
                        </button>
                        <button
                            onClick={() => handleCreateDevis(false)}
                            className="w-full flex items-center justify-center gap-2 px-4 py-3.5 bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-xl transition-colors active:scale-[0.98]"
                        >
                            <FilePlus className="w-5 h-5" />
                            Créer le devis
                        </button>
                        <button
                            onClick={() => handleCreateDevis(true)}
                            className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-gray-300 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 transition-colors active:scale-[0.98]"
                        >
                            <FileText className="w-5 h-5" />
                            Créer un prédevis (estimatif)
                        </button>
                    </div>
                )}
            </div>

            <LiveCameraSheet
                open={Boolean(cameraStream)}
                stream={cameraStream}
                onClose={handleCloseCamera}
                onCapture={handleCameraCapture}
                onUseNativeCamera={() => nativePhotoInputRef.current?.click()}
                zoneLabel={capture.zone}
                isRecording={visitRecorder.isRecording}
                elapsed={visitRecorder.elapsed}
            />

            {/* Repli : appareil photo du téléphone (il prend le micro, donc le
                segment audio en cours est fermé proprement par handleExpressPhotos). */}
            <input
                ref={nativePhotoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={e => { handleExpressPhotos(e.target.files); e.target.value = ''; }}
            />

            {departureOpen && (
                <VisitDepartureSheet
                    departure={departure}
                    survey={survey}
                    onClose={() => setDepartureOpen(false)}
                    onQuickToggle={handleQuickToggle}
                    onText={(key, value) => setSurvey(s => setContexteText(s, key, value))}
                    onGoToStop={handleGoToStop}
                    onDictate={handleDictateStop}
                    onFinish={() => handleFinishVisit({ force: true })}
                    canFinish={canAnalyze && !visitRecorder.isRecording}
                    rooms={surveyTemplate?.zonePresets || []}
                    recording={visitRecorder.isRecording}
                />
            )}

            <DevisBriefSheet
                open={briefOpen}
                onClose={() => setBriefOpen(false)}
                text={devisBrief}
                onChange={setDevisBrief}
                loading={briefLoading}
                onRegenerate={handleBuildBrief}
                projectUrl={claudeProjectUrl}
                onSaveProjectUrl={handleSaveProjectUrl}
            />

            <PhotoLightbox
                photos={photos.map(p => ({
                    src: srcOf(p.preview || p.url),
                    blob: p.file,
                    name: p.name || p.file?.name || '',
                    caption: photoZonesById[p.id] || '',
                }))}
                index={photoViewer}
                onIndexChange={setPhotoViewer}
                onDelete={(_, i) => handleDeletePhoto(photos[i]?.id)}
            />
        </div>
    );
};

export default VisiteTechniqueMode;
