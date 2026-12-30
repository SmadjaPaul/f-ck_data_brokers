/** « 1 lettre », « 3 lettres » : la règle du pluriel est celle de la langue (en français, zéro est au singulier). */
export function pluriel(locale: string): (n: number, un: string, des: string) => string {
  const regles = new Intl.PluralRules(locale);
  return (n, un, des) => `${n} ${regles.select(n) === 'one' ? un : des}`;
}
