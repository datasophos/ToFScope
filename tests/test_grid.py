import unittest
from contextlib import contextmanager
from dataclasses import replace
from unittest.mock import patch
from weakref import ref

import numpy as np

from tofscope.presentation.grid import prepare_se_preview, project, spatial_axis


class GridProjectionTests(unittest.TestCase):
    def test_spatial_axis_only_constructs_roi_coordinates(self):
        arange = np.arange
        with patch("tofscope.presentation.grid.np.arange", wraps=arange) as indices:
            calibrated = spatial_axis("x", 4096, 200, 200, 2048)
        indices.assert_called_once_with(200, 201)
        self.assertEqual(calibrated.values, [100.25])
        self.assertEqual(calibrated.boundaries, [100, 100.5])
        pixels = spatial_axis("x", 4096, 200, 201, None)
        self.assertEqual(pixels.values, [200, 201])
        self.assertEqual(pixels.boundaries, [199.5, 200.5, 201.5])


    def test_projection_orientations_and_coverage(self):
        data = np.arange(24).reshape(2, 3, 4)
        roi = (1, 3, 1, 2)
        crop = data[:, 1:, 1:]
        np.testing.assert_array_equal(
            project(data, (1, 2), (1, 2), roi, "xy"), crop.sum(axis=0)
        )
        for orientation, dimension in [("xz", 1), ("yz", 2)]:
            result = project(data, (1, 2), (0, 2), roi, orientation)
            self.assertTrue(np.isnan(result[0]).all())
            np.testing.assert_array_equal(result[1:], crop.sum(axis=dimension))
        self.assertTrue(np.isnan(project(data, (1, 2), (0, 0), roi, "xy")).all())
        np.testing.assert_array_equal(project(data, (1, 2), (2, 2), roi, "xy"), crop[1])


class GridApiTests(unittest.TestCase):
    def test_small_grid_does_not_reserve_the_full_response_limit(self):
        from fastapi.testclient import TestClient
        from service_fixture import setup_case

        from tofscope.api.app import create_app

        setup_case(
            self,
            mode="proxy",
            trusted_proxies=("testclient",),
            public_origin="http://testserver",
            response_bytes=2**20,
            analysis_bytes=2**16,
        )
        headers = {"x-tofscope-user": "grid", "Origin": "http://testserver"}
        with TestClient(create_app(self.settings)) as client:
            response = client.post(
                "/api/v1/analyses", headers=headers, json={"relative_path": "a.h5"}
            )
            self.assertEqual(response.status_code, 200, response.text)
            analysis = response.json()
            with patch(
                "tofscope.presentation.grid.spatial_axis", wraps=spatial_axis
            ) as spatial:
                response = client.post(
                    f"/api/v1/analyses/{analysis['id']}/grid/projections",
                    headers=headers,
                    json={
                        "revision": analysis["revision"],
                        "tiles": [{
                            "signal_id": analysis["signals"][0]["id"],
                            "orientation": "xz",
                            "start": 0,
                            "end": 0,
                        }],
                    },
                )
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["tiles"][0]["frame_range"], [0, 0])
            self.assertEqual([call.args[0] for call in spatial.call_args_list], ["x"])

    def test_grid_requests_are_bounded_revision_checked_and_owner_scoped(self):
        from fastapi.testclient import TestClient
        from service_fixture import setup_case

        from tofscope.api.app import create_app

        setup_case(
            self,
            mode="proxy",
            trusted_proxies=("testclient",),
            public_origin="http://testserver",
        )
        headers = {"x-tofscope-user": "grid", "Origin": "http://testserver"}
        with TestClient(create_app(self.settings)) as client:
            response = client.post(
                "/api/v1/analyses", headers=headers, json={"relative_path": "a.h5"}
            )
            self.assertEqual(response.status_code, 200, response.text)
            analysis = response.json()
            endpoint = f"/api/v1/analyses/{analysis['id']}/grid/projections"
            tile = {
                "signal_id": analysis["signals"][0]["id"],
                "orientation": "xy",
                "start": 0,
                "end": 0,
            }
            payload = {"revision": analysis["revision"], "tiles": [tile]}
            response = client.post(endpoint, headers=headers, json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["tiles"][0]["frame_range"], [0, 0])
            entry = client.app.state.services.analyses.entry("grid", analysis["id"])
            with entry.lock:
                snapshot = entry.snapshot
                pending = replace(snapshot.signals[0], id="pending", recipe=None)
                entry.snapshot = replace(snapshot, signals=(*snapshot.signals, pending))
            response = client.post(
                endpoint,
                headers=headers,
                json={**payload, "tiles": [{**tile, "signal_id": pending.id}]},
            )
            self.assertEqual(response.status_code, 422, response.text)
            self.assertEqual(response.json()["code"], "invalid_input")
            self.assertEqual(
                client.post(
                    endpoint, headers=headers, json={**payload, "revision": 99}
                ).status_code,
                409,
            )
            self.assertEqual(
                client.post(
                    endpoint, headers=headers, json={**payload, "tiles": [tile] * 17}
                ).status_code,
                422,
            )
            self.assertEqual(
                client.post(
                    endpoint,
                    headers={**headers, "x-tofscope-user": "other"},
                    json=payload,
                ).status_code,
                404,
            )

    def test_se_tiles_average_only_the_requested_frames_and_valid_pixels(self):
        from fastapi.testclient import TestClient
        from service_fixture import setup_case

        from tofscope.api.app import create_app

        setup_case(
            self,
            mode="proxy",
            trusted_proxies=("testclient",),
            public_origin="http://testserver",
        )
        headers = {"x-tofscope-user": "grid", "Origin": "http://testserver"}
        with TestClient(create_app(self.settings)) as client:
            response = client.post(
                "/api/v1/analyses", headers=headers, json={"relative_path": "a.h5"}
            )
            self.assertEqual(response.status_code, 200, response.text)
            analysis = response.json()
            endpoint = f"/api/v1/analyses/{analysis['id']}/grid/projections"
            tile = {"signal_id": "@se", "orientation": "xy"}
            repository = client.app.state.services.repository
            metadata_refs = []
            original_metadata = repository.metadata

            @contextmanager
            def remember_metadata(*args, **kwargs):
                with original_metadata(*args, **kwargs) as metadata:
                    metadata_refs.append(ref(metadata))
                    yield metadata

            def check_preview(*args, **kwargs):
                self.assertEqual(len(metadata_refs), 1)
                self.assertIsNone(metadata_refs[0]())
                return prepare_se_preview(*args, **kwargs)

            with (
                patch.object(repository, "metadata", side_effect=remember_metadata) as metadata,
                patch("tofscope.presentation.grid.prepare_se_preview", side_effect=check_preview),
            ):
                response = client.post(
                    endpoint,
                    headers=headers,
                    json={
                        "revision": analysis["revision"],
                        "tiles": [
                            {**tile, "start": 0, "end": 1},
                            {**tile, "start": 1, "end": 1},
                            {**tile, "start": 2, "end": 2},
                        ],
                    },
                )
            metadata.assert_called_once()
            self.assertEqual(response.status_code, 200, response.text)
            average, single, missing = response.json()["tiles"]
            self.assertEqual(average["values"], [[4, 6], [7, 9]])
            self.assertEqual(single["values"], [[6, 8]])
            self.assertEqual(missing["coverage"], [[False]])
            self.assertEqual(average["palette"], "gray")
            self.assertEqual(
                [t["frame_range"] for t in (average, single, missing)],
                [[0, 1], [1, 1], [2, 2]],
            )
            response = client.post(
                endpoint,
                headers=headers,
                json={
                    "revision": analysis["revision"],
                    "tiles": [{**tile, "orientation": "xz", "start": 0, "end": 1}],
                },
            )
            self.assertEqual(response.status_code, 422, response.text)

            command = client.post(
                f"/api/v1/analyses/{analysis['id']}/commands",
                headers=headers,
                json={
                    "request_id": "grid-se-roi",
                    "expected_revision": analysis["revision"],
                    "dataset_generation": analysis["dataset"]["generation"],
                    "command": {"type": "set_roi", "roi": [1, 1, 0, 0]},
                },
            )
            self.assertEqual(command.status_code, 200, command.text)
            cropped = client.post(
                endpoint,
                headers=headers,
                json={
                    "revision": command.json()["revision"],
                    "tiles": [{**tile, "start": 0, "end": 1}],
                },
            )
            self.assertEqual(cropped.status_code, 200, cropped.text)
            panel = cropped.json()["tiles"][0]
            self.assertEqual(panel["values"], [[6], [9]])
            self.assertEqual(panel["axes"][0]["boundaries"], [10, 20])
            self.assertEqual(panel["axes"][0]["unit"], "µm")

            tiles = [
                {**tile, "start": 1, "end": 1},
                {**tile, "signal_id": analysis["signals"][0]["id"], "start": 1, "end": 1},
            ]
            payload = {"revision": command.json()["revision"], "tiles": tiles}
            full = client.post(endpoint, headers=headers, json={**payload, "use_roi": False})
            self.assertEqual(full.status_code, 200, full.text)
            se, sims = full.json()["tiles"]
            self.assertEqual(se["values"], [[6, 8]])
            self.assertEqual(sims["values"], [[12, 13]])
            self.assertEqual(se["axes"][0]["boundaries"], [0, 10, 20])
            self.assertEqual(sims["axes"][0]["boundaries"], [0, 10, 20])
            self.assertEqual(se["frame_range"], [1, 1])
            self.assertEqual(sims["frame_range"], [1, 1])
            stored = client.get(f"/api/v1/analyses/{analysis['id']}", headers=headers)
            self.assertEqual(stored.json()["roi"], [1, 1, 0, 0])
            self.assertEqual(stored.json()["revision"], command.json()["revision"])
