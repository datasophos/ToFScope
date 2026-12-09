"""Exercise release-feed pagination without contacting GitHub."""

import importlib.util
import shutil
import unittest
from unittest.mock import Mock, patch


@unittest.skipUnless(
    importlib.util.find_spec("great_docs"), "documentation dependencies absent"
)
class ReleaseFeedTests(unittest.TestCase):
    def test_paginates_and_excludes_unpublished_tags(self):
        from scripts import build_docs

        def feed(tags):
            entries = "".join(
                f'<entry><link href="https://github.com/o/r/releases/tag/{tag}"/>'
                f"<title>{tag}</title><content>notes</content></entry>"
                for tag in tags
            )
            return (
                f'<feed xmlns="http://www.w3.org/2005/Atom">{entries}</feed>'.encode()
            )

        def response(tags):
            result = Mock(content=feed(tags))
            result.raise_for_status.return_value = None
            return result

        pages = [response(["v2", "tag-only"]), response(["v1"]), response([])]
        with (
            patch.object(build_docs, "_original_fetch", return_value=[]),
            patch.object(build_docs.requests, "get", side_effect=pages) as get,
            patch.object(
                build_docs,
                "release_metadata",
                side_effect=[("2026-01-01", False), None, ("2025-01-01", True)],
            ),
        ):
            releases = build_docs.fetch_releases(None, "o", "r", 50)
        self.assertEqual([release["tag_name"] for release in releases], ["v2", "v1"])
        self.assertTrue(releases[1]["prerelease"])
        self.assertTrue(get.call_args_list[1].args[0].endswith("?after=tag-only"))
        self.assertTrue(get.call_args_list[2].args[0].endswith("?after=v1"))

    @unittest.skipUnless(shutil.which("quarto"), "Quarto is not installed")
    def test_html_feed_content_preserves_compare_link_in_changelog(self):
        from html.parser import HTMLParser
        from subprocess import run
        from xml.sax.saxutils import escape

        from great_docs.core import GreatDocs

        from scripts import build_docs

        url = "https://github.com/o/r/compare/v1...v2"
        html = (
            f'<h2>Full Changelog</h2><p><a href="{url}">Compare releases</a></p>'
            f'<p><a href="{url}">{url}</a></p>'
        )
        feed = (
            '<feed xmlns="http://www.w3.org/2005/Atom"><entry>'
            '<link href="https://github.com/o/r/releases/tag/v2"/>'
            f'<title>v2</title><content type="html">{escape(html)}</content>'
            "</entry></feed>"
        )
        response = Mock(content=feed.encode())
        response.raise_for_status.return_value = None
        with (
            patch.object(build_docs, "_original_fetch", return_value=[]),
            patch.object(
                build_docs.requests,
                "get",
                side_effect=[
                    response,
                    Mock(content=b'<feed xmlns="http://www.w3.org/2005/Atom"/>'),
                ],
            ),
            patch.object(
                build_docs, "release_metadata", return_value=("2026-01-01", False)
            ),
        ):
            releases = build_docs.fetch_releases(None, "o", "r", 50)
        body = GreatDocs._linkify_github_references(releases[0]["body"], "o", "r")
        rendered = run(
            ["quarto", "pandoc", "-f", "markdown", "-t", "html"],
            input=body,
            text=True,
            capture_output=True,
            check=True,
        ).stdout

        class Links(HTMLParser):
            def __init__(self):
                super().__init__()
                self.hrefs = []

            def handle_starttag(self, tag, attrs):
                if tag == "a":
                    self.hrefs.append(dict(attrs).get("href"))

        links = Links()
        links.feed(rendered)
        self.assertEqual(links.hrefs, [url, url])
