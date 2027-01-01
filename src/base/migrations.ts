import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/** On ajoute une migration, on ne modifie jamais une ancienne. */
export const migrations: Record<string, Migration> = {
  '001_socle': {
    async up(db: Kysely<unknown>) {
      const table = (nom: string) => db.schema.createTable(nom);
      /** Supprimer un compte emporte tout ce qui est à lui. */
      const aLui = (nom: string) => table(nom).addColumn('compte_id', 'text', (c) => c.notNull().references('comptes.id').onDelete('cascade'));

      await table('globaux').addColumn('cle', 'text', (c) => c.primaryKey()).addColumn('valeur', 'text', (c) => c.notNull()).execute();
      await table('comptes')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('nom', 'text', (c) => c.notNull())
        .addColumn('courriel', 'text', (c) => c.notNull())
        .addColumn('role', 'text', (c) => c.notNull())
        .addColumn('etat', 'text', (c) => c.notNull().defaultTo('actif'))
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('vu', 'bigint', (c) => c.notNull())
        .addColumn('verrou', 'bigint', (c) => c.notNull().defaultTo(0))
        .execute();
      await aLui('reglages').addColumn('cle', 'text', (c) => c.notNull()).addColumn('valeur', 'text', (c) => c.notNull())
        .addPrimaryKeyConstraint('reglages_pk', ['compte_id', 'cle']).execute();
      await aLui('secrets').addColumn('nom', 'text', (c) => c.notNull()).addColumn('chiffre', 'text', (c) => c.notNull())
        .addPrimaryKeyConstraint('secrets_pk', ['compte_id', 'nom']).execute();
      await aLui('demandes')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('courtier', 'text', (c) => c.notNull())
        .addColumn('ref', 'text', (c) => c.notNull().unique())
        .addColumn('etat', 'text', (c) => c.notNull())
        .addColumn('issue', 'text')
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('envoyee', 'bigint')
        .addColumn('cloturee', 'bigint')
        .addUniqueConstraint('une_demande_par_courtier', ['compte_id', 'courtier'])
        .execute();
      await aLui('lettres')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('demande_id', 'text', (c) => c.notNull().references('demandes.id').onDelete('cascade'))
        .addColumn('genre', 'text', (c) => c.notNull())
        .addColumn('expediteur', 'text', (c) => c.notNull())
        .addColumn('reponse_a', 'text', (c) => c.notNull())
        .addColumn('destinataire', 'text', (c) => c.notNull())
        .addColumn('objet', 'text', (c) => c.notNull())
        .addColumn('corps', 'text', (c) => c.notNull())
        .addColumn('message_id', 'text', (c) => c.notNull().unique())
        .addColumn('en_reponse_a', 'text')
        .addColumn('etat', 'text', (c) => c.notNull())
        .addColumn('empreinte_confirmee', 'text')
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('confirmee', 'bigint')
        .addColumn('pas_avant', 'bigint', (c) => c.notNull().defaultTo(0))
        .addColumn('debut', 'bigint')
        .addColumn('fin', 'bigint')
        .addColumn('erreur', 'text', (c) => c.notNull().defaultTo(''))
        .execute();
      await db.schema.createIndex('lettres_file').on('lettres').columns(['etat', 'pas_avant']).execute();
      await db.schema.createIndex('lettres_compte').on('lettres').columns(['compte_id', 'debut']).execute();
      await aLui('reponses')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('demande_id', 'text', (c) => c.references('demandes.id').onDelete('cascade'))
        .addColumn('message_id', 'text', (c) => c.notNull())
        .addColumn('de', 'text', (c) => c.notNull())
        .addColumn('objet', 'text', (c) => c.notNull())
        .addColumn('texte', 'text', (c) => c.notNull())
        .addColumn('genre', 'text', (c) => c.notNull())
        .addColumn('recu', 'bigint', (c) => c.notNull())
        .addColumn('lue', 'integer', (c) => c.notNull().defaultTo(0))
        .addUniqueConstraint('reponse_une_fois', ['compte_id', 'message_id'])
        .execute();
      await aLui('journal')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('quand', 'bigint', (c) => c.notNull())
        .addColumn('acteur', 'text', (c) => c.notNull())
        .addColumn('action', 'text', (c) => c.notNull())
        .addColumn('detail', 'text', (c) => c.notNull())
        .execute();
      await aLui('notes')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('courtier', 'text', (c) => c.notNull())
        .addColumn('texte', 'text', (c) => c.notNull())
        .addColumn('auteur', 'text', (c) => c.notNull())
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .execute();
      await aLui('traces')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('source', 'text', (c) => c.notNull())
        .addColumn('titre', 'text', (c) => c.notNull())
        .addColumn('lien', 'text', (c) => c.notNull())
        .addColumn('detail', 'text', (c) => c.notNull())
        .addColumn('gravite', 'integer', (c) => c.notNull())
        .addColumn('tri', 'text', (c) => c.notNull().defaultTo(''))
        .addColumn('avis', 'text', (c) => c.notNull().defaultTo(''))
        .addColumn('decision', 'text', (c) => c.notNull().defaultTo(''))
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addUniqueConstraint('trace_une_fois', ['compte_id', 'source', 'lien'])
        .execute();
      await aLui('gestes').addColumn('geste', 'text', (c) => c.notNull()).addColumn('fait', 'bigint', (c) => c.notNull())
        .addPrimaryKeyConstraint('gestes_pk', ['compte_id', 'geste']).execute();
      await aLui('fils')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('service', 'text', (c) => c.notNull())
        .addColumn('identifiant', 'text', (c) => c.notNull())
        .addColumn('etat', 'text', (c) => c.notNull().defaultTo('relie'))
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addUniqueConstraint('fil_unique', ['compte_id', 'service'])
        .execute();
      await aLui('jetons')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('nom', 'text', (c) => c.notNull())
        .addColumn('empreinte', 'text', (c) => c.notNull().unique())
        .addColumn('niveau', 'text', (c) => c.notNull())
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('expire', 'bigint', (c) => c.notNull())
        .addColumn('vu', 'bigint')
        .execute();
      await table('invitations')
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('empreinte', 'text', (c) => c.notNull().unique())
        .addColumn('nom', 'text', (c) => c.notNull())
        .addColumn('role', 'text', (c) => c.notNull())
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('expire', 'bigint', (c) => c.notNull())
        .addColumn('prise', 'bigint')
        .execute();
    },
  },
  /** Boîte commune : les courriers qu'on ne sait donner à personne sont seulement comptés. */
  '002_courrier': {
    async up(db: Kysely<unknown>) {
      await db.schema.createTable('non_rattaches').addColumn('id', 'text', (c) => c.primaryKey()).addColumn('recu', 'bigint', (c) => c.notNull()).execute();
    },
  },
  '003_suivi': {
    async up(db: Kysely<unknown>) {
      await db.schema.alterTable('fils').addColumn('sites', 'text', (c) => c.notNull().defaultTo('')).execute();
      await db.schema.alterTable('fils').addColumn('sorte', 'text', (c) => c.notNull().defaultTo('achats')).execute();
    },
  },
  /** Un lien de récupération vise un compte existant ; une invitation ordinaire n'en vise aucun. */
  '004_identite': {
    async up(db: Kysely<unknown>) {
      await db.schema.alterTable('invitations').addColumn('compte_id', 'text', (c) => c.references('comptes.id').onDelete('cascade')).execute();
    },
  },
  /** « Mes adresses » : ce qu'une personne fait chercher sur elle-même. Saisie libre, résultats à elle seule. */
  '005_adresses': {
    async up(db: Kysely<unknown>) {
      await db.schema.createTable('identifiants')
        .addColumn('compte_id', 'text', (c) => c.notNull().references('comptes.id').onDelete('cascade'))
        .addColumn('id', 'text', (c) => c.primaryKey())
        .addColumn('sorte', 'text', (c) => c.notNull())
        .addColumn('valeur', 'text', (c) => c.notNull())
        .addColumn('libelle', 'text', (c) => c.notNull().defaultTo(''))
        .addColumn('cree', 'bigint', (c) => c.notNull())
        .addColumn('vu', 'bigint')
        .addUniqueConstraint('identifiant_unique', ['compte_id', 'sorte', 'valeur'])
        .execute();
    },
  },
  /** Le contrôle des mots de passe d'un export du gestionnaire, fait dans le navigateur : seuls des drapeaux par service arrivent ici. */
  '006_mots': {
    async up(db: Kysely<unknown>) {
      await db.schema.alterTable('fils').addColumn('mots', 'text', (c) => c.notNull().defaultTo('')).execute();
      await db.schema.alterTable('fils').addColumn('mots_le', 'bigint').execute();
    },
  },
};
