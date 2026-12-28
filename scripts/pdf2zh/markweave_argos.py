"""Loopback-only PDF2zh Next adapter for the Argos English to Chinese model."""
import json
import re
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import ctranslate2
import sentencepiece

MODEL = "mw-argos-en-zh-v3"
MARKER = re.compile(r"(\{v\d+\}|\{\{\d+\}\}|</?style\b[^>]*>|\[\[?\d+(?:,\s*\d+)*\]?\])")
PARAMS = '{"glossary": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945", "lang_in": "en", "lang_out": "zh-CN"}'


# Short labels and technical identifiers are frequently isolated in table
# cells. Preserve case-sensitive names, measurement units and numeric values.
LABELS = {"exact": "精确法", "heuristic": "启发式", "heuristics": "启发式", "metaheuristics": "元启发式",
          "sequential": "顺序", "simultaneous": "同步", "scale": "规模", "data type": "数据类型",
          "small": "小型", "medium": "中型", "large": "大型", "extra large": "超大型",
          "extra-large": "超大型", "reward": "奖励", "reward ↑": "奖励 ↑", "computation": "计算",
          "time (s) ↓": "时间 (s) ↓", "time (s)": "时间 (s)", "end for": "结束循环", "end if": "结束判断",
          "number of agents": "智能体数量", "number of tasks": "任务数量", "time window": "时间窗",
          "minimum time window": "最小时间窗", "agents": "智能体", "tasks": "任务", "ours": "本文"}
NAME = re.compile(r"(?<!\w)(?:[A-Z][a-z]+(?:-[A-Z][a-z]+)+|[A-Z][a-z]+[A-Z][A-Za-z0-9]*|[A-Z]{2,})(?:-?[A-Z][a-zA-Z0-9]*)*(?!\w)")


class Offline:
    def __init__(self, root, reviewed=None):
        self.reviewed = reviewed or {}
        folder = root / "en_zh"
        self.model = ctranslate2.Translator(str(folder / "model"), device="cpu", compute_type="int8", intra_threads=3)
        self.encoder = sentencepiece.SentencePieceProcessor(model_file=str(folder / "sentencepiece.model"))
        db = root / "home/.cache/pdf2zh_next/cache.v1.db"
        self.cache = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) if db.is_file() else None
        self.hits = self.translated = 0

    def lookup(self, text):
        if self.cache:
            try:
                row = self.cache.execute(
                    "SELECT translation FROM _translationcache WHERE translate_engine=? AND "
                    "translate_engine_params=? AND original_text=? LIMIT 1",
                    ("hymt3-1.8b-q8-v1", PARAMS, text)).fetchone()
                if row and row[0].strip() and sorted(MARKER.findall(text)) == sorted(MARKER.findall(row[0])):
                    self.hits += 1
                    return row[0]
            except sqlite3.Error:
                pass

    def segment(self, source):
        source = source.strip()
        if not source or not re.search(r"[A-Za-z]{2}", source):
            return source
        if source.lower() in LABELS:
            return LABELS[source.lower()]
        if len(source.split()) <= 3 and NAME.search(source) and not re.search("[a-z]{2}", NAME.sub("", source)):
            return source
        tokens = self.encoder.encode(source, out_type=str)
        if len(tokens) > 180:
            # Prefer a clause break near the midpoint. Never truncate a paragraph.
            middle = len(source) // 2
            cuts = [m.end() for m in re.finditer(r"[,;:]\s+|\s+", source) if 0 < m.end() < len(source)]
            cut = min(cuts, key=lambda x: abs(middle - x)) if cuts else middle
            return self.segment(source[:cut]) + self.segment(source[cut:])
        if not tokens:
            return source
        result = self.model.translate_batch([tokens], beam_size=4, max_decoding_length=480, max_input_length=0,
                                            no_repeat_ngram_size=6)[0].hypotheses[0]
        translated = self.encoder.decode(result).replace("▁", " ").strip()
        if not translated:
            if len(source.split()) <= 2:
                return source
            raise ValueError("empty translation")
        return translated

    def translate(self, text):
        if not isinstance(text, str):
            raise ValueError("invalid input")
        if text in self.reviewed:
            value = self.reviewed[text]
            if not value.strip() or sorted(MARKER.findall(text)) != sorted(MARKER.findall(value)):
                raise ValueError("invalid input")
            return value
        if text.strip().lower() in LABELS:
            return LABELS[text.strip().lower()]
        clean = MARKER.sub("", text).strip()
        if len(clean) < 72 and NAME.search(clean) and not re.search(r"[a-z]{2}", NAME.sub("", clean)):
            return text
        if not re.search(r"[a-z]{2}", clean) and len(text) < 70:
            return text
        cached = self.lookup(text)
        if cached:
            return cached
        parts = MARKER.split(re.sub(r"(?<=[a-z])-\s+(?=[a-z])", "", text))
        for i in range(0, len(parts), 2):
            fragment = parts[i]
            if not re.search("[A-Za-z]{2}", fragment):
                continue
            sentences = re.split(r"(?<=[.!?])\s+(?=[A-Z])", fragment.strip())
            out = []
            for sentence in sentences:
                if not re.search("[a-z]{2}", sentence) or re.match(r"^(https?://|doi:)", sentence):
                    out.append(sentence)
                else:
                    out.append(self.segment(sentence))
            parts[i] = fragment.replace(fragment.strip(), "".join(out), 1)
        self.translated += 1
        return "".join(parts)

    def completion(self, prompt):
        if "Input:\n\n" in prompt and "translation engine" in prompt:
            return self.translate(prompt.split("Input:\n\n", 1)[1])
        single = "Now translate the following text:\n\n"
        if single in prompt and prompt.startswith("You are a professional zh-CN native translator"):
            return self.translate(prompt.split(single, 1)[1])
        decoder = json.JSONDecoder()
        for pos in reversed([m.start() for m in re.finditer(r"\[\s*\{", prompt)]):
            try:
                rows, _ = decoder.raw_decode(prompt[pos:])
            except ValueError:
                continue
            if rows and all(isinstance(r, dict) and "input" in r and "id" in r for r in rows):
                return json.dumps([dict(id=r["id"], output=self.translate(r["input"])) for r in rows], ensure_ascii=False)
        raise ValueError("unsupported translation prompt")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send(self, data, status=200):
        content = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/health" and "Origin" not in self.headers:
            self.send(dict(model=MODEL, cache=runtime.hits, translated=runtime.translated, failed=self.server.errors))
        else:
            self.send({}, 404)

    def do_POST(self):
        if (self.path != "/v1/chat/completions" or "Origin" in self.headers
                or self.headers.get("Authorization") != "Bearer local-only"):
            return self.send({}, 403)
        try:
            count = int(self.headers["Content-Length"])
            if not 0 < count < 1024 * 1024:
                return self.send({}, 413)
            data = json.loads(self.rfile.read(count))
            if data["model"] != MODEL:
                return self.send({}, 400)
            content = runtime.completion(data["messages"][-1]["content"])
            self.send(dict(id="offline", model=MODEL, object="chat.completion", created=0,
                           choices=[dict(index=0, finish_reason="stop", message=dict(role="assistant", content=content))],
                           usage=dict(prompt_tokens=0, completion_tokens=0, total_tokens=0)))
            print("cached", runtime.hits, "local", runtime.translated, flush=True)
        except Exception as exc:
            self.server.errors += 1
            kind = str(exc) if str(exc) in ("empty translation", "invalid input", "unsupported translation prompt") else type(exc).__name__
            print("request failed", kind, flush=True)
            self.send(dict(error=dict(message="Local translation failed")), 400)


if __name__ == "__main__":
    reviewed = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")) if len(sys.argv) == 3 else None
    runtime = Offline(Path(sys.argv[1]).resolve(), reviewed)
    server = HTTPServer(("127.0.0.1", 8891), Handler)
    server.errors = 0
    print("Ready", MODEL, flush=True)
    server.serve_forever()
