// Only these locally authored instructions enter the system message. A custom
// genre and a field of study are always separate pieces of user data.
export const articleGuides = new Map([
  ["研究论文", {
    summary: "采用学术术语，首现注明缩写，保留论证的限定条件。",
    instruction: "使用严谨的学术书面语和学科规范术语，准确区分假设、相关性、因果与结论，保留统计口径、限定语和不确定性。原文给出全称及缩写时，首现用中文全称（缩写），后续沿用缩写。",
  }],
  ["技术文档", {
    summary: "保留接口名与常用缩写，明确操作步骤和约束。",
    instruction: "按技术文档惯例，操作步骤用简明动宾句，准确区分必须、建议与可选。保持命令、参数、接口标识符、产品名与通用英文缩写，区分输入、输出和错误条件。",
  }],
  ["科普文章", {
    summary: "优先使用易懂的中文名称，保留原文的科学含义。",
    instruction: "面向非专业读者，用通俗自然的中文短句，专业概念优先用易懂的规范中文名。原文有解释时把它和首次出现的术语放在一起，少用孤立缩写。不得添加原文没有的讲解或夸大结论。",
  }],
  ["行业报告", {
    summary: "使用行业惯用语，保留指标口径、时间范围和预测条件。",
    instruction: "采用简洁客观的报告体，统一行业指标、单位及缩写。准确区分实际值与预测、同比与环比、百分比与百分点，保留基期和前提。",
  }],
  ["新闻报道", {
    summary: "采用简练的新闻用语，准确归属引语和消息来源。",
    instruction: "采用简练的新闻报道体，使用通行译名，保留时间、消息来源、直接引语与转述的区别，准确传递事实、推测和观点的边界。",
  }],
]);

export const maxArticleTypeLength = 80;

export function articleInstruction(articleType?: string) {
  if (!articleType) return "依据原文判断文章类型、读者和专业领域，沿用原文的语体和缩写习惯。";
  return articleGuides.get(articleType)?.instruction ??
    "按照 articleType 所指文体的目标读者、专业术语、首现缩写惯例、语气和精度要求行文。";
}
