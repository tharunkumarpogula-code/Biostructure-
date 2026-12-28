import type { Clarification } from "./types";

/**
 * A vague "build a structure" request is answered before the LLM runs. That
 * keeps the question deterministic and lets the UI show a visual picker instead
 * of a small model guessing what kind of molecule the user wants.
 */
export const BUILD_CLARIFICATION: Clarification = {
  question: "What exactly would you like me to build?",
  hint: "Choose a molecule type, replace the [brackets] in the query box, and send. I will build it and show the 3D structure in the viewer and a PyMOL plate.",
  options: [
    {
      id: "protein",
      label: "Protein",
      description: "A named protein or full amino-acid sequence — uses a stored ESMFold/AlphaFold prediction when available.",
      draft:
        "Build a protein structure.\nMolecule: [protein name, e.g. human hemoglobin alpha]\nSequence: [paste amino-acid sequence]",
    },
    {
      id: "peptide",
      label: "Peptide",
      description: "A short amino-acid chain (up to 60 aa) — built as a linear peptide model.",
      draft:
        "Build a peptide structure.\nMolecule: [peptide name]\nSequence: [paste amino-acid sequence, up to 60 aa]",
    },
    {
      id: "dna",
      label: "DNA",
      description: "A DNA duplex (up to 120 nt) — built with PyMOL / 3DNA.",
      draft:
        "Build a DNA structure.\nMolecule: [name, e.g. DNA duplex]\nSequence: [paste DNA sequence, A/C/G/T]",
    },
    {
      id: "rna",
      label: "RNA",
      description: "An RNA strand (up to 120 nt) — built with PyMOL / 3DNA.",
      draft:
        "Build an RNA structure.\nMolecule: [name, e.g. RNA strand]\nSequence: [paste RNA sequence, A/C/G/U]",
    },
  ],
};

const BUILD_VERB_RE =
  /\b(?:build|building|construct|constructing|create|creating|generate|generating|make|making|fold|folding|assemble|assembling|design|designing)\b/i;

const BUILD_OBJECT_RE =
  /\b(?:structure|structures|3d|three[\s-]dimensional|model|models|molecule|molecules|protein|proteins|peptide|peptides|dna|rna|oligo|oligonucleotide|nucleic[\s-]acid|chain|chains|macromolecule|complex)\b/i;

const BARE_BUILD_RE =
  /^(?:(?:please|kindly)\s+)*(?:(?:can|could|would|will)\s+you\s+)?(?:help\s+me\s+)?(?:build|construct|create|generate|make|fold|assemble|design)(?:\s+(?:me|us|it|this|that|one|something|anything))?[.!?]*$/i;

const GENERIC_WORDS = new Set([
  "a", "an", "the", "me", "us", "my", "our", "it", "its", "this", "that", "these", "those",
  "one", "some", "any", "something", "anything", "please", "kindly", "can", "could", "would",
  "will", "you", "your", "i", "we", "want", "wanna", "need", "like", "love", "to", "of", "for",
  "from", "with", "using", "use", "by", "in", "on", "at", "and", "or", "about", "into", "as",
  "be", "is", "are", "do", "does", "help", "show", "give", "display", "visualize", "visualise",
  "render", "image", "picture", "3d", "three", "dimensional", "structure", "structures", "model",
  "models", "molecule", "molecules", "protein", "proteins", "peptide", "peptides", "dna", "rna",
  "oligo", "oligonucleotide", "nucleic", "acid", "chain", "chains", "macromolecule", "complex",
  "build", "building", "construct", "constructing", "create", "creating", "generate", "generating",
  "make", "making", "fold", "folding", "assemble", "assembling", "design", "designing",
  "sequence", "sequences", "seq", "residue", "residues", "amino", "nucleotide", "nucleotides",
  "pdb", "uniprot", "accession", "id", "specific", "specifically", "exact", "exactly", "called",
  "named", "name", "new", "whole", "full", "single", "simple", "what", "which", "who", "how",
  "project", "demo", "test", "example", "app", "website", "something", "anything", "it's",
]);

function hasSequence(text: string): boolean {
  const lines = text.split(/\r?\n/);
  const body = lines.filter((line) => !line.trim().startsWith(">")).join("\n");

  // Explicit labels such as "Sequence: MKT..." or "seq=ACGT...".
  if (/\b(?:sequence|seq|residues?|aa|nt|oligo)\s*[:=]\s*[ACDEFGHIKLMNPQRSTVWYBZXUO*]{4,}/i.test(text)) {
    return true;
  }
  if (/\b(?:sequence|seq|residues?|aa|nt|oligo)\s*[:=]\s*[ACGTUN]{4,}/i.test(text)) {
    return true;
  }

  // FASTA input: a header line plus at least six residue letters.
  if (
    lines.some((line) => line.trim().startsWith(">")) &&
    /[ACDEFGHIKLMNPQRSTVWYBZXUO*]{6,}/i.test(body.replace(/[^A-Za-z*]/g, ""))
  ) {
    return true;
  }

  // Bare sequences. Uppercase 6-mers catch peptides; lowercase 10-mers catch
  // long pasted sequences. A real molecule name that happens to use only
  // amino-acid letters is still a specific request, so a false positive here
  // does not hurt.
  for (const token of text.match(/[A-Za-z*]+/g) ?? []) {
    if (token.length >= 6 && token === token.toUpperCase()) {
      if (/^[ACDEFGHIKLMNPQRSTVWYBZXUO*]+$/.test(token)) return true;
      if (/^[ACGTUN]+$/.test(token)) return true;
    }
    if (token.length >= 10) {
      if (/^[ACDEFGHIKLMNPQRSTVWYBZXUO*]+$/i.test(token)) return true;
      if (/^[ACGTUN]+$/i.test(token)) return true;
    }
  }
  return false;
}

function hasSpecificEntity(text: string): boolean {
  // Names like "insulin", "EGFR", "4HJO" or "P00533" count; generic words such
  // as "protein", "structure", "molecule" and "sequence" do not.
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return tokens.some(
    (token) =>
      token.length >= 2 &&
      !/^\d+$/.test(token) &&
      !GENERIC_WORDS.has(token),
  );
}

export function buildClarificationFor(text: string): Clarification | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  // "How do I build a structure?" is a question about building, not a direct
  // request to build something.
  if (
    /^(?:how|what|why|where|when|who|which)\b/i.test(trimmed) &&
    /\?\s*$/.test(trimmed) &&
    !/^(?:can|could|would|will)\s+you\b/i.test(trimmed)
  ) {
    return undefined;
  }

  const isBuildRequest =
    BARE_BUILD_RE.test(trimmed) ||
    (BUILD_VERB_RE.test(trimmed) && BUILD_OBJECT_RE.test(trimmed));
  if (!isBuildRequest) return undefined;

  // An untouched template still contains [brackets]; keep asking for details.
  if (/\[[^\]]+\]/.test(trimmed)) return BUILD_CLARIFICATION;
  if (hasSequence(trimmed) || hasSpecificEntity(trimmed)) return undefined;
  return BUILD_CLARIFICATION;
}
