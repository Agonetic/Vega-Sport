# Agonetic — POC Trajectoire de Tir (Audit Opta + Vision sur Modal)

Ce runbook documente les **Étapes 0 et 1** du modèle de trajectoire de tir Agonetic :
1. **Étape 0 (Audit Opta)** : mesurer la couverture réelle des qualifiers post-shot Opta F24 (`120` *swerve_left*, `121` *swerve_right*, `122` *swerve_moving*, `115` *rising*, `116` *dipping*, `117` *lob*, `133` *deflected*, `102`/`103` *goalmouth*) et exporter un **Golden Set stratifié de 40 tirs**.
2. **Étape 1 (POC Vidéo sur Modal GPU)** : comparer objectivement trois approches sur ce Golden Set :
   - **Baseline nulle (sans vidéo)** : prior géométrique pied + couloir terrain (`geometric_prior_predict`),
   - **Baseline VLM open-weights** : `Qwen/Qwen2.5-VL-7B-Instruct` sur planche chronologique 3×3 (`L4`),
   - **Pipeline géométrique** : détection ballon haute résolution (`imgsz=1280`) + homographie terrain DLT + ajustement robuste de Bézier ancré sur `(x_m, y_m) -> (end_x_m, end_y_m)` (`fit_shot_curve`).

> **Quarantaine pré-shot / post-shot :** tous ces signaux (`120`, `121`, `122`, `115`, `116`, `117`, `133`, `102`, `103`) sont strictement **post-shot**. Ils servent à la carte des tirs (courbes de Bézier), au profilage technique des finisseurs et au **PSxG / xGOT**, jamais au modèle xG pré-shot ([vega/xg.py](vega/xg.py)).

---

## Étape 0 — Auditer les qualifiers Opta et générer le Golden Set

### Option A (recommandée) — Sur Modal (`training-1`, zéro credential RDS)

L’app [tools/modal_shot_trajectory.py](tools/modal_shot_trajectory.py) est verrouillée aux workspaces `training-1`, `training-2` et `training-3` et lit le volume `vega-sport-feed` en **lecture seule**.

```sh
cd backend

# 1. Audit instantané sur le volume vega-sport-feed déjà synchronisé
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step audit --source feed --run-name dec2026 --target-size 40

# 2. Audit complet sur tout l'archive opta-latest (EPL, Ligue 1, Primeira Liga, UCL)
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step audit --source opta_latest --run-name full-opta --target-size 40

# Récupérer localement le rapport Markdown et le manifeste Golden Set
MODAL_PROFILE=training-1 modal volume get agonetic-shot-trajectory-poc \
  runs/full-opta/audit_report.md ./audit_report.md
MODAL_PROFILE=training-1 modal volume get agonetic-shot-trajectory-poc \
  runs/full-opta/golden_set.json ./golden_set.json
```

### Option B — En local (Parquets locaux ou dump feed)

```sh
python3 backend/tools/audit_shot_qualifiers.py \
  --parquet-dir /chemin/vers/opta_parquets \
  --out-dir /tmp/agonetic_shot_audit \
  --target-size 40
```

### Option C — Contrôle direct sur RDS (optionnel, partition-pruned)

Pour compter la couverture exacte en base (y compris l’intersection avec `core.match_highlights`), imprimez la requête SQL compatible guardrails (`season_id::smallint` obligatoire) :

```sh
python3 backend/tools/audit_shot_qualifiers.py --print-rds-sql
```

---

## Étape 1 — Lancer le POC vidéo sur le Golden Set (30–50 tirs)

> **Discipline légale / CGU :** le pipeline ne télécharge pas automatiquement de flux YouTube. Pour le POC R&D, placez vos clips autorisés (fenêtres de ~2–4 s centrées sur chaque tir, nommées `gs_001.mp4`, `gs_002.mp4`, … ou référencées dans `clips_index.json`) dans le volume Modal privé `agonetic-shot-trajectory-poc`.

### 1.1 Déposer les clips et (optionnel) les homographies 4+ points

```sh
cd backend

# Uploader les clips dans /poc/clips/
MODAL_PROFILE=training-1 modal volume put agonetic-shot-trajectory-poc \
  ./clips /clips

# (Optionnel) Fichier d'homographies par clip :
# {"gs_001": {"image_uv": [[u1, v1], ...], "pitch_xy_m": [[88.5, 13.84], ...]}}
MODAL_PROFILE=training-1 modal volume put agonetic-shot-trajectory-poc \
  ./homographies.json runs/full-opta/homographies.json
```

### 1.2 Extraire les frames haute résolution + planches 3×3

```sh
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step frames --run-name full-opta
```

### 1.3 Évaluer en parallèle la baseline VLM et le pipeline Tracking + Bézier

```sh
# Baseline VLM open-weights sur GPU L4 (aucune vidéo envoyée hors Modal)
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step vlm --run-name full-opta --model-id Qwen/Qwen2.5-VL-7B-Instruct

# Pipeline géométrique haute résolution (imgsz=1280 + homographie + fit_shot_curve)
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step track --run-name full-opta

# Tableau comparatif (Prior géométrique vs VLM vs Ball Tracking vs Opta / labels humains)
MODAL_PROFILE=training-1 modal run -m tools.modal_shot_trajectory \
  --step compare --run-name full-opta
```

---

## Convention physique & limite connue (parallaxe 3D)

- **Convention de signe (`swerve_signed_m`)** dans le repère UEFA `105 × 68 m` (`+x` vers le but, `+y` vers la gauche du tireur) :
  - `swerve_signed_m > 0` → **`swerve_left` (Opta `120`)** : la balle part à droite de la corde `P0 -> P1` et s’enroule vers la gauche ; point de contrôle Bézier `C = M - 2 * swerve_signed_m * n_left`.
  - `swerve_signed_m < 0` → **`swerve_right` (Opta `121`)** : la balle part à gauche de la corde et s’enroule vers la droite.
- **Parallaxe verticale sur caméra monoculaire :** projeter un ballon aérien (`z > 0`) sur le plan du sol (`z = 0`) par homographie 2D introduit un décalage apparent proportionnel à la hauteur `z(s)` (effet notable sur les lobs et frappes montantes). Le POC mesure cet écart contre Opta et les labels humains : s’il dégrade la précision sur les frappes hautes, l’étape suivante remplacera l’homographie 2D par une calibration caméra 3×4 (`PnLCalib`) contrainte par `z(0) ≈ 0.1 m` et `z(1) = goal_crossed_z`.

---

## Critères Go / No-Go avant l’Étape 2 (UI `MatchShotMap.jsx` + xGOT)

1. **Si Opta `120`/`121`/`122`/`117` a déjà une couverture solide (ex. ≥ 15–20 % des tirs cadrés non bloqués avec cohérence Magnus vérifiée)** :
   - On peut livrer immédiatement les **courbes de Bézier** sur `MatchShotMap.jsx` (via `bezier_control_point_from_swerve`) et les tags de frappe pour tous les matchs couverts par Opta — à coût zéro GPU et sans dépendance vidéo.
2. **Pour passer la brique vidéo en modèle v1 (en complément ou sur matchs sans qualifiers Opta)** :
   - Couverture utilisable **≥ 70 %** sur les tirs présents en vidéo,
   - **Macro-F1 ≥ 0.75** et **Cohen's κ ≥ +0.20 au-dessus du prior géométrique sans vidéo**,
   - Reproductibilité vérifiée sur un jeu de test humain indépendant (≥ 50 tirs, zéro fuite).
