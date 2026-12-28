import unittest
from types import SimpleNamespace

from markweave_retry import citation_continuations, translate_checked


class SupportTests(unittest.TestCase):
    def test_retries_only_unprotected_fragments(self):
        calls = []

        def translate(body, language, glossary):
            calls.append(body)
            if len(calls) == 1:
                raise ValueError("Hy-MT3 changed formula or style placeholders")
            return {"Cost": "成本", "and": "和", "time": "时间"}[body]

        source = "Cost {v2} and <style id='7'>time</style> {v2}."
        value = translate_checked(translate, source, "zh-CN", [])
        self.assertEqual(value, "成本 {v2} 和 <style id='7'>时间</style> {v2}.")
        self.assertEqual(calls, [source, "Cost", "and", "time"])

    def test_does_not_mask_runtime_failure(self):
        def failure(*args):
            raise TimeoutError("interrupted")

        with self.assertRaises(TimeoutError):
            translate_checked(failure, "Cost {v1}", "zh-CN", [])

    def test_recognizes_entries_without_skipping_body_or_checklist(self):
        def item(text, label="text"):
            return SimpleNamespace(unicode=text, layout_label=label)

        entries = [item(f"[{i}] A. Example. Title. IEEE, 2024.") for i in range(50, 59)]
        after = [item("Paper Checklist", "title"), item("We evaluated these models in 2024.")]
        self.assertEqual(citation_continuations([entries + after]), {id(entry) for entry in entries})
        body = [item(f"[{i}] This paragraph cites several methods from 2022.") for i in range(6)]
        self.assertFalse(citation_continuations([body]))
        self.assertFalse(citation_continuations([entries[:2]]))



class RotatedTableTests(unittest.TestCase):
    def setUp(self):
        import pymupdf as pdf
        self.source = pdf.open()
        self.addCleanup(self.source.close)
        self.page = self.source.new_page(width=500, height=700)
        self.page.insert_text((65, 620), "Scale", fontsize=10, rotate=90)
        for n in range(10):
            self.page.insert_text((100 + n * 15, 620), "0.02  0.13  9.42  0.55", fontsize=9, rotate=90)
        self.page.insert_text((280, 620), "Table 5: Comparison with other models across different initialization seeds.", fontsize=9, rotate=90)
        self.page.insert_text((292, 620), "Values are averages over five runs.", fontsize=9, rotate=90)

    def test_retypesets_only_caption_and_labels(self):
        from markweave_tables import NUMBER, table, typeset
        spec = table(self.page)
        self.assertIsNotNone(spec)
        calls = []
        def translate(text):
            calls.append(text)
            return "不同随机种子下各模型的表现。数值是五次运行的平均值。"
        with typeset(self.source, 0, spec, translate) as result:
            translated = result[0].get_text()
            self.assertIn("规模", translated)
            self.assertIn("随机种子", translated)
            self.assertNotIn("Table 5:", translated)
            self.assertEqual(NUMBER.findall(translated), NUMBER.findall(self.page.get_text()))
        self.assertEqual(calls, ["Comparison with other models across different initialization seeds. Values are averages over five runs."])
        self.assertIn("Table 5:", self.page.get_text())

    def test_skips_mixed_page_and_rejects_untranslated_caption(self):
        from markweave_tables import table, typeset
        with self.assertRaisesRegex(ValueError, "Untranslated"):
            typeset(self.source, 0, table(self.page), lambda text: text)
        self.page.insert_text((50, 50), "Here is a paragraph of prose which we must never overwrite.")
        self.assertIsNone(table(self.page))


if __name__ == "__main__":
    unittest.main()
