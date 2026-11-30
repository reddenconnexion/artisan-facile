// Un RDV de visite (métré, diagnostic, premier RDV…) documente l'état avant
// travaux : ses photos se rangent d'office dans « Avant ».
const FIRST_VISIT_LABEL = /(?<![\p{L}\d])(visite|diagnostic|m[ée]tr[ée]|estimation|rep[ée]rage|premi[eè]re?\s+(visite|rdv)|1(er|re)\s+rdv)(?![\p{L}\d])/iu;

export const isFirstVisitLabel = (label = '') => FIRST_VISIT_LABEL.test(String(label ?? ''));
