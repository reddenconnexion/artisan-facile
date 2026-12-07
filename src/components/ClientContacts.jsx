import { useState } from 'react';
import { toast } from 'sonner';
import { Plus, Trash2, Mail, Phone, User, Pencil } from 'lucide-react';

const EMPTY_CONTACT = { name: '', role: '', email: '', phone: '' };

const INPUT_CLASS = 'block w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg text-base';

// Contacts additionnels d'un client (locataire, gardien, syndic, comptable…).
// `saveHint` : petit texte affiché sous le titre pour dire si les changements
// sont enregistrés tout seuls ou s'il reste à appuyer sur « Enregistrer ».
const ClientContacts = ({ contacts = [], onChange, saveHint }) => {
    // null = formulaire fermé, 'new' = ajout, sinon id du contact en cours de modification.
    const [editingId, setEditingId] = useState(null);
    const [draft, setDraft] = useState(EMPTY_CONTACT);
    const [nameError, setNameError] = useState(false);

    const isFormOpen = editingId !== null;

    const openNew = () => {
        setDraft(EMPTY_CONTACT);
        setNameError(false);
        setEditingId('new');
    };

    const openEdit = (contact) => {
        setDraft({
            name: contact.name || '',
            role: contact.role || '',
            email: contact.email || '',
            phone: contact.phone || '',
        });
        setNameError(false);
        setEditingId(contact.id);
    };

    const closeForm = () => {
        setEditingId(null);
        setDraft(EMPTY_CONTACT);
        setNameError(false);
    };

    const handleSave = () => {
        const cleaned = {
            name: draft.name.trim(),
            role: draft.role.trim(),
            email: draft.email.trim(),
            phone: draft.phone.trim(),
        };
        if (!cleaned.name) {
            setNameError(true);
            return;
        }
        if (editingId === 'new') {
            onChange([...contacts, { ...cleaned, id: Date.now() }]);
        } else {
            onChange(contacts.map(c => (c.id === editingId ? { ...c, ...cleaned } : c)));
        }
        closeForm();
    };

    // Suppression immédiate, mais rattrapable : « Annuler » remet le contact à sa place.
    const handleRemove = (contact) => {
        const index = contacts.findIndex(c => c.id === contact.id);
        const remaining = contacts.filter(c => c.id !== contact.id);
        onChange(remaining);
        if (editingId === contact.id) closeForm();
        toast(`Contact « ${contact.name} » supprimé`, {
            duration: 8000,
            action: {
                label: 'Annuler',
                onClick: () => {
                    const restored = [...remaining];
                    restored.splice(Math.min(index, restored.length), 0, contact);
                    onChange(restored);
                },
            },
        });
    };

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center gap-3">
                <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Contacts</h3>
                    {saveHint && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">{saveHint}</p>
                    )}
                </div>
                {!isFormOpen && (
                    <button
                        type="button"
                        onClick={openNew}
                        className="tap-target shrink-0 px-3 py-2 text-sm font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-lg flex items-center"
                    >
                        <Plus className="w-4 h-4 mr-1" />
                        Ajouter un contact
                    </button>
                )}
            </div>

            {isFormOpen && (
                <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-lg border border-gray-200 dark:border-gray-700 space-y-3">
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
                        {editingId === 'new' ? 'Nouveau contact' : 'Modifier le contact'}
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <input
                                type="text"
                                placeholder="Nom complet"
                                aria-label="Nom complet"
                                aria-invalid={nameError}
                                autoComplete="name"
                                autoCapitalize="words"
                                autoFocus
                                className={`${INPUT_CLASS} ${nameError ? 'border-red-500 dark:border-red-500' : ''}`}
                                value={draft.name}
                                onChange={(e) => {
                                    setDraft({ ...draft, name: e.target.value });
                                    if (nameError) setNameError(false);
                                }}
                            />
                            {nameError && (
                                <p className="mt-1 text-sm text-red-600" role="alert">Indiquez au moins un nom.</p>
                            )}
                        </div>
                        <input
                            type="text"
                            placeholder="Rôle (ex : locataire, gardien, comptable)"
                            aria-label="Rôle"
                            autoComplete="organization-title"
                            className={INPUT_CLASS}
                            value={draft.role}
                            onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                        />
                        <input
                            type="tel"
                            inputMode="tel"
                            placeholder="Téléphone"
                            aria-label="Téléphone"
                            autoComplete="tel"
                            className={INPUT_CLASS}
                            value={draft.phone}
                            onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                        />
                        <input
                            type="email"
                            inputMode="email"
                            placeholder="Email"
                            aria-label="Email"
                            autoComplete="email"
                            autoCapitalize="none"
                            className={INPUT_CLASS}
                            value={draft.email}
                            onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                        />
                    </div>
                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={closeForm}
                            className="tap-target px-4 py-2 text-sm text-gray-600 dark:text-gray-300 hover:text-gray-800 dark:hover:text-gray-100 rounded-lg"
                        >
                            Annuler
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            className="tap-target px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                        >
                            {editingId === 'new' ? 'Ajouter' : 'Valider'}
                        </button>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {contacts.map((contact) => (
                    <div key={contact.id} className="p-4 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg space-y-3">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <User className="w-4 h-4 shrink-0 text-gray-400" />
                                    <span className="font-medium text-gray-900 dark:text-white break-words">{contact.name}</span>
                                    {contact.role && (
                                        <span className="text-xs bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 px-2 py-0.5 rounded-full">
                                            {contact.role}
                                        </span>
                                    )}
                                </div>
                                {contact.phone && (
                                    <p className="text-sm text-gray-600 dark:text-gray-300">{contact.phone}</p>
                                )}
                                {contact.email && (
                                    <p className="text-sm text-gray-600 dark:text-gray-300 break-all">{contact.email}</p>
                                )}
                            </div>
                            <div className="flex shrink-0">
                                <button
                                    type="button"
                                    onClick={() => openEdit(contact)}
                                    aria-label={`Modifier ${contact.name}`}
                                    className="tap-target flex items-center justify-center p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-gray-800"
                                >
                                    <Pencil className="w-5 h-5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleRemove(contact)}
                                    aria-label={`Supprimer ${contact.name}`}
                                    className="tap-target flex items-center justify-center p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-gray-100 dark:hover:bg-gray-800"
                                >
                                    <Trash2 className="w-5 h-5" />
                                </button>
                            </div>
                        </div>
                        {(contact.phone || contact.email) && (
                            <div className="flex gap-2">
                                {contact.phone && (
                                    <a
                                        href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}
                                        className="tap-target flex-1 flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20 hover:bg-green-100 dark:hover:bg-green-900/40 rounded-lg"
                                    >
                                        <Phone className="w-4 h-4" />
                                        Appeler
                                    </a>
                                )}
                                {contact.email && (
                                    <a
                                        href={`mailto:${contact.email}`}
                                        className="tap-target flex-1 flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-lg"
                                    >
                                        <Mail className="w-4 h-4" />
                                        E-mail
                                    </a>
                                )}
                            </div>
                        )}
                    </div>
                ))}
                {contacts.length === 0 && !isFormOpen && (
                    <div className="col-span-full text-center py-6 text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-dashed border-gray-300 dark:border-gray-700">
                        <p>Aucun contact additionnel.</p>
                        <p className="text-sm mt-1">Locataire, gardien, syndic… ajoutez-les pour les appeler en un appui.</p>
                    </div>
                )}
            </div>
        </div>
    );
};

export default ClientContacts;
