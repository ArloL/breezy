"""scripts/deploy.py without a server. Run by deploy.test.ts, or: python3 scripts/test/test_deploy.py"""

import contextlib
import ftplib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent.parent / "deploy.py"
SECRETS = {"BREEZY_SITE_URL": "https://secret.example.org", "BREEZY_FTP_HOST": "ftp.secret.example.org",
           "BREEZY_FTP_DIRECTORY": "sub", "BREEZY_FTP_USER": "u", "BREEZY_FTP_PASSWORD": "p",
           "BREEZY_DATABASE_DSN": "mysql:host=secret", "BREEZY_DATABASE_USER": "du", "BREEZY_DATABASE_PASSWORD": "dp"}


def answer(status):
    return urllib.error.HTTPError("https://secret.example.org", status, "", {}, None)


class DeployTests(unittest.TestCase):
    def setUp(self):
        sys.dont_write_bytecode = True
        for patch in (mock.patch.dict(os.environ, SECRETS), mock.patch("time.sleep")):
            patch.start()
            self.addCleanup(patch.stop)
        spec = importlib.util.spec_from_file_location("deploy", SCRIPT)
        self.deploy = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.deploy)
        self.out = io.StringIO()

    def main(self, get, verify=None):
        """main() on a site of one file, with the names it uploads."""
        with tempfile.TemporaryDirectory() as tmp:
            for name in (".htaccess", "sync.php", "diag.php", "index.html", "sw.js"):
                Path(tmp, name).write_text(name)
            Path(tmp, "version.json").write_text(json.dumps({"version": "1.1.1", "files": {}}))
            uploaded = []
            with mock.patch.object(self.deploy.Uploader, "upload", lambda _, data, name: uploaded.append(name)), \
                    mock.patch.object(self.deploy, "live_site", return_value={}), \
                    mock.patch.object(self.deploy, "get", side_effect=get), \
                    mock.patch.object(self.deploy, "verify", verify or mock.Mock()), \
                    mock.patch.object(sys, "argv", ["deploy.py", tmp]), contextlib.redirect_stdout(self.out):
                try:
                    self.deploy.main()
                except SystemExit as error:
                    return uploaded, str(error)
        return uploaded, None

    def test_config_php_goes_up_once_it_is_protected(self):
        uploaded, error = self.main([answer(403), answer(403)])
        self.assertIsNone(error)
        self.assertEqual(uploaded, [".htaccess", "config.php", "sync.php", "diag.php", "index.html", "sw.js", "version.json"])
        self.assertNotIn("secret", self.out.getvalue())

    def test_sends_no_secret_unless_config_php_is_protected(self):
        for name, get in {"served": lambda *_: b"", "missing": lambda *_: (_ for _ in ()).throw(answer(404)),
                          "unfinished one served": lambda path, *_: b"" if path == "config.php.new" else (_ for _ in ()).throw(answer(403))}.items():
            with self.subTest(name):
                uploaded, error = self.main(get)
                self.assertEqual(uploaded, [".htaccess"])
                self.assertIn("config.php", error)

    def test_a_file_replaces_the_live_one_only_when_complete(self):
        up, broken, working = self.deploy.Uploader(), mock.Mock(), mock.Mock()
        broken.storbinary.side_effect = EOFError
        connections = [broken, working]
        up.connect = lambda: setattr(up, "ftp", connections.pop(0))
        with contextlib.redirect_stdout(self.out):
            up.upload(b"x", "sync/app.js")
        broken.rename.assert_not_called()
        self.assertEqual(working.mock_calls[-2:], [mock.call.storbinary("STOR sync/app.js.new", mock.ANY),
                                                   mock.call.rename("sync/app.js.new", "sync/app.js")])

    def test_uploads_into_the_directory(self):
        with mock.patch.object(self.deploy, "FTPS") as ftps:
            self.deploy.Uploader().connect()
        ftps.return_value.cwd.assert_called_once_with("sub")

    def test_errors_name_no_host(self):
        for error in (OSError("certificate is not valid for 'secret.example.org'"), ftplib.error_perm("530 User secret")):
            up = self.deploy.Uploader()
            up.connect = mock.Mock(side_effect=error)
            with self.subTest(error), contextlib.redirect_stdout(self.out), self.assertRaises(SystemExit) as raised:
                up.upload(b"x", "sync.php")
            self.assertNotIn("secret", str(raised.exception) + self.out.getvalue())

    def test_refuses_to_start_without_its_secrets(self):
        p = subprocess.run([sys.executable, str(SCRIPT), "nowhere"], env={"PATH": os.environ["PATH"]},
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(p.stderr.strip(), "not set: " + ", ".join(SECRETS))


if __name__ == "__main__":
    unittest.main()
