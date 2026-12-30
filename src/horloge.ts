export const JOUR = 86_400;
/** Les instants sont des secondes entières, partout. */
export type Horloge = () => number;
export const horloge: Horloge = () => Math.floor(Date.now() / 1000);
