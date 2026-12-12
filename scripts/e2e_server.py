"""Disposable loopback-only fixture service. Never use its proxy policy in production."""

import shutil
import sys
import tempfile
from pathlib import Path

import h5py
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
from fixtures.acquisition import make_acquisition, make_spatial_acquisition

from tofscope.api.app import create_app
from tofscope.config import Settings

with tempfile.TemporaryDirectory(prefix="tofscope-e2e-") as d:
    root = Path(d)
    make_acquisition(root / "a.h5")
    make_acquisition(root / "b.h5")
    make_spatial_acquisition(root / "spatial.h5")
    make_spatial_acquisition(root / "spatial-many.h5", count=16)
    (root / "nested").mkdir()
    make_acquisition(root / "nested" / "c.h5")
    make_acquisition(root / "nested" / "raw.h5")
    with h5py.File(root / "nested" / "raw.h5", "r+") as raw:
        del raw["PeakData/PeakData"]
    make_acquisition(root / 'nested' / 'assumed-raw.h5')
    with h5py.File(root / 'nested' / 'assumed-raw.h5', 'r+') as raw:
        del raw['PeakData/PeakData']
        del raw['FullSpectra'].attrs['ClockPeriod']
        del raw.attrs['Configuration File Contents']
    incomplete_path = root / "nested" / "incomplete.h5"
    make_acquisition(incomplete_path)
    with h5py.File(incomplete_path, "r+") as source:
        del source["PeakData/PeakData"]
        maps = source["PeakData"].create_dataset(
            "PeakData", (4, 1, 2, 2), chunks=(1, 1, 2, 1), dtype="float32"
        )
        maps[0] = 0
    unsupported_path = root / "nested" / "unsupported-raw.h5"
    shutil.copyfile(incomplete_path, unsupported_path)
    with h5py.File(unsupported_path, "r+") as source:
        source["FullSpectra/EventList"].attrs["Compression"] = 1
    settings = Settings(
        root,
        runtime_dir=root / "runtime",
        output_root=root / "saved",
        analyses_global=128,
        mode="proxy",
        trusted_proxies=("127.0.0.1",),
        host="127.0.0.1",
        port=18764,
        public_origin="http://127.0.0.1:18763",
    )
    app = create_app(settings)

    @app.post("/test/close-analyses", status_code=204)
    def close_test_analyses():
        app.state.services.analyses.close_all()

    uvicorn.run(
        app,
        host="127.0.0.1",
        port=18764,
        proxy_headers=False,
        log_level="warning",
    )
