/** Un problème à montrer tel quel à la personne. Tout autre type d'erreur reste dans les journaux. */
export class Souci extends Error {
  constructor(message: string, readonly statut: 400 | 403 | 404 | 409 | 429 = 400) {
    super(message);
  }
}
export class Interdit extends Souci {
  constructor(message = 'Cette action revient à la personne, dans l’interface web.') {
    super(message, 403);
  }
}
