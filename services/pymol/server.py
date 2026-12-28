"""
BioAgent Structure Render Service
=================================
Headless PyMOL wrapped in a small FastAPI service.

Responsibilities
----------------
* Resolve a structure source (RCSB PDB / AlphaFold DB / UniProt / raw PDB text)
* Download & cache the coordinates
* Apply a declarative "render spec" (representations, colors, highlights)
* Ray-trace one or more camera views to PNG
* Report structural facts (chains, sequences, ligands) to the agent

All PyMOL work is funnelled through a single worker thread because the
`pymol.cmd` module is a process-wide singleton and is not thread safe.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Literal, Optional

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_DIR = Path(__file__).resolve().parent
CACHE_DIR = Path(os.environ.get("PYMOL_CACHE_DIR", str(APP_DIR / "cache")))
RENDER_DIR = Path(os.environ.get("PYMOL_RENDER_DIR", str(APP_DIR / "renders")))
CACHE_DIR.mkdir(parents=True, exist_ok=True)
RENDER_DIR.mkdir(parents=True, exist_ok=True)
PYMOL_TOKEN = os.environ.get("PYMOL_TOKEN", "").strip()

UA = {"User-Agent": "BioAgent-Structure-Service/1.0"}
HTTP_TIMEOUT = httpx.Timeout(60.0, connect=15.0)

# PyMOL is initialised lazily inside the worker thread.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="pymol")
_pymol_ready = False
_pymol_version = "unknown"


# --------------------------------------------------------------------------
# Schemas
# --------------------------------------------------------------------------

Background = Literal["white", "black", "dark", "grey", "transparent"]
Style = Literal["cartoon", "ribbon", "surface", "sticks", "ball-and-stick", "spheres", "lines"]
ColorScheme = Literal["spectrum", "chain", "secondary", "bfactor", "grey", "none", "rainbow"]


class RenderRequest(BaseModel):
    source: str = Field(
        ...,
        description="pdb:1abc | alphafold:P00533 | uniprot:P00533 | protein:<name to resolve upstream>",
    )
    style: Style = "cartoon"
    color: ColorScheme = "spectrum"
    background: Background = "white"
    views: Literal["front", "profile", "quad"] = "front"
    width: int = 1200
    height: int = 900
    highlight_residues: list[str] = Field(default_factory=list)
    highlight_ligands: bool = False
    show_surface: bool = False
    transparent: bool = False
    label: Optional[str] = None
    compare_with: Optional[str] = Field(
        None, description="Second source to superpose onto (e.g. pdb:1xyz or alphafold:P00533)"
    )
    raw_pdb: Optional[str] = Field(None, description="Inline PDB text instead of downloading")
    ray: bool = True


class StructureRef(BaseModel):
    source: str
    format: Literal["pdb", "cif"] = "pdb"


class BuildRequest(BaseModel):
    sequence: str = Field(min_length=2, max_length=2000)
    kind: Literal["peptide", "protein", "dna", "rna"] = "peptide"
    name: Optional[str] = None
    ss: Optional[int] = Field(None, ge=1, le=4)
    dbl_helix: bool = True


class ModelImportRequest(BaseModel):
    pdb: str = Field(min_length=20)
    id: Optional[str] = Field(None, max_length=64)
    label: Optional[str] = None
    kind: Literal["protein", "peptide", "dna", "rna"] = "protein"
    method: str = "Predicted model"
    sequence: Optional[str] = None
    metadata: dict[str, Any] = Field(default_factory=dict)


# --------------------------------------------------------------------------
# Structure acquisition (async, cached)
# --------------------------------------------------------------------------

def _cache_path(key: str, fmt: str) -> Path:
    digest = hashlib.sha1(key.encode()).hexdigest()[:16]
    return CACHE_DIR / f"{digest}.{fmt}"


BUILT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _built_paths(ident: str) -> tuple[Path, Path]:
    if not BUILT_ID_RE.fullmatch(ident):
        raise HTTPException(400, "Invalid built model id")
    return CACHE_DIR / f"built_{ident}.pdb", CACHE_DIR / f"built_{ident}.json"


def _read_built_meta(ident: str) -> dict:
    try:
        _, meta_path = _built_paths(ident)
        if meta_path.exists():
            return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def parse_source(source: str) -> tuple[str, str]:
    """Return (kind, identifier). Accepts 'pdb:1abc', '1abc', 'alphafold:P00533', 'built:<id>'."""
    source = source.strip()
    if ":" in source:
        kind, ident = source.split(":", 1)
        kind = kind.lower().strip()
        ident = ident.strip()
        if kind in ("pdb", "rcsb", "id", "structure"):
            return "pdb", ident.upper()
        if kind in ("alphafold", "af", "uniprot", "afdb"):
            return "alphafold", ident.upper()
        if kind in ("built", "build", "model", "sequence"):
            return "built", ident
        raise HTTPException(400, f"Unknown source kind '{kind}'")
    if re.fullmatch(r"\d[A-Za-z0-9]{3}", source):
        return "pdb", source.upper()
    return "alphafold", source.upper()


async def download(client: httpx.AsyncClient, url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        return
    resp = await client.get(url, follow_redirects=True)
    if resp.status_code == 404:
        raise HTTPException(404, f"Structure not found at {url}")
    resp.raise_for_status()
    dest.write_bytes(resp.content)


async def resolve_structure(
    client: httpx.AsyncClient, source: str, raw_pdb: Optional[str] = None
) -> dict:
    """Download (or take inline) coordinates. Returns {path, format, source, kind, id}."""
    if raw_pdb:
        path = _cache_path(f"raw:{hashlib.sha1(raw_pdb.encode()).hexdigest()}", "pdb")
        if not path.exists():
            path.write_text(raw_pdb)
        return {"path": path, "format": "pdb", "kind": "raw", "id": "inline", "source": "inline"}

    kind, ident = parse_source(source)

    if kind == "built":
        pdb_path, _ = _built_paths(ident)
        if not pdb_path.exists():
            raise HTTPException(404, f"Built model '{ident}' not found. Build it again.")
        return {"path": pdb_path, "format": "pdb", "kind": "built", "id": ident, "source": f"built:{ident}"}

    if kind == "pdb":
        pdb_path = CACHE_DIR / f"pdb_{ident}.pdb"
        try:
            await download(client, f"https://files.rcsb.org/download/{ident}.pdb", pdb_path)
            return {"path": pdb_path, "format": "pdb", "kind": "pdb", "id": ident, "source": source}
        except (httpx.HTTPError, HTTPException):
            cif_path = CACHE_DIR / f"pdb_{ident}.cif"
            await download(client, f"https://files.rcsb.org/download/{ident}.cif", cif_path)
            return {"path": cif_path, "format": "cif", "kind": "pdb", "id": ident, "source": source}

    # AlphaFold DB
    acc = ident
    af_path = CACHE_DIR / f"af_{acc}.pdb"
    if af_path.exists() and af_path.stat().st_size > 0:
        return {"path": af_path, "format": "pdb", "kind": "alphafold", "id": acc, "source": source}

    try:
        meta = await client.get(f"https://alphafold.ebi.ac.uk/api/prediction/{acc}")
        if meta.status_code == 200:
            entries = meta.json()
            if entries:
                url = entries[0].get("pdbUrl") or entries[0].get("cifUrl")
                if url:
                    fmt = "cif" if url.endswith(".cif") else "pdb"
                    await download(client, url, af_path.with_suffix(f".{fmt}"))
                    final = af_path.with_suffix(f".{fmt}")
                    return {
                        "path": final,
                        "format": fmt,
                        "kind": "alphafold",
                        "id": acc,
                        "source": source,
                    }
    except httpx.HTTPError:
        pass

    for version in ("v4", "v6", "v5", "v3"):
        candidate = f"https://alphafold.ebi.ac.uk/files/AF-{acc}-F1-model_{version}.pdb"
        try:
            await download(client, candidate, af_path)
            return {"path": af_path, "format": "pdb", "kind": "alphafold", "id": acc, "source": source}
        except (httpx.HTTPError, HTTPException):
            continue

    raise HTTPException(404, f"No AlphaFold model for '{acc}'")


# --------------------------------------------------------------------------
# PyMOL layer (single worker thread)
# --------------------------------------------------------------------------

IONS = {
    "NA", "K", "CL", "MG", "CA", "ZN", "MN", "FE", "CU", "CO", "NI", "CD",
    "HG", "SO4", "PO4", "IOD", "BR",
}

NUCLEIC_RESN = {
    "A", "C", "G", "U", "T", "N",
    "DA", "DC", "DG", "DT", "DU", "DN",
    "RA", "RC", "RG", "RU", "RN",
}

PALETTES = {
    "spectrum": "rainbow",
    "rainbow": "rainbow",
}


def _ensure_pymol():
    global _pymol_ready, _pymol_version
    if _pymol_ready:
        return
    import pymol

    pymol.finish_launching(["pymol", "-qc", "-Q"])
    from pymol import cmd

    cmd.reinitialize()
    _set("max_threads", 0)
    try:
        _pymol_version = str(cmd.get_version()[0])
    except Exception:
        _pymol_version = "unknown"
    _pymol_ready = True


def _safe_title(cmd) -> str:
    try:
        return str(cmd.get_title("target") or "").strip()
    except Exception:
        return ""


def _set(key, value, selection: str = "") -> None:
    """Apply a PyMOL setting, ignoring settings that don't exist in this build."""
    from pymol import cmd

    try:
        if selection:
            cmd.set(key, value, selection)
        else:
            cmd.set(key, value)
    except Exception:
        pass


def _residues_selection(residues: list[str]) -> Optional[str]:
    """['45', 'A:67'] -> '(resi 45 or (chain A and resi 67))'"""
    if not residues:
        return None
    plain, by_chain = [], {}
    for item in residues:
        item = str(item).strip()
        if not item:
            continue
        m = re.match(r"^([A-Za-z0-9])[:/](-?\d+[A-Za-z]?)$", item)
        if m:
            by_chain.setdefault(m.group(1), []).append(m.group(2))
        elif re.fullmatch(r"-?\d+[A-Za-z]?", item):
            plain.append(item)
        else:
            return None  # unparseable -> skip rather than inject
    clauses = []
    if plain:
        clauses.append("resi " + "+".join(plain))
    for chain, resis in by_chain.items():
        clauses.append(f"(chain {chain} and resi {'+'.join(resis)})")
    return " or ".join(clauses) if clauses else None


def _structure_info(cmd) -> dict:
    chains = []
    try:
        fasta = cmd.get_fastastr("polymer")
    except Exception:
        fasta = ""
    seqs: dict[str, str] = {}
    current = None
    for line in fasta.splitlines():
        if line.startswith(">"):
            header = line[1:]
            current = header.split("_")[-1].strip() or header
            seqs[current] = ""
        elif current:
            seqs[current] += line.strip()

    for chain in cmd.get_chains("polymer"):
        # Proteins have one CA per residue; nucleic acids have C1' instead.
        residues = cmd.count_atoms(
            f"polymer and chain {chain} and (name CA or name C1')"
        )
        chains.append(
            {
                "id": chain,
                "residues": int(residues),
                "sequence": seqs.get(chain, ""),
            }
        )

    ligands, seen = [], set()
    try:
        model = cmd.get_model("not polymer and not solvent")
        for atom in model.atom:
            key = (atom.chain, atom.resn, str(atom.resi))
            if key in seen:
                continue
            seen.add(key)
            if atom.resn.upper() in IONS or atom.resn.upper() in NUCLEIC_RESN:
                continue
            ligands.append({"resn": atom.resn, "chain": atom.chain, "resi": str(atom.resi)})
    except Exception:
        pass

    return {
        "chains": chains,
        "n_chains": len(chains),
        "n_residues": int(sum(c["residues"] for c in chains)),
        "n_atoms": int(cmd.count_atoms("all")),
        "ligands": ligands[:40],
        "n_ligands": len(ligands),
    }


def _apply_built_overrides(info: dict, meta: dict) -> dict:
    """Use build metadata for nucleic-acid counts; PyMOL classifies terminal
    3DNA nucleotides outside 'polymer', which would otherwise show 0 residues."""
    kind = meta.get("kind")
    seq_len = meta.get("sequence_length") or len(meta.get("sequence") or "")
    if kind not in ("dna", "rna") or not seq_len:
        return info
    chains = list(info.get("chains") or [])
    if kind == "dna":
        existing = {c.get("id") for c in chains}
        for cid in ("A", "B"):
            if cid not in existing:
                chains.append({"id": cid, "residues": 0, "sequence": ""})
        chains.sort(key=lambda c: str(c.get("id", "")))
    elif not chains:
        chains = [{"id": "A", "residues": 0, "sequence": meta.get("sequence", "")}]
    for chain in chains:
        chain["residues"] = int(seq_len)
    info["chains"] = chains
    info["n_chains"] = len(chains)
    info["n_residues"] = int(seq_len) * len(chains)
    info["ligands"] = []
    info["n_ligands"] = 0
    return info


def _apply_spec(cmd, req: RenderRequest, obj: str, slot: int) -> None:
    style = req.style
    selection = obj

    if style in ("cartoon", "ribbon"):
        cmd.show("cartoon", selection)
        if style == "ribbon":
            _set("cartoon_tube_radius", 0.4)
            _set("cartoon_fancy_helices", 0)
    elif style == "surface":
        cmd.show("surface", selection)
        _set("surface_quality", 2)
        _set("transparency", 0.0)
        _set("solvent_radius", 1.1)
        _set("ray_shadows", 0)
    elif style in ("sticks", "ball-and-stick"):
        cmd.show("sticks", selection)
        if style == "ball-and-stick":
            cmd.show("spheres", selection)
            _set("sphere_scale", 0.25)
    elif style == "spheres":
        cmd.show("spheres", selection)
        _set("sphere_scale", 0.8)
    elif style == "lines":
        cmd.show("lines", selection)

    if req.show_surface and style != "surface":
        cmd.show("surface", selection)
        _set("transparency", 0.55)

    color = req.color
    if color == "spectrum":
        cmd.spectrum("count", PALETTES["spectrum"], selection)
    elif color == "rainbow":
        cmd.spectrum("chain", "rainbow", selection)
    elif color == "chain":
        palette = ["teal", "salmon", "slate", "orange", "violet", "olive", "marine", "wheat"]
        for i, chain in enumerate(cmd.get_chains(f"{selection} and polymer")):
            cmd.color(palette[(i + slot) % len(palette)], f"{selection} and chain {chain}")
    elif color == "secondary":
        cmd.color("red", f"{selection} and ss H")
        cmd.color("yellow", f"{selection} and ss S")
        cmd.color("green", f"{selection} and ss L+''")
    elif color == "bfactor":
        cmd.spectrum("b", "blue_white_red", selection)
    elif color == "grey":
        cmd.color("grey70", selection)
    elif color == "none":
        pass

    if req.highlight_ligands:
        lig = f"({selection}) and (organic and not solvent and not resn " + "+".join(IONS) + ")"
        cmd.show("sticks", lig)
        cmd.color("yellow", lig)
        cmd.util.cnc(lig)
        _set("stick_radius", 0.32, lig)
        _set("valence", 0)

    sel = _residues_selection(req.highlight_residues)
    if sel:
        target = f"({selection}) and ({sel})"
        cmd.show("sticks", target)
        cmd.color("orange", target)
        _set("stick_radius", 0.3, target)
        cmd.select("__hl", target)


def _render_sync(jobs: list[RenderRequest], resolved: list[dict]) -> tuple[list[dict], dict]:
    _ensure_pymol()
    from pymol import cmd

    cmd.reinitialize()
    _set("antialias", 2)
    _set("depth_cue", 0)
    _set("ambient", 0.4)
    _set("direct", 0.48)
    _set("reflect", 0.35)
    _set("specular", 0.22)
    _set("shininess", 24)
    _set("light_count", 2)
    _set("ray_shadows", 1)
    _set("ray_trace_mode", 0)
    for key, value in (
        ("cartoon_round_corners", 1),
        ("cartoon_smooth_loops", 1),
        ("valence", 0),
    ):
        try:
            _set(key, value)
        except Exception:
            pass
    _set("ray_opaque_background", 1)

    req = jobs[0]
    transparent = bool(req.transparent) or req.background == "transparent"
    accent = {"white": "white", "black": "black", "dark": "#0b0f14", "grey": "grey80"}.get(
        req.background, "white"
    )
    cmd.bg_color(accent)
    _set("ray_opaque_background", 0 if transparent else 1)

    primary = cmd.load(str(resolved[0]["path"]), "target")
    _apply_spec(cmd, req, "target", 0)

    if req.compare_with and len(resolved) > 1:
        cmd.load(str(resolved[1]["path"]), "mobile")
        try:
            cmd.super("mobile", "target")
            cmd.color("cyan", "mobile and polymer")
        except Exception:
            cmd.color("cyan", "mobile and polymer")
        cmd.hide("cartoon", "mobile")
        cmd.show("cartoon", "mobile")
        _set("cartoon_transparency", 0.35, "mobile")

    cmd.hide("everything", "solvent")

    cmd.orient("all")
    cmd.zoom("all", 1)

    images = []
    angles = {"front": [0], "profile": [90], "quad": [0, 90, 180, 270]}[req.views]
    width = max(320, min(req.width, 1800))
    height = max(240, min(req.height, 1400))

    if req.views != "front":
        cmd.turn("y", angles[0] - 90)

    for idx, angle in enumerate(angles):
        if idx > 0:
            cmd.turn("y", 90)
            cmd.zoom("all", 1)
        name = f"{uuid.uuid4().hex[:12]}.png"
        out = RENDER_DIR / name
        cmd.png(
            str(out),
            width=width,
            height=height,
            dpi=150,
            ray=1 if req.ray else 0,
        )
        images.append(
            {
                "url": f"/renders/{name}",
                "width": width,
                "height": height,
                "label": req.label or resolved[0]["id"],
                "angle": (angles[idx]) % 360,
            }
        )

    info = _structure_info(cmd)
    built_meta = (
        _read_built_meta(str(resolved[0].get("id") or ""))
        if resolved[0].get("kind") == "built"
        else {}
    )
    if built_meta:
        info = _apply_built_overrides(info, built_meta)
    info.update(
        {
            "source": resolved[0].get("source"),
            "id": resolved[0].get("id"),
            "kind": resolved[0].get("kind"),
            "pymol_version": _pymol_version,
            "rendered_at": time.time(),
            "style": req.style,
            "color": req.color,
            "objects": list(cmd.get_names("objects")),
            "title": built_meta.get("label") or _safe_title(cmd),
            "method": built_meta.get("method"),
            "molecule_type": built_meta.get("kind"),
            "model_note": built_meta.get("note"),
            "mean_plddt": built_meta.get("mean_plddt"),
            "ptm": built_meta.get("ptm"),
        }
    )
    return images, info


# --------------------------------------------------------------------------
# Sequence-built models
# --------------------------------------------------------------------------

AA_STANDARD = set("ACDEFGHIKLMNPQRSTVWY")
DNA_LETTERS = set("ACGTN")
RNA_LETTERS = set("ACGUN")


def _build_sync(req: BuildRequest, pdb_path: Path, seq: str) -> dict:
    """Build a peptide or nucleic-acid model on the PyMOL worker thread."""
    _ensure_pymol()
    from pymol import cmd

    cmd.reinitialize()
    if req.kind in ("peptide", "protein"):
        if req.ss:
            cmd.fab(seq, "target", ss=req.ss)
        else:
            cmd.fab(seq, "target")
        # fab leaves the chain id blank; give it A so the viewer and info
        # endpoint have a stable chain name.
        cmd.alter("target", "chain='A'")
        cmd.sort("target")
    elif req.kind == "dna":
        cmd.fnab(seq, "target", mode="DNA", form="B", dbl_helix=1 if req.dbl_helix else 0)
    else:
        cmd.fnab(seq, "target", mode="RNA", form="A", dbl_helix=0)

    cmd.save(str(pdb_path), "target", format="pdb")
    return _structure_info(cmd)


# --------------------------------------------------------------------------
# App
# --------------------------------------------------------------------------

app = FastAPI(title="BioAgent Structure Render Service", version="1.0.0")
_origins = [origin.strip() for origin in os.environ.get("ALLOWED_ORIGINS", "*").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins or ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/renders", StaticFiles(directory=str(RENDER_DIR)), name="renders")


def _authorize(token: str | None) -> None:
    if PYMOL_TOKEN and token != PYMOL_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")


@app.get("/health")
async def health():
    return {"status": "ok", "pymol_ready": _pymol_ready, "pymol_version": _pymol_version}


@app.post("/render")
async def render(
    req: RenderRequest,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    _authorize(x_pymol_token)
    async with httpx.AsyncClient(headers=UA, timeout=HTTP_TIMEOUT) as client:
        resolved = [await resolve_structure(client, req.source, req.raw_pdb)]
        if req.compare_with:
            resolved.append(await resolve_structure(client, req.compare_with))

    loop = __import__("asyncio").get_running_loop()
    try:
        images, info = await loop.run_in_executor(_executor, _render_sync, [req], resolved)
    except Exception as exc:  # surface PyMOL failures as structured errors
        raise HTTPException(500, f"Render failed: {exc}") from exc

    return {"images": images, "structure": info, "spec": req.model_dump()}


@app.post("/build")
async def build_model(
    req: BuildRequest,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    """Build a short peptide or DNA/RNA model from a sequence with PyMOL."""
    _authorize(x_pymol_token)
    seq = re.sub(r"[^A-Za-z]", "", req.sequence).upper()
    if len(seq) < 2:
        raise HTTPException(400, "Sequence is too short to build")

    if req.kind in ("peptide", "protein"):
        if not set(seq) <= AA_STANDARD:
            raise HTTPException(
                400,
                "PyMOL's peptide builder accepts the 20 standard amino acids only (ACDEFGHIKLMNPQRSTVWY).",
            )
        if len(seq) > 120:
            raise HTTPException(400, "Sequence is too long for the PyMOL peptide builder (max 120 aa)")
    elif req.kind == "dna":
        if not set(seq) <= DNA_LETTERS:
            raise HTTPException(400, "DNA sequences may contain only A, C, G, T or N")
        if len(seq) > 200:
            raise HTTPException(400, "DNA sequence is too long for the PyMOL builder (max 200 nt)")
    else:
        if not set(seq) <= RNA_LETTERS:
            raise HTTPException(400, "RNA sequences may contain only A, C, G, U or N")
        if len(seq) > 200:
            raise HTTPException(400, "RNA sequence is too long for the PyMOL builder (max 200 nt)")

    ident = hashlib.sha1(f"{req.kind}:{seq}:{req.name or ''}".encode()).hexdigest()[:16]
    pdb_path, meta_path = _built_paths(ident)
    label = (req.name or f"{req.kind} ({len(seq)} residues)").strip()[:160]
    method = "PyMOL fab" if req.kind in ("peptide", "protein") else "PyMOL fnab (3DNA)"
    note = (
        "Built directly from the sequence as a linear peptide with PyMOL fab. "
        "Not a folding prediction and not experimental."
        if req.kind in ("peptide", "protein")
        else "Built directly from the sequence with PyMOL fnab (3DNA). "
        "Not a folding prediction and not experimental."
    )

    loop = __import__("asyncio").get_running_loop()
    try:
        info = await loop.run_in_executor(_executor, _build_sync, req, pdb_path, seq)
    except Exception as exc:
        raise HTTPException(500, f"Build failed: {exc}") from exc

    meta = {
        "id": ident,
        "label": label,
        "kind": req.kind,
        "method": method,
        "sequence": seq,
        "sequence_length": len(seq),
        "note": note,
        "model_kind": "built",
        "created_at": time.time(),
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    source = f"built:{ident}"
    info = _apply_built_overrides(info, meta)
    info.update(
        {
            "source": source,
            "id": ident,
            "kind": "built",
            "title": label,
            "method": method,
            "molecule_type": req.kind,
            "model_note": note,
            "sequence_length": len(seq),
        }
    )
    return {"source": source, "id": ident, "label": label, "info": info, "meta": meta}


@app.post("/model")
async def import_model(
    req: ModelImportRequest,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    """Store externally predicted coordinates (ESMFold) so they can be viewed/rendered."""
    _authorize(x_pymol_token)
    pdb = req.pdb.strip()
    if "ATOM" not in pdb and "HETATM" not in pdb:
        raise HTTPException(400, "No coordinate records found in PDB text")

    ident = (req.id or hashlib.sha1(pdb.encode()).hexdigest()[:16]).strip()
    pdb_path, meta_path = _built_paths(ident)
    pdb_path.write_text(pdb + ("\n" if not pdb.endswith("\n") else ""), encoding="utf-8")

    label = (req.label or f"Built model {ident}").strip()[:160]
    meta = {
        **req.metadata,
        "id": ident,
        "label": label,
        "kind": req.kind,
        "method": req.method,
        "sequence": req.sequence,
        "sequence_length": len(req.sequence) if req.sequence else None,
        "model_kind": "predicted"
        if ("ESMFold" in req.method or "AlphaFold" in req.method)
        else "built",
        "created_at": time.time(),
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return {"source": f"built:{ident}", "id": ident, "label": label}


@app.get("/structure/{source:path}", response_class=PlainTextResponse)
async def structure_text(
    source: str,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    _authorize(x_pymol_token)
    async with httpx.AsyncClient(headers=UA, timeout=HTTP_TIMEOUT) as client:
        resolved = await resolve_structure(client, source)
    return PlainTextResponse(resolved["path"].read_text(), media_type="chemical/x-pdb")


@app.get("/info/{source:path}")
async def structure_info(
    source: str,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    _authorize(x_pymol_token)
    async with httpx.AsyncClient(headers=UA, timeout=HTTP_TIMEOUT) as client:
        resolved = await resolve_structure(client, source)

    def _inspect():
        _ensure_pymol()
        from pymol import cmd

        cmd.reinitialize()
        cmd.load(str(resolved["path"]), "target")
        info = _structure_info(cmd)
        info.update({"source": resolved["source"], "id": resolved["id"], "kind": resolved["kind"]})
        return info

    loop = __import__("asyncio").get_running_loop()
    info = await loop.run_in_executor(_executor, _inspect)
    if resolved.get("kind") == "built":
        meta = _read_built_meta(str(resolved.get("id") or ""))
        if meta:
            info = _apply_built_overrides(info, meta)
            info.update(
                {
                    "title": meta.get("label") or info.get("title") or "",
                    "method": meta.get("method"),
                    "molecule_type": meta.get("kind"),
                    "model_note": meta.get("note"),
                    "mean_plddt": meta.get("mean_plddt"),
                    "ptm": meta.get("ptm"),
                    "sequence_length": meta.get("sequence_length")
                    or (len(meta.get("sequence") or "") or None),
                }
            )
    return info


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8765")),
        log_level="info",
    )
