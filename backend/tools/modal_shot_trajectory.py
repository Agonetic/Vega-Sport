"""Agonetic Shot Trajectory POC on Modal (training workspaces only).

Isolated R&D app (`agonetic-shot-trajectory-poc`) that NEVER touches `production-1` or RDS:
  - Reads `vega-sport-feed` strictly read-only at `/feed` (or downloads SHA-256 verified
    `opta-latest` PannaData parquets into ephemeral `/tmp` for full-archive audits).
  - Writes POC artifacts to a dedicated Modal Volume `agonetic-shot-trajectory-poc` at `/poc`.

Steps supported via `modal run -m tools.modal_shot_trajectory --step <step>`:
  1. `audit`     — Audit Opta F24 post-shot qualifiers (`120`/`121`/`122`/`115`/`116`/`117`/`133`)
                   and generate a stratified 30-50 shot `golden_set.json`.
  2. `frames`    — Extract high-res frames (`720p`/`1080p`, never `224x224`) + chronological 3x3
                   contact sheets for staged clips in `/poc/clips/<golden_id>.mp4`.
  3. `vlm`       — Run open-weights VLM baseline (`Qwen/Qwen2.5-VL-7B-Instruct`) on GPU L4
                   against each Golden Set contact sheet (zero external video upload).
  4. `track`     — Run high-res ball detection (`imgsz=1280` YOLO-ball / optional TrackNet hook)
                   + homography projection + anchored Bézier curve fit (`fit_shot_curve`).
  5. `compare`   — Side-by-side Go/No-Go benchmark comparing `geometric_prior` (no video),
                   `vlm_baseline`, and `ball_tracking` against Opta / human labels.

Legal / ToS discipline:
  This app intentionally does NOT scrape or download YouTube streams automatically. Stage
  authorized R&D clips into the Modal volume explicitly (`modal volume put`) for POC testing.
"""

from __future__ import annotations

from datetime import UTC, datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import modal

ALLOWED_WORKSPACES = frozenset({"training-1", "training-2", "training-3"})
POC_ROOT = Path("/poc")
FEED_ROOT = Path("/feed")

app = modal.App("agonetic-shot-trajectory-poc")
feed_vol = modal.Volume.from_name("vega-sport-feed", create_if_missing=True).with_mount_options(
    read_only=True
)
poc_vol = modal.Volume.from_name("agonetic-shot-trajectory-poc", create_if_missing=True)
hf_cache_vol = modal.Volume.from_name("agonetic-hf-cache", create_if_missing=True)

_LOCAL_MODULES = (
    ("vega/shot_trajectory.py", "/root/vega/shot_trajectory.py"),
    ("vega/xg.py", "/root/vega/xg.py"),
    ("vega/seasons.py", "/root/vega/seasons.py"),
    ("vega/sport_feed.py", "/root/vega/sport_feed.py"),
    ("vega/ml_modal.py", "/root/vega/ml_modal.py"),
    ("vega/panna/__init__.py", "/root/vega/panna/__init__.py"),
    ("vega/panna/catalog.py", "/root/vega/panna/catalog.py"),
    ("tools/audit_shot_qualifiers.py", "/root/tools/audit_shot_qualifiers.py"),
)


def _attach_local_code(img: modal.Image) -> modal.Image:
    if not modal.is_local():
        return img
    from modal.workspace import Workspace

    w = Workspace.from_context()
    w.hydrate()
    if w.name not in ALLOWED_WORKSPACES:
        raise ValueError(
            f"agonetic-shot-trajectory-poc must run in {sorted(ALLOWED_WORKSPACES)}, got {w.name!r}"
        )
    backend_dir = Path(__file__).resolve().parents[1]
    out = img.add_local_file(
        str(backend_dir / "vega/__init__.py"), remote_path="/root/vega/__init__.py"
    )
    for src, dst in _LOCAL_MODULES:
        out = out.add_local_file(str(backend_dir / src), remote_path=dst)
    return out


cpu_image = _attach_local_code(
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "libgl1", "libglib2.0-0")
    .pip_install(
        "pyarrow==24.0.0",
        "numpy==2.2.6",
        "opencv-python-headless==4.11.0.86",
        "pillow==11.2.1",
    )
    .env({"OPENBLAS_NUM_THREADS": "1", "PYTHONPATH": "/root"})
)

vlm_image = _attach_local_code(
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(
        "torch==2.6.0",
        "torchvision==0.21.0",
        "transformers==4.51.3",
        "accelerate==1.6.0",
        "qwen-vl-utils==0.0.11",
        "pillow==11.2.1",
        "numpy==2.2.6",
    )
    .env({"HF_HOME": "/hf-cache", "PYTHONPATH": "/root"})
)

track_image = _attach_local_code(
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "libgl1", "libglib2.0-0")
    .pip_install(
        "torch==2.6.0",
        "torchvision==0.21.0",
        "ultralytics==8.3.107",
        "opencv-python-headless==4.11.0.86",
        "numpy==2.2.6",
    )
    .env({"YOLO_CONFIG_DIR": "/tmp/ultralytics", "PYTHONPATH": "/root"})
)


def _run_dir(run_name: str) -> Path:
    safe = "".join(ch for ch in run_name if ch.isalnum() or ch in ("-", "_"))
    if not safe:
        raise ValueError("Invalid run_name")
    return POC_ROOT / "runs" / safe


def _write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")
    tmp.replace(path)


@app.function(
    image=cpu_image,
    volumes={str(FEED_ROOT): feed_vol, str(POC_ROOT): poc_vol},
    timeout=1800,
    memory=6144,
    cpu=2,
)
def audit_opta(
    source: str = "feed",
    target_size: int = 40,
    run_name: str = "latest",
    seed: int = 20261217,
    min_date: str | None = None,
) -> dict:
    """Step 0: Audit Opta F24 trajectory qualifiers (`120`/`121`/`122`/`117`) and export Golden Set.

    `source="feed"` scans `/feed` (`vega-sport-feed` volume, instant).
    `source="opta_latest"` downloads SHA-256 verified PannaData `opta-latest` parquets to `/tmp`
    for full multi-season coverage statistics.
    """
    from tools.audit_shot_qualifiers import format_markdown_report
    from vega.shot_trajectory import (
        audit_shot_records,
        iter_feed_volume_events,
        iter_parquet_dir_events,
        select_golden_set,
    )
    from vega import sport_feed

    out = _run_dir(run_name)
    out.mkdir(parents=True, exist_ok=True)

    if source == "feed":
        fixtures, events = iter_feed_volume_events(FEED_ROOT)
        report, candidates = audit_shot_records(
            events, fixture_index=fixtures, collect_candidates=True, min_candidate_date=min_date
        )
    elif source == "opta_latest":
        manifest = sport_feed.bus()
        inventory = sport_feed.pins(manifest, datetime.now(UTC), None)
        with TemporaryDirectory() as tmp:
            src = Path(tmp)
            for name, (size_bytes, expected_sha) in inventory.items():
                if name == "opta_lineups.parquet":
                    continue
                dest = src / name
                with urlopen(sport_feed.URL + name, timeout=180) as resp, dest.open("wb") as fh:
                    written = 0
                    while chunk := resp.read(1024 * 1024):
                        written += len(chunk)
                        if written > size_bytes:
                            raise ValueError(f"Oversized asset {name}")
                        fh.write(chunk)
                sport_feed.verify(dest, size_bytes, expected_sha)
            fixtures, events = iter_parquet_dir_events(src)
            report, candidates = audit_shot_records(
                events, fixture_index=fixtures, collect_candidates=True, min_candidate_date=min_date
            )
    else:
        raise ValueError("source must be 'feed' or 'opta_latest'")

    golden_set = select_golden_set(candidates, target_size=target_size, seed=seed, min_date=min_date)
    report["meta"] = {
        "source": source,
        "run_name": run_name,
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "target_size": target_size,
        "seed": seed,
    }
    _write_json(out / "audit_report.json", report)
    _write_json(out / "golden_set.json", golden_set)
    md = format_markdown_report(report, golden_set)
    (out / "audit_report.md").write_text(md, encoding="utf-8")
    poc_vol.commit()

    print(md)
    return {
        "source": source,
        "run_name": run_name,
        "shots_total": report["overall"]["shots_total"],
        "goals": report["overall"]["goals"],
        "curve_counts": report["overall"]["curve_counts"],
        "curve_rates": report["overall"]["curve_rates"],
        "vertical_counts": report["overall"]["vertical_counts"],
        "geometric_prior_benchmark": report.get("geometric_prior_benchmark"),
        "golden_set_size": len(golden_set),
    }


@app.function(
    image=cpu_image,
    volumes={str(POC_ROOT): poc_vol},
    timeout=900,
    memory=4096,
    cpu=2,
)
def extract_clip_frames(
    run_name: str = "latest",
    fps: float = 15.0,
    grid_frames: int = 9,
    max_width: int = 1280,
) -> dict:
    """Step 1A: Extract full-resolution frames & 3x3 chronological contact sheets for staged clips.

    Expects clips under `/poc/clips/<golden_id>.mp4` (optionally with `/poc/runs/<run_name>/clips_index.json`
    providing `{"gs_001": {"clip": "match1.mp4", "start_s": 12.4, "end_s": 15.0}}`).
    """
    import cv2
    from PIL import Image, ImageDraw

    out = _run_dir(run_name)
    golden_path = out / "golden_set.json"
    if not golden_path.is_file():
        raise FileNotFoundError(f"Run `audit_opta` first; missing {golden_path}")
    golden_set = json.loads(golden_path.read_text(encoding="utf-8"))

    clips_index_path = out / "clips_index.json"
    clips_index = json.loads(clips_index_path.read_text(encoding="utf-8")) if clips_index_path.is_file() else {}
    clips_dir = POC_ROOT / "clips"

    extracted = []
    missing = []
    for shot in golden_set:
        gid = shot["golden_id"]
        spec = clips_index.get(gid, {})
        clip_name = spec.get("clip") or f"{gid}.mp4"
        clip_path = clips_dir / clip_name
        if not clip_path.is_file():
            missing.append(gid)
            continue

        cap = cv2.VideoCapture(str(clip_path))
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        start_s = float(spec.get("start_s", 0.0))
        end_s = spec.get("end_s")
        start_frame = max(0, int(round(start_s * src_fps)))
        end_frame = int(round(float(end_s) * src_fps)) if end_s is not None else int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        step = max(1, int(round(src_fps / max(1.0, fps))))

        frame_dir = out / "frames" / gid
        frame_dir.mkdir(parents=True, exist_ok=True)
        cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)
        saved_meta = []
        idx = start_frame
        while idx < end_frame:
            ok, bgr = cap.read()
            if not ok:
                break
            if (idx - start_frame) % step == 0:
                h, w = bgr.shape[:2]
                if w > max_width:
                    scale = max_width / float(w)
                    bgr = cv2.resize(bgr, (max_width, int(round(h * scale))), interpolation=cv2.INTER_AREA)
                t_rel = (idx - start_frame) / src_fps
                fname = f"f_{len(saved_meta):04d}.jpg"
                cv2.imwrite(str(frame_dir / fname), bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
                saved_meta.append({"file": fname, "t_s": round(t_rel, 4), "width": bgr.shape[1], "height": bgr.shape[0]})
            idx += 1
        cap.release()
        if not saved_meta:
            missing.append(gid)
            continue

        # Build chronological 3x3 contact sheet for VLM + visual inspection.
        cols = 3
        rows = max(1, (grid_frames + cols - 1) // cols)
        pick_indices = [
            int(round(k * (len(saved_meta) - 1) / max(1, grid_frames - 1)))
            for k in range(min(grid_frames, len(saved_meta)))
        ]
        tile_w, tile_h = 448, 252
        sheet = Image.new("RGB", (cols * tile_w, rows * tile_h), (12, 12, 14))
        draw = ImageDraw.Draw(sheet)
        for pos, fidx in enumerate(pick_indices):
            meta = saved_meta[fidx]
            img = Image.open(frame_dir / meta["file"]).convert("RGB").resize((tile_w, tile_h))
            gx, gy = (pos % cols) * tile_w, (pos // cols) * tile_h
            sheet.paste(img, (gx, gy))
            draw.rectangle([gx + 6, gy + 6, gx + 124, gy + 28], fill=(0, 0, 0))
            draw.text((gx + 12, gy + 11), f"#{pos + 1}  {meta['t_s']:.2f}s", fill=(255, 255, 255))
        sheet_path = frame_dir / "contact_sheet.jpg"
        sheet.save(sheet_path, quality=92)
        _write_json(frame_dir / "frames.json", saved_meta)
        extracted.append({"golden_id": gid, "frames": len(saved_meta), "contact_sheet": str(sheet_path)})

    poc_vol.commit()
    return {"run_name": run_name, "extracted_count": len(extracted), "missing_count": len(missing), "missing_ids": missing[:20]}


@app.function(
    image=vlm_image,
    gpu="L4",
    volumes={str(POC_ROOT): poc_vol, "/hf-cache": hf_cache_vol},
    timeout=1800,
    memory=16384,
)
def run_vlm_baseline(
    run_name: str = "latest",
    model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct",
) -> dict:
    """Step 1B: Evaluate open-weights VLM baseline on Golden Set contact sheets (GPU L4)."""
    import torch
    from PIL import Image
    from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration
    from vega.shot_trajectory import build_vlm_prompt, evaluate_predictions, parse_vlm_response

    out = _run_dir(run_name)
    golden_set = json.loads((out / "golden_set.json").read_text(encoding="utf-8"))

    processor = AutoProcessor.from_pretrained(model_id)
    model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
        model_id,
        torch_dtype=torch.bfloat16,
        device_map="auto",
    )

    predictions = {}
    gold_curves, pred_curves = [], []
    for shot in golden_set:
        gid = shot["golden_id"]
        sheet_path = out / "frames" / gid / "contact_sheet.jpg"
        if not sheet_path.is_file():
            continue
        prompt = build_vlm_prompt(shot)
        image = Image.open(sheet_path).convert("RGB")
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": image},
                    {"type": "text", "text": prompt},
                ],
            }
        ]
        text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = processor(text=[text], images=[image], padding=True, return_tensors="pt").to(model.device)
        with torch.inference_mode():
            generated_ids = model.generate(**inputs, max_new_tokens=180, do_sample=False)
        trimmed = generated_ids[:, inputs.input_ids.shape[1] :]
        raw_out = processor.batch_decode(trimmed, skip_special_tokens=True)[0]
        parsed = parse_vlm_response(raw_out)
        parsed["raw_output"] = raw_out[:500]
        predictions[gid] = parsed
        gold_curves.append(shot["opta_curve_label"])
        pred_curves.append(parsed["curve_label"])

    metrics = evaluate_predictions(gold_curves, pred_curves) if gold_curves else None
    payload = {
        "model_id": model_id,
        "evaluated_at_utc": datetime.now(UTC).isoformat(),
        "metrics_vs_opta": metrics,
        "predictions": predictions,
    }
    _write_json(out / "vlm_predictions.json", payload)
    poc_vol.commit()
    hf_cache_vol.commit()
    return {"run_name": run_name, "model_id": model_id, "clips_scored": len(predictions), "metrics_vs_opta": metrics}


@app.function(
    image=track_image,
    gpu="L4",
    volumes={str(POC_ROOT): poc_vol},
    timeout=1800,
    memory=16384,
)
def run_ball_tracking_poc(
    run_name: str = "latest",
    detector_weights: str = "yolov8s.pt",
    imgsz: int = 1280,
    conf_thresh: float = 0.12,
) -> dict:
    """Step 1C: High-res ball detection + pitch homography + anchored Bézier swerve fit.

    Reads per-clip 4+ landmark homographies from `/poc/runs/<run_name>/homographies.json`:
        {"gs_001": {"image_uv": [[u1, v1], ...], "pitch_xy_m": [[X1, Y1], ...]}}
    (Swap in automated PnLCalib/TVCalib pitch-keypoint inference once the POC benchmark validates
    ball-tracking lift over the VLM & geometric prior baselines.)
    """
    from ultralytics import YOLO
    from vega.shot_trajectory import (
        compute_homography,
        evaluate_predictions,
        fit_shot_curve,
        project_points,
    )

    out = _run_dir(run_name)
    golden_set = json.loads((out / "golden_set.json").read_text(encoding="utf-8"))
    hom_path = out / "homographies.json"
    homographies = json.loads(hom_path.read_text(encoding="utf-8")) if hom_path.is_file() else {}

    weights_override = POC_ROOT / "weights" / detector_weights
    model = YOLO(str(weights_override) if weights_override.is_file() else detector_weights)
    SPORTS_BALL_COCO_CLASS = 32

    results = {}
    gold_curves, pred_curves = [], []
    for shot in golden_set:
        gid = shot["golden_id"]
        frame_dir = out / "frames" / gid
        meta_path = frame_dir / "frames.json"
        if not meta_path.is_file() or gid not in homographies:
            continue

        anchors = shot.get("anchors_m", {})
        if (
            anchors.get("x_m") is None
            or anchors.get("y_m") is None
            or anchors.get("end_x_m") is None
            or anchors.get("end_y_m") is None
        ):
            continue

        h_spec = homographies[gid]
        H, hom_rmse = compute_homography(h_spec["image_uv"], h_spec["pitch_xy_m"])
        frames_meta = json.loads(meta_path.read_text(encoding="utf-8"))

        observations_m = []
        raw_detections = []
        for fmeta in frames_meta:
            preds = model.predict(
                source=str(frame_dir / fmeta["file"]),
                imgsz=imgsz,
                conf=conf_thresh,
                classes=[SPORTS_BALL_COCO_CLASS],
                verbose=False,
            )
            if not preds or preds[0].boxes is None or len(preds[0].boxes) == 0:
                continue
            boxes = preds[0].boxes
            best_idx = int(boxes.conf.argmax().item())
            xyxy = boxes.xyxy[best_idx].tolist()
            conf = float(boxes.conf[best_idx].item())
            u = 0.5 * (xyxy[0] + xyxy[2])
            v = 0.5 * (xyxy[1] + xyxy[3])
            pitch_pt = project_points(H, [(u, v)])[0]
            observations_m.append((float(fmeta["t_s"]), float(pitch_pt[0]), float(pitch_pt[1]), conf))
            raw_detections.append(
                {
                    "t_s": fmeta["t_s"],
                    "u": round(u, 2),
                    "v": round(v, 2),
                    "x_m": round(float(pitch_pt[0]), 3),
                    "y_m": round(float(pitch_pt[1]), 3),
                    "conf": round(conf, 4),
                }
            )

        fit = fit_shot_curve(
            (anchors["x_m"], anchors["y_m"]),
            (anchors["end_x_m"], anchors["end_y_m"]),
            observations_m,
        )
        results[gid] = {
            "homography_rmse_m": round(hom_rmse, 4),
            "detections_count": len(raw_detections),
            "fit": fit.to_dict(),
            "detections": raw_detections,
        }
        gold_curves.append(shot["opta_curve_label"])
        pred_curves.append(fit.curve_label)

    metrics = evaluate_predictions(gold_curves, pred_curves) if gold_curves else None
    payload = {
        "detector_weights": detector_weights,
        "imgsz": imgsz,
        "evaluated_at_utc": datetime.now(UTC).isoformat(),
        "metrics_vs_opta": metrics,
        "results": results,
    }
    _write_json(out / "tracking_predictions.json", payload)
    poc_vol.commit()
    return {"run_name": run_name, "clips_tracked": len(results), "metrics_vs_opta": metrics}


@app.function(
    image=cpu_image,
    volumes={str(POC_ROOT): poc_vol},
    timeout=300,
)
def compare_models(run_name: str = "latest") -> dict:
    """Step 1D: Compare Geometric Prior vs VLM Baseline vs Ball Tracking on the Golden Set."""
    from vega.shot_trajectory import evaluate_predictions

    out = _run_dir(run_name)
    golden_set = json.loads((out / "golden_set.json").read_text(encoding="utf-8"))
    human_path = out / "human_labels.json"
    human = json.loads(human_path.read_text(encoding="utf-8")) if human_path.is_file() else {}
    vlm_path = out / "vlm_predictions.json"
    vlm = json.loads(vlm_path.read_text(encoding="utf-8")).get("predictions", {}) if vlm_path.is_file() else {}
    trk_path = out / "tracking_predictions.json"
    trk = json.loads(trk_path.read_text(encoding="utf-8")).get("results", {}) if trk_path.is_file() else {}

    def _score_against(label_source: str):
        g_prior, p_prior = [], []
        g_vlm, p_vlm = [], []
        g_trk, p_trk = [], []
        for shot in golden_set:
            gid = shot["golden_id"]
            gold = human.get(gid) if label_source == "human" else shot.get("opta_curve_label")
            if not gold:
                continue
            g_prior.append(gold)
            p_prior.append(shot.get("prior_curve_pred", "unknown"))
            if gid in vlm:
                g_vlm.append(gold)
                p_vlm.append(vlm[gid].get("curve_label", "unknown"))
            if gid in trk:
                g_trk.append(gold)
                p_trk.append(trk[gid].get("fit", {}).get("curve_label", "unknown"))
        return {
            "geometric_prior": evaluate_predictions(g_prior, p_prior) if g_prior else None,
            "vlm_baseline": evaluate_predictions(g_vlm, p_vlm) if g_vlm else None,
            "ball_tracking": evaluate_predictions(g_trk, p_trk) if g_trk else None,
        }

    summary = {
        "run_name": run_name,
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "golden_set_size": len(golden_set),
        "vs_opta": _score_against("opta"),
        "vs_human": _score_against("human") if human else None,
    }
    _write_json(out / "comparison_report.json", summary)
    poc_vol.commit()
    print(json.dumps(summary, indent=2, sort_keys=True))
    return summary


@app.local_entrypoint()
def main(
    step: str = "audit",
    source: str = "feed",
    run_name: str = "latest",
    target_size: int = 40,
    min_date: str | None = None,
    model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct",
):
    if step == "audit":
        res = audit_opta.remote(
            source=source,
            target_size=target_size,
            run_name=run_name,
            min_date=min_date,
        )
    elif step == "frames":
        res = extract_clip_frames.remote(run_name=run_name)
    elif step == "vlm":
        res = run_vlm_baseline.remote(run_name=run_name, model_id=model_id)
    elif step == "track":
        res = run_ball_tracking_poc.remote(run_name=run_name)
    elif step == "compare":
        res = compare_models.remote(run_name=run_name)
    else:
        raise ValueError(f"Unknown step {step!r}; expected audit|frames|vlm|track|compare")
    print(json.dumps(res, indent=2, sort_keys=True))
