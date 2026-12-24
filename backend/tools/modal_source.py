"""Each workspace reads the same verified public source. No production credentials in training."""

from pathlib import Path

import modal

app = modal.App("vega-sport-source")
feed = modal.Volume.from_name("vega-sport-feed", create_if_missing=True)
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("pyarrow==26.0.1", "numpy==2.5.4")
    .env({"OPENBLAS_NUM_THREADS": "1"})
)

if modal.is_local():
    from modal.workspace import Workspace

    w = Workspace.from_context()
    w.hydrate()
    if w.name not in {"training-1", "training-2", "training-3", "production-1"}:
        raise ValueError("unexpected workspace")
    for module in (
        "sport_feed",
        "ml_modal",
        "ml_opta_history",
        "ml_registry",
        "ml_matchnet_inputs",
        "ml_matchnet_bundle",
        "ml_grid",
        "xg",
    ):
        image = image.add_local_file(
            f"vega/{module}.py", remote_path=f"/root/vega/{module}.py"
        )


@app.function(
    image=image,
    schedule=modal.Cron("20 * * * *"),
    volumes={"/feed": feed},
    timeout=1800,
    max_containers=1,
    single_use_containers=True,
    memory=6144,
    cpu=2,
)
def refresh():
    from vega.sport_feed import refresh as update

    summary = update(Path("/feed"))
    feed.commit()
    print(summary)
    return summary
