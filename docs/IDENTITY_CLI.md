# Guide opérateur — CLI d'identité (clubs, joueurs, anciens noms, `old_id`, tampon de revue)

Point d'entrée unique : `python -m vega.panna --mode <mode> ...` ([`backend/vega/panna/__main__.py`](../backend/vega/panna/__main__.py), implémentation dans [`backend/vega/panna/identity_cli.py`](../backend/vega/panna/identity_cli.py)).

Toutes les commandes de mutation :
- supportent **`--dry-run`** (zéro écriture en base — **toujours lancer un `--dry-run` avant d'appliquer**) ;
- fonctionnent avec le rôle de collecte **`vega_collect`** (et `V2_CALC_DATABASE_URL` / `--calc-database-url` sous `vega_calc` pour les purges `agg.*` de `--mode unhijack-team`) ;
- enregistrent les noms/alias manuels dans `core.entity_names` avec `source = 'other'` (jamais écrasés par les syncs quotidiens `curated.py`, qui ne touchent qu'à `source = 'vega'`) ;
- ne nécessitent **aucun SQL ad-hoc** et **aucun ajout d'alias en dur dans Python** (les graines historiques vivent dans [`backend/vega/sources/data/team_aliases_seed.json`](../backend/vega/sources/data/team_aliases_seed.json) ; toute nouvelle correspondance se fait en base via ce CLI).

---

## Vue rapide des commandes

| Mode | Rôle | Écriture en base |
| --- | --- | --- |
| `--mode review` | Lister et filtrer la table tampon `ops.identity_review` (avec métadonnées enrichies des candidats) | Non (lecture seule) |
| `--mode resolve-item` | Arbitrer manuellement une ligne tampon (`link`, `create`, `ignore`) | Oui (`--dry-run` dispo) |
| `--mode entity-alias` | Renommer un club/joueur, ajouter des noms historiques/alias datés, attacher un `old_id`, remplacer une ancre erronée (Wikidata/TM/Opta), réinitialiser Wikidata ou mettre un lien en quarantaine | Oui (`--dry-run` dispo) |
| `--mode unhijack-team` | Réparer un club pro détourné par un club amateur homonyme (détache les matchs amateurs + clés Opta/FBref, restaure le nom et fusionne le doublon Opta + purge `agg.*`) | Oui (`--dry-run` dispo) |
| `--mode repair-match-pairs` | Fusionner chirurgicalement une liste explicite de doublons de matchs audités `--pair <dup_mid>:<canon_mid>` (préserve mi-temps, alias `is_current=false`, redirections et prévisions) | Oui (`--dry-run` dispo) |
| `--mode rotate-team-key` | Réparer une rotation d'identifiant club en cours de saison chez le même fournisseur (fusionne le doublon club, consolide les matchs 1-à-1 en doublon, promeut la clé active tout en gardant l'ancienne en alias + purge `agg.*`) | Oui (`--dry-run` dispo) |
| `--mode reep-audit` | Auditer en lecture seule la précision Reep v1 (4 seuils `>= 99,5 %`) et la RAM ARM64 | Non (lecture seule) |
| `--mode sync --native-identity` | Synchroniser les données et le registre Agonetic. Le mode manuel renvoie 1 en cas de dégradation. | Oui, sans `--dry-run` |
| `--mode identity-verify` | Comparer les propriétaires, les décisions et la disponibilité des clés avec la référence initiale. | Non |
| `--mode sync --with-reep` | Ancien mode manuel réservé aux interventions sur une version Reep validée. | Oui (`--dry-run` disponible) |

---

## 1. Lister la table tampon (`--mode review`)

Lorsque l'import ne parvient pas à relier automatiquement un club, un joueur ou un match (ou détecte une ambiguïté), il place une ligne `status = 'pending'` dans `ops.identity_review`.

```bash
# Lister les clubs ambigus ou non reliés en attente (avec détails des candidats : matchs, pays, clés actives)
python -m vega.panna --mode review --entity-type team --reason "AMBIGUOUS_*" --limit 50

# Filtrer par type d'entité, fournisseur, motif (préfixe '*' accepté) ou statut
python -m vega.panna --mode review --entity-type player --provider opta --review-status pending --limit 50
python -m vega.panna --mode review --reason "REEP_*" --limit 100
```

Options disponibles :
- `--entity-type {team,player,match,competition}`
- `--provider <fournisseur>` (`opta`, `transfermarkt`, `wikidata`, `pitchapi`, …)
- `--reason <motif>` (correspondance exacte ou préfixe terminé par `*`, ex. `"AMBIGUOUS_*"`, `"REEP_*"`)
- `--review-status {pending,linked,created,ignored,all}` (défaut : `pending`)
- `--limit <1..1000>` (défaut : `200`)

---

## 2. Traiter manuellement une ligne tampon (`--mode resolve-item`)

Chaque ligne peut être résolue soit par son `--review-id <id>`, soit par sa clé naturelle (`--entity-type`, `--provider`, `--provider-key`).

### Lier à un club ou joueur existant (`--action link`)

```bash
# Simulation d'abord (--dry-run)
python -m vega.panna --mode resolve-item \
  --review-id 123 --action link --target-id 739 \
  --record-historical-name --valid-to 2025-06-30 --retire-old-key \
  --resolved-by hugo --dry-run

# Application réelle (sans --dry-run)
python -m vega.panna --mode resolve-item \
  --review-id 123 --action link --target-id 739 \
  --record-historical-name --valid-to 2025-06-30 --retire-old-key \
  --resolved-by hugo
```

Comportement automatique :
- suit transitivement `merged_into` si `--target-id` pointe vers un ancien doublon fusionné ;
- si la cible possède déjà une clé active pour ce fournisseur : sans `--retire-old-key`, attache la nouvelle clé comme `old_id` (`is_current = false`) ; avec `--retire-old-key`, bascule l'ancienne clé en `is_current = false` (et marque son éventuelle ligne `ops.reep_links` en `superseded`) puis promeut la nouvelle clé en `is_current = true` ;
- avec `--record-historical-name`, enregistre `provider_name` dans `core.entity_names(kind='historical', source='other')` (avec `--valid-from` / `--valid-to` optionnels) ;
- préserve automatiquement `core.player_native_aliases` (`p_v*`) si un joueur natif reçoit une clé PitchAPI.

### Créer une nouvelle entité (`--action create`) ou ignorer définitivement (`--action ignore`)

```bash
# Créer un nouveau club/joueur et lier immédiatement sa clé fournisseur
python -m vega.panna --mode resolve-item --review-id 456 --action create --resolved-by hugo --dry-run

# Ignorer définitivement un petit club hors périmètre (ne reviendra plus en pending)
python -m vega.panna --mode resolve-item --review-id 789 --action ignore --resolved-by hugo --dry-run

# Forcer le ré-arbitrage d'une ligne déjà résolue
python -m vega.panna --mode resolve-item --review-id 789 --action link --target-id 739 --force --dry-run
```

---

## 3. Gérer les noms historiques, renommages, `old_id` et ancres (`--mode entity-alias`)

### Renommer un club (archive automatiquement l'ancien nom en `kind='historical'`) et attacher un `old_id`

```bash
python -m vega.panna --mode entity-alias \
  --entity-type team --target-id 739 \
  --rename-to "KSC Lokeren" --valid-from 2020-04-22 --valid-to 2025-06-30 \
  --add-old-id opta:ANCIEN_OPTA_ID \
  --dry-run
```

> Les `old_id` Opta (`is_current = false` non quarantainés) sont automatiquement reconnus par `reconcile_teams()` lors des imports futurs : ils rattachent directement le club existant sans créer de doublon.

### Ajouter un ou plusieurs noms historiques / alias (sans changer le nom actuel)

`--add-name` et `--name-kind` (`official`, `short`, `alias`, `historical`, `source_spelling`) sont répétables 1-pour-1 :

```bash
# Un seul nom historique daté + un alias de recherche dans le même appel
python -m vega.panna --mode entity-alias \
  --entity-type team --target-id 4793 \
  --add-name "Van Büyükşehir Belediyespor" --name-kind historical --valid-from 2014-07-01 --valid-to 2019-06-30 \
  --add-name "Vanspor FK" --name-kind alias \
  --dry-run
```

*(Si vous ajoutez plusieurs noms `historical` avec des dates différentes, exécutez un appel par plage de dates.)*

### Remplacer une mauvaise ancre externe (Wikidata / Transfermarkt / Opta) et réinitialiser Wikidata

```bash
# Exemple réel exécuté en prod sur KSC Lokeren (739) :
python -m vega.panna --mode entity-alias \
  --entity-type team --target-id 739 \
  --replace-wrong-key wikidata:Q221940 \
  --set-provider-id wikidata:Q95183770 \
  --reset-wikidata \
  --add-name "KSC Lokeren-Temse" --name-kind historical --valid-from 2020-04-22 --valid-to 2025-06-30 \
  --dry-run
```

### Mettre un lien erroné en quarantaine (`ops.provider_links` + miroir `ops.reep_links`)

```bash
# --quarantine-reason doit être en snake_case minuscule (^[a-z_]{1,40}$)
python -m vega.panna --mode entity-alias \
  --entity-type team --target-id 739 \
  --quarantine-link transfermarkt:999999 \
  --quarantine-reason wrong_homonym_club \
  --dry-run
```

---

## 4. Réparer un club pro détourné par un homonyme (`--mode unhijack-team`)

À utiliser lorsqu'un club pro (`--canon-id`) a reçu par erreur la clé Opta (et éventuellement FBref) ainsi que les matchs de coupe d'un homonyme amateur, tandis que ses vrais matchs Opta ont créé un doublon (`--dup-id`) — par exemple `Amiens SC` (`5412`) détourné par `Amiens AC` (`dup=15387`), ou `FC Schaffhausen` (`5527`) détourné par `SV Schaffhausen` (`dup=18826`).

```bash
# 1) Simulation (--dry-run n'ouvre pas calc_conn et n'écrit rien)
python -m vega.panna --mode unhijack-team \
  --canon-id 5412 --dup-id 15387 --dry-run

# 2) Application réelle (nécessite V2_CALC_DATABASE_URL ou --calc-database-url pour purger agg.*)
python -m vega.panna --mode unhijack-team \
  --canon-id 5412 --dup-id 15387
```

Ce que fait la commande de manière atomique :
1. Vérifie en mode *fail-closed* que les deux IDs existent, sont actifs (`merged_into IS NULL`), n'ont jamais joué l'un contre l'autre, que `--dup-id` ne porte pas de clé `pitchapi` active, et que chacun porte une clé `opta` distincte.
2. Crée une fiche club propre pour le club amateur (`--detached-name`, sinon l'ancien nom usurpé de `--canon-id`), y déplace la clé `opta` amateur (et la clé `fbref` amateur si les deux clubs possèdent deux clés `fbref` distinctes) ainsi que les matchs Opta amateurs (`season_id >= 2021`, `source = 'opta'`, hors PitchAPI) et leurs 25 tables filles.
3. Supprime l'ancien nom usurpé de `core.entity_names` sur `--canon-id`, restaure le vrai nom (`--canon-name`, sinon le nom de `--dup-id`), fusionne `--dup-id` dans `--canon-id` (`merged_into = canon_id`), transfère toutes les clés, matchs et tables d'équipe, et met à jour `ops.provider_links` puis `ops.reep_links` (`team_unhijacked` / `team_merged`).
4. Purge les lignes `agg.*` obsolètes du doublon et de l'Elo amateur isolé via `calc_conn`, puis marque les éditions touchées dans `ops.dirty_scopes` et `ops.resource_versions`.

---

## 5. Exécuter en production sur AWS Fargate (`vega-v2-panna-sync`)

En production, la base RDS est dans un VPC privé. Toutes les commandes ci-dessus se lancent directement sur la tâche déployée **`vega-v2-panna-sync`** (cluster `vega-v2`, région `us-east-2`, conteneur `panna-sync`, point d'entrée déjà configuré sur `python -m vega.panna`, variables `V2_DATABASE_URL` et `V2_CALC_DATABASE_URL` déjà injectées via SSM).

### Prérequis

```bash
aws login --profile statarena
```

### Lancer n'importe quelle commande en surchargant uniquement `command`

```bash
# Exemple : lister les 20 premiers clubs pending en prod
TASK_ARN=$(AWS_PROFILE=statarena aws ecs run-task \
  --region us-east-2 --cluster vega-v2 --launch-type FARGATE \
  --task-definition vega-v2-panna-sync \
  --network-configuration 'awsvpcConfiguration={subnets=[subnet-0233a9567335f56ce,subnet-0e72516f361932c15,subnet-04c9af303f55d9718],securityGroups=[sg-08098dc85ca063e42],assignPublicIp=ENABLED}' \
  --overrides '{"containerOverrides":[{"name":"panna-sync","command":["--mode","review","--entity-type","team","--limit","20"]}]}' \
  --query 'tasks[0].taskArn' --output text)

# Attendre la fin de la tâche
AWS_PROFILE=statarena aws ecs wait tasks-stopped --region us-east-2 --cluster vega-v2 --tasks "$TASK_ARN"

# Lire la sortie JSON dans CloudWatch Logs
TASK_ID="${TASK_ARN##*/}"
AWS_PROFILE=statarena aws logs get-log-events \
  --region us-east-2 --log-group-name /ecs/vega-v2-worker \
  --log-stream-name "panna-sync/panna-sync/${TASK_ID}" \
  --query 'events[].message' --output text
```

### Autres commandes Fargate fréquentes (remplacer uniquement le tableau `"command"`)

- **Audit Reep lecture seule (4 seuils `>= 99,5 %` + pic RAM)** :
  `["--mode","reep-audit","--scratch","/tmp/panna-scratch"]`
- **Réparation d'alias/ancre (`--dry-run` d'abord, puis retirer `"--dry-run"`)** :
  `["--mode","entity-alias","--entity-type","team","--target-id","739","--rename-to","Nouveau Nom","--valid-to","2026-06-30","--dry-run"]`
- **Réparation de club détourné (`--dry-run` d'abord, puis retirer `"--dry-run"`)** :
  `["--mode","unhijack-team","--canon-id","5412","--dup-id","15387","--dry-run"]`
- **Fusion chirurgicale de paires de matchs doublons (`--dry-run` d'abord ; ajouter `"--allow-loser-forecasts"` seulement après inspection si un doublon porte une prévision archivée)** :
  `["--mode","repair-match-pairs","--pair","806003:804730","--pair","804754:38846","--dry-run"]`
- **Rotation de clé club en cours de saison (`--dry-run` d'abord, ex. Serie B Italia `LR Vicenza` 813 / `Vicenza` 13539)** :
  `["--mode","rotate-team-key","--canon-id","813","--dup-id","13539","--provider","pitchapi","--dry-run"]`
- Pour une **synchronisation manuelle complète**, utiliser `["--mode","sync","--native-identity","--scratch","/tmp/panna-scratch"]`. Sans surcharge, ECS reprend la commande quotidienne et publie le résultat dans les alarmes de production.

### Contrôler la synchronisation quotidienne

La tâche quotidienne utilise le registre Agonetic sans télécharger Reep. Elle ajoute `--report-identity-separately`. Vérifier les deux événements `native_identity_guard` du même lot et la ligne `scheduled_sync_complete`. Une exécution saine indique `identity_source=native`, `reep_status=disabled`, `status=ok`, `identity_status=ok` et `errors=0`. Une importation complète avec des preuves insuffisantes signale `degraded` et déclenche l’alarme d’identité. Un échec de fichier ou de préservation renvoie 1. Une exécution bloquée par le verrou ne publie aucun succès.

Comparer `run_additions` pour ce lot, `batch_additions` pour tous les lots depuis la référence et `concurrent_additions` pour les autres traitements. La commande `--mode identity-verify` répartit les ajouts et retraits volontaires par source et type dans `native_inventory`. Contrôler séparément `held_proposals`. Une proposition écartée conserve le lien déjà accepté.

Un match direct doit avoir une clé PitchAPI active et sans litige. Les résultats contradictoires pour les mêmes clubs à la même date sont exclus. Un nom indépendant et deux adversaires distincts sont nécessaires. Pour les joueurs, une inscription à l’effectif peut ouvrir un dossier avant la première apparition. La validation attend des preuves indépendantes. Les nouvelles observations peuvent réactiver un dossier sans rejouer les statistiques.

### Diagnostic manuel de l’ancien rapprochement Reep

1. Vérifier `reep_load_warn`, `reep_refresh_warn` et `reep_reverse_tm_warn` dans les journaux. Un HTTP 404 permanent sur le manifeste nécessite de vérifier la disponibilité de la version épinglée. Les erreurs temporaires font l’objet de trois tentatives au maximum.
2. Pour une copie autorisée de la version épinglée, lancer `python -m vega.panna --mode reep-audit --reep-dir /chemin/vers/la-version` avec la connexion de collecte sur une base de contrôle. Le répertoire doit contenir `release.json` et les quatre Parquet d’origine. Agonetic vérifie l’empreinte SHA-256 du manifeste et celle de chaque fichier.
3. Pour évaluer une nouvelle version, utiliser `--mode reep-audit --latest` en lecture seule. Contrôler les quatre seuils de précision de 99,5 % sur des identités indépendantes et la couverture réelle. La tâche exige des correspondances Opta réciproques avec Transfermarkt pour les équipes et les joueurs et avec FBref ou Understat pour les matchs. Un audit partiel peut servir au diagnostic. Ne changer la version et l’empreinte dans `reep.py` qu’après validation des trois catégories. Le sélecteur `latest` est interdit en écriture.
4. Le mode natif reprend les rencontres et compositions en attente (`complete:identity_pending` ou ancien `complete`) après vérification des empreintes. Il recherche aussi les identités sur des rencontres antérieures à la fenêtre de 60 jours. Les statistiques historiques stabilisées restent soumises au filtre incrémental. Seul l’ancien mode Reep inscrit une version `complete:reep=<version>`.

Voir le [déploiement coordonné et les deux alarmes](../infra/aws/README.md#pannadata-import-and-identity-recovery).

### Mesurer les liens Opta dans Agonetic

`python -m vega.panna --mode opta-coverage` lit le registre courant dans une seule transaction en lecture seule. La tâche Fargate accepte la surcharge `["--mode","opta-coverage"]`. La commande ne télécharge rien, ne modifie aucun lien et ne publie aucun succès de synchronisation. Les journaux ne contiennent que des compteurs.

Pour chaque catégorie, le dénominateur est le nombre de clés Opta courantes du registre. Pour chaque fournisseur cible, on distingue les liens absents (`absent`), ceux qui existent mais font l’objet d’un refus, conflit ou examen (`withheld`), ceux dont au moins une extrémité est attribuée à Reep (`reep`) et les autres (`unattributed_to_reep`). Les clés retirées ne comptent pas. Une même entité peut figurer chez plusieurs fournisseurs. Ne pas additionner ces colonnes entre fournisseurs.

L’absence d’attribution directe à Reep ne prouve ni l’indépendance des attributs de départ ni la précision du lien. Exclure les données biographiques provenant de Reep de toute validation indépendante. Pour une nouvelle source, vérifier séparément les joueurs, les clubs et les matchs sur des identités connues et sur des cas ambigus avant toute promotion.

### Passage au registre natif Opta

La collecte utilise la même base Agonetic. Les identifiants externes restent dans PostgreSQL. Les rapports contiennent les effectifs agrégés et les références des lots. Les rôles applicatifs ne peuvent ni modifier ni supprimer la référence initiale. La migration 247 installe des déclencheurs sur des tables existantes et exige un déploiement complet avec arrêt coordonné du worker.

1. Déployer le code, la base et les filtres CloudWatch. Conserver la commande quotidienne existante pendant les contrôles. Avec la révision déployée de la tâche PannaData, exécuter `--mode identity-baseline`. La première exécution fige toutes les clés et leur propriétaire, leur statut, les alias, les redirections, les décisions et la provenance dans une transaction cohérente. Toute nouvelle exécution compare avec cette même référence.
2. Exiger `ok=true` dans `--mode identity-verify`. Vérifier les nouvelles clés des autres traitements séparément. L’import natif s’arrête seulement si une clé Opta de la référence ou d’un lot est perdue, retirée ou déplacée hors d’une fusion enregistrée (`opta_keys_lost`, `batch_keys_lost`). Les autres écarts donnent `drift=true` dans `native_identity_guard` et `ok=false` dans cet audit, sans arrêter l’import. La clé d’un match retiré puis supprimé par son calendrier public n’est pas une perte. Examiner les changements concurrents avec l’administrateur. Ne pas remplacer la référence pour contourner un écart.

   Pour corriger une mauvaise clé Opta de la référence, utiliser uniquement `resolve-item`, `entity-alias`, `unhijack-team` ou `rotate-team-key`. Dans la même transaction, la commande enregistre dans `ops.identity_corrections` le propriétaire et le statut qu'elle vient d'écrire (migration 251). L'import accepte cet état et le compte dans `corrected`. Il s'arrête encore si la clé change ensuite sans commande, y compris si l'ancien mauvais lien revient (`reverted`). Une modification SQL directe n'est jamais approuvée. L'import n'attribue plus une clé supprimée par `--replace-wrong-key` : la rattacher à son vrai propriétaire avec une commande.
3. Exécuter `--mode native-identity-audit`, puis `--mode sync --native-identity --replay-squads --scratch /tmp/panna-scratch` deux fois. Contrôler les rapports avant et après chaque lot. Le second passage sur les mêmes données doit conserver les clés et ne rien réécrire. Un nouvel effectif conserve la date et l’empreinte du fichier, même pour les joueurs sans match ou sans correspondance. Les candidats en attente restent séparés des identifiants actifs. L’absence d’un joueur dans une liste ne prouve aucun transfert.
4. Exécuter `--mode native-identity-replay --since 2026-07-01 --through 2026-12-20 --verify-public-history` en adaptant les dates, dans une fenêtre maximale de 366 jours. Ce contrôle en lecture seule compare les apparitions historiques et les transferts déclarés avec les routes publiques. Un résultat `no_evidence` laisse le cas ouvert. Un nouvel arrivant dans la fenêtre historique peut avoir déjà joué ailleurs.
5. Lancer `--mode native-identity-validate` en lecture seule. La tâche vérifie les empreintes des trois fichiers Opta et masque les associations à prédire. Elle rapproche les clubs à partir du nom et de deux adversaires distincts avec date, côté et score concordants. Elle évalue les joueurs avec les feuilles de match PitchAPI indépendantes et les numéros de maillot. Le rapport sépare les résultats corrects, les erreurs, les abstentions et les prédictions sans référence. Une erreur, des entrées invalides ou l’absence de cas évaluables pour les clubs ou les joueurs empêchent la validation. Le contrôle porte sur les correspondances déjà connues hors Reep. Il ne garantit pas la précision sur les nouveaux joueurs.
6. Avant de modifier la commande quotidienne, vérifier la couverture indépendante, les conflits et les décisions. Écarter les liens Reep comme preuve indépendante. Un effectif ou une identité de nom suffit seulement à proposer un candidat. Aucune modification du registre par lot sur la seule foi d’un fichier de remplacement. Après activation, vérifier le prochain vrai `scheduled_sync_complete` et refaire `--mode identity-verify`.

Le calendrier principal peut avoir été remplacé par Opta. La validation des clubs accepte aussi les confrontations précédentes que PitchAPI a publiées avec date UTC, équipes et score final distincts du match qui contient la liste. Elle exige une provenance PitchAPI explicite et exclut les clés contestées, les doublons contradictoires et les adversaires liés par Reep. Les confrontations peuvent remonter à 540 jours. La validation des joueurs reste limitée à 90 jours. Contrôler `club_evidence`, `tested`, `wrong` et `abstained`. Un échantillon vide ne valide aucune règle.

La migration 250 conserve aussi le résultat original communiqué par PitchAPI dans `ops.independent_fixture_results`. Le collecteur l'enregistre avant la réconciliation. Chaque rencontre conserve ses clés source, ses noms d'équipe, sa date et ses scores. Lors du rapprochement, Agonetic vérifie de nouveau le propriétaire de chaque clé. Un résultat retiré, un conflit entre les sources ou une clé litigieuse ne peut pas servir de preuve. Ce registre privé ne modifie aucun identifiant public.

Pour initialiser une période après déploiement, exécuter une tâche ponctuelle sur la définition du **collecteur** avec `--capture-fixture-results` et une liste de une à huit compétitions actives séparées par des virgules. Utiliser uniquement des clés de championnat PitchAPI de la saison courante. Vérifier la révision, le nombre de calendriers validés, le nombre de matchs terminés et le nombre d'écritures. Refaire la validation masquée sur la définition PannaData. Les secrets du collecteur restent sur sa propre tâche.

Pour une nouvelle association de joueur, le collecteur conserve les noms fournis par PitchAPI sur les fiches actives. Un nom affiché par Agonetic peut venir d’Opta et ne constitue pas une confirmation indépendante. Plusieurs orthographes sur une même apparition comptent pour une seule observation. Une correspondance incertaine reste en attente.

La tâche réévalue les candidats lors des changements de calendrier, de nom indépendant ou de composition, même si les fichiers Opta restent identiques. Elle réexamine aussi les désaccords avec Transfermarkt quand la vérification de l’effectif ne signale plus de conflit. Elle contrôle alors de nouveau toutes les preuves avant d’accepter le lien. Pour limiter le coût, le signal de reprise lié aux matchs porte sur les 512 dernières rencontres admissibles de chacune des deux saisons autour de la publication et sur les confrontations historiques retenues. Une correction plus ancienne peut attendre le prochain changement de fichier ou de signal. Le rapprochement vérifie alors les fichiers complets. Les statistiques déjà stabilisées conservent leur fenêtre incrémentale. Un effectif contradictoire après un départ est conservé comme conflit, sans supprimer les apparitions précédentes.

La validation masquée lit l’effectif, les preuves indépendantes et les réponses de référence dans une seule transaction en lecture seule. La tâche la ferme avant de parcourir les trois fichiers vérifiés. Les réponses des joueurs restent séparées de la prédiction jusqu’au calcul des scores. Une modification concurrente devient visible lors de la validation suivante.

Les contrôles manuels n’émettent jamais de succès planifié. Un contrôle en échec peut déclencher l’alarme de sortie non nulle de la tâche. Pour un échec de sélection historique, relever uniquement `stage` et `sqlstate`, puis contrôler le plan sur une base de test. Ne pas augmenter le délai de la requête.

Une arrivée déclarée dans les 90 derniers jours peut confirmer une présence dans l’effectif avant le premier match. La dernière opération effective doit être unique, encore présente dans une lecture Transfermarkt réussie à moins de 30 jours de l’effectif et viser le même club et le même joueur déjà identifiés. Les prêts, retours, arrivées libres et mouvements internes sont admis. Une annonce, une sortie sans destination ou deux mouvements simultanés ne confirment aucune arrivée. `move_confirmed` est une partie de `tm_confirmed`. Ce signal ne crée aucune correspondance. Les joueurs sans preuve indépendante restent candidats et conservent leurs observations datées.

Les nouvelles associations acceptées portent une référence de lot dans `ops.native_identity_additions`. Les preuves des clubs et joueurs se trouvent dans `ops.native_identity_evidence`. Pour un retour arrière, arrêter le chemin concerné et vérifier les propriétaires actuels, les liens dépendants et les faits ajoutés avant toute action. Seul l’administrateur peut exécuter `SELECT ops.retire_native_batch($1::uuid)` dans une transaction contrôlée. La procédure conserve les clés historiques, ne touche pas à la référence et refuse une réattribution. Elle ne retire pas les statistiques importées. Vérifier de nouveau les clés avant de valider la transaction.
