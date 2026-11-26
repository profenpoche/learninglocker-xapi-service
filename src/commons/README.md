# commons

Modules repris du paquet [jscommons](https://github.com/HT2-Labs/jscommons) v6.0.0 (licence MIT,
voir `LICENSE`), abandonné. Seuls les 45 fichiers utilisés par xapi-service sont conservés, à la même
place relative que dans `jscommons/src`.

Ils définissent une partie du contrat de l'API : formats d'erreur JSON (`{ errorId, message }`,
`{ errorId, warnings }`), messages, codes HTTP, vérification des scopes. Toute modification doit
garder ces formats à l'identique (vérification : suite de tests et référence golden).
