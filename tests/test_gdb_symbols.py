"""GDB symbol import follows MCUViewer info variables, ptype, and address queries."""

import base64
import json
import re
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

from servobuddy.gdb_symbols import ELF_ERROR, GDB_ERROR, read_symbols
from servobuddy.web_server import Server


FAKE_GDB = r'''#!/usr/bin/env python3
import sys

if "-v" in sys.argv:
    print("GNU gdb (ServoBuddy fake) 1.0")
    raise SystemExit(0)

def prompt():
    print("(gdb) ", flush=True)

print('=thread-group-added,id="i1"')
print('~"Reading symbols from image.elf...\\n"')
prompt()
for raw in sys.stdin:
    line = raw.strip()
    if line == "info variables":
        print('~"All defined variables:\\n"')
        print('~"\\nFile "')
        print('~"/tmp/demo.c:\\n"')
        print('~"2:\\tvolatile int speed;\\n"')
        print('~"3:\\tvolatile struct Motor motor;\\n"')
        print('~"4:\\tconst volatile int frozen;\\n"')
        print("^done")
    elif line == "ptype speed":
        print('~"type = volatile int\\n"')
        print("^done")
    elif line == "ptype motor":
        print('~"type = volatile struct Motor {\\n"')
        print('~"    int32_t speed;\\n"')
        print('~"    uint16_t flags;\\n"')
        print('~"}\\n"')
        print("^done")
    elif line == "ptype motor.speed":
        print('~"type = int\\n"')
        print("^done")
    elif line == "ptype motor.flags":
        print('~"type = unsigned short\\n"')
        print("^done")
    elif line == "ptype frozen":
        print('~"type = const volatile int\\n"')
        print("^done")
    elif line.startswith("p /d &"):
        addresses = {
            "speed": 4210704,
            "motor": 4210720,
            "motor.speed": 4210720,
            "motor.flags": 4210728,
            "frozen": 4202500,
        }
        name = line[6:]
        if name not in addresses:
            print('&"No symbol\\n"')
            print("^error")
        else:
            print('~"$1 = %d\\n"' % addresses[name])
            print("^done")
    elif line in ("-gdb-exit", "quit"):
        break
    else:
        print("^done")
    prompt()
'''


def elf_bytes():
    return b"\x7fELF" + b"\x00" * 60


class GdbSymbolTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.script = Path(self.directory) / "fake_gdb.py"
        self.script.write_text(FAKE_GDB)
        self.script.chmod(self.script.stat().st_mode | stat.S_IEXEC)
        self.command = f"{sys.executable} {self.script}"

    def test_fake_gdb_lists_types_and_expands_struct_members(self):
        result = read_symbols(self.command, elf_bytes())
        found = {item["name"]: item for item in result["objects"]}
        self.assertEqual(result["source"], "gdb")
        self.assertEqual(found["speed"]["type"], "int32_t")
        self.assertEqual(found["speed"]["address"], "0x404010")
        self.assertEqual(found["speed"]["size"], 4)
        self.assertEqual(found["motor.speed"]["type"], "int32_t")
        self.assertEqual(found["motor.flags"]["type"], "uint16_t")
        self.assertEqual(found["motor.flags"]["address"], "0x404028")
        self.assertEqual(found["frozen"]["type"], "int32_t")
        self.assertNotIn("motor", found)
        updated = read_symbols(self.command, elf_bytes(), ["motor.flags"])
        self.assertEqual([item["name"] for item in updated["objects"]], ["motor.flags"])

    def test_invalid_gdb_command_is_rejected_without_a_shell(self):
        with self.assertRaises(ValueError) as raised:
            read_symbols("gdb; echo pwned", elf_bytes())
        self.assertEqual(str(raised.exception), GDB_ERROR)
        with self.assertRaises(ValueError) as missing:
            read_symbols("definitely-not-a-gdb-command", elf_bytes())
        self.assertEqual(str(missing.exception), GDB_ERROR)
        with self.assertRaises(ValueError) as quoted:
            read_symbols('"gdb; echo pwned"', elf_bytes())
        self.assertEqual(str(quoted.exception), GDB_ERROR)

    def test_quoted_gdb_path_with_spaces_and_a_long_windows_style_path(self):
        folder = Path(self.directory) / "Program Files" / ("n" * 80)
        folder.mkdir(parents=True)
        script = folder / "fake_gdb.py"
        script.write_text(FAKE_GDB)
        command = f'"{sys.executable}" "{script}"'
        self.assertGreater(len(command), 128)
        result = read_symbols(command, elf_bytes())
        self.assertEqual({item["name"] for item in result["objects"]} >= {"speed", "motor.flags"}, True)

    def test_non_elf_is_rejected(self):
        with self.assertRaises(ValueError) as raised:
            read_symbols(self.command, b"not-elf")
        self.assertEqual(str(raised.exception), ELF_ERROR)

    @unittest.skipUnless(Path("/usr/bin/gdb").exists() and Path("/usr/bin/gcc").exists(), "gdb and gcc")
    def test_system_gdb_reads_a_compiled_elf(self):
        source = Path(self.directory) / "demo.c"
        binary = Path(self.directory) / "demo.elf"
        source.write_text(
            "#include <stdint.h>\n"
            "volatile int32_t speed;\n"
            "volatile float current;\n"
            "struct Motor { int32_t speed; uint16_t flags; };\n"
            "volatile struct Motor motor;\n"
            "volatile const int frozen;\n"
            "int main(void) { return speed + (int)current + motor.speed + motor.flags + frozen; }\n"
        )
        built = subprocess.run(
            ["gcc", "-g", "-O0", "-no-pie", "-o", str(binary), str(source)],
            capture_output=True, text=True,
        )
        self.assertEqual(built.returncode, 0, built.stderr)
        result = read_symbols("gdb", binary.read_bytes())
        found = {item["name"]: item for item in result["objects"]}
        self.assertEqual(found["speed"]["type"], "int32_t")
        self.assertEqual(found["current"]["type"], "float")
        self.assertEqual(found["motor.speed"]["type"], "int32_t")
        self.assertEqual(found["motor.flags"]["type"], "uint16_t")
        self.assertEqual(found["frozen"]["type"], "int32_t")
        self.assertTrue(found["speed"]["address"].startswith("0x"))
        self.assertNotEqual(found["motor.speed"]["address"], found["motor.flags"]["address"])


class GdbSymbolApiTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.script = Path(directory) / "fake_gdb.py"
        self.script.write_text(FAKE_GDB)
        self.script.chmod(self.script.stat().st_mode | stat.S_IEXEC)
        self.command = f"{sys.executable} {self.script}"
        self.server = Server(0, directory)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.close, thread)
        self.token = None

    def close(self, thread):
        self.server.shutdown()
        thread.join()
        self.server.server_close()

    def request(self, path, *, method="GET", body=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=30)
        headers = {"Origin": self.server.origin}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if body is not None:
            headers["Content-Type"] = "application/json"
        try:
            connection.request(method, path, json.dumps(body) if body is not None else None, headers)
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def login(self):
        status, page = self.request("/")
        self.assertEqual(status, 200)
        token = re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', page)[1].decode()
        status, payload = self.request("/api/v1/session/exchange", method="POST", body={"bootstrap_token": token})
        self.assertEqual(status, 200, payload)
        self.token = json.loads(payload)["token"]

    def test_symbol_route_uses_the_saved_gdb_command(self):
        self.login()
        status, payload = self.request("/api/v1/elf/symbols", method="POST", body={
            "gdb_command": self.command,
            "elf_base64": base64.b64encode(elf_bytes()).decode(),
        })
        self.assertEqual(status, 200, payload)
        names = {item["name"] for item in json.loads(payload)["objects"]}
        self.assertIn("speed", names)
        self.assertIn("motor.flags", names)
        status, payload = self.request("/api/v1/elf/symbols", method="POST", body={
            "gdb_command": "missing-gdb",
            "elf_base64": base64.b64encode(elf_bytes()).decode(),
        })
        self.assertEqual(status, 422, payload)
        self.assertIn("GDB executable error", json.loads(payload)["error"]["message"])


if __name__ == "__main__":
    unittest.main()
