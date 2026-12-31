import hashlib
import io
import os
import subprocess
import tarfile
import tempfile
import time
import pytest
import requests

PORT = 7777
BASE_URL = f"http://localhost:{PORT}"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
TEST_IMAGES_DIR = None


@pytest.fixture(scope="module", autouse=True)
def server():
    global TEST_IMAGES_DIR
    TEST_IMAGES_DIR = tempfile.mkdtemp(prefix="pastebin-pytest-images-")
    env = os.environ.copy()
    env["DISABLE_IMAGE_GEN"] = "1"
    env["IMAGES_DIR"] = TEST_IMAGES_DIR
    proc = subprocess.Popen(["node", "server.js"], env=env)

    started = False
    for _ in range(20):
        try:
            r = requests.get(BASE_URL, timeout=1)
            if r.status_code == 200:
                started = True
                break
        except requests.exceptions.RequestException:
            time.sleep(0.5)

    if not started:
        proc.terminate()
        pytest.fail("Server did not start in time")

    yield
    proc.terminate()
    proc.wait()
    import shutil
    shutil.rmtree(TEST_IMAGES_DIR, ignore_errors=True)


def test_homepage_and_security_headers():
    r = requests.get(BASE_URL)
    assert r.status_code == 200
    assert "<html" in r.text.lower()
    assert "markdown.min.js" in r.text
    assert "activate-power-mode.min.js" in r.text
    assert "application.min.js" in r.text
    assert "ajax.googleapis.com" not in r.text
    assert "{{URL}}" not in r.text
    assert "{{TITLE}}" not in r.text
    assert 'id="mode-bar"' not in r.text
    assert 'id="write-bar"' in r.text
    assert 'id="markdown"' in r.text
    assert 'id="md-raw-btn"' in r.text
    assert 'id="llms-btn"' in r.text
    assert 'href="/llms.txt"' in r.text
    assert 'title="llms"' in r.text
    assert '<svg class="llms-icon"' in r.text
    assert "onclick=" not in r.text.lower()
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("Referrer-Policy") == "no-referrer"
    assert r.headers.get("X-Frame-Options") == "DENY"
    csp = r.headers.get("Content-Security-Policy", "")
    assert "default-src 'self'" in csp
    assert "script-src 'self'" in csp
    assert "'unsafe-inline'" not in csp.split("script-src")[1].split(";")[0]
    assert "ajax.googleapis.com" not in csp
    assert "form-action 'self'" in csp


def test_add_and_retrieve_document():
    payload = "This is a secure test document for pytest."
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    data = r.json()
    assert "key" in data, "Response should have a key"

    key = data["key"]
    r2 = requests.get(f"{BASE_URL}/raw/{key}")
    assert r2.status_code == 200
    assert "text/plain" in r2.headers.get("Content-Type", "")
    assert "charset=utf-8" in r2.headers.get("Content-Type", "").lower()
    assert r2.text == payload


def test_empty_oversized_and_utf8_posts():
    # Empty body -> 400
    r_empty = requests.post(f"{BASE_URL}/documents", data=b"")
    assert r_empty.status_code == 400
    assert "message" in r_empty.json()

    # Oversized body (> 5,000,000 bytes) -> 413 without crashing server
    oversized = b"A" * 5000100
    try:
        r_big = requests.post(f"{BASE_URL}/documents", data=oversized, timeout=10)
        assert r_big.status_code == 413
        assert "message" in r_big.json()
    except requests.exceptions.ConnectionError:
        pytest.fail("Server crashed or reset connection before sending 413 response")

    # Server must still be alive and healthy after oversized upload
    r_health = requests.get(BASE_URL, timeout=5)
    assert r_health.status_code == 200

    # Multi-byte UTF-8 emojis and CJK text
    utf8_payload = "Unicode check: 日本語テスト 🔐🚀✅\nLine 2: café naïve résumé"
    r_utf8 = requests.post(
        f"{BASE_URL}/documents",
        data=utf8_payload.encode("utf-8"),
        headers={"Content-Type": "text/plain; charset=utf-8"},
    )
    assert r_utf8.status_code == 200
    utf8_key = r_utf8.json()["key"]
    r_raw = requests.get(f"{BASE_URL}/raw/{utf8_key}")
    assert r_raw.status_code == 200
    assert r_raw.content.decode("utf-8") == utf8_payload


def test_preview_endpoint_truncation_and_markdown_flag():
    lines = [
        "# Preview Heading",
        "",
        "## Overview",
        "",
        "Intro **paragraph** with `inline code` and a list:",
        "",
        "- First item",
        "- Second item",
        "",
    ]
    lines.extend([f"- Line {i}: **item** " + ("x" * 90) for i in range(1, 201)])
    payload = "\n".join(lines)
    r = requests.post(f"{BASE_URL}/documents", data=payload.encode("utf-8"))
    assert r.status_code == 200
    key = r.json()["key"]

    rp = requests.get(f"{BASE_URL}/documents/{key}?preview=1")
    assert rp.status_code == 200
    body = rp.json()
    assert body["key"] == key
    assert body["isMarkdown"] is True
    assert body["truncated"] is True
    assert len(body["data"]) <= 8192
    assert len(body["data"].split("\n")) <= 80


def test_social_metadata_tags_and_title_extraction():
    payload = "# Custom Project Announcement\n\nDetailed release notes and architecture overview."
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    text = html_res.text

    assert "Custom Project Announcement - HackedYour.info" in text
    assert '<meta property="og:type" content="article">' in text
    assert '<meta property="og:site_name" content="HackedYour.info">' in text
    assert f'<meta property="og:url" content="https://localhost:7777/{key}">' in text
    assert f'<meta property="og:image" itemprop="image" content="https://localhost:7777/images/{key}.png">' in text
    assert '<meta property="og:image:width" content="780">' in text
    assert '<meta property="og:image:height" content="600">' in text
    assert '<meta property="og:image:type" content="image/png">' in text
    assert '<meta name="twitter:card" content="summary_large_image">' in text
    assert '<meta name="twitter:site" content="@adamoutler">' in text
    assert '<meta name="twitter:creator" content="@adamoutler">' in text
    assert f'<meta name="twitter:image" content="https://localhost:7777/images/{key}.png">' in text


def test_meta_tag_injection_prevention():
    hostile_paste = "# Markdown Title\n\n$'\" onload=\"alert(1)\"><script>alert(1)</script>"
    r = requests.post(f"{BASE_URL}/documents", data=hostile_paste)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    assert "<script>alert(1)</script>" not in html_res.text
    assert "&quot;" in html_res.text


def test_front_matter_seo_extraction_and_xss_resistance():
    payload = (
        "---\n"
        "# yaml comment that must not become og:title\n"
        'title: "Front Matter Release Plan"\n'
        'description: "Clean summary extracted from front matter metadata."\n'
        "---\n\n"
        "# Body Heading\n\n"
        "Body paragraph content."
    )
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    assert "Front Matter Release Plan - HackedYour.info" in html_res.text
    assert "Clean summary extracted from front matter metadata." in html_res.text
    assert "yaml comment that must not become" not in html_res.text

    hostile_fm = (
        "---\n"
        'title: \'" onload="alert(1)" $\'\' <script>alert(1)</script>\'\n'
        'description: \'$$& $\'\' " onmouseover="alert(2)"><img src=x onerror=alert(2)>\'\n'
        "---\n"
        "# Body\n"
    )
    r2 = requests.post(f"{BASE_URL}/documents", data=hostile_fm)
    assert r2.status_code == 200
    key2 = r2.json()["key"]

    html_res2 = requests.get(f"{BASE_URL}/{key2}")
    assert html_res2.status_code == 200
    assert "<script>alert(1)</script>" not in html_res2.text
    assert 'onload="alert(1)"' not in html_res2.text
    assert 'onmouseover="alert(2)"' not in html_res2.text
    assert "&quot; onload=&quot;alert(1)" in html_res2.text
    assert html_res2.text.lower().count("<head>") == 1
    assert html_res2.text.lower().count("<body>") == 1


def test_dynamic_llms_txt_and_skill_endpoints():
    # Domain + X-Forwarded-Proto: https (strict llmstxt.org v2.1)
    headers_domain = {"Host": "hackedyour.info", "X-Forwarded-Proto": "https"}
    r_llms = requests.get(f"{BASE_URL}/llms.txt", headers=headers_domain)
    assert r_llms.status_code == 200
    assert r_llms.text.startswith("# Adam Outler's Pastebin\n\n> ")
    assert "Base URL: https://hackedyour.info/" in r_llms.text
    assert "## Documentation" in r_llms.text
    assert "## Agent Skill" in r_llms.text
    assert "## API Endpoints" in r_llms.text
    assert "- [Full API & Operational Manual](https://hackedyour.info/llms-full.txt):" in r_llms.text
    assert "'https://hackedyour.info/documents'" in r_llms.text
    assert "--data-binary" in r_llms.text
    assert "no-store" in r_llms.headers.get("Cache-Control", "")
    assert "Host" in r_llms.headers.get("Vary", "")
    assert "X-Forwarded-Proto" in r_llms.headers.get("Vary", "")
    assert r_llms.headers.get("X-Skill-Version") == "1.0.0"
    assert "| tar" not in r_llms.text
    assert r_llms.text.index("sha256sum -c") < r_llms.text.index("tar -xzf")

    # Full manual endpoint
    r_full = requests.get(f"{BASE_URL}/llms-full.txt", headers=headers_domain)
    assert r_full.status_code == 200
    assert "text/plain" in r_full.headers.get("Content-Type", "")
    assert "no-store" in r_full.headers.get("Cache-Control", "")
    assert "Host" in r_full.headers.get("Vary", "")
    assert "X-Forwarded-Proto" in r_full.headers.get("Vary", "")
    assert "~/.claude/skills" in r_full.text
    assert "~/.agents/skills" in r_full.text
    assert "| tar" not in r_full.text
    assert r_full.text.index("sha256sum -c") < r_full.text.index("tar -xzf")
    assert "indefinitely" in r_full.text
    assert "DELETE" in r_full.text
    assert "Rate Limits" in r_full.text

    for skill_path in ("/skill.md", "/SKILL.md", "/skill/SKILL.md"):
        rs = requests.get(f"{BASE_URL}{skill_path}", headers=headers_domain)
        assert rs.status_code == 200
        assert "Content-Disposition" not in rs.headers
        assert "text/markdown" in rs.headers.get("Content-Type", "")
        assert "name: pastebin" in rs.text
        assert 'version: "1.0.0"' in rs.text
        assert "'https://hackedyour.info/documents'" in rs.text
        assert "no-store" in rs.headers.get("Cache-Control", "")
        expected_md_sha = hashlib.sha256(rs.content).hexdigest()
        assert rs.headers.get("X-Skill-Version") == "1.0.0"
        assert rs.headers.get("X-Content-SHA256") == expected_md_sha
        assert rs.headers.get("ETag") == f'"sha256-{expected_md_sha}"'

    # Direct IP:port without X-Forwarded-Proto
    headers_ip = {"Host": "192.168.1.107:7777"}
    r_ip = requests.get(f"{BASE_URL}/llms.txt", headers=headers_ip)
    assert r_ip.status_code == 200
    assert "'http://192.168.1.107:7777/documents'" in r_ip.text

    # Spoofed X-Forwarded-Host ignored by default
    r_spoof = requests.get(
        f"{BASE_URL}/llms.txt",
        headers={"Host": f"localhost:{PORT}", "X-Forwarded-Host": "evil.example"},
    )
    assert r_spoof.status_code == 200
    assert f"'http://localhost:{PORT}/documents'" in r_spoof.text
    assert "evil.example" not in r_spoof.text

    # Hostile Host header falls back cleanly to placeholder
    r_hostile = requests.get(f"{BASE_URL}/llms.txt", headers={"Host": "evil.com;id"})
    assert r_hostile.status_code == 200
    assert "'http://<Domain or IP>:<port>/documents'" in r_hostile.text
    assert "evil.com;id" not in r_hostile.text

    # Tarball extraction, SHA-256 headers, and /skill.sha256 verification
    r_skill = requests.get(f"{BASE_URL}/skill.md", headers=headers_domain)
    md_sha = hashlib.sha256(r_skill.content).hexdigest()
    tar_sha = None
    for tar_path in ("/skill.tar.gz", "/skill/pastebin.tar.gz"):
        rt = requests.get(f"{BASE_URL}{tar_path}", headers=headers_domain)
        assert rt.status_code == 200
        assert rt.headers.get("Content-Type") == "application/gzip"
        assert 'filename="pastebin-skill.tar.gz"' in rt.headers.get("Content-Disposition", "")
        assert "no-store" in rt.headers.get("Cache-Control", "")
        tar_sha = hashlib.sha256(rt.content).hexdigest()
        assert rt.headers.get("X-Skill-Version") == "1.0.0"
        assert rt.headers.get("X-Content-SHA256") == tar_sha
        assert rt.headers.get("ETag") == f'"sha256-{tar_sha}"'
        with tarfile.open(fileobj=io.BytesIO(rt.content), mode="r:gz") as tf:
            members = tf.getmembers()
            names = [m.name.rstrip("/") for m in members]
            assert names == ["pastebin", "pastebin/SKILL.md"]
            assert members[0].isdir()
            assert members[1].isfile()
            extracted = tf.extractfile(members[1]).read().decode("utf-8")
            assert extracted == r_skill.text

    for sum_path in ("/skill.sha256", "/skill/SHA256SUMS"):
        rsum = requests.get(f"{BASE_URL}{sum_path}", headers=headers_domain)
        assert rsum.status_code == 200
        assert "no-store" in rsum.headers.get("Cache-Control", "")
        assert rsum.headers.get("X-Skill-Version") == "1.0.0"
        assert rsum.text == f"{md_sha}  SKILL.md\n{tar_sha}  pastebin-skill.tar.gz\n"


def test_head_requests_return_empty_body():
    for path in ("/llms.txt", "/llms-full.txt", "/skill.md", "/skill.tar.gz", "/skill.sha256", "/about"):
        r = requests.head(f"{BASE_URL}{path}")
        assert r.status_code == 200
        assert len(r.content) == 0


def test_images_routing_and_hardening():
    # Traversal and invalid paths -> 404 (use raw HTTP socket path to preserve ..)
    import http.client
    for bad_path in (
        "/images/../../config.js",
        "/images/..%2f..%2fserver.js",
        "/images/.tmp/x.png",
        "/images/",
        "/images%2f..%2fserver.js",
        "/images//foo.png",
    ):
        conn = http.client.HTTPConnection("localhost", PORT, timeout=5)
        conn.request("GET", bad_path)
        resp = conn.getresponse()
        resp.read()
        conn.close()
        assert resp.status == 404, f"Expected 404 for {bad_path}, got {resp.status}"

    # Double-slash //images/<key>.png must still route through hardened /images/ middleware
    conn = http.client.HTTPConnection("localhost", PORT, timeout=5)
    conn.request("GET", "//images/validMissingKey.png")
    resp = conn.getresponse()
    resp.read()
    conn.close()
    assert resp.status == 200
    assert resp.getheader("X-Image-Fallback") == "1"
    assert "no-store" in (resp.getheader("Cache-Control") or "")

    # Missing image returns no-store fallback with X-Image-Fallback: 1
    r_miss = requests.get(f"{BASE_URL}/images/validMissingKey.png")
    assert r_miss.status_code == 200
    assert r_miss.headers.get("Content-Type") == "image/png"
    assert "no-store" in r_miss.headers.get("Cache-Control", "")
    assert r_miss.headers.get("X-Image-Fallback") == "1"
    assert r_miss.content.startswith(PNG_MAGIC)

    # Query-string cachebust on a real valid PNG serves the real image, not fallback
    img_dir = TEST_IMAGES_DIR
    os.makedirs(img_dir, exist_ok=True)
    test_key = "pytestRealPngCheck1"
    test_png_path = os.path.join(img_dir, f"{test_key}.png")
    fake_png = PNG_MAGIC + b"\x00" * 64
    try:
        with open(test_png_path, "wb") as f:
            f.write(fake_png)
        r_real = requests.get(f"{BASE_URL}/images/{test_key}.png?cachebust=1")
        assert r_real.status_code == 200
        assert r_real.headers.get("X-Image-Fallback") is None
        assert r_real.content == fake_png
    finally:
        if os.path.exists(test_png_path):
            os.remove(test_png_path)


def test_vendor_mermaid_route_and_hardening():
    import http.client

    r_get = requests.get(f"{BASE_URL}/vendor/mermaid.min.js?v=7")
    assert r_get.status_code == 200
    assert "application/javascript" in r_get.headers.get("Content-Type", "")
    assert "immutable" in r_get.headers.get("Cache-Control", "")
    assert len(r_get.content) > 100_000

    r_head = requests.head(f"{BASE_URL}/vendor/mermaid.min.js?v=7")
    assert r_head.status_code == 200
    assert "application/javascript" in r_head.headers.get("Content-Type", "")
    assert r_head.content == b""

    r_post = requests.post(f"{BASE_URL}/vendor/mermaid.min.js")
    assert r_post.status_code == 405

    for bad_path in (
        "/vendor/",
        "/vendor/other.js",
        "/vendor/..%2fserver.js",
        "/vendor/../../config.js",
    ):
        conn = http.client.HTTPConnection("localhost", PORT, timeout=5)
        conn.request("GET", bad_path)
        resp = conn.getresponse()
        resp.read()
        conn.close()
        assert resp.status == 404, f"Expected 404 for {bad_path}, got {resp.status}"

    r_idx = requests.get(f"{BASE_URL}/")
    assert r_idx.status_code == 200
    assert "script-src 'self'" in r_idx.headers.get("Content-Security-Policy", "")
    assert "mermaid-viewer.min.js" in r_idx.text
    assert "/vendor/mermaid.min.js" not in r_idx.text


def test_social_unfurl_oembed_slack_meta_and_robots():
    md_payload = (
        "# Audit Summary\n\n"
        "| Severity | Count |\n"
        "| :--- | :---: |\n"
        "| Critical | 6 |\n\n"
        "See [details](https://example.com) for **important** findings.\n"
    )
    r_post = requests.post(f"{BASE_URL}/documents", data=md_payload.encode("utf-8"))
    assert r_post.status_code == 200
    key = r_post.json()["key"]

    # Paste HTML exposes declared Slack labels, clean Markdown-stripped description, oEmbed link, and noindex
    r_page = requests.get(f"{BASE_URL}/{key}")
    assert r_page.status_code == 200
    assert "noindex, nofollow, noarchive" in r_page.headers.get("X-Robots-Tag", "")
    html = r_page.text
    assert '<meta name="robots" content="noindex, nofollow, noarchive">' in html
    assert '<meta name="twitter:label1" content="Format">' in html
    assert '<meta name="twitter:data1" content="Markdown">' in html
    assert '<meta name="twitter:label2" content="Size">' in html
    assert 'lines · ' in html
    assert 'type="application/json+oembed"' in html
    assert f'/oembed.json?url=' in html
    # Raw Markdown table pipes / heading hashes stripped from og:description
    assert 'content="Audit Summary Severity Count Critical 6 See details for important findings."' in html
    assert 'rel="apple-touch-icon"' in html

    # Root page strips paste-specific oEmbed & Slack label tags
    r_root = requests.get(f"{BASE_URL}/")
    assert r_root.status_code == 200
    assert 'application/json+oembed' not in r_root.text
    assert 'twitter:label1' not in r_root.text

    # /raw/:id and /documents/:id carry X-Robots-Tag: noindex, nofollow, noarchive
    assert "noindex" in requests.get(f"{BASE_URL}/raw/{key}").headers.get("X-Robots-Tag", "")
    assert "noindex" in requests.get(f"{BASE_URL}/documents/{key}").headers.get("X-Robots-Tag", "")

    # Hardened /oembed.json returns declared title & thumbnail only (zero body text)
    page_url = f"{BASE_URL}/{key}"
    r_oe = requests.get(f"{BASE_URL}/oembed.json", params={"url": page_url})
    assert r_oe.status_code == 200
    assert "noindex" in r_oe.headers.get("X-Robots-Tag", "")
    oe = r_oe.json()
    assert oe["version"] == "1.0"
    assert oe["type"] == "link"
    assert oe["title"] == "Audit Summary - HackedYour.info"
    assert oe["thumbnail_url"] == f"https://localhost:{PORT}/images/{key}.png"
    assert oe["thumbnail_width"] == 780
    assert oe["thumbnail_height"] == 600
    assert "Critical" not in r_oe.text  # body never leaked in oEmbed

    # Host mismatch & missing paste rejected cleanly
    assert requests.get(f"{BASE_URL}/oembed.json", params={"url": f"https://evil.example/{key}"}).status_code == 400
    assert requests.get(f"{BASE_URL}/oembed.json", params={"url": f"{BASE_URL}/nonexistentKey999"}).status_code == 404
    assert requests.get(f"{BASE_URL}/oembed.json").status_code == 400

    # robots.txt allows unfurl bots on declared metadata endpoints while disallowing /raw/ and /documents/
    r_rob = requests.get(f"{BASE_URL}/robots.txt")
    assert r_rob.status_code == 200
    assert "User-agent: Slackbot-LinkExpanding" in r_rob.text
    assert "User-agent: Twitterbot" in r_rob.text
    assert "Disallow: /raw/" in r_rob.text
    assert "Disallow: /documents/" in r_rob.text
    assert "Allow: /oembed.json" in r_rob.text
    assert "User-agent: *\nDisallow: /*" in r_rob.text


def test_static_about_document():
    r = requests.get(f"{BASE_URL}/raw/about")
    assert r.status_code == 200
    assert len(r.text) > 0


def test_markdown_security_node_suite():
    res = subprocess.run(["npm", "test"], capture_output=True, text=True)
    assert res.returncode == 0, f"npm test failed:\n{res.stdout}\n{res.stderr}"
