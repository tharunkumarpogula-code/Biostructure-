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
import math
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


EditOpName = Literal[
    "add_bond",
    "remove_bond",
    "remove_ligand",
    "remove_chain",
    "remove_residues",
    "remove_waters",
    "remove_ions",
    "remove_hydrogens",
    "add_hydrogens",
    "mutate_residue",
]


class EditOperation(BaseModel):
    op: EditOpName
    chain: Optional[str] = Field(None, description="Chain identifier, e.g. A")
    resi: Optional[str] = Field(None, description="Residue number(s), e.g. '45' or '45,46'")
    resn: Optional[str] = Field(None, description="Residue/ligand name, e.g. AQ4 or CYS")
    target_resn: Optional[str] = Field(None, description="Target residue name for mutate_residue")
    atom1: Optional[str] = Field(None, description="Atom reference CHAIN:RESI:ATOM, e.g. A:45:SG")
    atom2: Optional[str] = Field(None, description="Atom reference CHAIN:RESI:ATOM, e.g. A:78:SG")
    bond_type: Optional[Literal["disulfide", "covalent"]] = None
    order: int = Field(1, ge=1, le=3)
    all: bool = False


class EditRequest(BaseModel):
    source: str
    operations: list[EditOperation] = Field(min_length=1, max_length=8)
    label: Optional[str] = None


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


def _edited_paths(ident: str) -> tuple[Path, Path]:
    if not BUILT_ID_RE.fullmatch(ident):
        raise HTTPException(400, "Invalid edited model id")
    return CACHE_DIR / f"edited_{ident}.pdb", CACHE_DIR / f"edited_{ident}.json"


def _read_edited_meta(ident: str) -> dict:
    try:
        _, meta_path = _edited_paths(ident)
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
        if kind in ("edited", "edit", "modified", "derived"):
            return "edited", ident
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

    if kind == "edited":
        pdb_path, _ = _edited_paths(ident)
        if not pdb_path.exists():
            raise HTTPException(404, f"Edited model '{ident}' not found. Apply the edit again.")
        return {"path": pdb_path, "format": "pdb", "kind": "edited", "id": ident, "source": f"edited:{ident}"}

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


def _apply_edited_overrides(info: dict, meta: dict) -> dict:
    if not meta:
        return info
    info.update(
        {
            "title": meta.get("label") or info.get("title") or "",
            "method": meta.get("method") or "PyMOL in-silico edit",
            "molecule_type": meta.get("molecule_type"),
            "model_note": meta.get("note"),
            "original_source": meta.get("original_source"),
            "origin_source": meta.get("origin_source"),
            "edit_operations": meta.get("operation_labels") or [],
            "edited_at": meta.get("created_at"),
        }
    )
    return info


# --------------------------------------------------------------------------
# Molecule editing (stage 1 original / stage 2 modified)
# --------------------------------------------------------------------------

SAFE_CHAIN_RE = re.compile(r"^[A-Za-z0-9]{1,4}$")
SAFE_RESN_RE = re.compile(r"^[A-Za-z0-9]{1,5}$")
SAFE_ATOM_RE = re.compile(r"^[A-Za-z0-9'*+-]{1,5}$")
SAFE_RESI_RE = re.compile(r"^-?\d+[A-Za-z]?$")

STANDARD_AA = {
    "ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS", "ILE",
    "LEU", "LYS", "MET", "PHE", "PRO", "SER", "THR", "TRP", "TYR", "VAL",
}


def _safe_chain(value: Optional[str], required: bool = False) -> Optional[str]:
    chain = (value or "").strip()
    if not chain:
        if required:
            raise HTTPException(400, "chain is required for this operation")
        return None
    if not SAFE_CHAIN_RE.fullmatch(chain):
        raise HTTPException(400, f"Invalid chain identifier '{chain}'")
    return chain


def _split_resi(value: Optional[str]) -> list[str]:
    tokens = [item.strip() for item in re.split(r"[,;\s]+", (value or "").strip()) if item.strip()]
    if not tokens:
        raise HTTPException(400, "resi is required for this operation")
    for token in tokens:
        if not SAFE_RESI_RE.fullmatch(token):
            raise HTTPException(400, f"Invalid residue number '{token}'")
    if len(tokens) > 80:
        raise HTTPException(400, "Too many residues in one operation (max 80)")
    return tokens


def _resi_selector(tokens: list[str]) -> str:
    return "resi " + "+".join(tokens)


def _safe_resn(value: Optional[str], required: bool = False) -> Optional[str]:
    resn = (value or "").strip().upper()
    if not resn:
        if required:
            raise HTTPException(400, "resn is required for this operation")
        return None
    if not SAFE_RESN_RE.fullmatch(resn):
        raise HTTPException(400, f"Invalid residue name '{resn}'")
    return resn


def _parse_atom_ref(raw: Optional[str]) -> dict:
    text = (raw or "").strip()
    if not text:
        raise HTTPException(400, "atom1/atom2 are required (format CHAIN:RESI:ATOM, e.g. A:45:SG)")
    parts = text.split(":")
    chain: Optional[str] = None
    resi = ""
    name: Optional[str] = None
    if len(parts) == 3:
        chain, resi, name = parts
    elif len(parts) == 2:
        first, second = parts
        if SAFE_RESI_RE.fullmatch(first.strip()) and not SAFE_RESI_RE.fullmatch(second.strip()):
            resi, name = first, second
        else:
            chain, resi = first, second
    elif len(parts) == 1:
        resi = parts[0]
    else:
        raise HTTPException(400, f"Invalid atom reference '{text}'")

    resi = resi.strip()
    if not SAFE_RESI_RE.fullmatch(resi):
        raise HTTPException(400, f"Invalid residue number in atom reference '{text}'")
    chain = _safe_chain(chain) if chain is not None else None
    if name is not None:
        name = name.strip().upper()
        if not SAFE_ATOM_RE.fullmatch(name):
            raise HTTPException(400, f"Invalid atom name in reference '{text}'")
    return {"chain": chain, "resi": resi, "name": name}


def _atom_selection(ref: dict, default_name: Optional[str] = None) -> str:
    name = ref.get("name") or default_name
    clauses = []
    if ref.get("chain"):
        clauses.append(f"chain {ref['chain']}")
    clauses.append(f"resi {ref['resi']}")
    if name:
        clauses.append(f'name "{name}"')
    return " and ".join(clauses)


def _single_atom(cmd, selection: str, label: str = "atom") -> dict:
    count = cmd.count_atoms(selection)
    if count != 1:
        raise HTTPException(
            400,
            f"{label} selection '{selection}' matched {count} atoms; refine the chain/residue/atom name so it matches exactly one atom",
        )
    model = cmd.get_model(selection)
    atom = model.atom[0]
    return {
        "chain": atom.chain or "",
        "resi": str(atom.resi),
        "resn": atom.resn.strip().upper(),
        "name": atom.name.strip().upper(),
        "index": int(atom.index),
    }


def _selection_summary(cmd, selection: str) -> dict:
    atoms = int(cmd.count_atoms(selection))
    residues: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    try:
        model = cmd.get_model(selection)
        for atom in model.atom:
            key = (atom.chain or "", str(atom.resi), atom.resn.strip().upper())
            if key in seen:
                continue
            seen.add(key)
            residues.append({"resn": key[2], "chain": key[0], "resi": key[1]})
    except Exception:
        pass
    return {
        "n_atoms": atoms,
        "n_residues": len(residues),
        "residues": residues[:20],
    }


def _bond_present(cmd, sel1: str, sel2: str) -> tuple[bool, Optional[float]]:
    ids1 = cmd.identify(sel1)
    ids2 = cmd.identify(sel2)
    if len(ids1) != 1 or len(ids2) != 1:
        raise HTTPException(400, "Each bond atom reference must match exactly one atom")
    if ids1[0] == ids2[0]:
        raise HTTPException(400, "A bond requires two different atoms")
    distance: Optional[float] = None
    try:
        distance = round(float(cmd.get_distance(sel1, sel2)), 3)
    except Exception:
        pass
    # PyMOL's ChemPy bond indices are zero-based while identify() returns
    # one-based atom indices.
    wanted = {int(ids1[0]) - 1, int(ids2[0]) - 1}
    model = cmd.get_model("all")
    exists = any({int(x) for x in bond.index} == wanted for bond in model.bond)
    return exists, distance


def _atom_key(atom: dict) -> str:
    return f"{atom.get('chain', '')}:{atom.get('resi', '')}:{atom.get('name', '')}"


def _custom_bond_record(atom1: dict, atom2: dict, order: int, kind: str) -> dict:
    return {
        "a": {**atom1},
        "b": {**atom2},
        "order": int(order),
        "kind": kind,
    }


def _matches_custom_bond(record: dict, atom1: dict, atom2: dict) -> bool:
    left = _atom_key(record.get("a") or {})
    right = _atom_key(record.get("b") or {})
    wanted = {_atom_key(atom1), _atom_key(atom2)}
    return {left, right} == wanted


def _atom_text(atom: dict) -> str:
    chain = f"{atom.get('chain')}:" if atom.get("chain") else ""
    return f"{atom.get('resn', '')} {chain}{atom.get('resi', '')} {atom.get('name', '')}".strip()


def _available_ligands(cmd) -> str:
    try:
        model = cmd.get_model("not polymer and not solvent")
        labels = []
        seen = set()
        for atom in model.atom:
            resn = atom.resn.strip().upper()
            if resn in IONS or resn in NUCLEIC_RESN:
                continue
            key = (resn, atom.chain or "", str(atom.resi))
            if key in seen:
                continue
            seen.add(key)
            labels.append(f"{resn} {key[1]}:{key[2]}".strip())
        return ", ".join(labels[:20]) if labels else "none"
    except Exception:
        return "unknown"


def _apply_edit_op(cmd, op: EditOperation, custom_bonds: list[dict]) -> dict:
    local_warnings: list[str] = []
    details: dict[str, Any] = {}
    changed = False
    status = "applied"
    label = op.op.replace("_", " ").capitalize()
    target = ""
    summary = ""
    op_name = op.op

    if op_name == "add_bond":
        if not op.atom1 or not op.atom2:
            candidates: list[str] = []
            try:
                seen_cys: set[tuple[str, str]] = set()
                for atom in cmd.get_model("resn CYS and name SG").atom:
                    key = (atom.chain or "", str(atom.resi))
                    if key not in seen_cys:
                        seen_cys.add(key)
                        candidates.append(f"{key[0]}:{key[1]}")
            except Exception:
                pass
            hint = (
                f" Available CYS SG atoms: {', '.join(candidates)}. For bond_type='disulfide' pass CHAIN:RESI (SG is implied), e.g. atom1='A:3', atom2='A:40'."
                if candidates
                else " No CYS SG atoms were found in this structure, so no disulfide bond can be added."
            )
            raise HTTPException(400, "add_bond requires atom1 and atom2." + hint)
        ref1 = _parse_atom_ref(op.atom1)
        ref2 = _parse_atom_ref(op.atom2)
        is_disulfide = op.bond_type == "disulfide"
        if is_disulfide:
            # A disulfide bond always connects the two cysteine SG atoms.
            ref1["name"] = "SG"
            ref2["name"] = "SG"
        elif not ref1.get("name") or not ref2.get("name"):
            raise HTTPException(
                400,
                "For a non-disulfide bond specify atom names, e.g. atom1='A:45:SG', atom2='A:78:SG'. For a disulfide bond set bond_type='disulfide'.",
            )
        sel1 = _atom_selection(ref1)
        sel2 = _atom_selection(ref2)
        atom1 = _single_atom(cmd, sel1, "atom1")
        atom2 = _single_atom(cmd, sel2, "atom2")
        if is_disulfide and (atom1["resn"] != "CYS" or atom2["resn"] != "CYS"):
            available: list[str] = []
            try:
                seen_sg: set[tuple[str, str]] = set()
                for sg_atom in cmd.get_model("resn CYS and name SG").atom:
                    key = (sg_atom.chain or "", str(sg_atom.resi))
                    if key not in seen_sg:
                        seen_sg.add(key)
                        available.append(f"{key[0]}:{key[1]}")
            except Exception:
                pass
            raise HTTPException(
                400,
                f"A disulfide bond requires two CYS residues; matched {atom1['resn']} {atom1['chain']}:{atom1['resi']} and {atom2['resn']} {atom2['chain']}:{atom2['resi']}. "
                f"Available CYS SG atoms: {', '.join(available) or 'none'}.",
            )
        order = 1 if is_disulfide else int(op.order or 1)
        existed, distance = _bond_present(cmd, sel1, sel2)
        kind = "disulfide" if is_disulfide else "covalent"
        label = "Add disulfide bond" if is_disulfide else "Add covalent bond"
        target = f"{_atom_text(atom1)} – {_atom_text(atom2)}"
        details = {
            "bond_type": kind,
            "order": order,
            "atom1": atom1,
            "atom2": atom2,
            "distance_angstrom": distance,
            "already_bonded": bool(existed),
            "bond_added": False,
        }
        if existed:
            status = "unchanged"
            local_warnings.append(
                f"A bond already exists between {_atom_text(atom1)} and {_atom_text(atom2)}; no duplicate bond was added."
            )
            summary = f"Bond already present between {_atom_text(atom1)} and {_atom_text(atom2)}"
        else:
            cmd.bond(sel1, sel2, order=order)
            now_present, _ = _bond_present(cmd, sel1, sel2)
            if not now_present:
                raise HTTPException(500, "PyMOL did not create the requested bond")
            if not any(_matches_custom_bond(record, atom1, atom2) for record in custom_bonds):
                custom_bonds.append(_custom_bond_record(atom1, atom2, order, kind))
            changed = True
            details["bond_added"] = True
            if distance is not None:
                if is_disulfide:
                    if distance <= 2.5:
                        geom = f"SG–SG distance {distance:.2f} Å is consistent with a typical disulfide bond (~2.05 Å)."
                    elif distance <= 4.0:
                        geom = f"SG–SG distance {distance:.2f} Å is longer than a typical disulfide bond (~2.05 Å); geometry was not relaxed."
                    else:
                        geom = f"SG–SG distance {distance:.2f} Å is far from a typical disulfide bond (~2.05 Å); the link is topological only and is not geometrically realistic without modeling/relaxation."
                else:
                    geom = f"Atom–atom distance is {distance:.2f} Å."
            else:
                geom = "Bond distance could not be measured."
            details["geometry_note"] = geom
            if is_disulfide and distance is not None and distance > 3.0:
                local_warnings.append(
                    f"The new disulfide bond between {_atom_text(atom1)} and {_atom_text(atom2)} has SG–SG distance {distance:.2f} Å; coordinates were not moved or relaxed."
                )
            summary = f"{'Disulfide' if is_disulfide else 'Covalent'} bond added between {_atom_text(atom1)} and {_atom_text(atom2)}" + (
                f" ({distance:.2f} Å)" if distance is not None else ""
            )

    elif op_name == "remove_bond":
        if not op.atom1 or not op.atom2:
            raise HTTPException(400, "remove_bond requires atom1 and atom2")
        ref1 = _parse_atom_ref(op.atom1)
        ref2 = _parse_atom_ref(op.atom2)
        if op.bond_type == "disulfide":
            ref1["name"] = "SG"
            ref2["name"] = "SG"
        elif not ref1.get("name") or not ref2.get("name"):
            raise HTTPException(400, "Specify atom names for remove_bond, e.g. atom1='A:45:SG', atom2='A:78:SG'")
        sel1 = _atom_selection(ref1)
        sel2 = _atom_selection(ref2)
        atom1 = _single_atom(cmd, sel1, "atom1")
        atom2 = _single_atom(cmd, sel2, "atom2")
        existed, distance = _bond_present(cmd, sel1, sel2)
        label = "Remove bond"
        target = f"{_atom_text(atom1)} – {_atom_text(atom2)}"
        details = {
            "atom1": atom1,
            "atom2": atom2,
            "distance_angstrom": distance,
            "bond_existed": bool(existed),
            "bond_removed": False,
        }
        if not existed:
            status = "unchanged"
            local_warnings.append(
                f"No bond was present between {_atom_text(atom1)} and {_atom_text(atom2)}; nothing was removed."
            )
            summary = f"No bond present between {_atom_text(atom1)} and {_atom_text(atom2)}"
        else:
            cmd.unbond(sel1, sel2)
            still_present, _ = _bond_present(cmd, sel1, sel2)
            if still_present:
                raise HTTPException(500, "PyMOL did not remove the requested bond")
            custom_bonds[:] = [
                record for record in custom_bonds if not _matches_custom_bond(record, atom1, atom2)
            ]
            changed = True
            details["bond_removed"] = True
            summary = f"Bond removed between {_atom_text(atom1)} and {_atom_text(atom2)}" + (
                f" (was {distance:.2f} Å)" if distance is not None else ""
            )

    elif op_name == "remove_ligand":
        resn = _safe_resn(op.resn)
        chain = _safe_chain(op.chain)
        resi_tokens = _split_resi(op.resi) if op.resi else None
        if op.all:
            sel = "not polymer and not solvent and not resn " + "+".join(sorted(IONS))
            label = "Remove all ligands/cofactors"
            target = "all non-polymer organic components"
        elif resn:
            clauses = ["not polymer", f"resn {resn}"]
            if chain:
                clauses.append(f"chain {chain}")
            if resi_tokens:
                clauses.append(_resi_selector(resi_tokens))
            sel = " and ".join(clauses)
            label = f"Remove ligand {resn}"
            target = resn + (f" chain {chain}" if chain else "") + (f" resi {op.resi}" if op.resi else "")
        else:
            raise HTTPException(400, "remove_ligand requires resn, or set all=true to remove all ligands")

        count = int(cmd.count_atoms(sel))
        if count == 0:
            if op.all:
                status = "unchanged"
                local_warnings.append("No non-polymer ligands/cofactors matched; nothing was removed.")
                summary = "No ligands/cofactors to remove"
            else:
                raise HTTPException(
                    400,
                    f"No ligand matched {target}. Available ligands: {_available_ligands(cmd)}",
                )
        else:
            before_summary = _selection_summary(cmd, sel)
            cmd.remove(sel)
            remaining = int(cmd.count_atoms(sel))
            if remaining != 0:
                raise HTTPException(500, f"{remaining} ligand atoms could not be removed")
            changed = True
            details = {
                "all": bool(op.all),
                "resn": resn,
                "chain": chain,
                "resi": op.resi,
                "atoms_removed": count,
                "removed_residues": before_summary["residues"],
                "residue_count": before_summary["n_residues"],
            }
            label = "Remove all ligands/cofactors" if op.all else f"Remove ligand {resn}".strip()
            summary = f"Removed {count} atoms ({before_summary['n_residues']} ligand group(s))"

    elif op_name == "remove_chain":
        chain = _safe_chain(op.chain, required=True)
        assert chain is not None
        chains = [str(item) for item in cmd.get_chains("all")]
        if chain not in chains:
            raise HTTPException(400, f"Chain '{chain}' not found. Available chains: {', '.join(chains) or 'none'}")
        sel = f"chain {chain}"
        before_summary = _selection_summary(cmd, sel)
        count = int(cmd.count_atoms(sel))
        cmd.remove(sel)
        remaining = int(cmd.count_atoms(sel))
        if remaining != 0:
            raise HTTPException(500, f"Chain {chain} could not be fully removed")
        changed = True
        label = f"Remove chain {chain}"
        target = f"chain {chain}"
        details = {
            "chain": chain,
            "atoms_removed": count,
            "removed_residues": before_summary["residues"],
            "residue_count": before_summary["n_residues"],
        }
        summary = f"Removed chain {chain} ({count} atoms, {before_summary['n_residues']} residues)"

    elif op_name == "remove_residues":
        chain = _safe_chain(op.chain)
        resi_tokens = _split_resi(op.resi)
        resn = _safe_resn(op.resn)
        clauses = []
        if chain:
            clauses.append(f"chain {chain}")
        clauses.append(_resi_selector(resi_tokens))
        if resn:
            clauses.append(f"resn {resn}")
        sel = " and ".join(clauses)
        count = int(cmd.count_atoms(sel))
        if count == 0:
            chains = ", ".join(str(item) for item in cmd.get_chains("all")) or "none"
            raise HTTPException(
                400,
                f"No residues matched {op.resi} (chain {chain or 'any'}); nothing was removed. Available chains: {chains}",
            )
        before_summary = _selection_summary(cmd, sel)
        cmd.remove(sel)
        remaining = int(cmd.count_atoms(sel))
        if remaining != 0:
            raise HTTPException(500, "Some selected residues could not be removed")
        changed = True
        label = "Remove residues"
        target = (f"chain {chain} " if chain else "") + f"resi {op.resi}" + (f" ({resn})" if resn else "")
        details = {
            "chain": chain,
            "resi": op.resi,
            "resn": resn,
            "atoms_removed": count,
            "removed_residues": before_summary["residues"],
            "residue_count": before_summary["n_residues"],
        }
        summary = f"Removed {count} atoms across {before_summary['n_residues']} residue(s)"

    elif op_name == "remove_waters":
        sel = "solvent"
        count = int(cmd.count_atoms(sel))
        label = "Remove waters"
        target = "solvent / water molecules"
        if count == 0:
            status = "unchanged"
            local_warnings.append("No water molecules were present; nothing was removed.")
            summary = "No waters to remove"
        else:
            cmd.remove(sel)
            changed = True
            details = {"atoms_removed": count}
            summary = f"Removed {count} water atoms"

    elif op_name == "remove_ions":
        sel = "not polymer and resn " + "+".join(sorted(IONS))
        count = int(cmd.count_atoms(sel))
        label = "Remove ions"
        target = "ions (" + ", ".join(sorted(IONS)) + ")"
        if count == 0:
            status = "unchanged"
            local_warnings.append("No ions were present; nothing was removed.")
            summary = "No ions to remove"
        else:
            before_summary = _selection_summary(cmd, sel)
            cmd.remove(sel)
            changed = True
            details = {
                "atoms_removed": count,
                "removed_residues": before_summary["residues"],
                "residue_count": before_summary["n_residues"],
            }
            summary = f"Removed {count} ion atoms ({before_summary['n_residues']} ion group(s))"

    elif op_name == "remove_hydrogens":
        sel = "hydro"
        count = int(cmd.count_atoms(sel))
        label = "Remove hydrogens"
        target = "hydrogen atoms"
        if count == 0:
            status = "unchanged"
            local_warnings.append("No hydrogen atoms were present; nothing was removed.")
            summary = "No hydrogens to remove"
        else:
            cmd.remove(sel)
            changed = True
            details = {"atoms_removed": count}
            summary = f"Removed {count} hydrogen atoms"

    elif op_name == "add_hydrogens":
        chain = _safe_chain(op.chain)
        resi_tokens = _split_resi(op.resi) if op.resi else None
        resn = _safe_resn(op.resn)
        clauses = []
        if chain:
            clauses.append(f"chain {chain}")
        if resi_tokens:
            clauses.append(_resi_selector(resi_tokens))
        if resn:
            clauses.append(f"resn {resn}")
        if clauses:
            sel = " and ".join(clauses)
            target = " and ".join(
                item
                for item in [
                    f"chain {chain}" if chain else "",
                    f"resi {op.resi}" if op.resi else "",
                    f"resn {resn}" if resn else "",
                ]
                if item
            )
        else:
            sel = "(polymer or (organic and not solvent))"
            target = "all polymer and organic non-solvent atoms"
        selection_atoms = int(cmd.count_atoms(sel))
        if selection_atoms == 0:
            raise HTTPException(400, f"No atoms matched hydrogen-add selection: {target}")
        before_h = int(cmd.count_atoms("hydro"))
        cmd.h_add(sel)
        after_h = int(cmd.count_atoms("hydro"))
        added = after_h - before_h
        label = "Add hydrogens"
        details = {
            "selection": target,
            "hydrogens_before": before_h,
            "hydrogens_after": after_h,
            "hydrogens_added": added,
        }
        if added <= 0:
            status = "unchanged"
            local_warnings.append("No new hydrogens were added (the selection may already be fully hydrogenated).")
            summary = "No hydrogens added"
        else:
            changed = True
            summary = f"Added {added} hydrogen atoms ({before_h} → {after_h})"

    elif op_name == "mutate_residue":
        chain = _safe_chain(op.chain)
        resi_tokens = _split_resi(op.resi)
        if len(resi_tokens) != 1:
            raise HTTPException(400, "mutate_residue accepts exactly one residue number")
        target_resn = _safe_resn(op.target_resn, required=True)
        assert target_resn is not None
        if target_resn not in STANDARD_AA:
            raise HTTPException(
                400,
                f"Unsupported target residue '{target_resn}'. Use a standard amino-acid three-letter code ({', '.join(sorted(STANDARD_AA))}).",
            )
        clauses = []
        if chain:
            clauses.append(f"chain {chain}")
        clauses.append(f"resi {resi_tokens[0]}")
        sel = " and ".join(clauses)
        before_summary = _selection_summary(cmd, sel)
        if before_summary["n_residues"] != 1:
            raise HTTPException(
                400,
                f"mutate_residue selection '{sel}' matched {before_summary['n_residues']} residues; specify chain and residue so it matches exactly one residue",
            )
        model_before = cmd.get_model(sel)
        if not model_before.atom:
            raise HTTPException(400, f"No residue matched {sel}")
        from_resn = model_before.atom[0].resn.strip().upper()
        atoms_before = int(cmd.count_atoms(sel))
        label = f"Mutate {from_resn}→{target_resn}"
        target = f"{from_resn} {chain + ':' if chain else ''}{resi_tokens[0]} → {target_resn}"
        details = {
            "chain": chain or model_before.atom[0].chain,
            "resi": resi_tokens[0],
            "from_resn": from_resn,
            "to_resn": target_resn,
            "atoms_before": atoms_before,
        }
        if from_resn == target_resn:
            status = "unchanged"
            local_warnings.append(f"Residue is already {target_resn}; nothing was mutated.")
            summary = f"Residue {target} was already {target_resn}"
        else:
            try:
                cmd.wizard("mutagenesis")
                cmd.get_wizard().do_select(sel)
                cmd.get_wizard().set_mode(target_resn)
                cmd.get_wizard().apply()
            finally:
                try:
                    cmd.set_wizard()
                except Exception:
                    pass
            model_after = cmd.get_model(sel)
            to_resn = model_after.atom[0].resn.strip().upper() if model_after.atom else ""
            if to_resn != target_resn:
                raise HTTPException(500, f"PyMOL mutagenesis did not produce {target_resn} (got {to_resn or 'none'})")
            atoms_after = int(cmd.count_atoms(sel))
            changed = True
            details.update(
                {
                    "atoms_after": atoms_after,
                    "atoms_delta": atoms_after - atoms_before,
                }
            )
            summary = f"Mutated {from_resn} to {target_resn} ({atoms_before} → {atoms_after} atoms in residue)"
        if not details.get("chain"):
            details["chain"] = ""

    else:
        raise HTTPException(400, f"Unsupported edit operation '{op_name}'")

    return {
        "op": op_name,
        "label": label,
        "target": target,
        "status": status,
        "changed": changed,
        "summary": summary,
        "details": details,
        "warnings": local_warnings,
    }


def _write_pdb_with_links(path: Path, cmd, custom_bonds: list[dict]) -> list[dict]:
    """Save the edited object and add CONECT/SSBOND records for added bonds."""
    cmd.save(str(path), "target", format="pdb")
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()

    serial_map: dict[str, int] = {}
    for line in lines:
        if not (line.startswith("ATOM  ") or line.startswith("HETATM")):
            continue
        if len(line) < 27:
            continue
        try:
            serial = int(line[6:11])
        except ValueError:
            continue
        chain = line[21].strip() if len(line) > 21 else ""
        resi = line[22:26].strip()
        icode = line[26].strip() if len(line) > 26 else ""
        if icode:
            resi += icode
        name = line[12:16].strip().upper()
        altloc = line[16].strip() if len(line) > 16 else ""
        key = f"{chain}:{resi}:{name}"
        if key not in serial_map or altloc in ("", "A"):
            serial_map.setdefault(key, serial)

    conect_lines: list[str] = []
    ssbond_lines: list[str] = []
    kept: list[dict] = []
    seen_pairs: set[tuple[int, int]] = set()
    for record in custom_bonds:
        a = record.get("a") or {}
        b = record.get("b") or {}
        sa = serial_map.get(_atom_key(a))
        sb = serial_map.get(_atom_key(b))
        if not sa or not sb or sa == sb:
            continue
        lo, hi = (sa, sb) if sa < sb else (sb, sa)
        if (lo, hi) not in seen_pairs:
            seen_pairs.add((lo, hi))
            conect_lines.append(f"CONECT{lo:5d}{hi:5d}")
        kept.append(record)
        if record.get("kind") == "disulfide":
            resi_a = str(a.get("resi", ""))[:4]
            resi_b = str(b.get("resi", ""))[:4]
            ssbond_lines.append(
                f"SSBOND {len(ssbond_lines) + 1:3d} CYS {(a.get('chain') or 'A')[:1]:1s} {resi_a:>4s}   "
                f"CYS {(b.get('chain') or 'A')[:1]:1s} {resi_b:>4s}"
            )

    if ssbond_lines:
        first_atom = next(
            (i for i, line in enumerate(lines) if line.startswith(("ATOM  ", "HETATM"))),
            len(lines),
        )
        lines = lines[:first_atom] + ssbond_lines + lines[first_atom:]

    if conect_lines:
        end_index = next(
            (i for i, line in enumerate(lines) if line.strip() == "END"),
            len(lines),
        )
        lines = lines[:end_index] + conect_lines + lines[end_index:]

    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return kept


def _edit_sync(req: EditRequest, resolved: dict) -> dict:
    _ensure_pymol()
    from pymol import cmd

    cmd.reinitialize()
    cmd.load(str(resolved["path"]), "target")

    parent_meta = _read_edited_meta(str(resolved.get("id") or "")) if resolved.get("kind") == "edited" else {}
    custom_bonds: list[dict] = [dict(item) for item in (parent_meta.get("custom_bonds") or [])]
    origin_source = (
        parent_meta.get("origin_source")
        or parent_meta.get("original_source")
        or req.source
    )
    before_info = _structure_info(cmd)
    before_info.update(
        {
            "source": req.source,
            "id": resolved.get("id"),
            "kind": resolved.get("kind"),
            "title": parent_meta.get("label") or before_info.get("title") or "",
        }
    )

    op_results: list[dict] = []
    all_warnings: list[str] = []
    for index, operation in enumerate(req.operations):
        try:
            result = _apply_edit_op(cmd, operation, custom_bonds)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                400, f"Edit operation {index + 1} ({operation.op}) failed: {exc}"
            ) from exc
        op_results.append(result)
        all_warnings.extend(result.get("warnings") or [])

    after_info = _structure_info(cmd)
    changes = {
        "atoms_before": before_info.get("n_atoms", 0),
        "atoms_after": after_info.get("n_atoms", 0),
        "atoms_delta": int(after_info.get("n_atoms", 0)) - int(before_info.get("n_atoms", 0)),
        "residues_before": before_info.get("n_residues", 0),
        "residues_after": after_info.get("n_residues", 0),
        "ligands_before": before_info.get("n_ligands", len(before_info.get("ligands") or [])),
        "ligands_after": after_info.get("n_ligands", len(after_info.get("ligands") or [])),
        "chains_before": [chain["id"] for chain in before_info.get("chains") or []],
        "chains_after": [chain["id"] for chain in after_info.get("chains") or []],
    }

    op_payload = [op.model_dump() for op in req.operations]
    digest = hashlib.sha1(
        f"{req.source}|{json.dumps(op_payload, sort_keys=True)}".encode("utf-8")
    ).hexdigest()[:16]
    pdb_path, meta_path = _edited_paths(digest)

    kept_bonds = _write_pdb_with_links(pdb_path, cmd, custom_bonds)

    if resolved.get("kind") == "edited":
        # For a chained edit, name the root structure instead of the parent's
        # digest so Stage 2 stays recognisable next to Stage 1.
        label_prefix = origin_source.split(":", 1)[-1] or req.source
    else:
        label_prefix = resolved.get("id") or req.source
    default_label = f"{label_prefix} · edited: " + "; ".join(
        result["label"] for result in op_results
    )
    label = (req.label or "").strip()[:160] or default_label[:160]
    op_labels = [result["label"] for result in op_results]
    method = "PyMOL in-silico edit"
    note = (
        f"In-silico edit of {origin_source} ({'; '.join(op_labels)}). "
        "Coordinates of the original structure are unchanged except for the requested edit; "
        "no energy minimization or experimental validation was performed."
    )
    meta = {
        "id": digest,
        "label": label,
        "original_source": req.source,
        "origin_source": origin_source,
        "method": method,
        "note": note,
        "molecule_type": parent_meta.get("molecule_type"),
        "operations": op_results,
        "operation_labels": op_labels,
        "warnings": all_warnings,
        "changes": changes,
        "custom_bonds": kept_bonds,
        "created_at": time.time(),
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    modified_source = f"edited:{digest}"
    after_info.update(
        {
            "source": modified_source,
            "id": digest,
            "kind": "edited",
            "pymol_version": _pymol_version,
            "rendered_at": time.time(),
            "objects": ["target"],
        }
    )
    _apply_edited_overrides(after_info, meta)

    return {
        "source": modified_source,
        "id": digest,
        "label": label,
        "original_source": req.source,
        "origin_source": origin_source,
        "original_info": before_info,
        "modified_info": after_info,
        "operations": op_results,
        "changes": changes,
        "warnings": all_warnings,
        "meta": meta,
    }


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
    if resolved[0].get("kind") == "edited":
        edit_meta = _read_edited_meta(str(resolved[0].get("id") or ""))
        info = _apply_edited_overrides(info, edit_meta)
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


@app.post("/edit")
async def edit_structure(
    req: EditRequest,
    x_pymol_token: str | None = Header(default=None, alias="X-PyMOL-Token"),
):
    """Apply deterministic in-silico edits and store the modified coordinates."""
    _authorize(x_pymol_token)
    async with httpx.AsyncClient(headers=UA, timeout=HTTP_TIMEOUT) as client:
        resolved = await resolve_structure(client, req.source)

    loop = __import__("asyncio").get_running_loop()
    try:
        result = await loop.run_in_executor(_executor, _edit_sync, req, resolved)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(500, f"Edit failed: {exc}") from exc
    return result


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
    if resolved.get("kind") == "edited":
        meta = _read_edited_meta(str(resolved.get("id") or ""))
        if meta:
            info = _apply_edited_overrides(info, meta)
    return info


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8765")),
        log_level="info",
    )
