import type { JarvisFile } from "./types";

export interface OfflineQuickFormula {
  id: string;
  subject: string;
  topic: string;
  keywords: string[];
  titleEn: string;
  titleHi: string;
  formula: string;
  summaryEn: string;
  summaryHi: string;
}

export interface OfflineSavedStudyNote {
  id: string;
  title: string;
  subject: string;
  updatedAt: string;
  content: string;
}

export interface OfflineStudyReferenceBundle {
  appName: string;
  version: string;
  bundleMode: string;
  updatedAt: string;
  quickFormulas: OfflineQuickFormula[];
  defaultSavedNotes: OfflineSavedStudyNote[];
}

const LOCAL_SAVED_NOTES_KEY = "vexa.offline.saved.study.notes.v1";
const LOCAL_WORKSPACE_FILES_CACHE_KEY = "vexa.offline.workspace.files.v1";

export const EMBEDDED_OFFLINE_STUDY_REFERENCE: OfflineStudyReferenceBundle = {
  appName: "VEXA",
  version: "2.5.0",
  bundleMode: "file:///android_asset/index.html",
  updatedAt: "2026-12-09T00:00:00Z",
  quickFormulas: [
    {
      id: "phy-newton-2",
      subject: "Physics",
      topic: "Laws of Motion",
      keywords: ["force", "newton", "acceleration", "f=ma", "बल", "त्वरण", "न्यूटन"],
      titleEn: "Newton's Second Law of Motion",
      titleHi: "न्यूटन का गति का दूसरा नियम",
      formula: "F = m · a",
      summaryEn:
        "Net external force equals mass multiplied by acceleration (SI Unit: Newton, N = kg·m/s²).",
      summaryHi:
        "किसी वस्तु पर लगने वाला कुल बल उसके द्रव्यमान और त्वरण के गुणनफल के बराबर होता है (SI मात्रक: न्यूटन, N)।",
    },
    {
      id: "phy-kinematics",
      subject: "Physics",
      topic: "Kinematics",
      keywords: [
        "motion",
        "equations of motion",
        "velocity",
        "displacement",
        "गति के समीकरण",
        "वेग",
      ],
      titleEn: "Three Equations of Uniformly Accelerated Motion",
      titleHi: "समान त्वरण गति के तीन समीकरण",
      formula: "v = u + at\ns = ut + (1/2)at²\nv² - u² = 2as",
      summaryEn:
        "Where u = initial velocity, v = final velocity, a = acceleration, t = time, s = displacement.",
      summaryHi:
        "जहाँ u = प्रारंभिक वेग, v = अंतिम वेग, a = त्वरण, t = समय, s = विस्थापन।",
    },
    {
      id: "phy-ohm",
      subject: "Physics",
      topic: "Electricity",
      keywords: [
        "ohm",
        "voltage",
        "current",
        "resistance",
        "power",
        "ओम का नियम",
        "विद्युत",
        "प्रतिरोध",
      ],
      titleEn: "Ohm's Law & Electrical Power",
      titleHi: "ओम का नियम और विद्युत शक्ति",
      formula: "V = I · R\nP = V · I = I²R = V² / R",
      summaryEn:
        "Potential difference V across a conductor is directly proportional to current I at constant temperature (R in Ohms Ω, Power P in Watts W).",
      summaryHi:
        "नियत ताप पर किसी चालक के सिरों के बीच विभवांतर (V) उसमें प्रवाहित धारा (I) के समानुपाती होता है।",
    },
    {
      id: "phy-lens-mirror",
      subject: "Physics",
      topic: "Optics",
      keywords: [
        "mirror formula",
        "lens formula",
        "magnification",
        "optics",
        "दर्पण सूत्र",
        "लेंस सूत्र",
      ],
      titleEn: "Mirror & Lens Formulas",
      titleHi: "दर्पण और लेंस सूत्र",
      formula: "Mirror: 1/f = 1/v + 1/u\nLens: 1/f = 1/v - 1/u\nMagnification: m = h'/h",
      summaryEn:
        "Focal length f, image distance v, and object distance u measured from pole/optical center with Cartesian sign convention.",
      summaryHi:
        "फोकस दूरी f, प्रतिबिंब दूरी v और वस्तु दूरी u चिन्ह परिपाटी के अनुसार मापी जाती हैं।",
    },
    {
      id: "chem-mole",
      subject: "Chemistry",
      topic: "Mole Concept & Thermodynamics",
      keywords: ["mole", "avogadro", "molarity", "gibbs", "ideal gas", "मोल", "आदर्श गैस"],
      titleEn: "Mole Concept & Ideal Gas Law",
      titleHi: "मोल संकल्पना और आदर्श गैस समीकरण",
      formula: "n = m / M = N / N_A\nP · V = n · R · T\nΔG = ΔH - TΔS",
      summaryEn:
        "Avogadro constant N_A = 6.022 × 10²³ mol⁻¹; Universal gas constant R = 8.314 J/(mol·K).",
      summaryHi:
        "आवोगाद्रो संख्या N_A = 6.022 × 10²³ mol⁻¹; सार्वत्रिक गैस नियतांक R = 8.314 J/(mol·K)।",
    },
    {
      id: "math-quadratic-trig",
      subject: "Mathematics",
      topic: "Algebra & Trigonometry",
      keywords: [
        "quadratic",
        "trigonometry",
        "pythagoras",
        "roots",
        "द्विघात समीकरण",
        "त्रिकोणमिति",
      ],
      titleEn: "Quadratic Formula & Trigonometric Identities",
      titleHi: "द्विघात सूत्र और त्रिकोणमितीय सर्वसमिकाएँ",
      formula: "x = (-b ± √(b² - 4ac)) / (2a)\nsin²θ + cos²θ = 1\n1 + tan²θ = sec²θ",
      summaryEn:
        "For ax² + bx + c = 0 (a ≠ 0), discriminant D = b² - 4ac determines real or complex roots.",
      summaryHi:
        "ax² + bx + c = 0 (a ≠ 0) के लिए विविक्तकर D = b² - 4ac मूलों की प्रकृति निर्धारित करता है।",
    },
    {
      id: "bio-photosynthesis-respiration",
      subject: "Biology",
      topic: "Life Processes",
      keywords: ["photosynthesis", "respiration", "atp", "cell", "प्रकाश संश्लेषण", "श्वसन"],
      titleEn: "Photosynthesis & Cellular Respiration",
      titleHi: "प्रकाश संश्लेषण और कोशिकीय श्वसन",
      formula: "6CO₂ + 12H₂O → C₆H₁₂O₆ + 6O₂ + 6H₂O (Chlorophyll & Sunlight)",
      summaryEn:
        "Chloroplasts convert solar energy into chemical glucose energy; mitochondria oxidize glucose to release 36-38 ATP.",
      summaryHi:
        "क्लोरोप्लास्ट सूर्य के प्रकाश में ग्लूकोज का निर्माण करते हैं और माइटोकॉन्ड्रिया श्वसन द्वारा ATP ऊर्जा उत्पन्न करते हैं।",
    },
  ],
  defaultSavedNotes: [
    {
      id: "offline-note-1",
      title: "Class 10 Physics Quick Revision Sheet",
      subject: "Physics",
      updatedAt: "2026-12-09T00:00:00Z",
      content:
        "# Physics Key Formulas\n- **Ohm's Law:** $V = I \\cdot R$\n- **Series Resistance:** $R_s = R_1 + R_2 + R_3$\n- **Parallel Resistance:** $1/R_p = 1/R_1 + 1/R_2 + 1/R_3$\n- **Lens Power:** $P = 1 / f(\\text{in meters})$ (Unit: Dioptre, D)",
    },
    {
      id: "offline-note-2",
      title: "Class 10 Mathematics Coordinate & Mensuration",
      subject: "Mathematics",
      updatedAt: "2026-12-09T00:00:00Z",
      content:
        "# Coordinate Geometry & Mensuration\n- **Distance Formula:** $d = \\sqrt{(x_2 - x_1)^2 + (y_2 - y_1)^2}$\n- **Section Formula:** $P(x,y) = \\left(\\frac{m_1 x_2 + m_2 x_1}{m_1 + m_2}, \\frac{m_1 y_2 + m_2 y_1}{m_1 + m_2}\\right)$\n- **Sphere Volume:** $V = \\frac{4}{3}\\pi r^3$",
    },
  ],
};

let cachedOfflineBundle: OfflineStudyReferenceBundle | null = null;

export async function loadOfflineStudyReferenceBundle(): Promise<OfflineStudyReferenceBundle> {
  if (cachedOfflineBundle) return cachedOfflineBundle;

  // 1. Check Native Android AssetManager bridge if running inside APK
  if (typeof window !== "undefined") {
    const bridge = window.VyoraAndroidBridge as
      | (typeof window.VyoraAndroidBridge & {
          getOfflineStudyReferenceJson?: () => string;
        })
      | undefined;
    if (bridge && typeof bridge.getOfflineStudyReferenceJson === "function") {
      try {
        const rawJson = bridge.getOfflineStudyReferenceJson();
        if (rawJson) {
          const parsed = JSON.parse(rawJson) as OfflineStudyReferenceBundle;
          if (parsed && Array.isArray(parsed.quickFormulas)) {
            cachedOfflineBundle = parsed;
            return parsed;
          }
        }
      } catch {
        // fall through to fetch / embedded bundle
      }
    }
  }

  // 2. Try loading from local bundled ./data/offline-study-reference.json
  if (typeof fetch !== "undefined") {
    try {
      const relativeUrl =
        typeof window !== "undefined" && window.location.protocol === "file:"
          ? "./data/offline-study-reference.json"
          : "/data/offline-study-reference.json";
      const res = await fetch(relativeUrl);
      if (res.ok) {
        const parsed = (await res.json()) as OfflineStudyReferenceBundle;
        if (parsed && Array.isArray(parsed.quickFormulas)) {
          cachedOfflineBundle = parsed;
          return parsed;
        }
      }
    } catch {
      // Fall back to embedded offline study bundle
    }
  }

  cachedOfflineBundle = EMBEDDED_OFFLINE_STUDY_REFERENCE;
  return EMBEDDED_OFFLINE_STUDY_REFERENCE;
}

export function loadSavedOfflineStudyNotes(): OfflineSavedStudyNote[] {
  if (typeof window === "undefined") {
    return EMBEDDED_OFFLINE_STUDY_REFERENCE.defaultSavedNotes;
  }
  try {
    const bridge = window.VyoraAndroidBridge as
      | (typeof window.VyoraAndroidBridge & {
          getSavedStudyNotesJson?: () => string;
        })
      | undefined;
    const raw =
      (bridge && typeof bridge.getSavedStudyNotesJson === "function"
        ? bridge.getSavedStudyNotesJson()
        : null) || window.localStorage.getItem(LOCAL_SAVED_NOTES_KEY);

    if (raw) {
      const parsed = JSON.parse(raw) as OfflineSavedStudyNote[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return EMBEDDED_OFFLINE_STUDY_REFERENCE.defaultSavedNotes;
}

export function cacheOfflineWorkspaceFiles(files: JarvisFile[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_WORKSPACE_FILES_CACHE_KEY, JSON.stringify(files));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedOfflineWorkspaceFiles(): JarvisFile[] {
  if (typeof window === "undefined") return buildDefaultOfflineStudyFiles();
  try {
    const raw = window.localStorage.getItem(LOCAL_WORKSPACE_FILES_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as JarvisFile[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return buildDefaultOfflineStudyFiles();
}

function buildDefaultOfflineStudyFiles(): JarvisFile[] {
  const notes = loadSavedOfflineStudyNotes();
  return notes.map((note, idx) => ({
    file_id: `OFFLINE-${idx + 1}`,
    name: `${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.md`,
    relative_path: `offline_notes/${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.md`,
    directory: "offline_notes",
    extension: ".md",
    mime_type: "text/markdown",
    size_bytes: note.content.length,
    size_human: `${note.content.length} B`,
    sha256: `offline-sha-${note.id}`,
    permissions_octal: "0o644",
    permissions_symbolic: "-rw-r--r--",
    created_at: note.updatedAt,
    modified_at: note.updatedAt,
    accessed_at: note.updatedAt,
    indexed_at: note.updatedAt,
    is_text: true,
    line_count: note.content.split("\n").length,
    preview: note.content,
    tags: ["offline", note.subject.toLowerCase(), "study-note"],
    comments: [],
    comment_count: 0,
  }));
}

export async function generateOfflineHybridStudyReply(
  prompt: string,
  language: "en" | "hi"
): Promise<string> {
  const bundle = await loadOfflineStudyReferenceBundle();
  const savedNotes = loadSavedOfflineStudyNotes();
  const q = prompt.trim().toLowerCase();

  const matchedFormulas = bundle.quickFormulas.filter(
    (item) =>
      item.titleEn.toLowerCase().includes(q) ||
      item.titleHi.toLowerCase().includes(q) ||
      item.subject.toLowerCase().includes(q) ||
      item.topic.toLowerCase().includes(q) ||
      item.keywords.some((kw) => q.includes(kw.toLowerCase()) || kw.toLowerCase().includes(q))
  );

  const activeFormulas =
    matchedFormulas.length > 0 ? matchedFormulas.slice(0, 3) : bundle.quickFormulas.slice(0, 3);

  if (language === "hi") {
    const formulaSection = activeFormulas
      .map(
        (f) =>
          `### ${f.titleHi} (${f.subject})\n\`\`\`formula\n${f.formula}\n\`\`\`\n- **सारांश:** ${f.summaryHi}`
      )
      .join("\n\n");

    const notesList = savedNotes
      .slice(0, 2)
      .map((n) => `- **${n.title}** (${n.subject})`)
      .join("\n");

    return [
      "**ऑफ़लाइन अध्ययन मोड (Local APK Assets Active):** अभी इंटरनेट कनेक्शन उपलब्ध नहीं है, इसलिए VEXA आपके APK में शामिल ऑफ़लाइन अध्ययन संदर्भ (`offline-study-reference.json`) और सहेजे गए नोट्स से तुरंत उत्तर दिखा रहा है:",
      formulaSection,
      `**सहेजे गए ऑफ़लाइन नोट्स:**\n${notesList}`,
    ].join("\n\n");
  }

  const formulaSection = activeFormulas
    .map(
      (f) =>
        `### ${f.titleEn} (${f.subject})\n\`\`\`formula\n${f.formula}\n\`\`\`\n- **Key Concept:** ${f.summaryEn}`
    )
    .join("\n\n");

  const notesList = savedNotes
    .slice(0, 2)
    .map((n) => `- **${n.title}** (${n.subject})`)
    .join("\n");

  return [
    "**Offline Hybrid Study Mode (Local APK Bundle):** You are currently offline, so VEXA loaded this instant reference from your bundled local APK study pack (`offline-study-reference.json`) and saved notes:",
    formulaSection,
    `**Locally Saved Study Notes Available Offline:**\n${notesList}`,
  ].join("\n\n");
}
