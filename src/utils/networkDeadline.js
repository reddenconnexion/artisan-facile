/**
 * Attend une requête au plus `ms`. Sur un réseau saturé, elle peut rester
 * suspendue sans échouer : le dépassement est signalé comme une coupure
 * réseau (cf. isNetworkError). Un résultat tardif est ignoré.
 */
export const withNetworkDeadline = (request, ms) => {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(
            new Error('Réseau trop lent'), { isNetworkTimeout: true },
        )), ms);
    });
    return Promise.race([Promise.resolve(request), deadline]).finally(() => clearTimeout(timer));
};
