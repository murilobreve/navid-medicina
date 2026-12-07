"""Every test file shares one invented server: one folder of consultórios and a fixed clock, set before the app loads.
Each file creates its own consultório (its own e-mail), so the files don't step on each other."""
import os
import tempfile

os.environ.setdefault("DIVA_DB", os.path.join(tempfile.mkdtemp(), "teste.db"))
os.environ.setdefault("DIVA_NOW", "2026-10-05T13:00")
os.environ.setdefault("NAVID_2FA", "0")  # codes by e-mail and phone: on in their own tests only
os.environ.setdefault("NAVID_COBRANCA", "1")  # the plan is charged in the tests; the test phase without prices has its own test
# the built-in admin with a password of the tests' own ("admin-de-teste-1"), never the real one
os.environ.setdefault("NAVID_ADMIN_SENHA_HASH", "scrypt$6e7f0078191dc1487f0717b8c0d26606$c3d78e2e39bd89ce2518f339477a45712ff9c2847e7e96a74b3c43b5ae7cc9b3")
