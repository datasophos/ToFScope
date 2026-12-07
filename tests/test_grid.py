import unittest
from dataclasses import replace

import numpy as np

from tofscope.presentation.grid import project


class GridProjectionTests(unittest.TestCase):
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
