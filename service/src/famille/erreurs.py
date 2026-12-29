"""Les erreurs montrées telles quelles à la personne ou à son agent."""


class Souci(Exception):
    """Quelque chose que la personne peut corriger. Le message est en français et sans secret."""


class Interdit(Souci):
    """Une action réservée à la personne, demandée par un agent ou une tâche."""
