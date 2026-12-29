"""Service familial autour de fuck_data_brokers.

Le moteur (paquet fuck_data_brokers) n'est jamais importé par le serveur : il tourne dans un sous-processus par action,
avec le dossier d'une seule personne. Seuls ouvrier.py et ce qu'il importe (adaptateur, lettres_fr, reponses_fr,
courtiers) touchent au moteur.
"""
