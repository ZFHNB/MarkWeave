"""Configure the dedicated MarkWeave PDF2zh runtime only. No downloads or global changes."""
import argparse
import hashlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
LAYOUT = '''        # MarkWeave local CPU profile: read the same graph from disk once.
        if os_name == "Windows" and "CPUExecutionProvider" in onnxruntime.get_available_providers():
            options = onnxruntime.SessionOptions()
            options.enable_cpu_mem_arena = False
            options.enable_mem_pattern = False
            options.intra_op_num_threads = 3
            options.inter_op_num_threads = 1
            self.model = onnxruntime.InferenceSession(str(model_path), sess_options=options, providers=["CPUExecutionProvider"])
            metadata = self.model.get_modelmeta().custom_metadata_map
            self._stride = ast.literal_eval(metadata["stride"])
            self._names = ast.literal_eval(metadata["names"])
            self.lock = threading.Lock()
            return
'''


TABLE_HOOK = '''                        if settings.translation.lang_in == "en" and settings.translation.lang_out.lower() in ("zh", "zh-cn"):
                            from pdf2zh_next.markweave_tables import recover
                            recover(file, event["translate_result"], lambda body: get_translator(settings).translate(body))'''


def prepare(root, path, backup, checksum, old, new, tables=False):
    target, original = root / path, root / backup
    source = (original if original.exists() else target).read_text(encoding="utf-8")
    if hashlib.sha256(source.encode()).hexdigest() != checksum or source.count(old) != 1:
        raise SystemExit(f"Unexpected version: {target}")
    patched = source.replace(old, new)
    allowed = [source, patched]
    if tables:
        marker = "                        result = event[\"translate_result\"]"
        if patched.count(marker) != 1:
            raise SystemExit(f"Unexpected CLI: {target}")
        patched = patched.replace(marker, marker + "\n" + TABLE_HOOK)
        allowed.append(patched)
    compile(patched, str(target), "exec")
    if target.read_text(encoding="utf-8") not in allowed:
        raise SystemExit(f"Modified file: {target}")
    return target, original, patched


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Dedicated D: directory containing server and runtime")
    parser.add_argument("--check", action="store_true", help="Verify installed configuration without writing")
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    if root.drive.upper() != "D:":
        raise SystemExit("Choose a dedicated directory on D:")
    patches = [
        prepare(root, "runtime/Lib/site-packages/babeldoc/docvision/doclayout.py", "doclayout-0.8.2-original.py",
                "5c30cae68a89f9d960f280520ef81524b1e53c5610f340afbde0d0285aa1940a",
                "        model = onnx.load(model_path)", LAYOUT + "        model = onnx.load(model_path)"),
        # The server already isolates this CLI per job. Reuse pdf2zh_next's
        # in-process branch without enabling verbose debug artifacts.
        prepare(root, "runtime/Lib/site-packages/pdf2zh_next/high_level.py", "high_level-2.10.2-original.py",
                "7891095230321c6f2ec868ba5651f2f2889a96c6c12ba3b3b2ca5445cac45a8a",
                "    if settings.basic.debug:\n        babeldoc_config = create_babeldoc_config(settings, file)",
                "    if settings.basic.debug or __import__('os').environ.get('ZOTERO_HY_PORT'):\n"
                "        babeldoc_config = create_babeldoc_config(settings, file)", tables=True),
        prepare(root, "server/utils/reference_layout.py", "reference_layout-4.3.6-original.py",
                "9b25e03309641bdc8904a5d9f212834af8f80846f47b9ad6edcf26edc3e20e9c",
                "skipped = find_reference_paragraph_ids(document)",
                "from utils.markweave_retry import citation_continuations\n"
                "        skipped = find_reference_paragraph_ids(document) | citation_continuations(records.values())"),
        prepare(root, "server/utils/hymt_translator.py", "hymt_translator-4.3.6-original.py",
                "1cc671ed032bc200d2008154e2134acbb7f8e4ad46ce33ab920a1ebeebf8de8a",
                "result = translate(text, self.lang_out, self.local_glossary)",
                "from utils.markweave_retry import translate_checked\n"
                "                result = translate_checked(translate, text, self.lang_out, self.local_glossary)"),
    ]
    files = ["Start-MarkWeave-PDF.cmd", "Start-MarkWeave-PDF.ps1", "server/utils/markweave_retry.py",
             "Start-MarkWeave-Argos.ps1", "markweave_argos.py",
             "runtime/Lib/site-packages/pdf2zh_next/markweave_tables.py", "Start-MarkWeave-Translation.cmd",
             "Start-MarkWeave-Translation.ps1"]
    for name in files:
        target = root / name
        data = (HERE / target.name).read_bytes()
        if args.check:
            if target.read_bytes() != data:
                raise SystemExit(f"Check failed: {target}")
        else:
            target.write_bytes(data)
    for target, original, patched in patches:
        if args.check:
            if not original.exists() or target.read_text(encoding="utf-8") != patched:
                raise SystemExit(f"Check failed: {target}")
        else:
            if not original.exists():
                with original.open("xb") as handle:
                    handle.write(target.read_bytes())
            target.write_text(patched, encoding="utf-8")
    print("Checked dedicated PDF2zh runtime" if args.check else "Configured dedicated PDF2zh runtime")


if __name__ == "__main__":
    main()
