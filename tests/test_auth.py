import unittest

from fastapi.testclient import TestClient
from service_fixture import setup_case

from tofscope.api.app import create_app
from tofscope.config import load_settings


class AuthTests(unittest.TestCase):
    def test_local_one_use_bootstrap_csrf_and_spoofed_identity(self):
        setup_case(self, public_origin="http://testserver")
        app = create_app(self.settings, bootstrap_secret="test-secret")
        with TestClient(app) as c:
            h = {"Origin": "http://testserver"}
            self.assertEqual(c.post("/api/v1/analyses", headers=h).status_code, 401)
            r = c.post(
                "/api/v1/auth/bootstrap", json={"secret": "test-secret"}, headers=h
            )
            self.assertEqual(r.status_code, 200)
            self.assertIn("HttpOnly", r.headers["set-cookie"])
            csrf = r.json()["csrf"]
            self.assertEqual(
                c.post(
                    "/api/v1/auth/bootstrap", json={"secret": "test-secret"}, headers=h
                ).status_code,
                401,
            )
            self.assertEqual(c.post("/api/v1/analyses", headers=h).status_code, 403)
            self.assertEqual(
                c.post(
                    "/api/v1/analyses", headers=h | {"X-CSRF-Token": csrf}, json={"relative_path": "a.h5"}
                ).status_code,
                200,
            )
            self.assertEqual(
                c.get(
                    "/api/v1/analyses", headers={"x-tofscope-user": "forged"}
                ).status_code,
                401,
            )
            self.assertEqual(
                c.post(
                    "/api/v1/analyses",
                    headers=h | {"X-CSRF-Token": csrf, "Host": "evil.test"},
                ).status_code,
                403,
            )

    def test_image_cache_memory_budget_from_toml_reaches_both_session_endpoints(self):
        setup_case(self)
        self.assertEqual(self.settings.image_cache_bytes, 128 * 1024**2)
        config = self.settings.runtime_dir / "tofscope.toml"
        config.write_text("[tofscope]\nimage_cache_bytes = 750000\n")
        settings = load_settings(
            config,
            env={},
            cli={
                "data_root": self.settings.data_root,
                "runtime_dir": self.settings.runtime_dir,
                "mode": "local",
                "public_origin": "http://testserver",
            },
        )
        app = create_app(settings, bootstrap_secret="test-secret")
        with TestClient(app) as client:
            bootstrap = client.post(
                "/api/v1/auth/bootstrap",
                json={"secret": "test-secret"},
                headers={"Origin": "http://testserver"},
            )
            session = client.get("/api/v1/auth/session")
            for response in (bootstrap, session):
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["image_cache_bytes"], 750_000)

    def test_untrusted_proxy_rejected(self):
        setup_case(
            self,
            mode="proxy",
            trusted_proxies=("127.0.0.1",),
            public_origin="http://testserver",
        )
        with TestClient(create_app(self.settings)) as c:
            self.assertEqual(
                c.get(
                    "/api/v1/analyses", headers={"x-tofscope-user": "a"}
                ).status_code,
                401,
            )
