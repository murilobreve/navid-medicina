"""Every test file shares one invented server: one folder of consultórios and a fixed clock, set before the app loads.
Each file creates its own consultório (its own e-mail), so the files don't step on each other."""
import os
import tempfile

os.environ.setdefault("DIVA_DB", os.path.join(tempfile.mkdtemp(), "teste.db"))
os.environ.setdefault("DIVA_NOW", "2026-10-05T13:00")
os.environ.setdefault("NAVID_2FA", "0")  # codes by e-mail and phone: on in their own tests only
