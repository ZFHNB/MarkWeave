export interface GlossaryEntry {
  source: string;
  target: string;
  sense?: string;
  caseSensitive?: boolean;
}

export interface Term extends GlossaryEntry {
  start: number;
  sense: string;
  review?: boolean;
  addedByDictionary?: boolean;
}

export interface TermOptions {
  context?: string;
  articleType?: string;
  glossary?: GlossaryEntry[];
  abbreviations?: boolean;
  translateReferences?: boolean;
}

// Import once, on the client. Quoted fields can contain commas, escaped quotes and newlines.
export function parseGlossary(input: string): GlossaryEntry[] {
  if (!input || input.includes("\0") || new TextEncoder().encode(input).length > 1024 * 1024) {
    throw new Error("请选择 1 MiB 以内的 UTF-8 术语表。");
  }
  const csv = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "", quoted = false, ended = false;
  for (let i = 0; i <= csv.length; i++) {
    const ch = csv[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (csv[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; ended = true; }
    } else if (ch === "," || ch === "\n") {
      row.push(value.trim());
      value = "";
      ended = false;
      if (ch === "\n") {
        if (row.length !== 1 || row[0]) rows.push(row);
        row = [];
      }
    } else if (ch === '"' && !value && !ended) quoted = true;
    else if (ended || ch === '"') throw new Error("CSV 引号格式错误。");
    else value += ch;
  }
  const header = rows.shift() ?? [];
  if (quoted || !rows.length || !header.includes("source") || !header.includes("target") ||
      new Set(header).size !== header.length) {
    throw new Error("请使用含 source,target 两列及术语数据的 CSV，列名不能重复。");
  }
  return rows.map((record, i) => {
    const source = record[header.indexOf("source")];
    const target = record[header.indexOf("target")];
    const sense = record[header.indexOf("sense")];
    if (record.length !== header.length || !source || !target || Math.max(source.length, target.length, sense?.length ?? 0) > 256) {
      throw new Error(`术语表第 ${i + 2} 条记录缺少字段、超出 256 字或列数错误。`);
    }
    return { source, target, ...(sense ? { sense } : {}) };
  });
}

const auth = "身份认证", model = "语言模型", unknown = "词义待定";

// Evidence belongs to a sense, not to one particular English word. CSV entries
// can share these senses or use their own field name as a literal cue.
const cues = new Map<string, RegExp>([
  [auth, /authenticat|authoriz|oauth|login|credential|bearer|password|session|jwt|sign[- ]in|identit|expir|revoke|权限|认证|身份验证|登录|凭据|鉴权/i],
  [model, /\b(?:llms?|nlp|language model(?:l?ing|s)?|models?|predict\w*|embeddings?|vocabulary|subword|prompts?|tokens? per second|tokeniz\w*|context window|[a-z]+gpt|neural|deep learning|machine learning|self-attention|attention|encoders?|pretraining|autoregressive|inference|transformer architecture)\b|语言模型|预训练|大模型|自然语言处理|模型推理|词元|神经网络|机器学习|深度学习|生成式模型/i],
  ["编译原理", /\b(?:lexer|lexical analyzer|parsing|parser|compiler)\b|词法分析|编译原理/i],
  ["区块链", /\b(?:blockchain|erc-?20|ethereum|cryptoasset|cryptocurrenc\w+)\b|代币|区块链/i],
  ["电力工程", /\b(?:windings?|voltage|substation|kva|power grid)\b|电力|电气|电压/i],
  ["材料力学", /\b(?:steel|alloy|tensile|stress|strain|plastic deformation)\b|材料力学|材料科学|材料学|金属|应力|应变/i],
  ["计算机网络", /\b(?:rdma|nics?|network|packets?|routers?|tcp|udp|ethernet|switches|sockets?|firewalls?|listening|ip addresses)\b|网络|网卡|通信协议/i],
  ["航运", /\b(?:ships?|seaports?|vessels?|maritime|cargo|harbou?rs?)\b|海运|航运|船舶/i],
  ["医学", /\b(?:biology|patients?|tumou?rs?|tissues?|immune|blood|cancer|genes?|dna|receptors?|clinical)\b|细胞|临床|医学|免疫/i],
  ["电子表格", /\b(?:spreadsheet|worksheet|excel|columns?|rows?|formulas?)\b|电子表格|工作表/i],
  ["电池", /\b(?:batter(?:y|ies)|electrodes?|lithium|anode|cathode|electrolytes?)\b|电池|电极|电解液/i],
  ["统计学", /\b(?:hypothesis|statistical|statistics|estimator|variance|regression|confidence interval|bayesian)\b|统计学|回归分析/i],
  ["金融", /\b(?:bonds?|treasur\w+|portfolio|dividends?|securities|finance|financial)\b|金融|债券|证券|投资|固定收益/i],
]);

interface Meaning {
  sense: string;
  target: string;
  popular?: string;
  // An unqualified glossary entry is only safe for this one sense.
  defaultForGlossary?: boolean;
}

const ambiguous: [string, Meaning[]][] = [
  ["token", [
    { sense: model, target: "token", popular: "词元", defaultForGlossary: true },
    { sense: auth, target: "令牌" },
    { sense: "编译原理", target: "词法单元" },
    { sense: "区块链", target: "代币" },
  ]],
  ["port", [{ sense: "计算机网络", target: "端口" }, { sense: "航运", target: "港口" }]],
  ["cell", [{ sense: "医学", target: "细胞" }, { sense: "电子表格", target: "单元格" }, { sense: "电池", target: "电芯" }]],
  ["transformer", [{ sense: model, target: "Transformer" }, { sense: "电力工程", target: "变压器" }]],
];

const additions: [string, string, string, boolean?][] = [
  ["attention head", "注意力头", model, true], ["context window", "上下文窗口", model, true],
  ["key-value cache", "键值缓存", model, true], ["mixture of experts", "混合专家模型", model],
  ["time-to-first-token", "首词元时延", model], ["time-to-the-first-token", "首词元时延", model],
  ["network interface card", "网络接口卡", "计算机网络", true], ["packet loss", "丢包", "计算机网络"],
  ["remote direct memory access", "远程直接内存访问", "计算机网络"],
  ["load balancing", "负载均衡", "计算机网络"], ["congestion control", "拥塞控制", "计算机网络"],
  ["expert parallelism", "专家并行", model], ["data parallelism", "数据并行", model],
  ["confidence interval", "置信区间", "统计学", true], ["null hypothesis", "原假设", "统计学"],
  ["standard deviation", "标准差", "统计学", true], ["hazard ratio", "风险比", "医学", true],
  ["clinical trial", "临床试验", "医学", true], ["yield strength", "屈服强度", "材料力学"],
  ["tensile strength", "抗拉强度", "材料力学"],
  ["power grid", "电网", "电力工程", true], ["rated voltage", "额定电压", "电力工程"],
];
const phrases: [string, string, string, boolean?][] = [
  ...additions,
  ["access token", "访问令牌", auth, true], ["refresh token", "刷新令牌", auth, true],
  ["bearer token", "持有者令牌", auth, true], ["security token", "安全令牌", auth, true],
  ["authentication token", "身份验证令牌", auth, true], ["session token", "会话令牌", auth, true],
  ["tokenizer", "分词器", model, true], ["tokenization", "分词", model],
  ["multi-head attention", "多头注意力机制", model], ["self-attention", "自注意力机制", model],
  ["encoder", "编码器", model, true], ["decoder", "解码器", model, true],
  ["large language model", "大语言模型", model, true], ["MHA", "MHA", "缩写"],
  ["power transformer", "电力变压器", "电力工程", true],
  ["sampling temperature", "采样温度", "生成采样"], ["room temperature", "室温", "环境温度"],
];

const newEntries = new Set(["port", "cell", ...additions.map(row => row[0])]);
const compounds = [
  { base: "token", sense: model, prefixes: [["input", "输入"], ["output", "输出"], ["subword", "子词"]] },
];
const abbreviations = new Map([["LLM", "大语言模型"], ["MHA", "多头注意力机制"], ["NLP", "自然语言处理"]]);

function chooseSense(text: string, start: number, source: string, contexts: string[], senses: string[]) {
  const escaped = source.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&").replace(/s$/i, "");
  const word = "\\b" + escaped + "s?\\b";
  const boundary = new RegExp(word + "|[,.;:!?\\n]|\\b(?:and|but|while|whereas)\\b", "i");
  const before = text.slice(Math.max(0, start - 140), start).split(boundary).at(-1)!;
  const after = text.slice(start + source.length, start + source.length + 140).split(boundary)[0];
  const definition = new RegExp(word + "\\s+(?:here\\s+)?(?:refers? to|denotes?|means?|is defined as)\\s+[^.!?;\\n]{1,110}", "i");
  // An adjacent modifier ("neural Transformer", "battery cell") is
  // stronger than a different noun mentioned later in the predicate.
  const evidence = [
    before.trim().split(/\s+/).slice(-1)[0],
    after.trim().split(/\s+/).slice(0, 6).join(" "), before.trim().split(/\s+/).slice(-4).join(" "),
    before + " " + after, ...contexts.map(s => s.match(definition)?.[0] ?? ""), ...contexts,
  ];
  for (const clue of evidence) {
    if (!clue) continue;
    const hits = senses.filter(s => cues.get(s)?.test(clue) || clue.toLowerCase().includes(s.toLowerCase()));
    if (hits.length === 1) return hits[0];
  }
  return unknown;
}

interface Candidate {
  source: string;
  meanings: Meaning[];
  glossary: GlossaryEntry[];
}

export function createTermMatcher(options: TermOptions) {
  const seen = new Set<string>();
  const dictionary = new Map<string, Candidate>();
  function register(source: string, meanings: Meaning[], plural = false) {
    const entry = { source, meanings, glossary: [] as GlossaryEntry[] };
    dictionary.set(source.toLowerCase(), entry);
    if (plural) dictionary.set(source.toLowerCase() + "s", { ...entry, source: source + "s" });
    return entry;
  }
  for (const [source, meanings] of ambiguous) register(source, meanings, true);
  for (const [source, target, sense, plural] of phrases) register(source, [{ target, sense }], plural);

  for (const row of options.glossary ?? []) {
    const entry = dictionary.get(row.source.toLowerCase()) ?? register(row.source, []);
    entry.glossary.push(row);
  }

  function translation(entry: Candidate, sense: string, source: string) {
    const matches = (r: GlossaryEntry) => !r.caseSensitive || r.source === source;
    const exact = entry.glossary.findLast(r => matches(r) && r.sense === sense);
    if (exact) return exact.target;
    const meaning = entry.meanings.find(m => m.sense === sense);
    const plain = entry.glossary.findLast(r => matches(r) && !r.sense);
    if (plain && (entry.meanings.length <= 1 || (meaning?.defaultForGlossary &&
        !entry.meanings.some(m => m.sense !== sense && plain.target.includes(m.target))))) return plain.target;
    if (!meaning) return source;
    return options.articleType === "科普文章" ? meaning.popular ?? meaning.target : meaning.target;
  }

  // Compose a phrase from the resolved headword. A more specific CSV phrase
  // can still override it without changing the same word in other senses.
  for (const { base, sense, prefixes } of compounds) {
    const head = translation(dictionary.get(base)!, sense, base);
    for (const [prefix, label] of prefixes) {
      const source = prefix + " " + base;
      const target = label + (/^[a-z0-9]/i.test(head) ? " " : "") + head;
      const rows = [source, source + "s"].flatMap(key => dictionary.get(key)?.glossary ?? []);
      register(source, [{ sense, target }], true).glossary.push(...rows);
    }
  }
  const index = new Map<string, Candidate[]>();
  for (const [key, entry] of dictionary) {
    const first = key.match(/^[a-z0-9_]+|^./u)?.[0];
    if (!first) continue;
    const bucket = index.get(first) ?? [];
    bucket.push(entry);
    index.set(first, bucket);
  }
  for (const entries of index.values()) entries.sort((a, b) => b.source.length - a.source.length);

  return function match(text: string, contexts: string[]): Term[] {
    const found: Term[] = [];
    const lower = text.toLowerCase();
    const words = /[a-zA-Z0-9_]+|[^\x00-\x7f]/gu;
    for (let m = words.exec(text); m; m = words.exec(text)) {
      const start = m.index;
      const entry = index.get(m[0].toLowerCase())?.find(({ source, meanings, glossary }) =>
        lower.startsWith(source.toLowerCase(), start) &&
        (meanings.length || glossary.some(r => !r.caseSensitive || text.startsWith(r.source, start))) &&
        !(/[a-z0-9_]$/i.test(source) && /[a-z0-9_]/i.test(text[start + source.length] ?? "")));
      const source = entry ? text.slice(start, start + entry.source.length) : m[0];
      const abbreviation = source.replace(/s$/, "");
      const name = abbreviations.get(abbreviation);
      let sense: string, target: string;
      if (entry && (!name || entry.glossary.length)) {
        const senses = [...new Set([...entry.meanings, ...entry.glossary].map(row => row.sense).filter((s): s is string => !!s))];
        if (entry.meanings.length === 1) sense = entry.meanings[0].sense;
        else if (!senses.length) sense = "自定义";
        else sense = chooseSense(text, start, source, [...contexts, options.articleType ?? ""], senses);
        target = sense === unknown ? source : translation(entry, sense, source);
      } else if ((name && (entry || options.articleType)) || (options.abbreviations && /^[A-Z][A-Z0-9]{1,11}s?$/.test(source))) {
        sense = "缩写";
        target = source;
        if (name && !options.abbreviations && options.articleType) {
          // An acronym alone is not evidence for a particular expansion (e.g. a law degree).
          const before = text.slice(Math.max(0, start - 120), start);
          const after = text.slice(start + source.length, start + source.length + 120);
          const field = [before, after, ...contexts, options.articleType].some(s =>
            cues.get(model)!.test(s.replace(/\b(?:LLMs?|NLP|MHA)\b/g, "")));
          if (!field && !seen.has(abbreviation) && !entry) continue;
          if (!/[（(]\s*$/.test(before) && (field || seen.has(abbreviation))) {
            if (options.articleType === "科普文章") target = name;
            if (options.articleType === "研究论文" && !seen.has(abbreviation)) target = name + "（" + source + "）";
          }
          if (field) seen.add(abbreviation);
        }
      } else continue;
      const key = entry?.source.toLowerCase();
      const added = entry && !entry.glossary.length && key && (newEntries.has(key) || newEntries.has(key.replace(/s$/, "")));
      found.push({ source, start, target, sense, review: sense === unknown, ...(added ? { addedByDictionary: true } : {}) });
      words.lastIndex = start + source.length;
    }
    return found;
  };
}
