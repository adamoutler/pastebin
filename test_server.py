import subprocess
import time
import requests
import pytest

PORT = 7777
BASE_URL = f"http://localhost:{PORT}"

@pytest.fixture(scope="module", autouse=True)
def server():
    # Start the pastebin server
    proc = subprocess.Popen(["node", "server.js"])
    
    # Wait for the server to start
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

def test_homepage_and_security_headers():
    r = requests.get(BASE_URL)
    assert r.status_code == 200
    assert "<html" in r.text.lower()
    assert "markdown.min.js" in r.text
    assert 'id="mode-bar"' not in r.text
    assert 'id="write-bar"' in r.text
    assert 'id="markdown"' in r.text
    assert 'id="md-raw-btn"' in r.text
    assert "onclick=" not in r.text.lower()
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("Referrer-Policy") == "no-referrer"
    assert r.headers.get("X-Frame-Options") == "DENY"
    assert "default-src 'self'" in r.headers.get("Content-Security-Policy", "")

def test_add_and_retrieve_document():
    # POST to /documents
    payload = "This is a secure test document for pytest."
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    data = r.json()
    assert "key" in data, "Response should have a key"
    
    key = data["key"]
    
    # GET /raw/{key}
    r2 = requests.get(f"{BASE_URL}/raw/{key}")
    assert r2.status_code == 200
    assert r2.text == payload

def test_social_metadata_tags_and_title_extraction():
    # POST a markdown document with a clear header
    payload = "# Custom Project Announcement\n\nDetailed release notes and architecture overview."
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    text = html_res.text

    # Title extraction
    assert "Custom Project Announcement - HackedYour.info" in text
    # Open Graph & Facebook / LinkedIn tags
    assert '<meta property="og:type" content="article">' in text
    assert '<meta property="og:site_name" content="HackedYour.info">' in text
    assert f'<meta property="og:url" content="https://localhost:7777/{key}">' in text
    assert f'<meta property="og:image" itemprop="image" content="https://localhost:7777/images/{key}.png">' in text
    assert '<meta property="og:image:width" content="780">' in text
    assert '<meta property="og:image:height" content="600">' in text
    assert '<meta property="og:image:type" content="image/png">' in text
    # Twitter / X tags
    assert '<meta name="twitter:card" content="summary_large_image">' in text
    assert '<meta name="twitter:site" content="@adamoutler">' in text
    assert '<meta name="twitter:creator" content="@adamoutler">' in text
    assert f'<meta name="twitter:image" content="https://localhost:7777/images/{key}.png">' in text

def test_meta_tag_injection_prevention():
    # Attempt $' replacement pattern and attribute breakout in paste description
    hostile_paste = "# Markdown Title\n\n$'\" onload=\"alert(1)\"><script>alert(1)</script>"
    r = requests.post(f"{BASE_URL}/documents", data=hostile_paste)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    # Ensure unescaped <script>alert(1)</script> was not injected into the HTML page
    assert "<script>alert(1)</script>" not in html_res.text
    assert "&quot;" in html_res.text

def test_front_matter_seo_extraction_and_xss_resistance():
    # YAML front matter title & description extraction + XSS/replacement breakout prevention
    payload = (
        '---\n'
        '# yaml comment that must not become og:title\n'
        'title: "Front Matter Release Plan"\n'
        'description: "Clean summary extracted from front matter metadata."\n'
        '---\n\n'
        '# Body Heading\n\n'
        'Body paragraph content.'
    )
    r = requests.post(f"{BASE_URL}/documents", data=payload)
    assert r.status_code == 200
    key = r.json()["key"]

    html_res = requests.get(f"{BASE_URL}/{key}")
    assert html_res.status_code == 200
    assert "Front Matter Release Plan - HackedYour.info" in html_res.text
    assert "Clean summary extracted from front matter metadata." in html_res.text
    assert "yaml comment that must not become" not in html_res.text

    # Hostile front matter attribute breakout & $' replacement injection
    hostile_fm = (
        '---\n'
        'title: \'" onload="alert(1)" $\'\' <script>alert(1)</script>\'\n'
        'description: \'$$& $\'\' " onmouseover="alert(2)"><img src=x onerror=alert(2)>\'\n'
        '---\n'
        '# Body\n'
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

def test_static_about_document():
    # Check that static document about exists
    r = requests.get(f"{BASE_URL}/raw/about")
    assert r.status_code == 200
    assert len(r.text) > 0

def test_markdown_security_node_suite():
    res = subprocess.run(["npm", "test"], capture_output=True, text=True)
    assert res.returncode == 0, f"npm test failed:\n{res.stdout}\n{res.stderr}"
