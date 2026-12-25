// This analysis never leaves the client. Accepting a suggestion makes it a
// glossary entry. Only matched entries can appear in a translation request.
const subjects: [string, RegExp][] = [
  ["计算机网络", /\b(?:rdma|nics?|network interface cards?|inter[- ]server|datacenter|congestion|packets?|tcp|ethernet|nvlink|bandwidth|network traffic)\b|网络通信|计算机网络/gi],
  ["深度学习", /\b(?:neural networks?|deep learning|language models?|llms?|machine learning|transformers? architecture|attention heads?|pretraining|tokenizers?|backpropagation|inference|embeddings?)\b|深度学习|神经网络|语言模型/gi],
  ["高性能计算", /\b(?:gpus?|parallel computing|gpu communication|cuda|hpc|collective communication|supercomputers?|mpi|distributed training)\b|高性能计算|并行计算/gi],
  ["电力工程", /\b(?:substations?|voltages?|kva|windings?|power grid|power transformers?|power systems?)\b|电力工程|变压器/gi],
  ["身份认证", /\b(?:authentication|oauth|authorization|access tokens?|bearer|jwt|login|passwords?|credentials?)\b|身份认证|访问令牌/gi],
  ["材料力学", /\b(?:steel|strain|tensile|alloys?|plastic deformation|yield strength|fracture|fatigue strength)\b|应力|材料力学/gi],
  ["金融", /\b(?:bonds?|portfolios?|treasuries|financial|dividends?|securities|equities|interest rates?)\b|金融|债券/gi],
  ["编译原理", /\b(?:lexers?|compilers?|lexical analysis|abstract syntax tree|parsers?)\b|编译原理|词法分析/gi],
  ["医学", /\b(?:patients?|clinical|randomized|therapies|treatment|survival|diagnos[ie]s|placebo)\b|临床|患者/gi],
  ["统计学", /\b(?:confidence intervals?|statistical|regression|p-values?|null hypothesis|bayesian)\b|统计学|置信区间/gi],
];

export interface PaperClues { title: string; abstract: string; keywords: string; opening: string }
export function inferFields({ title, abstract, keywords, opening }: PaperClues) {
  return subjects.map(([name, re]) => {
    const evidence = new Map<string, number>();
    for (const [text, weight] of [[title, 5], [keywords, 4], [abstract, 3], [opening, 1]] as const) {
      for (const m of text.matchAll(re)) {
        const word = m[0].toLowerCase();
        if (!evidence.has(word)) evidence.set(word, weight);
      }
    }
    return { name, score: [...evidence.values()].reduce((sum, v) => sum + v, 0), cues: [...evidence.keys()].slice(0, 4) };
  }).filter(f => f.score >= 3 || f.cues.length >= 2).sort((a, b) => b.score - a.score).slice(0, 3);
}

const recommended = new Map(Object.entries({
  "network interface card": "网络接口卡", "network interface cards": "网络接口卡",
  "machine learning": "机器学习", "deep learning": "深度学习", "large language model": "大语言模型",
  "expert parallelism": "专家并行", "data parallelism": "数据并行", "attention head": "注意力头",
  "deep learning recommendation model": "深度学习推荐模型", "deep learning recommendation models": "深度学习推荐模型",
  "first-in-first-out": "先进先出", "inter-chip-interconnect": "芯片间互连",
  "inter-server communication": "跨服务器通信", "inter-server gpu communication": "跨服务器 GPU 通信",
  "inter-server network": "跨服务器网络", "inter-server bandwidth": "跨服务器带宽",
  "gpu communication": "GPU 通信", "traffic routing": "流量路由", "imbalanced traffic": "不均衡流量",
  "nic load": "网卡负载", "network interface": "网络接口",
  "time-to-first-token": "首词元时延", "time-to-the-first-token": "首词元时延",
  "nic binding": "网卡绑定", "network traffic": "网络流量", "load balancing": "负载均衡",
  "network congestion": "网络拥塞", "queue pairs": "队列对", "memory bandwidth": "内存带宽",
  "intra-server": "服务器内", "inter-server": "跨服务器", "packet loss": "丢包",
  "remote direct memory access": "远程直接内存访问", "confidence interval": "置信区间",
  "yield strength": "屈服强度", "bond yield": "债券收益率", "power transformer": "电力变压器", "sampling temperature": "采样温度",
}));
export interface TermCandidate {
  source: string; target: string; kind: "定义" | "缩写" | "专名" | "短语"; definition: string; count: number;
}

const stop = new Set(("a an the in on at is of as are was were by with to for from and or not so can after also via has have their be than " +
  "we our it its that this those these they will using use when if where which while more there into about over under but above " +
  "how each some all both between been every figure table section based different only such two one three would could does other " +
  "may most many much show shows used per new first however then thus make same than through").split(" "));
const isShort = (word: string) => /^(?:[A-Z][A-Z0-9]{1,11}|[A-Z][a-z]+[A-Z][A-Z0-9a-z]*)s?$/.test(word);
function expansion(left: string, short: string) {
  const words = left.trim().split(/[\s]+/).slice(-10);
  const letters = short.replace(/s$/, "").toLowerCase();
  for (let i = words.length - 1; i >= 0; i--) {
    const parts = words.slice(i).join(" ").split(/[-\s]/);
    // Connectors can contribute an initial independently. In "time-to-the-
    // first-token (TTFT)", "to" contributes a T and "the" can be skipped.
    let lengths = new Set([0]);
    for (const [j, part] of parts.entries()) {
      const optional = j > 0 && j < parts.length - 1 && /^(?:of|the|and|to|for|in|on)$/i.test(part);
      const next = optional ? new Set(lengths) : new Set<number>();
      for (const n of lengths) if (part && letters[n] === part[0].toLowerCase()) next.add(n + 1);
      lengths = next;
      if (!lengths.size) break;
    }
    if (lengths.has(letters.length)) return words.slice(i).join(" ");
  }
  return "";
}

export function discoverTerms(text: string): TermCandidate[] {
  const found = new Map<string, TermCandidate>();
  const counts = new Map<string, { source: string; count: number }>();
  const spellings = new Map<string, number>();
  function add(source: string, kind: TermCandidate["kind"], definition = "") {
    const key = source.toLowerCase();
    if (!/^[a-z][a-z0-9 -]{1,89}$/i.test(source) || stop.has(key)) return;
    const current = found.get(key);
    if (current && (!definition || current.definition)) return;
    const target = recommended.get(key) ?? (kind === "缩写" || kind === "专名" ? source : "");
    found.set(key, { source, kind, definition, target, count: 0 });
  }
  // Split first to avoid treating text separated by a formula, sentence or code as a phrase.
  const body = text.slice(0, 300_000);
  for (const line of body.split("\n")) {
    // Uppercase publisher mastheads are not a series of acronym definitions.
    // Keep mixed-case text, explicit definitions, and technical lists ("CPU GPU NIC").
    const banner = !/[a-z()]/.test(line) && (line.match(/\b[A-Z]{4,}\b/g)?.length ?? 0) >= 2;
    for (const m of line.matchAll(/\(([A-Z][A-Z0-9]{1,9}s?)\)/g)) {
      const full = expansion(line.slice(Math.max(0, m.index - 120), m.index), m[1]);
      if (full) { add(full, "定义", m[1]); add(m[1], "缩写", full); }
    }
    // Keep a multi-word subject intact. A trailing "here" qualifies the
    // definition, it is never the name being defined.
    for (const m of line.matchAll(/\b([a-z][\w-]*(?: +[a-z][\w-]*){0,4}) +(?:refers? to|denotes?|means?|is defined as) +([^.;!?\n⟦]{3,120})/gi)) {
      const words = m[1].replace(/ +here$/i, "").split(/ +/);
      const boundary = words.findLastIndex(w => stop.has(w.toLowerCase()) || /^(?:here|term|word|symbol|notation)$/i.test(w));
      const source = words.slice(boundary + 1).join(" ");
      add(source, "定义", m[2].trim());
    }
    for (const m of line.matchAll(/\bwe define (?:the |an? )?([a-z][\w-]*(?: [a-z][\w-]*){0,3}?) as ([^.;!?\n⟦]{3,120})/gi)) {
      add(m[1], "定义", m[2].trim());
    }
    for (const m of line.matchAll(/\b(?:called|named|[Ww]e (?:propose|present|introduce)) ([A-Z][\w-]+(?: [A-Z][\w-]+){0,3})/g)) add(m[1], "专名");
    for (const phrase of line.split(/[^a-zA-Z0-9- ]+/)) {
      const words = phrase.trim().split(/ +/);
      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (!/^[a-zA-Z][\w-]{1,45}$/.test(word)) continue;
        if (isShort(word)) spellings.set(word, (spellings.get(word) ?? 0) + 1);
        if (!banner && isShort(word) && !/^(?:FIG|TABLE|ABSTRACT|ISBN|ISSN|DOI|INTRODUCTION|CONCLUSION|REFERENCES|USA)$/.test(word)) {
          add(word, /^[A-Z0-9]+s?$/.test(word) ? "缩写" : "专名");
        }
        for (let n = 1; n <= Math.min(4, words.length - i); n++) {
          const source = words.slice(i,i + n).join(" ");
          const key = source.toLowerCase();
          const freq = counts.get(key) ?? { source, count: 0 };
          freq.count++;
          counts.set(key, freq);
          if (recommended.has(key)) add(source, "短语");
        }
      }
    }
  }
  for (const [key, { source, count }] of counts) {
    if (count < 3 || !key.includes(" ") || key.split(" ").some(w => w.length < 2 || stop.has(w) || /\d/.test(w))) continue;
    if (/\b(?:traffic|binding|time|latency|loss|network|load|queue|switch|relaying|bandwidth|allocation|model|training|scheduling|inference|routing|data|cache|size|rate|algorithm|memory|communication|policy|mechanism|system|efficiency|architecture|performance|temperature|stress|voltage|risk|dose|therapy|interval)s?$/.test(key)) add(source, "短语");
  }
  const priority = (t: TermCandidate) => {
    const label = /^(?:[A-OQ-Z]|NIC|GPU|CPU)\d+$/.test(t.source);
    const translation = t.target && t.target !== t.source;
    return (t.definition ? 100 : 0) + (translation ? 12 : 0) + Math.min(t.count, 40) - (label ? 30 : 0);
  };
  return [...found.entries()].map(([key, t]) => {
    // A single mention of the ACCESS project does not make every occurrence
    // of the ordinary word "access" a mention of that acronym.
    const exact = t.kind === "缩写" || t.kind === "专名" ? spellings.get(t.source) : undefined;
    return { ...t, count: exact ?? counts.get(key)?.count ?? 1 };
  })
    .sort((a, b) => priority(b) - priority(a)).slice(0, 80);
}
