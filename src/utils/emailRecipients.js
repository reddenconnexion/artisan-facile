// Champ « Pour » d'un envoi : plusieurs adresses séparées par des virgules
// ou des points-virgules. Le point-virgule (habitude Outlook) n'était pas
// reconnu : « a@x.fr;b@y.fr » partait comme une seule adresse invalide,
// le SMTP refusait l'envoi et le document passait quand même en « envoyé ».

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * @param {string} value
 * @returns {string[]} les adresses, sans espaces ni entrées vides
 */
export const splitRecipients = (value) =>
    String(value || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);

/**
 * @param {string} value
 * @returns {string[]} les adresses du champ qui ne ressemblent pas à une adresse mail
 */
export const invalidRecipients = (value) =>
    splitRecipients(value).filter(a => !EMAIL_RE.test(a));
