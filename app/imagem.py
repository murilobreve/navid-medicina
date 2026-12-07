"""An iPhone's photo (HEIC or HEIF) becomes a JPEG on the server, wherever a photo arrives: the files of a record
(manuscrito.py), the importation (migracao.py), a contract or a document model read by the AI (contrato_ia.py), and
what is sent to the secretary (secretaria.py). The AI and most browsers do not open HEIC; a JPEG opens everywhere.

The photo is turned the way the phone held it (EXIF orientation) and made smaller, up to LADO pixels on its longest
side: enough to read a handwritten page. Where the libraries are missing (a server installed before them), nothing
breaks: the photo stays as it came and each place says, as before, to send it as JPG."""

import io

LADO = 2000
QUALIDADE = 85
MAX_PIXELS = 80_000_000   # a picture claiming more than this is not a phone's photo: left as it came

_FTYP = (b"ftypheic", b"ftypheix", b"ftypmif1", b"ftypmsf1", b"ftypheif", b"ftyphevc", b"ftypheim", b"ftypheis", b"ftyphevm", b"ftyphevs")
_pronto: bool | None = None


def e_heic(dados: bytes) -> bool:
    return dados[4:12] in _FTYP


def disponivel() -> bool:
    """Whether this server opens HEIC (pillow and pillow-heif installed)."""
    global _pronto
    if _pronto is None:
        try:
            import pillow_heif
            pillow_heif.register_heif_opener()
            _pronto = True
        except Exception:  # noqa: BLE001 - missing or broken: the photo just stays as it came
            _pronto = False
    return _pronto


def para_jpeg(dados: bytes) -> bytes | None:
    """The HEIC photo as a JPEG, turned and made smaller; None when this server can't (the caller keeps it as it came)."""
    if not e_heic(dados) or not disponivel():
        return None
    try:
        from PIL import Image, ImageOps
        with Image.open(io.BytesIO(dados)) as im:
            if im.width * im.height > MAX_PIXELS:
                return None
            im = ImageOps.exif_transpose(im)
            im.thumbnail((LADO, LADO))
            if im.mode != "RGB":
                im = im.convert("RGB")
            out = io.BytesIO()
            im.save(out, "JPEG", quality=QUALIDADE, optimize=True)
            return out.getvalue()
    except Exception as e:  # noqa: BLE001 - a broken file: kept as it came, and the place says what to send instead
        print("imagem, HEIC:", type(e).__name__)
        return None


def nome_jpg(nome: str) -> str:
    if nome.lower().endswith((".jpg", ".jpeg")):
        return nome
    base = nome.rsplit(".", 1)[0] if nome.lower().endswith((".heic", ".heif")) else nome
    return (base or "foto") + ".jpg"


def converter(nome: str, dados: bytes) -> tuple[str, bytes]:
    """(nome, dados) of a file that arrived: a HEIC photo as a JPEG named .jpg where it can be, anything else as it is."""
    jpeg = para_jpeg(dados)
    return (nome_jpg(nome), jpeg) if jpeg else (nome, dados)
