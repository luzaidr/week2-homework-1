# -*- coding: utf-8 -*-
import json, re, os, io
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, "tools", "demo-index.json")
out = os.path.join(root, "assets", "demo-contract.js")
with io.open(src, encoding="utf-8") as f:
    data = json.load(f)

records = data["records"]
meta = {}
for b in records[0]["blocks"]:
    if b.get("type") == "table":
        for row in b.get("rows", []):
            if len(row) >= 2:
                meta[row[0].strip().rstrip("：:").strip()] = row[1].strip()
for rec in records:
    rec.pop("text", None)
    for b in rec.get("blocks", []):
        if b.get("type") == "p":
            t = b.get("text", "")
            if re.search(r"(?:\t|\.{3,}|…{2,})\s*\d+\s*$", t):
                b["toc"] = True
            if t.strip() in ("目录", "目        录", "目　录"):
                b["tocHeading"] = True
payload = {
    "name": "设备采购合同2.docx",
    "title": "设备采购合同",
    "project": meta.get("项目名称", ""),
    "meta": meta,
    "source": "示例合同（由设备采购合同2.docx 生成）",
    "total_lines": data["total_lines"],
    "records": records,
}
text = "/* 示例合同：由《设备采购合同2.docx》的条款索引生成；仅用于本地演示。 */\nwindow.DEMO_CONTRACT = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
with io.open(out, "w", encoding="utf-8") as f:
    f.write(text)
print("demo:", out, "bytes=", os.path.getsize(out), "records=", len(records), "meta=", meta)
