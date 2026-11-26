// Reprise à l'identique du paquet `boolean@0.2.0` (déprécié). Les versions 3.x changent le sens :
// « on » y devient vrai et seul le nombre 1 est vrai. Les paramètres de requête (`ascending`,
// `attachments`, `related_*`) et les options booléennes de la configuration en dépendent.
const boolean = (value: unknown): boolean => {
  if (typeof value === 'string') {
    return /^(true|t|yes|y|1)$/i.test(value.trim());
  }

  if (typeof value === 'number') {
    return value !== 0;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  return false;
};

export default boolean;
