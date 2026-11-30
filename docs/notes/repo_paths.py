"""Where things are, for the tests (which now live beside what they test) and the tools.

pytest.ini puts docs/notes on the import path, so a test anywhere can
`import repo_paths` and the generator modules it exercises.
"""
import os

NOTES = os.path.dirname(os.path.abspath(__file__))        # docs/notes: the generators and tools
REPO = os.path.normpath(os.path.join(NOTES, "..", ".."))
PERIPHERALS = os.path.join(REPO, "peripherals")
FPGA_GEN = os.path.join(REPO, "fpga", "generators")           # the FPGA twin's generators

# Every directory that holds host tests. test_suite_reachability walks these.
TEST_ROOTS = [os.path.join(REPO, p) for p in (
    "tests/system", "tests/kicad", "peripherals", "dino_bus", "fpga/tests", "netsim/tests", "case/tests",
    "protosnap/test/python")]


def test_files():
    """Every test_*.py under the test roots."""
    out = []
    for root in TEST_ROOTS:
        for d, dirs, files in os.walk(root):
            dirs[:] = [x for x in dirs if x not in ("node_modules", "__pycache__", "test-results")]
            out += [os.path.join(d, f) for f in files if f.startswith("test_") and f.endswith(".py")]
    return sorted(out)
