import { PYMOL_TIMEOUT_MS, PYMOL_TOKEN, PYMOL_URL } from "../config";
import type {
  EditAction,
  EditArtifact,
  EvidenceRecord,
  StructureInfo,
} from "../types";
import { evidence, fetchJson, fetchText, str, truncate } from "./shared";
import type { ToolContext, ToolDefinition } from "./shared";
import { normalizeSource } from "./structure";

const pymolHeaders = (): Record<string, string> | undefined =>
  PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : undefined;

const RCSB_GRAPHQL = "https://data.rcsb.org/graphql";
const RCSB_CHEMCOMP = "https://data.rcsb.org/rest/v1/core/chemcomp";
const RCSB_FILES = "https://files.rcsb.org/download";
const UNIPROT = "https://rest.uniprot.org/uniprotkb";

const EDIT_OP_NAMES = [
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
] as const;

interface EditOpResult {
  op: string;
  label: string;
  target?: string;
  status: string;
  changed: boolean;
  summary: string;
  details?: Record<string, unknown>;
  warnings?: string[];
}

interface EditResponse {
  source: string;
  id: string;
  label: string;
  original_source: string;
  origin_source: string;
  original_info: StructureInfo;
  modified_info: StructureInfo;
  operations: EditOpResult[];
  changes: Record<string, unknown>;
  warnings: string[];
  meta: Record<string, unknown>;
}

interface EntryLigand {
  id: string;
  name: string;
  formula?: string;
  weight?: number;
}

interface PdbEntryData {
  id: string;
  title: string;
  method?: string;
  resolution?: number;
  ligands: EntryLigand[];
  uniprotIds: string[];
  entityCount: number;
}

interface ChemCompData {
  id: string;
  name: string;
  formula?: string;
  weight?: number;
  type?: string;
  inchikey?: string;
  smiles?: string;
}

interface UniProtFeature {
  type?: string;
  description?: string;
  location?: { start?: { value?: number }; end?: { value?: number } };
}

interface UniProtData {
  accession: string;
  name: string;
  gene?: string;
  organism?: string;
  length?: number;
  functionText?: string;
  reviewed: boolean;
  disulfides: string[];
}

interface Ssbond {
  chain1: string;
  resi1: string;
  chain2: string;
  resi2: string;
}

interface DbContext {
  pdbId?: string;
  entry?: PdbEntryData;
  ssbonds?: Ssbond[];
  uniprot?: UniProtData;
  ccd: Map<string, ChemCompData>;
}

interface Narrative {
  consequence: string;
  caveat?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function sourceDisplay(source: string): string {
  const [kind, ident] = source.split(":");
  if (kind === "pdb" && ident) return ident.toUpperCase();
  if (kind === "alphafold" && ident) return `AF-${ident.toUpperCase()}`;
  return source;
}

function formatWeight(value?: number): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return `${value.toFixed(2)} g/mol`;
}

function atomText(value: unknown): string {
  const atom = asRecord(value);
  const chain = str(atom.chain);
  const resi = str(atom.resi);
  const resn = str(atom.resn);
  const name = str(atom.name);
  return [resn, `${chain ? `${chain}:` : ""}${resi}`.trim(), name].filter(Boolean).join(" ");
}

function ssbondHasAtomPair(bonds: Ssbond[], atom1: unknown, atom2: unknown): boolean {
  const a = asRecord(atom1);
  const b = asRecord(atom2);
  const chainA = str(a.chain).trim();
  const chainB = str(b.chain).trim();
  const resiA = str(a.resi).trim();
  const resiB = str(b.resi).trim();
  return bonds.some((bond) => {
    const forward =
      bond.chain1 === chainA &&
      bond.resi1 === resiA &&
      bond.chain2 === chainB &&
      bond.resi2 === resiB;
    const reverse =
      bond.chain1 === chainB &&
      bond.resi1 === resiB &&
      bond.chain2 === chainA &&
      bond.resi2 === resiA;
    return forward || reverse;
  });
}

function ssbondText(bond: Ssbond): string {
  const first = `${bond.chain1 ? `${bond.chain1}:` : ""}${bond.resi1}`;
  const second = `${bond.chain2 ? `${bond.chain2}:` : ""}${bond.resi2}`;
  return `${first}–${second}`;
}

function parseSsbonds(pdbText: string): Ssbond[] {
  const bonds: Ssbond[] = [];
  for (const line of pdbText.split(/\r?\n/)) {
    if (!line.startsWith("SSBOND")) continue;
    const match = /^SSBOND\s+\d+\s+CYS\s+(\S?)\s*(\S+)\s+CYS\s+(\S?)\s*(\S+)/.exec(line);
    if (!match) continue;
    bonds.push({
      chain1: match[1] ?? "",
      resi1: match[2] ?? "",
      chain2: match[3] ?? "",
      resi2: match[4] ?? "",
    });
  }
  return bonds;
}

async function loadPdbEntry(pdbId: string): Promise<PdbEntryData | undefined> {
  const query = `query EditEntry($ids: [String!]!) {
    entries(entry_ids: $ids) {
      rcsb_id
      struct { title }
      exptl { method }
      rcsb_entry_info { resolution_combined }
      polymer_entities {
        rcsb_id
        rcsb_polymer_entity_container_identifiers { uniprot_ids }
      }
      nonpolymer_entities {
        nonpolymer_comp { chem_comp { id name formula formula_weight } }
      }
    }
  }`;
  const data = await fetchJson<{
    data?: {
      entries?: {
        rcsb_id?: string;
        struct?: { title?: string };
        exptl?: { method?: string }[];
        rcsb_entry_info?: { resolution_combined?: number[] };
        polymer_entities?: {
          rcsb_polymer_entity_container_identifiers?: { uniprot_ids?: string[] };
        }[];
        nonpolymer_entities?: {
          nonpolymer_comp?: {
            chem_comp?: { id?: string; name?: string; formula?: string; formula_weight?: number };
          };
        }[];
      }[];
    };
  }>(RCSB_GRAPHQL, {
    method: "POST",
    body: JSON.stringify({ query, variables: { ids: [pdbId] } }),
    timeout: 25000,
  });
  const entry = data.data?.entries?.[0];
  if (!entry) return undefined;

  const ligands: EntryLigand[] = [];
  const seenLigands = new Set<string>();
  for (const item of entry.nonpolymer_entities ?? []) {
    const comp = item.nonpolymer_comp?.chem_comp;
    const id = str(comp?.id).trim().toUpperCase();
    if (!id || seenLigands.has(id)) continue;
    seenLigands.add(id);
    ligands.push({
      id,
      name: str(comp?.name),
      formula: str(comp?.formula) || undefined,
      weight: typeof comp?.formula_weight === "number" ? comp.formula_weight : undefined,
    });
  }

  const uniprotIds: string[] = [];
  for (const entity of entry.polymer_entities ?? []) {
    for (const accession of entity.rcsb_polymer_entity_container_identifiers?.uniprot_ids ?? []) {
      if (accession && !uniprotIds.includes(accession)) uniprotIds.push(accession);
    }
  }

  return {
    id: str(entry.rcsb_id) || pdbId,
    title: str(entry.struct?.title),
    method: entry.exptl?.[0]?.method,
    resolution: entry.rcsb_entry_info?.resolution_combined?.[0],
    ligands,
    uniprotIds,
    entityCount: entry.polymer_entities?.length ?? 0,
  };
}

async function loadUniProt(accession: string): Promise<UniProtData | undefined> {
  const data = await fetchJson<{
    primaryAccession?: string;
    entryType?: string;
    proteinDescription?: {
      recommendedName?: { fullName?: { value?: string } };
      submissionNames?: { fullName?: { value?: string } }[];
    };
    genes?: { geneName?: { value?: string } }[];
    organism?: { scientificName?: string };
    sequence?: { length?: number };
    comments?: { commentType?: string; texts?: { value?: string }[] }[];
    features?: UniProtFeature[];
  }>(`${UNIPROT}/${encodeURIComponent(accession)}.json`, { timeout: 25000 });
  if (!data.primaryAccession) return undefined;
  const fn = data.comments?.find((comment) => comment.commentType === "FUNCTION");
  const disulfides: string[] = [];
  for (const feature of data.features ?? []) {
    if (feature.type !== "Disulfide bond") continue;
    const start = feature.location?.start?.value;
    const end = feature.location?.end?.value;
    if (typeof start === "number" && typeof end === "number") {
      disulfides.push(`${start}–${end}`);
    }
  }
  return {
    accession: data.primaryAccession,
    name:
      data.proteinDescription?.recommendedName?.fullName?.value ??
      data.proteinDescription?.submissionNames?.[0]?.fullName?.value ??
      "Uncharacterised protein",
    gene: data.genes?.[0]?.geneName?.value,
    organism: data.organism?.scientificName,
    length: data.sequence?.length,
    functionText: fn?.texts?.[0]?.value ? truncate(fn.texts[0].value, 320) : undefined,
    reviewed: Boolean(data.entryType?.includes("reviewed")),
    disulfides,
  };
}

async function loadChemComp(id: string): Promise<ChemCompData | undefined> {
  const data = await fetchJson<{
    chem_comp?: {
      id?: string;
      name?: string;
      formula?: string;
      formula_weight?: number;
      type?: string;
    };
    rcsb_chem_comp_descriptor?: { InChIKey?: string; SMILES_stereo?: string };
  }>(`${RCSB_CHEMCOMP}/${encodeURIComponent(id)}`, { timeout: 20000 });
  const comp = data.chem_comp;
  if (!comp?.id) return undefined;
  return {
    id: comp.id.toUpperCase(),
    name: str(comp.name),
    formula: str(comp.formula) || undefined,
    weight: typeof comp.formula_weight === "number" ? comp.formula_weight : undefined,
    type: comp.type,
    inchikey: data.rcsb_chem_comp_descriptor?.InChIKey,
    smiles: data.rcsb_chem_comp_descriptor?.SMILES_stereo,
  };
}

async function loadDbContext(
  originSource: string,
  extraLigandIds: string[],
  includeDisulfides: boolean,
): Promise<DbContext> {
  const ctx: DbContext = { ccd: new Map() };
  const [kind, identRaw] = originSource.split(":");
  const ident = (identRaw ?? "").trim();
  const pdbId = kind === "pdb" && /^\d[A-Za-z0-9]{3}$/.test(ident) ? ident.toUpperCase() : undefined;
  const afAccession =
    kind === "alphafold" && /^[A-Za-z0-9]{6,10}$/.test(ident) ? ident.toUpperCase() : undefined;
  ctx.pdbId = pdbId;

  const tasks: Promise<void>[] = [];

  if (pdbId) {
    if (includeDisulfides) {
      tasks.push(
        fetchText(`${RCSB_FILES}/${pdbId}.pdb`, { timeout: 25000 })
          .then((text) => {
            ctx.ssbonds = parseSsbonds(text);
          })
          .catch(() => {
            /* SSBOND annotations are optional context */
          }),
      );
    }
    tasks.push(
      loadPdbEntry(pdbId)
        .then((entry) => {
          ctx.entry = entry;
        })
        .catch(() => {
          /* metadata enrichment is best-effort */
        }),
    );
  }

  await Promise.all(tasks);

  const accession = ctx.entry?.uniprotIds[0] ?? afAccession;
  if (accession) {
    try {
      ctx.uniprot = await loadUniProt(accession);
    } catch {
      ctx.uniprot = undefined;
    }
  }

  const ligandIds = new Set<string>();
  for (const id of extraLigandIds) {
    const clean = id.trim().toUpperCase();
    if (clean && clean !== "HOH" && clean !== "WAT" && clean !== "DOD") ligandIds.add(clean);
  }
  for (const ligand of ctx.entry?.ligands ?? []) {
    if (ligandIds.size >= 5) break;
    ligandIds.add(ligand.id);
  }

  const ccdLists = await Promise.allSettled(
    Array.from(ligandIds)
      .slice(0, 5)
      .map(async (id) => ({ id, comp: await loadChemComp(id) })),
  );
  for (const item of ccdLists) {
    if (item.status === "fulfilled" && item.value.comp) {
      ctx.ccd.set(item.value.id, item.value.comp);
    }
  }

  return ctx;
}

function ligandDescriptor(resn: string, ctx: DbContext): string {
  const id = resn.toUpperCase();
  const comp = ctx.ccd.get(id);
  const entry = ctx.entry?.ligands.find((ligand) => ligand.id === id);
  const name = comp?.name || entry?.name;
  const formula = comp?.formula || entry?.formula;
  const weight = comp?.weight ?? entry?.weight;
  const parts = [
    name ? `"${truncate(name, 110)}"` : "",
    formula ? formula : "",
    formatWeight(weight) ?? "",
  ].filter(Boolean);
  return parts.length > 0 ? `${id} (${parts.join(", ")})` : id;
}

function narrativeFor(result: EditOpResult, ctx: DbContext): Narrative {
  const d = result.details ?? {};
  const unchanged = result.status === "unchanged" || !result.changed;
  const warnings = (result.warnings ?? []).join(" ").trim();

  switch (result.op) {
    case "add_bond": {
      const isDisulfide = d.bond_type === "disulfide";
      const order = Number(d.order) || 1;
      const distance = typeof d.distance_angstrom === "number" ? d.distance_angstrom : undefined;
      const first = d.atom1;
      const second = d.atom2;
      const pairText = `${atomText(first)} and ${atomText(second)}`;
      let depositedNote = "";
      if (isDisulfide && ctx.ssbonds) {
        const present = ssbondHasAtomPair(ctx.ssbonds, first, second);
        if (present) {
          depositedNote = ` The deposited PDB entry already records this cysteine pair in its SSBOND annotations (${ctx.ssbonds.map(ssbondText).join("; ")}).`;
        } else if (ctx.ssbonds.length > 0) {
          depositedNote = ` The deposited PDB entry's SSBOND annotations list ${ctx.ssbonds.map(ssbondText).join("; ")}, not this pair.`;
        } else {
          depositedNote = " The deposited PDB entry contains no SSBOND annotations.";
        }
      }
      if (unchanged) {
        return {
          consequence: `No atoms or bonds were changed because ${pairText} are already bonded in the input model${distance !== undefined ? ` (distance ${distance.toFixed(2)} Å)` : ""}.${depositedNote}`,
          caveat: "Nothing changed, so the Stage 2 model is identical to the input.",
        };
      }
      if (isDisulfide) {
        let uniprotNote = "";
        if (ctx.uniprot) {
          const list = ctx.uniprot.disulfides;
          uniprotNote =
            list.length > 0
              ? ` UniProt ${ctx.uniprot.accession} (${ctx.uniprot.name}) annotates ${list.length} disulfide bond${list.length === 1 ? "" : "s"} in the full-length sequence (${list.slice(0, 6).join(", ")}${list.length > 6 ? ", …" : ""}; UniProt numbering).`
              : ` UniProt ${ctx.uniprot.accession} (${ctx.uniprot.name}) lists no disulfide-bond feature annotations for the full-length sequence.`;
        }
        const geometry =
          distance !== undefined
            ? ` The SG–SG distance is ${distance.toFixed(2)} Å before the edit; a typical disulfide S–S bond is about 2.05 Å.`
            : "";
        const tooFar = distance !== undefined && distance > 3.0;
        return {
          consequence:
            `A disulfide bond was added between ${atomText(first)} and ${atomText(second)}.${geometry} Disulfides are covalent cysteine–cysteine cross-links that can stabilise protein folds. This edit adds the bond to the model's topology; heavy-atom coordinates were not moved.` +
            depositedNote +
            uniprotNote,
          caveat:
            tooFar
              ? "This is a topological bond only until the coordinates are relaxed or remodelled; no energy minimisation was performed."
              : warnings || undefined,
        };
      }
      const orderName = order === 2 ? "double" : order === 3 ? "triple" : "single";
      return {
        consequence: `A ${orderName} covalent bond (order ${order}) was added between ${atomText(first)} and ${atomText(second)}${distance !== undefined ? ` (distance ${distance.toFixed(2)} Å)` : ""}. This changes only the bond topology in the model; atom coordinates are unchanged and the chemistry/valence of the new bond was not validated against the site.`,
        caveat: warnings || "Topological edit only; no energy minimisation or valence check was performed.",
      };
    }

    case "remove_bond": {
      const isDisulfide = d.bond_type === "disulfide" || /disulfide/i.test(result.label);
      const first = d.atom1;
      const second = d.atom2;
      const distance = typeof d.distance_angstrom === "number" ? d.distance_angstrom : undefined;
      const pairText = `${atomText(first)} and ${atomText(second)}`;
      if (unchanged) {
        return {
          consequence: `No bond was present between ${pairText} in the input model, so the structure is unchanged.`,
          caveat: "Nothing changed, so the Stage 2 model is identical to the input.",
        };
      }
      if (isDisulfide) {
        const inDeposited = ctx.ssbonds ? ssbondHasAtomPair(ctx.ssbonds, first, second) : false;
        const depositedNote = inDeposited
          ? " The deposited PDB entry annotated this pair as a disulfide (SSBOND); Stage 2 omits that annotation and the bond record."
          : "";
        return {
          consequence:
            `The disulfide bond between ${pairText} was removed${distance !== undefined ? ` (SG–SG distance was ${distance.toFixed(2)} Å)` : ""}. Breaking a disulfide removes the covalent S–S cross-link; the cysteine SG atoms stay at their oxidised-like coordinates and no hydrogens or reducing equivalents were added, so this is a topological removal rather than an explicit reduced-thiol model.` +
            depositedNote,
          caveat:
            "Because the SG atoms were not moved, distance-based bond perception in some viewers (and in PyMOL when the file is reloaded) may re-infer an S–S bond; the geometry was not relaxed or reduced.",
        };
      }
      return {
        consequence: `The covalent bond between ${pairText} was removed${distance !== undefined ? ` (distance was ${distance.toFixed(2)} Å)` : ""}. Only the bond record changes; the atom coordinates stay where they were.`,
        caveat: warnings || "The separated atoms remain at their original positions; no geometry relaxation was performed.",
      };
    }

    case "remove_ligand": {
      if (unchanged) {
        return {
          consequence: "No non-polymer ligand matched the request, so the model is unchanged.",
          caveat: warnings || undefined,
        };
      }
      const removed = Array.isArray(d.removed_residues)
        ? (d.removed_residues as Record<string, unknown>[])
        : [];
      const resns = Array.from(
        new Set(
          removed
            .map((item) => str(item.resn).toUpperCase())
            .filter(Boolean),
        ),
      );
      const descriptors = resns.length
        ? resns.map((resn) => ligandDescriptor(resn, ctx)).join("; ")
        : str(d.resn)
          ? ligandDescriptor(str(d.resn), ctx)
          : "the matched ligand";
      const atoms = Number(d.atoms_removed) || 0;
      const groups = Number(d.residue_count) || removed.length;
      return {
        consequence: `Removed ${atoms} atoms from ${groups} ligand group${groups === 1 ? "" : "s"}: ${descriptors}. Deleting the bound ligand/cofactor leaves a ligand-free (apo-like) pocket; the remaining protein or nucleic-acid coordinates are unchanged, and any waters or ions not explicitly removed stay in place. Statements about ligand binding or inhibition no longer describe Stage 2.`,
        caveat:
          "No pocket relaxation, side-chain rotamer optimisation or solvent re-equilibration was performed after removing the ligand.",
      };
    }

    case "remove_chain": {
      const chain = str(d.chain);
      const atoms = Number(d.atoms_removed) || 0;
      const residues = Number(d.residue_count) || 0;
      const removed = Array.isArray(d.removed_residues)
        ? (d.removed_residues as Record<string, unknown>[])
        : [];
      const kinds = Array.from(
        new Set(removed.map((item) => str(item.resn).toUpperCase()).filter(Boolean)),
      ).slice(0, 10);
      const ligandKinds = kinds.filter((resn) => ctx.entry?.ligands.some((l) => l.id === resn));
      return {
        consequence: `Removed chain ${chain}: ${atoms} atoms across ${residues} residue${residues === 1 ? "" : "s"}${kinds.length ? ` (${kinds.join(", ")})` : ""}. This changes the stoichiometry and oligomeric state of the model; every atom belonging to that chain is deleted, including interfaces, ligands and ions it carried${ligandKinds.length ? ` (${ligandKinds.join(", ")})` : ""}, while the remaining chains keep their original coordinates.`,
        caveat: "No interface rearrangement or re-optimisation was performed; remaining components stay at their original positions.",
      };
    }

    case "remove_residues": {
      const atoms = Number(d.atoms_removed) || 0;
      const residues = Number(d.residue_count) || 0;
      const removed = Array.isArray(d.removed_residues)
        ? (d.removed_residues as Record<string, unknown>[])
        : [];
      const list = removed
        .slice(0, 16)
        .map(
          (item) =>
            `${str(item.resn)} ${str(item.chain) ? `${str(item.chain)}:` : ""}${str(item.resi)}`,
        )
        .join(", ");
      return {
        consequence: `Removed ${residues} residue${residues === 1 ? "" : "s"} (${list}${removed.length > 16 ? ", …" : ""}) — ${atoms} atoms. Deleting residues removes both backbone and side-chain atoms, creating a gap and new chain ends; hydrogen bonds, ligand contacts or disulfides made by these residues are no longer represented, while all other atoms keep their coordinates.`,
        caveat: "The gap was not capped, rebuilt or energy-minimised.",
      };
    }

    case "remove_waters": {
      if (unchanged) {
        return {
          consequence: "No water molecules were present, so the model is unchanged.",
          caveat: warnings || undefined,
        };
      }
      const atoms = Number(d.atoms_removed) || 0;
      return {
        consequence: `Removed ${atoms} water atoms. Water molecules often mediate hydrogen-bond networks or bridge ligand–protein contacts; deleting them leaves heavy-atom coordinates unchanged but discards solvent-mediated interactions from the model.`,
        caveat: "Solvent was deleted rather than re-equilibrated or modelled.",
      };
    }

    case "remove_ions": {
      if (unchanged) {
        return {
          consequence: "No ions were present, so the model is unchanged.",
          caveat: warnings || undefined,
        };
      }
      const atoms = Number(d.atoms_removed) || 0;
      const removed = Array.isArray(d.removed_residues)
        ? (d.removed_residues as Record<string, unknown>[])
        : [];
      const groups = Number(d.residue_count) || removed.length;
      const list = removed
        .slice(0, 10)
        .map(
          (item) =>
            `${str(item.resn)} ${str(item.chain) ? `${str(item.chain)}:` : ""}${str(item.resi)}`,
        )
        .join(", ");
      return {
        consequence: `Removed ${atoms} ion atoms from ${groups} ion${groups === 1 ? "" : "s"}${list ? ` (${list})` : ""}. Ions such as Mg²⁺, Zn²⁺, Ca²⁺ or Na⁺ can be structural or catalytic cofactors; deleting them may change the interpretation of active sites or stability, although the remaining coordinates are unchanged.`,
        caveat: "If an ion was coordinated to protein ligands, those coordination contacts are simply absent in Stage 2; no re-optimisation was done.",
      };
    }

    case "remove_hydrogens": {
      if (unchanged) {
        return {
          consequence: "No hydrogen atoms were present, so the model is unchanged.",
          caveat: warnings || undefined,
        };
      }
      const atoms = Number(d.atoms_removed) || 0;
      return {
        consequence: `Removed ${atoms} hydrogen atoms. The model returns to a heavy-atom representation; protonation states and hydrogen positions are absent rather than altered.`,
        caveat: "Heavy-atom coordinates are unchanged.",
      };
    }

    case "add_hydrogens": {
      if (unchanged) {
        return {
          consequence: "No new hydrogens were added; the selected atoms were already hydrogenated or no atoms were added by PyMOL.",
          caveat: warnings || undefined,
        };
      }
      const added = Number(d.hydrogens_added) || 0;
      const before = Number(d.hydrogens_before) || 0;
      const after = Number(d.hydrogens_after) || 0;
      return {
        consequence: `Added ${added} hydrogen atoms to ${str(d.selection) || "the selected atoms"} (hydrogens ${before} → ${after}). PyMOL builds hydrogens in idealised geometry using its standard protonation-state rules; this is useful for hydrogen-bond or electrostatics inspection, but no pKa calculation or protonation-state optimisation was performed, and heavy-atom coordinates are unchanged.`,
        caveat:
          "Protonation states follow PyMOL defaults rather than a pH-specific prediction; histidine, aspartate, glutamate and cysteine states were not optimised.",
      };
    }

    case "mutate_residue": {
      const from = str(d.from_resn).toUpperCase();
      const to = str(d.to_resn).toUpperCase();
      const chain = str(d.chain);
      const resi = str(d.resi);
      const before = Number(d.atoms_before) || 0;
      const after = Number(d.atoms_after) || before;
      const site = `${from} ${chain ? `${chain}:` : ""}${resi}`;
      if (unchanged) {
        return {
          consequence: `Residue ${site} is already ${to}, so no mutation was applied.`,
          caveat: warnings || undefined,
        };
      }
      const disulfideNote =
        from === "CYS"
          ? " Because the original cysteine was replaced, any disulfide bond involving its SG atom can no longer exist in the modified model."
          : to === "CYS"
            ? " The new cysteine side chain is not automatically linked to any disulfide partner."
            : "";
      return {
        consequence: `Mutated ${site} to ${to} (${before} → ${after} atoms in this residue). PyMOL's mutagenesis wizard rebuilds the side chain from a backbone-dependent rotamer library while keeping backbone and other atom coordinates fixed.${disulfideNote} The chosen rotamer may not be the lowest-energy one and can clash with neighbours; any effect on catalysis, ligand binding or stability was not modelled or validated.`,
        caveat: "Single rotamer built without energy minimisation or rotamer search beyond PyMOL's default wizard; no experimental validation.",
      };
    }

    default:
      return { consequence: result.summary, caveat: warnings || undefined };
  }
}

function buildContextParagraph(ctx: DbContext, originSource: string, includeDisulfides: boolean): string {
  const sentences: string[] = [];
  const [kind] = originSource.split(":");

  if (ctx.entry) {
    const entry = ctx.entry;
    const method = entry.method ? entry.method.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : "";
    const meta = [
      method,
      typeof entry.resolution === "number" ? `${entry.resolution.toFixed(2)} Å` : "",
    ]
      .filter(Boolean)
      .join(", ");
    sentences.push(
      `Stage 1 is the deposited RCSB PDB entry ${entry.id}${entry.title ? `, "${truncate(entry.title, 150)}"` : ""}${meta ? ` (${meta})` : ""}.`,
    );
    if (entry.ligands.length > 0) {
      const listed = entry.ligands
        .slice(0, 6)
        .map((ligand) => {
          const ccd = ctx.ccd.get(ligand.id);
          const name = ccd?.name || ligand.name;
          const formula = ccd?.formula || ligand.formula;
          const weight = formatWeight(ccd?.weight ?? ligand.weight);
          const detail = [name ? `"${truncate(name, 80)}"` : "", formula ?? "", weight ?? ""]
            .filter(Boolean)
            .join(", ");
          return detail ? `${ligand.id} (${detail})` : ligand.id;
        })
        .join("; ");
      sentences.push(`Non-polymer components recorded for this entry: ${listed}.`);
    }
    if (includeDisulfides && ctx.ssbonds) {
      sentences.push(
        ctx.ssbonds.length > 0
          ? `The deposited PDB file contains ${ctx.ssbonds.length} SSBOND record${ctx.ssbonds.length === 1 ? "" : "s"}: ${ctx.ssbonds.map(ssbondText).join("; ")}.`
          : "The deposited PDB file contains no SSBOND records.",
      );
    }
  } else if (kind === "pdb" && ctx.pdbId) {
    sentences.push(`Stage 1 is RCSB PDB entry ${ctx.pdbId}; its detailed entry metadata could not be retrieved during this edit.`);
  } else if (kind === "alphafold") {
    sentences.push(
      `Stage 1 is the AlphaFold DB predicted model ${sourceDisplay(originSource)}; it is a computational prediction rather than an experimental structure.`,
    );
  } else if (kind === "built") {
    sentences.push(
      `Stage 1 is the built in-silico model ${originSource}; it is not an experimentally determined structure.`,
    );
  } else if (kind === "edited") {
    sentences.push(`Stage 1 is the earlier edited model ${originSource}.`);
  } else {
    sentences.push(`Stage 1 is the original model (${originSource}).`);
  }

  if (ctx.uniprot) {
    const u = ctx.uniprot;
    const identity = [u.name, u.gene ? `gene ${u.gene}` : "", u.organism ?? ""].filter(Boolean).join(", ");
    const fn = u.functionText
      ? ` Its curated function summary reads: "${u.functionText}"${/[.!?]$/.test(u.functionText) ? "" : "."}`
      : "";
    sentences.push(
      `UniProt ${u.accession} (${identity}${typeof u.length === "number" ? `, ${u.length} aa` : ""}) is the reference entry for the protein.${fn}`,
    );
    if (includeDisulfides && u.disulfides.length > 0) {
      const list = u.disulfides;
      sentences.push(
        `UniProt annotates ${list.length} disulfide bond${list.length === 1 ? "" : "s"} in the full-length sequence (${list.slice(0, 6).join(", ")}${list.length > 6 ? ", …" : ""}; UniProt numbering, which may differ from the structure's residue numbering).`,
      );
    }
  }
  return sentences.join(" ");
}

function buildEvidenceRecords(ctx: DbContext): EvidenceRecord[] {
  const records: EvidenceRecord[] = [];
  if (ctx.entry) {
    const entry = ctx.entry;
    const method = entry.method ?? "unknown";
    const resolution =
      typeof entry.resolution === "number" ? `${entry.resolution.toFixed(2)} Å` : "n/a";
    records.push({
      database: "RCSB PDB",
      id: entry.id,
      title: truncate(entry.title || "PDB entry", 90),
      subtitle: [method, resolution !== "n/a" ? resolution : null].filter(Boolean).join(" · "),
      url: `https://www.rcsb.org/structure/${entry.id}`,
      fields: [
        { label: "Method", value: method },
        { label: "Resolution", value: resolution },
        { label: "Polymer entities", value: String(entry.entityCount) },
        { label: "Ligands", value: String(entry.ligands.length) },
        ...(ctx.ssbonds
          ? [{ label: "SSBOND records", value: String(ctx.ssbonds.length) }]
          : []),
      ],
    });
  }
  if (ctx.uniprot) {
    const u = ctx.uniprot;
    records.push({
      database: "UniProt",
      id: u.accession,
      title: truncate(u.name, 90),
      subtitle: [u.gene, u.organism].filter(Boolean).join(" · "),
      url: `https://www.uniprot.org/uniprotkb/${u.accession}/entry`,
      fields: [
        { label: "Reviewed", value: u.reviewed ? "Swiss-Prot" : "TrEMBL" },
        { label: "Length", value: typeof u.length === "number" ? `${u.length} aa` : "n/a" },
        { label: "Disulfide annotations", value: String(u.disulfides.length) },
        ...(u.functionText
          ? [{ label: "Function", value: truncate(u.functionText, 120) }]
          : []),
      ],
    });
  }
  for (const comp of ctx.ccd.values()) {
    records.push({
      database: "RCSB CCD",
      id: comp.id,
      title: truncate(comp.name || comp.id, 90),
      subtitle: [comp.type, comp.formula].filter(Boolean).join(" · "),
      url: `https://www.rcsb.org/ligand/${comp.id}`,
      fields: [
        { label: "Chemical name", value: truncate(comp.name || "n/a", 100) },
        { label: "Formula", value: comp.formula || "n/a" },
        { label: "Molecular weight", value: formatWeight(comp.weight) ?? "n/a" },
        ...(comp.inchikey ? [{ label: "InChIKey", value: comp.inchikey }] : []),
      ],
    });
  }
  return records;
}

function normalizeOperations(raw: unknown): Record<string, unknown>[] {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('operations must be a JSON array, e.g. [{"op":"remove_ligand","resn":"AQ4"}]');
    }
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(
      'operations must be a non-empty array, e.g. [{"op":"remove_ligand","resn":"AQ4"}] or [{"op":"add_bond","bond_type":"disulfide","atom1":"A:3","atom2":"A:40"}]',
    );
  }
  if (value.length > 6) {
    throw new Error("At most 6 edit operations can be applied in one call.");
  }
  const cleaned: Record<string, unknown>[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      throw new Error("Each edit operation must be an object with an 'op' field.");
    }
    const record = item as Record<string, unknown>;
    const op = str(record.op).trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!(EDIT_OP_NAMES as readonly string[]).includes(op)) {
      throw new Error(`Unknown edit op "${str(record.op)}". Allowed ops: ${EDIT_OP_NAMES.join(", ")}.`);
    }
    const clean: Record<string, unknown> = { op };
    for (const key of ["chain", "resi", "resn", "target_resn", "atom1", "atom2"] as const) {
      const field = record[key];
      if (field !== undefined && field !== null && String(field).trim() !== "") {
        clean[key] = String(field).trim();
      }
    }
    if (record.bond_type !== undefined && record.bond_type !== null && String(record.bond_type).trim() !== "") {
      const bondType = str(record.bond_type).trim().toLowerCase();
      if (bondType !== "disulfide" && bondType !== "covalent") {
        throw new Error('bond_type must be "disulfide" or "covalent".');
      }
      clean.bond_type = bondType;
    }
    if (record.order !== undefined && record.order !== null && String(record.order).trim() !== "") {
      const order = Number(record.order);
      clean.order = Number.isFinite(order) ? Math.min(3, Math.max(1, Math.round(order))) : 1;
    }
    if (record.all === true || String(record.all).toLowerCase() === "true") {
      clean.all = true;
    }
    cleaned.push(clean);
  }
  return cleaned;
}

function resolveEditSource(args: Record<string, unknown>, context?: ToolContext): string {
  const explicit = str(args.source).trim();
  if (explicit) return normalizeSource(explicit);
  const viewports = context?.viewports;
  const active = context?.activeKey ? viewports?.[context.activeKey] : undefined;
  const fallback =
    active?.source || context?.activeSource || viewports?.B?.source || viewports?.A?.source;
  if (!fallback) {
    throw new Error(
      "No structure is currently displayed in the 3D viewer. Load a structure first (focus_structure) or pass source explicitly, e.g. pdb:1M17.",
    );
  }
  return normalizeSource(fallback);
}

function demoteUnchangedArtifact(result: EditResponse): boolean {
  return result.operations.every((op) => op.status === "unchanged" || !op.changed);
}

export const editStructure: ToolDefinition = {
  name: "edit_structure",
  description:
    "Modify the molecule displayed in the 3D viewer in silico with PyMOL and show Stage 1 (original, Viewport A) beside Stage 2 (modified, Viewport B). Use for requests to add/remove a disulfide or covalent bond, remove a ligand/cofactor, chain, residues, waters, ions or hydrogens, add hydrogens, or mutate a residue. Pass source explicitly (e.g. pdb:1M17 or the current edited:<id>) unless editing the active viewport; omit it to edit whatever the active viewport shows. Supported ops: add_bond (bond_type='disulfide' with atom1='A:3', atom2='A:40' on CYS residues, or bond_type='covalent' with atom refs like 'A:45:SG' and order 1-3), remove_bond (same atom refs), remove_ligand (resn e.g. 'AQ4'/'ATP'/'FAD', or all=true), remove_chain (chain), remove_residues (chain+resi e.g. '745,746'), remove_waters, remove_ions, remove_hydrogens, add_hydrogens (optional chain/resi/resn selection), mutate_residue (chain, resi, target_resn three-letter amino-acid code). Returns brief and detailed database-grounded explanations of every action and its consequences. Never invent residue numbers or ligand IDs; if the target is unclear, ask the user first.",
  parameters: {
    type: "object",
    properties: {
      source: {
        type: "string",
        description:
          "Source to edit, e.g. 'pdb:1M17', 'alphafold:P00533', 'built:<id>' or the currently shown 'edited:<id>'. Omit to edit the active viewport.",
      },
      label: {
        type: "string",
        description: "Optional short label for the modified Stage 2 model, e.g. '1M17 · apo (AQ4 removed)'.",
      },
      operations: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        description: "Ordered list of deterministic edit operations to apply to the source.",
        items: {
          type: "object",
          properties: {
            op: {
              type: "string",
              enum: [...EDIT_OP_NAMES],
              description: "Operation to apply.",
            },
            chain: { type: "string", description: "Chain identifier, e.g. 'A'." },
            resi: {
              type: "string",
              description: "Residue number or comma-separated list, e.g. '745' or '745,746'. May be a residue reference in add_bond atom1/atom2 instead.",
            },
            resn: {
              type: "string",
              description: "Residue or ligand name, e.g. 'AQ4', 'CYS', 'HOH'; used by remove_ligand, remove_residues, remove_ligand all=false.",
            },
            target_resn: {
              type: "string",
              description: "Target three-letter amino-acid code for mutate_residue, e.g. 'ALA'.",
            },
            atom1: {
              type: "string",
              description: "First atom for add_bond/remove_bond: 'CHAIN:RESI:ATOM' (e.g. 'A:45:SG') or 'CHAIN:RESI' (e.g. 'A:3'); for disulfide bonds the SG atom is implied and the residue must be CYS.",
            },
            atom2: {
              type: "string",
              description: "Second atom for add_bond/remove_bond, same format as atom1.",
            },
            bond_type: {
              type: "string",
              enum: ["disulfide", "covalent"],
              description: "For add_bond/remove_bond: 'disulfide' (Cys SG–SG) or 'covalent' (generic bond).",
            },
            order: {
              type: "integer",
              description: "Bond order 1-3 for add_bond (default 1).",
            },
            all: {
              type: "boolean",
              description: "For remove_ligand: true removes all non-polymer organic ligands/cofactors.",
            },
          },
          required: ["op"],
        },
      },
    },
    required: ["operations"],
  },
  async run(args, context) {
    const source = resolveEditSource(args, context);
    const operations = normalizeOperations(args.operations);
    const label = str(args.label).trim().slice(0, 160) || undefined;

    let result: EditResponse;
    try {
      result = await fetchJson<EditResponse>(`${PYMOL_URL}/edit`, {
        method: "POST",
        headers: pymolHeaders(),
        body: JSON.stringify({ source, operations, label }),
        timeout: PYMOL_TIMEOUT_MS,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Molecule edit failed: ${message}`);
    }

    const originSource = result.origin_source || source;
    const modifiedSource = result.source;
    const includeDisulfides =
      operations.some((op) => {
        const name = str(op.op);
        if (name === "add_bond" || name === "remove_bond") return true;
        if (name === "mutate_residue") {
          const target = str(op.target_resn).toUpperCase();
          return target === "CYS";
        }
        return false;
      }) || /CYS/i.test(JSON.stringify(result.operations));

    const extraLigandIds: string[] = [];
    for (const op of operations) {
      // Only ligand operations need CCD lookup; residue names (e.g. VAL) are
      // standard amino acids and are not small-molecule components.
      if (str(op.op) !== "remove_ligand") continue;
      const resn = str(op.resn).trim().toUpperCase();
      if (resn) extraLigandIds.push(resn);
    }
    for (const ligand of result.original_info?.ligands ?? []) {
      if (extraLigandIds.length >= 5) break;
      extraLigandIds.push(ligand.resn);
    }
    for (const ligand of result.modified_info?.ligands ?? []) {
      if (extraLigandIds.length >= 5) break;
      extraLigandIds.push(ligand.resn);
    }

    const ctx = await loadDbContext(originSource, extraLigandIds, includeDisulfides);

    const actions: EditAction[] = result.operations.map((op) => {
      const narrative = narrativeFor(op, ctx);
      const warningText = (op.warnings ?? []).join(" ").trim();
      const caveat = [narrative.caveat, warningText].filter(Boolean).join(" ").trim();
      return {
        op: op.op,
        label: op.label,
        target: op.target || undefined,
        summary: op.summary,
        consequence: narrative.consequence,
        ...(caveat ? { caveat } : {}),
      };
    });

    const unchanged = demoteUnchangedArtifact(result);
    const chained = result.original_source !== originSource;
    const originName = sourceDisplay(originSource);
    const opSummary = result.operations.map((op) => op.summary).join("; ");
    const ligandList = (info?: StructureInfo): string[] =>
      (info?.ligands ?? []).map((ligand) => `${ligand.resn} ${ligand.chain}:${ligand.resi}`);
    const inputLigands = ligandList(result.original_info);
    const outputLigands = ligandList(result.modified_info);
    const inputChains = (result.original_info?.chains ?? []).map((chain) => chain.id);
    const outputChains = (result.modified_info?.chains ?? []).map((chain) => chain.id);
    const inputDescription = `${result.original_info?.n_atoms ?? "unknown"} atoms, ${result.original_info?.n_residues ?? "unknown"} residues, chain${inputChains.length === 1 ? "" : "s"} ${inputChains.join(", ") || "none"}, ligand${inputLigands.length === 1 ? "" : "s"}: ${inputLigands.length ? inputLigands.join(", ") : "none"}`;
    const outputDescription = `${result.modified_info?.n_atoms ?? "unknown"} atoms, ${result.modified_info?.n_residues ?? "unknown"} residues, chain${outputChains.length === 1 ? "" : "s"} ${outputChains.join(", ") || "none"}, ligand${outputLigands.length === 1 ? "" : "s"}: ${outputLigands.length ? outputLigands.join(", ") : "none"}`;
    const inheritedNote = chained
      ? `This is a chained edit applied to the already-edited model ${result.original_source}${result.original_info?.title ? ` ("${truncate(result.original_info.title, 90)}")` : ""}, so Stage 2 inherits every earlier edit. The input model before this step had ${inputDescription}. Stage 2 now has ${outputDescription}.`
      : "";

    const brief = unchanged
      ? `No structural change was made to ${originName} in silico: ${opSummary}. Stage 1 (Viewport A) shows the original ${originName} and Stage 2 (Viewport B) shows the unchanged model.`
      : chained
        ? `Edited ${originName} in silico (applied to the already-edited model ${result.original_source}): ${opSummary}. Stage 1 (Viewport A) shows the original ${originName} and Stage 2 (Viewport B) shows the modified model, which keeps all earlier edits (input: ${inputDescription} → Stage 2: ${outputDescription}).`
        : `Edited ${originName} in silico: ${opSummary}. Stage 1 (Viewport A) shows the original ${originName} and Stage 2 (Viewport B) shows the modified model.`;

    const opening = buildContextParagraph(ctx, originSource, includeDisulfides);
    const actionParagraphs = actions.map((action, index) => {
      const target = action.target ? ` (${action.target})` : "";
      const caveat = action.caveat ? ` Caveat: ${action.caveat}` : "";
      return `${index + 1}. ${action.label}${target}: ${action.consequence}${caveat}`;
    });
    const closing = `Viewer: Viewport A (Stage 1) shows the unmodified ${originName}; Viewport B (Stage 2) shows the edited model (${modifiedSource})${chained ? " with all earlier edits carried forward" : ""}. This is an in-silico structural edit only — no energy minimisation, molecular dynamics or experimental validation was performed.`;
    const detailed = [opening, inheritedNote, ...actionParagraphs, closing]
      .filter(Boolean)
      .join("\n\n");

    const caveatSet = new Set<string>();
    caveatSet.add(
      "In-silico structural edit: PyMOL applied the operations deterministically without energy minimisation, molecular dynamics or experimental validation.",
    );
    for (const warning of result.warnings ?? []) caveatSet.add(warning);
    for (const action of actions) {
      if (action.caveat) caveatSet.add(action.caveat);
    }
    const caveats = Array.from(caveatSet);

    const sources: string[] = [];
    if (ctx.pdbId) sources.push(`RCSB PDB ${ctx.pdbId}`);
    if (ctx.uniprot) sources.push(`UniProt ${ctx.uniprot.accession}`);
    for (const comp of ctx.ccd.values()) sources.push(`RCSB CCD ${comp.id}`);
    sources.push("PyMOL edit engine (bond, mutagenesis, h_add)");

    const evidenceRecords = buildEvidenceRecords(ctx);

    const originalLabel = ctx.entry?.title
      ? `${ctx.pdbId} · ${truncate(ctx.entry.title, 56)}`
      : `${originName} · original`;
    const modifiedLabel = result.label || `${originName} · edited`;

    const artifact: EditArtifact = {
      kind: "edit",
      id: `edit-${result.id}`,
      originalSource: originSource,
      modifiedSource,
      label: modifiedLabel,
      originalLabel,
      modifiedLabel,
      info: result.modified_info,
      // For a chained edit, result.original_info describes the parent edited
      // model, not the root Stage 1 source. Do not attach it to Stage 1; the
      // viewport will load the root structure's real info instead.
      originalInfo: chained ? undefined : result.original_info,
      operations: result.operations as unknown as Record<string, unknown>[],
      changes: result.changes,
      warnings: result.warnings ?? [],
      explanation: {
        brief,
        detailed,
        actions,
        caveats,
        sources,
      },
    };

    const beforeAtoms = Number(result.changes?.atoms_before) || result.original_info?.n_atoms || 0;
    const afterAtoms = Number(result.changes?.atoms_after) || result.modified_info?.n_atoms || 0;

    return {
      summary: `Edited ${originName}: ${truncate(opSummary, 120)}`,
      content: {
        edited: !unchanged,
        original_source: originSource,
        input_source: result.original_source,
        chained,
        modified_source: modifiedSource,
        original_label: originalLabel,
        modified_label: modifiedLabel,
        brief,
        detailed,
        input_state: {
          atoms: result.original_info?.n_atoms ?? null,
          residues: result.original_info?.n_residues ?? null,
          chains: inputChains,
          ligands: inputLigands,
        },
        stage_note: chained
          ? `Chained edit: Stage 2 (${modifiedSource}) was built from the earlier edited model ${result.original_source}, NOT directly from the Stage 1 original ${originName}. All earlier edits remain in Stage 2. The input model before this step had ${inputDescription}; Stage 2 now has ${outputDescription}. Stage 1 (Viewport A) still shows the root original ${originName}. When describing Stage 2, report its current ligands and atom counts from this result — do not claim a ligand that was removed in an earlier step is still present.`
          : `Stage 2 (${modifiedSource}) was built directly from the Stage 1 original ${originName}. Stage 2 now has ${outputDescription}.`,
        actions: actions.map((action) => ({
          op: action.op,
          label: action.label,
          target: action.target,
          summary: action.summary,
          consequence: action.consequence,
          caveat: action.caveat,
        })),
        changes: result.changes,
        atoms_before: beforeAtoms,
        atoms_after: afterAtoms,
        chains: (result.modified_info?.chains ?? []).map((chain) => chain.id),
        ligands: (result.modified_info?.ligands ?? []).map((ligand) => `${ligand.resn} ${ligand.chain}:${ligand.resi}`),
        warnings: result.warnings ?? [],
        caveats,
        evidence: evidenceRecords.map((record) => ({
          database: record.database,
          id: record.id,
          title: record.title,
        })),
        sources,
        display: "Viewport A = Stage 1 original; Viewport B = Stage 2 modified (both mounted automatically).",
        next_step:
          "Reply to the user with the brief explanation and the detailed explanation (every action and its consequences, plus caveats) from this result. State clearly that Viewport A (Stage 1) is the original and Viewport B (Stage 2) is the in-silico edited model. For a chained edit, state that Stage 2 builds on earlier edits and list its current ligands from stage_note/input_state rather than describing Stage 1's ligands as if they were still in Stage 2. Do not invent facts beyond this result and its cited databases. Do not call focus_structure or render_structure unless the user explicitly asks for an image.",
      },
      artifacts: [artifact, ...evidenceRecords.map((record) => evidence(record))],
    };
  },
};
